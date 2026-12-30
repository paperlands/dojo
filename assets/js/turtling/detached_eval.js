import { createScheduler, metaRoot } from "./scheduler.js"
import { collectErrors, parseProgram, reparseProgram } from "./parse.js"
import { Parser } from "./mafs/parse.js"
import { Evaluator } from "./mafs/evaluate.js"
import { ReadingParser, ReadingEvaluator } from "./mafs/term_readings.js"
import { Versor } from "./mafs/versors.js"
import { ambientBasis, valueKey, canonicalNumber, captureAmbients, clonePose, cloneVars, mountAmbients } from "./trial_inputs.js"
import { SE3 } from "./se3.js"
import { createSeatCueObserver } from "./cue_ledger.js"
import { contiguousRuns, flowEpoch, polylineEpoch, staticPointEpoch, turnEpoch } from "./epoch.js"
import { indexWalkCursor, resolveSelection } from "./walk_cursor.js"
import { createWitnessCollector } from "./witness.js"
import { choicesKey, copyChoices } from "./laws/hand_choices.js"

const DEFAULT_CAPS = Object.freeze({
    maxChars: 16_384,
    maxAgeMs: 60_000,
    maxCommands: 4096,
    maxRecurses: 4096,
    traceMax: 4096,
    strokeMax: 4096,
})

const DETACHED_SLOT = "detached"
const DETACHED_SOURCE = Object.freeze({ docId: "detached", sourceRev: 1 })
const RUN_SECONDS = 1

function hash64Hex(input) {
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (let i = 0; i < input.length; i++) {
        const c = input.charCodeAt(i)
        h1 ^= c
        h1 = Math.imul(h1, 0x01000193)
        h2 ^= (c + i)
        h2 = Math.imul(h2, 0x85ebca6b)
    }
    return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")
}


function normalizeFunctions(functions) {
    if (functions == null) return null
    if (typeof functions !== "object" || Array.isArray(functions)) return undefined
    const out = {}
    for (const key of Object.keys(functions).sort()) {
        const entry = functions[key]
        if (!entry || typeof entry !== "object" || typeof entry === "function") return undefined
        if (!Array.isArray(entry.parameters) || !entry.parameters.every(p => typeof p === "string")) return undefined
        if (!Array.isArray(entry.body)) return undefined
        out[key] = Object.freeze({
            parameters: Object.freeze([...entry.parameters]),
            body: entry.body,
        })
    }
    return Object.freeze(out)
}


function normalizeFocus(focus) {
    if (focus == null) return null
    const line = focus.line
    const endLine = focus.endLine ?? line
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(endLine) || endLine < line) return undefined
    return Object.freeze({ line, endLine })
}

function buildBasis({ source, kind, ageMs, focus, pose, vars, functions, penDown, allowRandom, allowSideEffects, loopCounter, birthtime, ambients, choicesKey: choicesDigest = "" }) {
    const seedPolicy = allowRandom ? "nondeterministic" : "deterministic"
    const poseTuple = pose
        ? {
            position: pose.position,
            rotation: [pose.rotation.w, pose.rotation.x, pose.rotation.y, pose.rotation.z],
        }
        : null
    const pureAmbients = ambientBasis(ambients)
    let digest = null
    if (!allowRandom && !ambients.some(row => row.facets)) {
        try {
            digest = hash64Hex(JSON.stringify({
                source,
                kind,
                ageMs,
                focus,
                coordChart: "world",
                seedPolicy,
                allowSideEffects, loopCounter, birthtime,
                pose: poseTuple,
                penDown,
                vars,
                functions,
                ambients: pureAmbients,
                ...(choicesDigest ? { choices: choicesDigest } : {}),
            }, valueKey))
        } catch {
            return null
        }
    }
    return Object.freeze({
        kind,
        ageMs,
        focus,
        coordChart: "world",
        seedPolicy,
        allowSideEffects, loopCounter, birthtime,
        pose,
        penDown,
        vars,
        ambients: pureAmbients,
        ...(choicesDigest ? { choicesKey: choicesDigest } : {}),
        digest,
    })
}

const unavailable = (reason, basis = null) => Object.freeze({ status: "unavailable", reason, basis })
const refused = (reason, basis, error = null) => Object.freeze({
    status: "refused",
    reason,
    error: error == null ? null : String(error?.message ?? error),
    basis,
})

function hasStaticDisallowed(ast, { allowRandom, allowSideEffects }) {
    const defined = new Set()
    const collectDefs = (nodes) => {
        if (!Array.isArray(nodes)) return
        for (const node of nodes) {
            if (!node) continue
            if (node.type === "Define" && typeof node.value === "string") defined.add(node.value)
            if (Array.isArray(node.children)) collectDefs(node.children)
        }
    }
    collectDefs(ast)

    const scan = (nodes) => {
        if (!Array.isArray(nodes)) return null
        for (const node of nodes) {
            if (!node) continue
            if (!allowSideEffects && node.type === "Call" && node.value === "shout" && !defined.has("shout")) {
                return "side-effect-refused"
            }
            if (!allowRandom && node.type === "Argument" && typeof node.value === "string" && /\brandom\b/.test(node.value)) {
                return "nondeterministic-random"
            }
            if (!allowRandom && (node.type === "Let" || node.type === "When" || node.type === "Loop")) {
                if (typeof node.value === "string" && /\brandom\b/.test(node.value)) return "nondeterministic-random"
                if (typeof node.meta?.until === "string" && /\brandom\b/.test(node.meta.until)) return "nondeterministic-random"
                if (typeof node.meta?.while === "string" && /\brandom\b/.test(node.meta.while)) return "nondeterministic-random"
            }
            const inner = scan(node.children)
            if (inner) return inner
        }
        return null
    }
    return scan(ast)
}

function visitSubtree(frame, visit) {
    visit(frame)
    if (frame.children?.size)
        for (const child of frame.children.values()) visitSubtree(child, visit)
    if (frame.installations?.size)
        for (const record of frame.installations.values()) visitSubtree(record.frame, visit)
}

function inspectSubtree(frame, now, onTick) {
    let allDone = true, error = null, unresolved = false, truncated = false, traceOverflow = false
    let next = Infinity, inspected = 0, drained = 0
    visitSubtree(frame, f => {
        inspected++
        if (!f.done) {
            allDone = false
            if (f.resumeAt > now && Number.isFinite(f.resumeAt)) next = Math.min(next, f.resumeAt)
        }
        const arrival = f.inFlight?.t1
        if (arrival > now && Number.isFinite(arrival)) next = Math.min(next, arrival)
        if (!error && f.error) error = f.error
        if (f.unresolved) unresolved = true
        const st = f.batch ?? f.actorState
        if (f.executionTruncated || st?.truncated) truncated = true
        if (st?.traceBuilder?.truncatedAtTail) traceOverflow = true
        if (f.channel?.length) {
            f.channel.drain()
            drained++
        }
    })
    onTick?.(inspected, drained)
    return { allDone, error, unresolved, truncated, traceOverflow, next }
}

const EMPTY_LIST = Object.freeze([])
const EMPTY_CUE = Object.freeze({
    segments: EMPTY_LIST,
    segmentsOverflow: false,
    glides: EMPTY_LIST,
    turns: EMPTY_LIST,
    heads: EMPTY_LIST,
})
const WHOLE_INTENT = Object.freeze({ whole: true, pigment: true })

const freezeVec3 = (v) => Object.freeze([canonicalNumber(v[0]), canonicalNumber(v[1]), canonicalNumber(v[2])])

const freezeSegment = (seg) => Object.freeze({
    ...(seg.color && (seg.color !== 'silver' || seg.thickness !== 2) ? { color: seg.color, thickness: seg.thickness } : {}),
    from: freezeVec3(seg.from),
    to: freezeVec3(seg.to),
})

const freezeGlide = (glide) => Object.freeze({
    ...(Number.isFinite(glide.seq) ? { seq: glide.seq } : {}),
    from: freezeVec3(glide.from),
    to: freezeVec3(glide.to),
})

function freezeCueSnapshot(read) {
    if (!read) return EMPTY_CUE
    const overflow = read.segmentsOverflow === true
    const segments = overflow
        ? null
        : (read.segments?.length ? Object.freeze(read.segments.map(freezeSegment)) : EMPTY_LIST)
    const glides = read.glides?.length ? Object.freeze(read.glides.map(freezeGlide)) : EMPTY_LIST
    const turns = read.turns?.length ? Object.freeze([...read.turns]) : EMPTY_LIST
    const heads = read.heads?.length ? Object.freeze([...read.heads]) : EMPTY_LIST
    if (!overflow && !segments.length && !glides.length && !turns.length && !heads.length) return EMPTY_CUE
    return Object.freeze({ segments, segmentsOverflow: overflow, glides, turns, heads })
}

function cueObserver(scheduler, ast, focus) {
    let intent = WHOLE_INTENT
    if (focus) {
        const index = indexWalkCursor(ast)
        const selection = index && resolveSelection(index, focus)
        if (!selection) return null
        intent = { ...selection, topology: true, pigment: true }
    }
    return createSeatCueObserver(scheduler, DETACHED_SLOT, DETACHED_SOURCE, intent)
}

function buildFocusSpecsFromRead(read, focus) {
    if (!read) return []
    const segRuns = contiguousRuns(read.segments ?? [])
    const walks = segRuns.length ? segRuns : contiguousRuns(read.glides ?? [])
    const built = walks
        .map(points => polylineEpoch(points, { t0Sec: 0, durationSec: RUN_SECONDS }))
        .filter(epoch => epoch !== null)
    if (built.length > 0) {
        return built.map((epoch, idx) => Object.freeze({
            epoch,
            origin: idx === built.length - 1 ? "potential" : "trace",
            meta: Object.freeze({ focus }),
        }))
    }
    const turns = read.turns ?? []
    if (turns.length > 0) {
        const turnSpecs = turns
            .map(turn => turnEpoch(turn, { t0Sec: 0, durationSec: RUN_SECONDS }))
            .filter(epoch => epoch !== null)
            .map((epoch, idx, arr) => Object.freeze({
                epoch,
                origin: idx === arr.length - 1 ? "potential" : "trace",
                meta: Object.freeze({ focus }),
            }))
        if (turnSpecs.length > 0) return turnSpecs
    }
    const heads = read.heads ?? []
    const at = heads[heads.length - 1]?.position
    if (!Array.isArray(at)) return []
    return [Object.freeze({
        epoch: staticPointEpoch(at),
        origin: "point",
        anchor: "from-here",
        meta: Object.freeze({ focus }),
    })]
}

function buildWholeSpecs(frame, cutMs) {
    const epochs = []
    visitSubtree(frame, f => {
        const st = f.batch ?? f.actorState
        const runs = st?.traceBuilder?.materializeRuns?.() ?? []
        for (const run of runs) {
            const ep = polylineEpoch(run, { t0Sec: 0, durationSec: RUN_SECONDS })
            if (ep) epochs.push(ep)
        }
        if (f.inFlight && cutMs > f.inFlight.t0) {
            const ep = flowEpoch(f.inFlight, f.inFlight.t0, cutMs)
            if (ep) epochs.push(ep)
        }
    })
    if (epochs.length > 0) {
        return epochs.map((epoch, idx) => Object.freeze({
            epoch,
            origin: idx === epochs.length - 1 ? "potential" : "trace",
            meta: Object.freeze({}),
        }))
    }
    const rootState = frame.batch ?? frame.actorState
    if (rootState && rootState.commandCount > 0) {
        const pos = rootState.transform?.position
        if (Array.isArray(pos)) {
            return [Object.freeze({
                epoch: staticPointEpoch(pos),
                origin: "point",
                anchor: "from-here",
                meta: Object.freeze({}),
            })]
        }
    }
    return []
}

function freezePose(pose) {
    if (!pose || !Array.isArray(pose.position) || pose.position.length !== 3 || !pose.rotation) return null
    const p = pose.position
    const r = pose.rotation
    return Object.freeze({
        position: Object.freeze([p[0], p[1], p[2]]),
        rotation: Object.freeze(Versor.raw(r.w, r.x, r.y, r.z)),
    })
}

const BUILDING = Object.freeze({ status: "partial", extent: "building", reason: null })

function driveCandidate({ scheduler, frame, basis, onTick }, caps, budget, violation) {
    let cutMs = basis.ageMs ?? 0
    let ticks = 0
    let limited = null
    const bounded = reason => ({ status: "partial", extent: "bounded", reason })

    return outOfTime => {
        while (ticks < caps.maxTicks) {
            scheduler.tick(cutMs)
            const snap = inspectSubtree(frame, cutMs, onTick)
            const invalid = violation()
            if (invalid) return unavailable(invalid, basis)
            if (budget.commands < 0 || budget.reductions < 0) return bounded("execution-truncated")
            if (snap.error) return refused("runtime-error", basis, snap.error)
            if (snap.unresolved) return unavailable("unresolved-reference", basis)
            if (snap.truncated) limited = "execution-truncated"
            if (snap.traceOverflow) limited ??= "trace-overflow"
            if (scheduler.timeYield) return BUILDING
            ticks++
            if (scheduler.isSettledThrough(cutMs)) {
                if (!snap.allDone && snap.next === Infinity) return unavailable("unsettled-trial", basis)
                if (snap.allDone || basis.ageMs !== null) {
                    if (limited) return bounded(limited)
                    return { status: "ready", cutMs, extent: snap.allDone ? "finished" : "in-flight" }
                }
                if (snap.next > caps.maxAgeMs) return bounded("age-outside-trial")
                cutMs = snap.next
            }
            if (outOfTime()) return BUILDING
        }
        return bounded("unsettled-trial")
    }
}

function readCut({ scheduler, frame, basis }, cut, evidence) {
    const { status, extent, cutMs } = cut
    const { observer, witnessCollector, source, terms, readingsOnly, partialWitness, choicesKey: choicesDigest } = evidence
    if (status === "partial") {
        const cue = observer ? freezeCueSnapshot(observer.read()) : null
        const witness = extent === "bounded" && partialWitness && !readingsOnly && witnessCollector
            ? witnessCollector.seal(Object.freeze({
                kind: "detached", source, extent, ageMs: basis.ageMs, terms, reason: cut.reason,
                root: (frame.batch ?? frame.actorState)?.witnessRun,
                standalone: evidence.isolated && basis.ambients.length === 0,
                ambientIndependent: evidence.isolated && scheduler.ambients.consultations === evidence.consultations,
                ...(choicesDigest ? { choicesKey: choicesDigest } : {}),
            }))
            : undefined
        return Object.freeze(witness ? { ...cut, basis, cue, witness } : { ...cut, basis, cue })
    }
    if (status !== "ready") return cut

    const { focus, ageMs } = basis
    const terminalPose = freezePose(scheduler.poseAt(frame, cutMs))
    if (!terminalPose) return unavailable("missing-pose", basis)
    const captured = witnessCollector?.seal(Object.freeze({
        kind: readingsOnly ? "readings" : "detached", source, extent, ageMs, terms,
        root: (frame.batch ?? frame.actorState)?.witnessRun,
        standalone: !readingsOnly && evidence.isolated && basis.ambients.length === 0,
        ambientIndependent: evidence.isolated && scheduler.ambients.consultations === evidence.consultations,
        ...(choicesDigest ? { choicesKey: choicesDigest } : {}),
    })) ?? null
    const result = { status, basis, extent, terminalPose, witness: readingsOnly ? null : captured }
    if (readingsOnly) result.readings = captured
    if (!observer && !focus) return Object.freeze(result)
    const read = observer?.read()
    if (!read && !focus) return unavailable("missing-seat", basis)
    if (focus && read?.segmentsOverflow) return unavailable("trace-overflow", basis)
    const epochs = evidence.epochs ? Object.freeze(focus
        ? buildFocusSpecsFromRead(read, focus)
        : buildWholeSpecs(frame, cutMs)) : EMPTY_LIST
    return Object.freeze({ ...result, cue: freezeCueSnapshot(read), epochs })
}

export function evaluateCandidate(source, opts = {}) {
    const run = observeCandidate(source, { epochs: true, ...opts }, { sliceMs: null, clock: () => 0 })
    const result = run.next().value
    return result.status === "partial" ? unavailable(result.reason, result.basis) : result
}

export function observeCandidate(source, opts, timing) {
    return walkCandidate(source, opts, timing, parseProgram)
}

export function createCandidateSequence(limit = 0, budget = 0) {
    let prior = null, completed = []
    return function* observe(source, opts, timing) {
        const sweeps = limit && !opts?.allowRandom && !opts?.allowSideEffects
            ? { prior: completed, next: [], limit, remaining: budget } : null
        let next
        const parse = text => {
            const previous = prior
            prior = null
            const ast = reparseProgram(text, previous?.text, previous?.ast)
            next = { text, ast }
            return ast
        }
        try {
            const result = yield* walkCandidate(source, opts, timing, parse, sweeps)
            if (sweeps && result.status === 'ready') completed = sweeps.next
            return result
        } finally {
            if (next) prior = next
        }
    }
}

function* walkCandidate(source, opts = {}, timing = {}, parse, sweeps) {
    const { sliceMs = 4 } = timing
    const caps = { ...DEFAULT_CAPS, ...(opts.caps ?? {}) }
    const rawTicks = opts.caps?.maxTicks
    if (
        (sliceMs !== null && (!Number.isFinite(sliceMs) || sliceMs < 0)) ||
        !Number.isInteger(caps.maxChars) || caps.maxChars < 0 ||
        !Number.isFinite(caps.maxAgeMs) || caps.maxAgeMs < 0 ||
        !Number.isInteger(caps.maxCommands) || caps.maxCommands <= 0 ||
        (caps.maxRecurseDepth !== undefined && (!Number.isInteger(caps.maxRecurseDepth) || caps.maxRecurseDepth <= 0)) ||
        (rawTicks !== undefined && (!Number.isInteger(rawTicks) || rawTicks < 0))
    ) {
        return unavailable("invalid-caps")
    }
    caps.maxTicks = rawTicks ?? (2 * caps.maxCommands + 1)
    if (typeof source !== "string" || source.length > caps.maxChars) {
        return unavailable("unsupported-source")
    }
    const ageMs = opts.ageMs ?? null
    if (ageMs !== null && (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > caps.maxAgeMs)) {
        return unavailable("age-outside-trial")
    }
    const normalizedAge = ageMs === 0 ? 0 : ageMs
    const focus = normalizeFocus(opts.focus ?? null)
    if (focus === undefined) return unavailable("invalid-focus")
    const ambients = captureAmbients(opts.ambients, { allowHost: true })
    if (ambients === undefined) return unavailable("invalid-ambient")
    let choices = null
    if (opts.choices != null) {
        choices = copyChoices(opts.choices)
        if (!choices || !choices.inputs.every(({ route }) => route.root === "document")) {
            return unavailable("invalid-choices")
        }
        if (!choices.inputs.length) choices = null
    }
    const choicesDigest = choicesKey(choices)

    const env = opts.env ?? null
    const pose = clonePose(env?.pose ?? env?.transform ?? null)
    if (pose === undefined) return unavailable("invalid-pose")
    const vars = cloneVars(env?.vars ?? env?.scope ?? null)
    if (vars === undefined) return unavailable("invalid-vars")
    const functions = normalizeFunctions(env?.functions ?? null)
    if (functions === undefined) return unavailable("invalid-functions")
    const penDown = env?.penDown === undefined ? true : Boolean(env.penDown)
    const allowRandom = opts.allowRandom === true
    const allowSideEffects = opts.allowSideEffects === true
    const kind = env ? "tail-from-basis" : "full-source"

    const basis = buildBasis({
        source,
        kind,
        ageMs: normalizedAge,
        focus,
        pose,
        vars,
        functions,
        penDown,
        allowRandom,
        allowSideEffects,
        loopCounter: Number.isFinite(env?.loopCounter) ? env.loopCounter : 0,
        birthtime: Number.isFinite(env?.birthtime) ? env.birthtime : 0,
        ambients,
        choicesKey: choicesDigest,
    })
    if (!basis) return unavailable("unhashable-basis")

    let ast
    try {
        ast = parse(source)
    } catch (error) {
        return refused("parse-error", basis, error)
    }
    const parseErrors = collectErrors(ast)
    if (parseErrors.length > 0) {
        return refused("parse-error", basis, parseErrors[0].message)
    }

    return yield* runTrial({ source, ast, env, functions, ambients, choices, choicesDigest, basis, caps, opts, allowRandom, sweeps }, timing)
}

function figureFork(scheduler, { inputs, places, seed, origin, capture, name, address }) {
    const question = inputs.map(input => places.has(input?.key) ? scheduler.root.children.get(input.key) : input)
    const [call] = seed.ast
    const children = question.map(value => ({ type: 'Value', value, children: [], meta: {}, span: null }))
    return {
        name, origin, capture, question, recipe: seed.recipe, style: seed.style,
        closed: true, profile: 'derived', figureSeed: address,
        code: { ast: [{ ...call, children }], functions: seed.functions },
        env: { scope: Object.fromEntries(seed.bindings), userspace: seed.userspace },
    }
}

export function* observeFigureInk(figure, clock, { prefixes = true } = {}) {
    const caps = { ...DEFAULT_CAPS, maxTicks: 2 * DEFAULT_CAPS.maxCommands + 1 }
    const basis = { ageMs: 0, loopCounter: 0, birthtime: 0, penDown: true }
    const result = yield* runTrial({
        ast: figure.body, basis, caps, opts: {}, ambients: [], figure,
    }, { clock, prefixes })
    return result.status === 'ready' && result.extent === 'finished' ? result.cue?.segments : null
}

function* runTrial({ source, ast, env, functions, ambients, choices = null, choicesDigest = "", basis, caps, opts, allowRandom, figure, sweeps },
    { sliceMs = 4, clock, prefixes = true, onTick }) {
    const { pose, vars, penDown, focus, allowSideEffects } = basis
    const disallowed = hasStaticDisallowed(ast, { allowRandom, allowSideEffects })
    if (disallowed) return unavailable(disallowed, basis)

    let violation = null
    const refuseRandom = () => {
        violation ??= "nondeterministic-random"
        throw new Error("nondeterministic-random")
    }

    const witnessOpt = opts.witness
    const terms = witnessOpt?.terms === true
    const readingsOnly = terms && witnessOpt.readingsOnly === true && !opts.witnessOnly && !focus
    const recording = terms ? {
        definitions: new WeakMap(), positions: new WeakMap(),
        parameters: new WeakMap(), declarations: new WeakMap(),
    } : null
    const trialBudget = {
        commands: caps.maxCommands, reductions: Math.max(256, 4 * caps.maxCommands),
        pollEvery: !prefixes && sliceMs !== null ? 64 : 0,
    }
    const witnessCollector = witnessOpt === true || (witnessOpt && typeof witnessOpt === "object")
        ? createWitnessCollector({ basisDigest: basis.digest, lines: witnessOpt.lines, maxSightings: witnessOpt.maxSightings, readingsOnly })
        : null
    const witnessOnly = opts.witnessOnly === true && witnessCollector !== null && !focus

    const scheduler = createScheduler(metaRoot(), {
        trialPlaces: figure?.places,
        createDeps: () => {
            const mathEvaluator = terms ? new ReadingEvaluator(recording) : new Evaluator()
            if (sweeps) mathEvaluator.sweeps = sweeps
            if (!allowRandom) mathEvaluator.constants.random = refuseRandom
            const mathParser = terms ? new ReadingParser(recording.definitions, recording.positions) : new Parser()
            return { mathParser, mathEvaluator }
        },
        clock,
        channelCapacity: 256,
        onShout: allowSideEffects ? undefined : () => { violation ??= "side-effect-refused" },
        execOpts: {
            commandCeiling: caps.maxCommands,
            trialBudget,
            recurseCeiling: caps.maxRecurseDepth,
            maxRecurses: caps.maxRecurses,
            traceGeometry: true,
            recordCues: !witnessOnly,
            flushOnBreath: !witnessOnly,
            traceMax: caps.traceMax,
            strokeMax: caps.strokeMax,
            ...(allowRandom ? {} : { random: refuseRandom }),
            ...(witnessCollector ? {
                witnessObserver: witnessCollector.observe,
                witnessReturn: terms && !readingsOnly ? witnessCollector.complete : null,
                readingsOnly,
                observeEmpty: witnessOpt?.empty === true,
            } : {}),
        },
    })

    const childEnv = {
        scope: { ...vars },
        ...(pose ? { transform: SE3.clone(pose) } : {}),
        loopCounter: basis.loopCounter,
        birthtime: basis.birthtime,
    }

    mountAmbients(scheduler.ambients, ambients, () => {
        violation ??= "opaque-facet"
        throw new Error("host measurement unavailable in a trial")
    })

    const consultations = scheduler.ambients.consultations
    try {
        const spec = figure ? figureFork(scheduler, figure) : {
            name: DETACHED_SLOT,
            code: { ast, functions: functions ? { ...functions } : null },
            env: childEnv,
            style: { down: penDown },
        }
        const frame = scheduler.hotSwapChild(DETACHED_SLOT, {
            ...spec, source: DETACHED_SOURCE,
        }, { fresh: true, deferStart: true, ...(choices ? { choices } : {}) })
        const run = { scheduler, frame, basis, onTick }
        const advance = driveCandidate(run, caps, trialBudget, () => violation)
        const evidence = {
            observer: witnessOnly ? null : cueObserver(scheduler, ast, focus),
            epochs: opts.epochs === true,
            witnessCollector, source, terms, readingsOnly,
            partialWitness: witnessOpt?.partial === true,
            choicesKey: choicesDigest,
            isolated: !env && !allowRandom && !allowSideEffects && !focus, consultations,
        }
        while (true) {
            const cut = scheduler.withSlice(sliceMs, advance)
            if (figure && !figure.valid()) return unavailable('unsupported-figure-capture')
            if (cut.extent !== "building") {
                return readCut(run, cut, evidence)
            }
            yield prefixes ? readCut(run, cut, evidence) : null
        }
    } finally {
        scheduler.removeChild(DETACHED_SLOT)
        if (figure) for (const key of [...scheduler.root.children.keys()]) scheduler.removeChild(key)
    }
}
