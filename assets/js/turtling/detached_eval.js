import { createScheduler, metaRoot } from "./scheduler.js"
import { collectErrors, parseProgram } from "./parse.js"
import { Parser } from "./mafs/parse.js"
import { Evaluator } from "./mafs/evaluate.js"
import { ReadingParser, ReadingEvaluator } from "./mafs/term_readings.js"
import { Versor } from "./mafs/versors.js"
import { SE3 } from "./se3.js"
import { basisAt } from "./frame_tree.js"
import { createSeatCueObserver } from "./cue_ledger.js"
import { bakeFlowSamples, contiguousRuns, polylineEpoch, sampledPoseEpoch, staticPointEpoch, turnEpoch } from "./epoch.js"
import { indexWalkCursor, resolveSelection } from "./walk_cursor.js"
import { createWitnessCollector } from "./witness.js"

const DEFAULT_CAPS = Object.freeze({
    maxChars: 16_384,
    maxAgeMs: 60_000,
    maxCommands: 4096,
    maxRecurseDepth: 64,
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

const canonicalNumber = n => (Object.is(n, -0) ? 0 : n)

function normalizePose(pose) {
    if (pose == null) return null
    const pos = pose.position
    const rot = pose.rotation
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) return undefined
    if (!rot || ![rot.w, rot.x, rot.y, rot.z].every(Number.isFinite)) return undefined
    return Object.freeze({
        position: Object.freeze([canonicalNumber(pos[0]), canonicalNumber(pos[1]), canonicalNumber(pos[2])]),
        rotation: Object.freeze(Versor.raw(
            canonicalNumber(rot.w),
            canonicalNumber(rot.x),
            canonicalNumber(rot.y),
            canonicalNumber(rot.z),
        )),
    })
}

function cloneFrozenValue(value) {
    if (typeof value === "number") return Number.isFinite(value) ? canonicalNumber(value) : undefined
    if (typeof value === "string" || typeof value === "boolean") return value
    if (Array.isArray(value)) {
        const copy = []
        for (let i = 0; i < value.length; i++) {
            const item = cloneFrozenValue(value[i])
            if (item === undefined) return undefined
            copy.push(item)
        }
        return Object.freeze(copy)
    }
    return undefined
}

function normalizeVars(vars) {
    if (vars == null) return Object.freeze({})
    if (typeof vars !== "object" || Array.isArray(vars) || Object.getPrototypeOf(vars) !== Object.prototype) {
        return undefined
    }
    const keys = Object.keys(vars).sort()
    const out = {}
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i]
        if (key === "__depth__") return undefined
        const cloned = cloneFrozenValue(vars[key])
        if (cloned === undefined) return undefined
        out[key] = cloned
    }
    return Object.freeze(out)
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

function normalizeExtra(extra) {
    if (extra == null) return null
    if (typeof extra !== "object" || Array.isArray(extra)) return undefined
    const out = {}
    for (const key of Object.keys(extra).sort()) {
        const value = cloneFrozenValue(extra[key])
        if (value === undefined) return undefined
        out[key] = value
    }
    return Object.freeze(out)
}

function extractDescriptor(raw) {
    if (!raw || typeof raw !== "object") return Object.freeze({})
    return Object.freeze({
        ...(raw.detail !== undefined ? { detail: raw.detail } : {}),
        ...(raw.spatial !== undefined ? { spatial: Boolean(raw.spatial) } : {}),
        ...(raw.spawn !== undefined ? { spawn: raw.spawn !== false } : {}),
        ...(raw.facets !== undefined ? { facets: raw.facets } : {}),
        ...(raw.facetMeta !== undefined ? { facetMeta: raw.facetMeta } : {}),
        ...(raw.readout !== undefined ? { readout: raw.readout } : {}),
    })
}

function normalizeAmbients(ambients) {
    if (ambients == null) return Object.freeze([])
    const rows = []
    const push = (name, raw) => {
        if (typeof name !== "string" || name.length === 0) return false
        const descriptor = extractDescriptor(raw)
        const facetNames = descriptor.facets && typeof descriptor.facets === "object"
            ? Object.freeze(Object.keys(descriptor.facets).sort())
            : Object.freeze([])
        if (raw === false || raw == null || raw?.present === false) {
            rows.push(Object.freeze({ name, state: false, descriptor, facetNames }))
            return true
        }
        const pose = normalizePose(raw)
        if (!pose) return false
        const delegateName = typeof raw.delegate === "string" ? raw.delegate
            : typeof raw.delegateName === "string" ? raw.delegateName
                : typeof raw.delegate?.name === "string" ? raw.delegate.name
                    : null
        const extra = normalizeExtra(raw.extra)
        if (extra === undefined) return false
        rows.push(Object.freeze({
            name,
            state: Object.freeze({
                position: pose.position,
                rotation: pose.rotation,
                delegateName,
                extra,
            }),
            descriptor,
            facetNames,
        }))
        return true
    }
    if (Array.isArray(ambients)) {
        for (const item of ambients) {
            if (!item || typeof item !== "object" || typeof item.name !== "string") return undefined
            if (!push(item.name, item)) return undefined
        }
    } else if (typeof ambients === "object") {
        for (const [name, raw] of Object.entries(ambients)) {
            if (!push(name, raw)) return undefined
        }
    } else {
        return undefined
    }
    rows.sort((a, b) => a.name.localeCompare(b.name))
    return Object.freeze(rows)
}

function normalizeFocus(focus) {
    if (focus == null) return null
    const line = focus.line
    const endLine = focus.endLine ?? line
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(endLine) || endLine < line) return undefined
    return Object.freeze({ line, endLine })
}

function buildBasis({ source, kind, ageMs, focus, pose, vars, functions, penDown, allowRandom, allowSideEffects, loopCounter, birthtime, ambients }) {
    const seedPolicy = allowRandom ? "nondeterministic" : "deterministic"
    const poseTuple = pose
        ? {
            position: pose.position,
            rotation: [pose.rotation.w, pose.rotation.x, pose.rotation.y, pose.rotation.z],
        }
        : null
    const pureAmbients = Object.freeze(ambients.map((row) => Object.freeze(row.state === false
        ? {
            name: row.name,
            present: false,
            facetNames: row.facetNames,
        }
        : {
            name: row.name,
            present: true,
            position: row.state.position,
            rotation: Object.freeze([row.state.rotation.w, row.state.rotation.x, row.state.rotation.y, row.state.rotation.z]),
            delegateName: row.state.delegateName,
            extra: row.state.extra,
            facetNames: row.facetNames,
        })))
    let digest = null
    if (!allowRandom) {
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
            }))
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

function collectSubtree(root, out = []) {
    out.push(root)
    if (root.children?.size) {
        for (const child of root.children.values()) collectSubtree(child, out)
    }
    if (root.installations?.size) {
        for (const record of root.installations.values()) collectSubtree(record.frame, out)
    }
    return out
}

function inspectSubtree(frame) {
    const frames = collectSubtree(frame)
    let allDone = true
    let error = null
    let unresolved = false
    let truncated = false
    let traceOverflow = false
    for (const f of frames) {
        if (!f.done) allDone = false
        if (!error && f.error) error = f.error
        if (f.unresolved) unresolved = true
        const st = f.batch ?? f.actorState
        if (f.executionTruncated || st?.truncated) truncated = true
        if (st?.traceBuilder?.truncatedAtTail) traceOverflow = true
    }
    return { frames, allDone, error, unresolved, truncated, traceOverflow }
}

function nextWakeupMs(frames, now, maxAgeMs) {
    let best = Infinity
    let beyond = false
    for (const f of frames) {
        if (!f.done && Number.isFinite(f.resumeAt) && f.resumeAt > now) {
            if (f.resumeAt <= maxAgeMs) best = Math.min(best, f.resumeAt)
            else beyond = true
        }
        if (f.inFlight && Number.isFinite(f.inFlight.t1) && f.inFlight.t1 > now) {
            if (f.inFlight.t1 <= maxAgeMs) best = Math.min(best, f.inFlight.t1)
            else beyond = true
        }
    }
    if (best < Infinity) return best
    return beyond ? "beyond-max-age" : null
}

function drainAll(frames) {
    for (const f of frames) f.channel?.drain?.()
}

const EMPTY_LIST = Object.freeze([])
const EMPTY_CUE = Object.freeze({
    segments: EMPTY_LIST,
    segmentsOverflow: false,
    glides: EMPTY_LIST,
    turns: EMPTY_LIST,
    heads: EMPTY_LIST,
})
const WHOLE_INTENT = Object.freeze({ whole: true })

const freezeVec3 = (v) => Object.freeze([canonicalNumber(v[0]), canonicalNumber(v[1]), canonicalNumber(v[2])])

const freezeSegment = (seg) => Object.freeze({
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

function readSeatCue(scheduler, ast, selection) {
    const idx = indexWalkCursor(ast)
    const intent = idx ? resolveSelection(idx, selection) : null
    if (!intent) return { overflow: false, read: null, cue: EMPTY_CUE }
    const observer = createSeatCueObserver(scheduler, DETACHED_SLOT, DETACHED_SOURCE, intent)
    const read = observer.read({ includeSegments: true })
    if (!read) return { overflow: false, read: null, cue: EMPTY_CUE }
    if (read.segmentsOverflow === true) return { overflow: true, read: null, cue: EMPTY_CUE }
    return { overflow: false, read, cue: freezeCueSnapshot(read) }
}

function readWholeSeatCue(scheduler) {
    const observer = createSeatCueObserver(scheduler, DETACHED_SLOT, DETACHED_SOURCE, WHOLE_INTENT)
    const read = observer.read({ includeSegments: true })
    if (!read) return { missing: true, cue: null }
    return { missing: false, cue: freezeCueSnapshot(read) }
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

function buildWholeSpecs(frames, cutMs) {
    const epochs = []
    for (const f of frames) {
        const st = f.batch ?? f.actorState
        const runs = st?.traceBuilder?.materializeRuns?.() ?? []
        for (const run of runs) {
            const ep = polylineEpoch(run, { t0Sec: 0, durationSec: RUN_SECONDS })
            if (ep) epochs.push(ep)
        }
        if (f.inFlight && cutMs > f.inFlight.t0) {
            const hi = Math.min(f.inFlight.t1, cutMs)
            const samples = bakeFlowSamples(f.inFlight, f.inFlight.t0, hi, tMs => basisAt(f, tMs))
            const ep = sampledPoseEpoch(samples)
            if (ep) epochs.push(ep)
        }
    }
    if (epochs.length > 0) {
        return epochs.map((epoch, idx) => Object.freeze({
            epoch,
            origin: idx === epochs.length - 1 ? "potential" : "trace",
            meta: Object.freeze({}),
        }))
    }
    const rootState = frames[0]?.batch ?? frames[0]?.actorState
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

export function evaluateCandidate(source, opts = {}) {
    const caps = { ...DEFAULT_CAPS, ...(opts.caps ?? {}) }
    const rawTicks = opts.caps?.maxTicks
    if (
        !Number.isInteger(caps.maxChars) || caps.maxChars < 0 ||
        !Number.isFinite(caps.maxAgeMs) || caps.maxAgeMs < 0 ||
        !Number.isInteger(caps.maxCommands) || caps.maxCommands <= 0 ||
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
    const ambients = normalizeAmbients(opts.ambients)
    if (ambients === undefined) return unavailable("invalid-ambient")

    const env = opts.env ?? null
    const pose = normalizePose(env?.pose ?? env?.transform ?? null)
    if (pose === undefined) return unavailable("invalid-pose")
    const vars = normalizeVars(env?.vars ?? env?.scope ?? null)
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
    })
    if (!basis) return unavailable("unhashable-basis")

    let ast
    try {
        ast = parseProgram(source)
    } catch (error) {
        return refused("parse-error", basis, error)
    }
    const parseErrors = collectErrors(ast)
    if (parseErrors.length > 0) {
        return refused("parse-error", basis, parseErrors[0].message)
    }

    const disallowed = hasStaticDisallowed(ast, { allowRandom, allowSideEffects })
    if (disallowed) return unavailable(disallowed, basis)

    let randomTripped = false
    let shouted = false
    const refuseRandom = () => {
        randomTripped = true
        throw new Error("nondeterministic-random")
    }

    const witnessOpt = opts.witness
    const terms = witnessOpt?.terms === true
    const definitions = terms ? new WeakMap() : null
    const trialBudget = { commands: caps.maxCommands, reductions: Math.max(256, 4 * caps.maxCommands) }
    const witnessCollector = witnessOpt === true || (witnessOpt && typeof witnessOpt === "object")
        ? createWitnessCollector({ basisDigest: basis.digest, lines: witnessOpt.lines, maxSightings: witnessOpt.maxSightings })
        : null
    const witnessOnly = opts.witnessOnly === true && witnessCollector !== null && !focus

    const scheduler = createScheduler(metaRoot(), {
        createDeps: () => {
            const mathEvaluator = terms ? new ReadingEvaluator() : new Evaluator()
            if (!allowRandom) mathEvaluator.constants.random = refuseRandom
            return { mathParser: terms ? new ReadingParser(definitions) : new Parser(), mathEvaluator }
        },
        clock: () => 0,
        channelCapacity: 256,
        onShout: allowSideEffects ? undefined : () => { shouted = true },
        execOpts: {
            breathEvery: 0,
            maxCommands: caps.maxCommands,
            commandCeiling: caps.maxCommands,
            trialBudget,
            maxRecurseDepth: caps.maxRecurseDepth,
            maxRecurses: caps.maxRecurses,
            traceGeometry: true,
            recordCues: !witnessOnly,
            traceMax: caps.traceMax,
            strokeMax: caps.strokeMax,
            ...(allowRandom ? {} : { random: refuseRandom }),
            ...(witnessCollector ? { witnessObserver: witnessCollector.observe } : {}),
        },
    })

    const childEnv = {
        scope: { ...vars },
        ...(pose ? { transform: SE3.clone(pose) } : {}),
        loopCounter: basis.loopCounter,
        birthtime: basis.birthtime,
    }

    for (const row of ambients) {
        scheduler.ambients.mount(row.name, row.descriptor)
        scheduler.ambients.update(row.name, row.state)
    }

    const frame = scheduler.hotSwapChild(DETACHED_SLOT, {
        name: DETACHED_SLOT,
        source: DETACHED_SOURCE,
        code: { ast, functions: functions ? { ...functions } : null },
        env: childEnv,
        style: { down: penDown },
    }, { fresh: true, deferStart: true })

    try {
        let cutMs = normalizedAge ?? 0
        let finalSnap = null
        for (let i = 0; i < caps.maxTicks; i++) {
            scheduler.tick(cutMs)
            if (trialBudget.commands < 0 || trialBudget.reductions < 0) return unavailable("execution-truncated", basis)
            const snap = inspectSubtree(frame)
            drainAll(snap.frames)
            if (randomTripped) return unavailable("nondeterministic-random", basis)
            if (shouted) return unavailable("side-effect-refused", basis)
            if (snap.error) return refused("runtime-error", basis, snap.error)
            if (snap.unresolved) return unavailable("unresolved-reference", basis)
            if (snap.truncated) return unavailable("execution-truncated", basis)
            if (snap.traceOverflow) return unavailable("trace-overflow", basis)

            if (!scheduler.isSettledThrough(cutMs)) continue
            if (snap.allDone) {
                finalSnap = snap
                break
            }
            if (normalizedAge !== null) {
                const hasFuture = snap.frames.some(
                    f => f.inFlight || (Number.isFinite(f.resumeAt) && f.resumeAt > cutMs),
                )
                if (!hasFuture) return unavailable("unsettled-trial", basis)
                finalSnap = snap
                break
            }
            const next = nextWakeupMs(snap.frames, cutMs, caps.maxAgeMs)
            if (next === "beyond-max-age") return unavailable("age-outside-trial", basis)
            if (next === null) return unavailable("unsettled-trial", basis)
            cutMs = next
        }
        if (!finalSnap) return unavailable("unsettled-trial", basis)
        const terminalPose = freezePose(scheduler.poseAt(frame, cutMs))
        if (!terminalPose) return unavailable("missing-pose", basis)
        const extent = finalSnap.allDone ? "finished" : "in-flight"
        const witness = witnessCollector?.seal(Object.freeze({
            kind: "detached", source, extent, ageMs: normalizedAge, terms,
            root: (frame.batch ?? frame.actorState)?.witnessRun,
            standalone: !env && !allowRandom && !allowSideEffects && !focus && !ambients.length,
        })) ?? null
        if (witnessOnly) return Object.freeze({ status: "ready", basis, extent, terminalPose, witness })
        let specs
        let cue
        if (focus) {
            const focused = readSeatCue(scheduler, ast, focus)
            if (focused.overflow) return unavailable("trace-overflow", basis)
            cue = focused.cue
            specs = buildFocusSpecsFromRead(focused.read, focus)
        } else {
            const whole = readWholeSeatCue(scheduler)
            if (whole.missing) return unavailable("missing-seat", basis)
            cue = whole.cue
            specs = buildWholeSpecs(finalSnap.frames, cutMs)
        }


        return Object.freeze({
            status: "ready",
            basis,
            extent,
            cue,
            epochs: Object.freeze(specs),
            terminalPose,
            witness,
        })
    } finally {
        scheduler.removeChild(DETACHED_SLOT)
    }
}
