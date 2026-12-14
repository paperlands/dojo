import { COMMANDS, DEFAULT_STYLE, contractOf } from "./commands.js"
import { SE3 } from "./se3.js"
import { recenterPose } from "./view.js"
import { createStroke, extend as strokeExtend, extendContour as strokeExtendContour, flush as strokeFlush, breakStroke as strokeBreak, fill as strokeFill, strokeCue } from "./stroke.js"
import { matchPattern } from "./match.js"
import { storageSpace } from "./localize.js"
import { parseMemo } from "./mafs/parse_memo.js"
import { demand, measure, conditionOf, FINITE } from "./numerics.js"
import { notice } from "./report.js"
import { isBeing } from "./frame.js"
import { LOCAL, extend, project, isLocal } from "./bindings.js"
import { evalOrBlock, readOrBlock, readsDeferred } from "./expressions.js"
import { acquireArgument, acquireArgumentSync, bindTarget, bindDisplay, readPointArgs, consumerOf, holeDomain, isTargetCall } from "./arguments.js"
import { declareExistence, declareValue, declareLaw, spawnEvent } from "./declarations.js"

import { firstMeeting, incidence, isPath } from "./geometry.js"
import { TraceBuilder } from './trace_builder.js'
import { createCueLedger } from './cue_ledger.js'
import { strokeSite, recordStrokeWalk, saveStroke, replayStroke } from './local_stroke.js'
import { screwPosition, screwRotation, shortestArcTwist } from "./flow.js"

const envNum = (name) => {
    if (typeof process === "undefined") return 0
    return Number(process.env?.[name] ?? 0) || 0
}

const DEFAULT_BREATH_EVERY = envNum("DOJO_BREATH") || 512

const DEFAULT_STROKE_MAX = envNum("DOJO_STROKE_MAX") || 512

const DEFAULT_TRACE_MAX = envNum("DOJO_TRACE_MAX") || 100_000

function chargeCommand(state) {
    if (state.commandCount >= state.maxCommands) {
        throw new Error(`Maximum command limit of ${state.maxCommands} reached`)
    }
    if (state.trialBudget && --state.trialBudget.commands < 0) throw new Error("Trial budget exhausted")
    state.commandCount++
}

function chargeReductions(state) {
    state.reductions++
    const budget = state.trialBudget
    if (budget && (--budget.reductions < 0 || budget.commands < 0)) throw new Error("Trial budget exhausted")
    if (state.maxReductions && state.reductions > state.maxReductions) {
        const error = new Error(`Maximum reductions of ${state.maxReductions} reached`)
        error.kind = 'budget'
        throw error
    }
}

function positiveCeiling(value, what = "command ceiling") {
    if (value == null) return null
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${what} must be a positive integer`)
    }
    return value
}

function adoptCommandLimit(state, requested) {
    if (!Number.isInteger(requested) || requested < 1) {
        throw new Error("limitCommand needs a positive integer")
    }
    const ceiling = state.commandCeiling
    return ceiling == null ? requested : Math.min(requested, ceiling)
}

function adoptRecurseLimit(state, requested) {
    if (!Number.isInteger(requested) || requested < 1) {
        throw new Error("limitRecurse needs a positive integer")
    }
    const ceiling = state.recurseCeiling
    return ceiling == null ? requested : Math.min(requested, ceiling)
}

function fwOccurrenceLog(limit) {
    const max = Number.isSafeInteger(limit) && limit >= 0 ? limit : 64
    const entries = []
    let dropped = 0, sealed = null
    return {
        append(site, value, endpointIndex) {
            if (entries.length < max) entries.push(Object.freeze({ seq: entries.length, site, value, endpointIndex }))
            else dropped++
        },
        seal() {
            if (sealed?.entries.length === entries.length && sealed.dropped === dropped) return sealed
            const prefix = sealed?.entries.length === entries.length ? sealed.entries : Object.freeze(entries.slice())
            return sealed = Object.freeze({ entries: prefix, dropped, truncated: dropped !== 0 })
        },
    }
}
function initialTransform(opts) {
    if (opts.lens) {
        if (opts.transform) throw new Error('lens and explicit transform are mutually exclusive')
        return recenterPose()
    }
    return opts.transform ? SE3.clone(opts.transform) : SE3.identity()
}

export function createActorState(opts = {}) {
    const commandCeiling = positiveCeiling(opts.commandCeiling)
    const recurseCeiling = positiveCeiling(opts.recurseCeiling, "recurse ceiling")
    return {

        transform: initialTransform(opts),

        style: { ...DEFAULT_STYLE, ...(opts.style || {}), ...(opts.color ? { color: opts.color } : {}), ...(opts.lens ? { down: false } : {}) },
        functions: opts.functions ? { ...opts.functions } : {},

        random: opts.random || Math.random,

        rehearsal: opts.rehearsal === true,
        commandCount: 0,
        recurseCount: 0,

        recurseCeiling,
        maxRecurseDepth: recurseCeiling == null
            ? (opts.maxRecurseDepth || 360)
            : Math.min(recurseCeiling, opts.maxRecurseDepth || recurseCeiling),
        maxRecurses: opts.maxRecurses || 888888,
        truncated: false,

        strict: opts.strict === true,

        commandCeiling,
        trialBudget: opts.trialBudget,
        maxCommands: commandCeiling ?? (opts.maxCommands || 88888888),

        reductions: 0,
        maxReductions: opts.maxReductions ?? 0,
        breathEvery: opts.breathEvery ?? DEFAULT_BREATH_EVERY,
        strokeMax: opts.strokeMax ?? DEFAULT_STROKE_MAX,

        elapsedTime: opts.elapsedTime || 0,

        birthtime: opts.birthtime || 0,

        beatLines: new Set(),
        breakLine: null,
        loopCounter: opts.loopCounter || 0,
        mailbox: opts.mailbox || null,
        motionProtocol: opts.motionProtocol === true,
        observePureGoto: opts.observePureGoto === true,

        rebase: undefined,

        traceBuilder: opts.traceGeometry === true ? new TraceBuilder(opts.traceMax ?? DEFAULT_TRACE_MAX) : null,
        fwOccurrences: opts.traceGeometry === true && opts.traceOccurrences === true ? fwOccurrenceLog(opts.occurrenceMax) : null,
        sourceAdmission: opts.sourceAdmission ?? null,
        cueLedger: opts.recordCues !== false && opts.sourceAdmission?.provenance
            ? createCueLedger(opts.sourceAdmission.provenance) : null,
        traceMax: opts.traceMax ?? DEFAULT_TRACE_MAX,

        rebased: false,
        cueRebased: false,
        callTag: opts.parentTag ?? 0,
        stmtTag: 0,
        frameName: opts.frameName ?? null,
        witnessObserver: typeof opts.witnessObserver === "function" ? opts.witnessObserver : null,
        witnessRun: opts.witnessObserver ? Object.freeze({ name: opts.frameName, launchedBy: opts.launchedBy ?? null }) : null,
        touch: null,
        loop: null,
        close: null,
    }
}

export function* execute(ast, deps, opts = {}) {

    const state = opts.actorState || createActorState(opts)

    const stroke = createStroke()

    deps.space ??= storageSpace(SE3.identity)
    state.deps = deps
    if (opts.actorState) state.loopCounter = opts.loopCounter ?? state.loopCounter

    deps.mathEvaluator.userFunctions = deps.mathParser.userspace
    deps.mathEvaluator.parser = deps.mathParser

    const ec = deps.mathEvaluator.constants

    ec['time'] = () => state.elapsedTime / 1000
    ec['birthtime'] = () => state.birthtime / 1000

    const cursor = () => state.deps.space.sample().toWorldPoint(state.transform.position)
    ec['x'] = () => cursor()[0]
    ec['y'] = () => cursor()[1]
    ec['z'] = () => cursor()[2]
    ec['count'] = () => state.loopCounter

    const site = state.reuseStroke && strokeSite(ast, state, opts)
    try {
        const reused = site && replayStroke(state, site, stroke)
        if (state.previousStroke) state.previousStroke = null
        if (!reused) {
            const walk = walkBody(ast, opts.scope || {}, state, stroke)
            yield* (site ? recordStrokeWalk(walk, state, site) : walk)
        }
    } catch (error) {
        adoptRebase(state)

        const pathEvent = strokeFlush(stroke)
        if (pathEvent) yield pathEvent
        yield headEventOf(state)
        throw error
    }

    adoptRebase(state)

    const pathEvent = strokeFlush(stroke)
    if (pathEvent) yield pathEvent
    if (state.localStroke) {
        state.cueLedger = state.localStroke.ledger
        if (state.cueLedger) state.cueBasis = state.cueSink
        state.cueStep = state.localStroke.cueStep
    } else if (site && state.reuseStroke) {
        saveStroke(state, site, pathEvent)
    }

    if (state.beatLines.size) {
        const lines = [...state.beatLines]
        yield { type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines }
        state.beatLines.clear()
    }

    yield headEventOf(state)

    return { commandCount: state.commandCount, actorState: state }
}

export function headEventOf(state, pose = state?.transform) {
    return {
        type: 'head', position: [...pose.position], rotation: pose.rotation,
        headSize: state?.style?.showTurtle, color: state?.style?.color,
    }
}

function adoptRebase(state) {
    if (state.rebase === undefined) return
    state.reuseStroke = false
    state.transform = state.rebase
    state.rebase = undefined

    state.rebased = true
    state.cueRebased = true
}

const PURE_POINT_READ = /^[A-Za-z_][A-Za-z_0-9]*\.(?:x|y|z)$/

// A meeting this close to a step's own start is no travel: the guard closes the extent in place.
const STEP_START = 1e-9

function* conditionHolds(expr, scope, state, span) {
    const asked = demand(yield* evalOrBlock(expr, scope, state.deps), { as: 'condition', expr, span })
    if (asked.notice) yield asked.notice
    return asked.verdict === 'take' && asked.value !== 0
}

function restoreLoop(frame, state) {
    state.touch = frame.prevTouch
    state.loop = frame.outerLoop
    state.loopCounter = frame.prevCount
    if (state.close?.loop === frame.loop) state.close = null
}

const EMPTY_PATH = Object.freeze([])

function turnContext(parent, line, index) {
    const mark = Object.freeze({ line, index, parent: parent?.mark ?? null })
    return {
        mark, turn: mark, callStack: parent?.callStack ?? EMPTY_PATH,
        loopPath: Object.freeze([...(parent?.loopPath ?? EMPTY_PATH), Object.freeze([line, index])]),
    }
}

function callContext(parent, line, name) {
    return {
        mark: Object.freeze({ name, line, parent: parent?.mark ?? null }), turn: null,
        callStack: Object.freeze([...(parent?.callStack ?? EMPTY_PATH), name]), loopPath: EMPTY_PATH,
    }
}
function witnessScopeOf(scope, state) {
    const locals = scope?.[LOCAL]
    const evaluator = state.deps?.mathEvaluator
    const resolve = evaluator?.resolveExternal
    if (!locals?.size || typeof resolve !== 'function') return scope
    const merged = { ...scope }
    const prevReads = evaluator.reads
    evaluator.reads = null
    try {
        for (const name of locals) {
            try {
                const value = resolve(name)
                if (value !== undefined) merged[name] = value
            } catch {
            }
        }
    } finally {
        evaluator.reads = prevReads
    }
    return merged
}

function* walkBody(body, rootScope, state, stroke) {
    const stack = [{ kind: 'block', body, i: 0, scope: rootScope, matched: false }]
    try {
        while (stack.length > 0) {
            const top = stack[stack.length - 1]
            if (top.kind === 'loop') {
                if (top.i >= top.times || state.close) {
                    stack.pop()
                    const reason = state.close?.loop === top.loop ? state.close.reason : null
                    restoreLoop(top, state)
                    if (reason) {
                        const error = new Error(`touch: ${reason}`)
                        if (!error.span && top.node.span) {
                            error.span = top.node.span
                            error.kind = 'walk'
                        }
                        throw error
                    }
                    continue
                }
                if (top.loop.ambientAt === state.elapsedTime) {
                    top.loop.ambientAt = null
                    const path = strokeFlush(stroke)
                    if (path) yield path
                    if (state.paced && state.breathEvery) yield { type: 'breath', ambientTurn: true }
                }
                const i = top.i++
                try {
                    if (i > 0 && state.deps.mathEvaluator._observedSibling) {
                        state.deps.mathEvaluator._observedSibling = false
                        yield {
                            type: 'yield',
                            position: [state.transform.position[0], state.transform.position[1], state.transform.position[2]],
                            rotation: state.transform.rotation
                        }
                    }
                    chargeReductions(state)
                    if (state.breathEvery !== 0 && state.reductions % state.breathEvery === 0) {
                        yield { type: "breath" }
                    }
                    state.loopCounter = i
                    if (state.witnessObserver) {
                        top.bodyFrame.context = turnContext(top.context, top.node.span?.line, i)
                    }
                    if (!top.rehearsal && top.node.meta?.until != null) {
                        adoptRebase(state)
                        if (yield* conditionHolds(top.node.meta.until, top.scope, state, top.node.span ?? null)) {
                            stack.pop()
                            restoreLoop(top, state)
                            continue
                        }
                    }
                    if (!top.rehearsal && top.node.meta?.while != null) {
                        adoptRebase(state)
                        if (!(yield* conditionHolds(top.node.meta.while, top.scope, state, top.node.span ?? null))) {
                            stack.pop()
                            restoreLoop(top, state)
                            continue
                        }
                    }
                    const problem = top.unbounded && !top.rehearsal && cannotRepeat(state)
                    if (problem) throw new Error(problem)
                    top.bodyFrame.i = 0
                    top.bodyFrame.matched = false
                    stack.push(top.bodyFrame)
                } catch (error) {
                    stack.pop()
                    restoreLoop(top, state)
                    if (error instanceof Error && !error.span && top.node.span) {
                        error.span = top.node.span
                        if (!error.kind) error.kind = 'walk'
                    }
                    if (error.refusal) {
                        if (error.refusal.stops) throw error
                        if (error.refusal.notice) {
                            error.refusal.notice.span ??= error.span ?? null
                            yield error.refusal.notice
                        }
                        continue
                    }
                    throw error
                }
                continue
            }

            if (state.close || top.i >= top.body.length) {
                const popped = stack.pop()
                if ('prevCallTag' in popped) state.callTag = popped.prevCallTag
                continue
            }
            const node = top.body[top.i++]
            if (state.sourceAdmission) {
                state.traceSpan = state.sourceAdmission.spanTable.get(node) ?? null
                state.stmtTag = state.traceSpan ? state.sourceAdmission.provenance.intern(state.callTag, state.traceSpan.line) : 0
            }
            const scope = top.scope
            adoptRebase(state)

            chargeReductions(state)
            if (state.breathEvery !== 0 && state.reductions % state.breathEvery === 0) {
                yield { type: "breath" }
            }

            if (node.span?.line != null && state.breakLine === node.span.line) {
                state.breakLine = null
                const arm = state.breakRequest
                yield { type: 'breakpoint', line: node.span.line, arm, ...(arm?.path ? {
                    nodeType: node.type,
                    span: state.sourceAdmission?.spanTable.get(node) ?? null,
                } : null) }
            }
            if (node.span?.line != null && !(node.type === "Call" && node.value === "wait")) {
                state.beatLines.add(node.span.line)
            }
            let witnessEntry = null
            if (state.witnessObserver && node.span?.line != null && node.type !== "Empty" && node.type !== "Error") {
                const entryWorld = state.deps.space.sample().toWorld(state.transform)
                const startP = entryWorld.position
                const startR = entryWorld.rotation
                witnessEntry = {
                    context: top.context ?? null,
                    owner: state.witnessRun,
                    line: node.span.line,
                    endLine: node.span.endLine ?? node.span.line,
                    nodeType: node.type,
                    nodeValue: node.value ?? null,
                    frameName: state.frameName,
                    callDepth: scope["__depth__"] || 0,
                    stmtTag: state.stmtTag,
                    penDown: state.style.down === true,
                    position: [startP[0], startP[1], startP[2]],
                    rotation: startR,
                }
            }
            try {
            switch (node.type) {

            case 'Loop': {
                const unbounded = node.value === '' || node.value == null
                const rehearsal = unbounded && state.rehearsal
                let times = rehearsal ? 1 : Infinity
                if (!unbounded) {
                    const asked = demand(yield* evalOrBlock(node.value, scope, state.deps),
                        { as: "count", expr: node.value, span: node.span ?? null })
                    if (asked.notice) yield asked.notice
                    if (asked.verdict !== "take") continue
                    times = asked.value
                }
                const loop = { ambientAt: null }
                const frame = {
                    kind: 'loop',
                    node,
                    scope,
                    times,
                    unbounded,
                    rehearsal,
                    loop,
                    outerLoop: state.loop,
                    prevCount: state.loopCounter,
                    prevTouch: state.touch,
                    i: 0,
                    bodyFrame: { kind: 'block', body: node.children, i: 0, scope, matched: false },
                }
                state.loop = loop
                if (state.witnessObserver) frame.context = top.context ?? null
                stack.push(frame)
                if (!rehearsal && node.meta?.touch != null) {
                    if (state.touch) throw new Error('touch: a guarded extent cannot nest inside another')
                    const reading = yield* readOrBlock(node.meta.touch, scope, state.deps, node)
                    const screen = reading.value
                    if (!isPath(screen)) {
                        throw new Error(`touch: needs a path, and '${node.meta.touch}' answered ${screen == null ? 'nothing' : 'something else'}`)
                    }

                    const mode = node.meta.touchMode === 'while' ? 'while' : 'until'
                    adoptRebase(state)
                    const touching = incidence(screen, state.deps.space.sample().toWorldPoint(state.transform.position))
                    if (mode === 'until' ? touching : !touching) {
                        stack.pop()
                        restoreLoop(frame, state)
                        break
                    }
                    state.touch = { screen, loop, mode }
                }
                break
            }

            case 'Call': {

                if (node.value === "fn" || node.value === "func") {
                    const rawArgs = node.children.map(arg => arg.value)

                    if (rawArgs.length > 2) {
                        throw new Error(`fn takes a signature and a body, but ${rawArgs.length} arguments were given`)
                    }
                    const signature = rawArgs[0]
                    let expression = rawArgs[1] || 0
                    let writtenName
                    const fnScope = project(scope)
                    const ec = state.deps.mathEvaluator.constants
                    const deferred = state.deps.mathEvaluator.deferred
                    for (const key of Object.keys(ec)) {
                        if (deferred?.has(key)) continue
                        if (key in fnScope) continue

                        if (isLocal(scope, key)) continue
                        fnScope[key] = ec[key]()
                    }
                    const parser = state.deps.mathParser
                    if (typeof parser.parseSignature === "function") {
                        const { name, params } = parser.extractSignature(parser.parseSignature(signature))
                        if (params.length === 0) {
                            const tree = parseMemo(parser, String(expression))
                            if (!readsDeferred(tree, deferred ?? new Set())) {
                                if (witnessEntry) state.deps.mathEvaluator.beginArgument?.(state.sourceAdmission?.argumentSite(node, 1)?.range, witnessEntry, 1)
                                const value = yield* evalOrBlock(String(expression), scope, state.deps)
                                if (conditionOf(value) === FINITE) {
                                    if (witnessEntry) {
                                        writtenName = name
                                        witnessEntry.scalar = value
                                        const site = state.sourceAdmission?.argumentSite(node, 0)?.range
                                        if (site && signature.trim() === name) {
                                            witnessEntry.nameRange = Object.freeze({ from: site.from, to: site.to, name })
                                        }
                                        if (parser.isConstant?.(name)) {
                                            const [prior] = parser.getUserFunction(name, 0)
                                            if (prior.type === "literal") witnessEntry.previous = prior.value
                                        }
                                    }
                                    expression = String(value)
                                }
                            }
                        }
                    }
                    parser.defineFunction(signature, expression, fnScope)
                    if (witnessEntry) {
                        state.deps.mathEvaluator.endArgument?.(witnessEntry.scalar)
                        if (writtenName) witnessEntry.writes = parser.recordDefinition?.(writtenName, witnessEntry.line)
                    }
                    break
                }

                if (node.value === "path" && !state.functions[scope["path"] || "path"]) {
                    yield* walkPlaces(node.children, scope, state, stroke)
                    break
                }

                const observeGoto = state.observePureGoto && node.value === 'goto' &&
                    !state.functions[scope.goto || 'goto']
                const observeAim = node.value === 'faceto' && !state.functions[scope.faceto || 'faceto'] &&
                    node.children.length >= 2 && node.children.length <= 3 &&
                    node.children.every(arg => PURE_POINT_READ.test(arg.value)) &&
                    typeof state.deps.mathEvaluator.beginObservation === 'function'
                if (state.motionProtocol && (observeGoto || observeAim)) {
                    if (observeGoto && (node.children.length !== 2 ||
                        !node.children.every(arg => PURE_POINT_READ.test(arg.value)))) {
                        yield { type: 'motionUnresolved', reason: 'unsupported goto arguments' }
                        break
                    }
                    let settled = false, observed = false
                    for (let retry = 0; retry < 2 && !settled; retry++) {
                        const reading = yield* readPointArgs(node.children, scope, state, node.value)
                        if (!reading) break
                        observed = true
                        settled = (yield* callCommand(node.value, reading.args, state, stroke, reading.baseRevision, witnessEntry)) !== 'stale'
                    }
                    if (observed) {
                        if (!settled) yield { type: 'motionUnresolved', reason: 'stale motion base' }
                        break
                    }
                }

                const userFn = state.functions[scope[node.value] || node.value]
                const spec = userFn ? null : contractOf(node.value)
                const holes = userFn
                    ? userFn.parameters.map(() => "measure")
                    : (spec?.holes ?? [])

                const target = !userFn && isTargetCall(spec)

                const display = spec?.display === true
                const maxArity = target ? 3 : holes.length
                if (node.children.length > maxArity) {
                    throw new Error(`${node.value} takes ${maxArity} argument${maxArity === 1 ? "" : "s"}, but ${node.children.length} were given`)
                }

                const reader = witnessEntry && state.deps.mathEvaluator.beginArgument ? state.deps.mathEvaluator : null
                const raw = []
                for (let i = 0; i < node.children.length; i++) {
                    const child = node.children[i]
                    const domain = target ? "measure" : holeDomain(holes, i)
                    if (reader) reader.beginArgument(state.sourceAdmission?.argumentSite(node, i)?.range, witnessEntry, i)
                    while (true) {
                        try {
                            raw.push(acquireArgumentSync(child, scope, state, domain, target))
                            if (reader) reader.endArgument(raw[i])
                            break
                        } catch (error) {
                            if (!error.blocked) throw error
                            yield { type: 'blocked', target: error.blockedFrame ?? null }
                        }
                    }
                }

                let args = raw
                if (!target && display) {
                    args = []
                    for (let i = 0; i < raw.length; i++) {
                        const hole = holeDomain(holes, i)
                        args.push(hole === 'word' && isBeing(raw[i])
                            ? yield* bindDisplay(raw[i], hole, true, state)
                            : raw[i])
                    }
                }

                if (witnessEntry && args.length === 1) witnessEntry.scalar = args[0]
                if (node.value === "shout" && !userFn) {
                    yield { type: 'shout', name: args[0], payload: args[1] }
                    break
                }

                if (node.value === "stop" && !userFn) {
                    if (state.loop == null) throw new Error('stop: no enclosing loop to close')
                    state.close = { loop: state.loop }
                    break
                }
                if (userFn) {
                    const currDepth = scope['__depth__'] || 0
                    if (currDepth > 1) state.recurseCount++
                    if (state.recurseCount >= state.maxRecurses) {
                        throw new Error(`Maximum recurse limit of ${state.maxRecurses} reached`)
                    }
                    if (state.recurseCeiling != null && currDepth + 1 > state.recurseCeiling) {
                        throw new Error(`Maximum recurse depth of ${state.recurseCeiling} reached`)
                    }
                    if (currDepth + 1 > state.maxRecurseDepth) { state.truncated = true; break }

                    const childScope = {}

                    userFn.parameters.forEach((param, i) => {
                        childScope[param] = i < args.length ? args[i] : 0
                    })
                    childScope['__depth__'] = currDepth + 1

                    let prevCallTag
                    if (state.sourceAdmission && state.stmtTag !== 0 && state.stmtTag !== state.callTag) {
                        prevCallTag = state.callTag
                        state.callTag = state.stmtTag
                    }
                    const nextFrame = { kind: 'block', body: userFn.body, i: 0, scope: childScope, matched: false }
                    if (prevCallTag !== undefined) nextFrame.prevCallTag = prevCallTag
                    if (witnessEntry) {
                        witnessEntry.writes = state.deps.mathEvaluator.bindParameters?.(childScope, userFn.parameters, witnessEntry.line)
                        nextFrame.context = callContext(top.context, witnessEntry.line, scope[node.value] || node.value)
                        witnessEntry.invocation = nextFrame.context.mark
                    }
                    stack.push(nextFrame)
                } else if (!target && !state.motionProtocol && !state.touch && state.style.speed === Infinity && state.style.turnSpeed === Infinity) {
                    const emitted = runDirectCommand(node.value, spec, args, state, stroke,
                        state.fwOccurrences && node.value === 'fw' ? node : null, witnessEntry)
                    if (emitted) {
                        for (let i = 0; i < emitted.length; i++) yield emitted[i]
                    }
                } else {
                    yield* callCommand(node.value, args, state, stroke, undefined, witnessEntry)
                }
                break
            }

            case 'Define': {
                const params = node.meta?.args?.map(n => n.value) || []
                state.functions[node.value] = {
                    parameters: params,
                    body: node.children
                }
                break
            }

            case 'When': {
                if (node.meta?.event) {

                    const mailbox = state.mailbox
                    if (mailbox) {
                        const pattern = node.value.slice(1, -1)
                        let matchIdx = -1
                        let captures = null
                        for (let i = 0; i < mailbox.length; i++) {
                            const result = matchPattern(pattern, mailbox[i].name)
                            if (result !== null) {
                                matchIdx = i
                                captures = result
                                break
                            }
                        }
                        if (matchIdx !== -1) {
                            const event = mailbox.splice(matchIdx, 1)[0]
                            const boundCaptures = node.meta.binding
                                ? [...Object.keys(captures), node.meta.binding] : Object.keys(captures)
                            const childScope = extend(scope, boundCaptures)
                            Object.assign(childScope, captures)
                            if (node.meta.binding) {
                                childScope[node.meta.binding] = event.payload
                            }
                            stack.push({ kind: 'block', body: node.children, i: 0, scope: childScope, matched: false })
                            if (state.witnessObserver) stack.at(-1).context = top.context
                        }
                    }
                } else {

                    if (!top.matched && (yield* conditionHolds(node.value, scope, state, node.span ?? null))) {
                        top.matched = true
                        stack.push({ kind: 'block', body: node.children, i: 0, scope, matched: false })
                        if (state.witnessObserver) stack.at(-1).context = top.context
                    }
                }
                break
            }

            case 'Ambient': {

                const selected = yield* evalOrBlock(node.value, scope, state.deps, "word")
                if (selected === false) break

                const receiver = isBeing(selected) ? selected : null
                const ambientName = receiver ? receiver.name : String(selected)
                const event = spawnEvent(state, scope, ambientName, node.children, state.functions,
                    { frame: node.meta?.frame || null, receiver, site: node.span?.line != null ? String(node.span.line) : null, parentTag: state.stmtTag })
                if (witnessEntry) event.launchedBy = witnessEntry.launch = Object.freeze({ line: witnessEntry.line })
                yield event
                if (state.loop) state.loop.ambientAt = state.elapsedTime
                break
            }

            case 'Construct': {

                yield { type: 'construct', name: String(node.value), seed: node.meta.seed ?? [0, 0, 0],
                    obligations: node.meta.obligations ?? [], owner: node.span ?? null }
                break
            }

            case 'Existence':
                yield* declareExistence(node, scope, state)
                break

            case 'Law':
                yield* declareLaw(node, scope, state)
                break

            case 'Declaration':
                yield* declareValue(node, scope, state)
                break

            case 'Empty':
                break

            case 'Error':
                if (state.strict) {
                    const strict = new Error(`construction refused: '${node.value}' did not parse`)
                    strict.kind = 'strict'
                    strict.span = node.span
                    throw strict
                }
                yield notice({
                    kind: 'parse',
                    message: `this line did not parse — expected ${node.meta?.expected ?? 'a statement'}, found ${node.meta?.found ?? `'${node.value}'`}`,
                    span: node.span ?? null,
                })
                break
            }
            if (witnessEntry) {
                const displaced = state.rebase !== undefined || state.rebased === true
                adoptRebase(state)
                const endWorld = state.deps.space.sample().toWorld(state.transform)
                const endP = endWorld.position
                if (witnessEntry.terms) Object.freeze(witnessEntry.terms)
                witnessEntry.endPosition = endP
                witnessEntry.endRotation = endWorld.rotation
                witnessEntry.displaced = displaced
                witnessEntry.color = state.style?.color ?? null
                witnessEntry.scope = witnessScopeOf(scope, state)
                state.witnessObserver(witnessEntry)
            }
            } catch (error) {
                if (stack[stack.length - 1]?.kind === 'loop' && stack[stack.length - 1].node === node) {
                    restoreLoop(stack.pop(), state)
                }

                if (error instanceof Error && !error.span && node.span) {
                    error.span = node.span

                    if (!error.kind) error.kind = 'walk'
                }

                if (error.refusal) {

                    if (error.refusal.stops) throw error
                    if (error.refusal.notice) {
                        error.refusal.notice.span ??= error.span ?? null
                        yield error.refusal.notice
                    }
                    continue
                }
                throw error
            }
        }
    } finally {
        while (stack.length > 0) {
            const frame = stack.pop()
            if (frame.kind === 'loop') restoreLoop(frame, state)
            if ('prevCallTag' in frame) state.callTag = frame.prevCallTag
        }
    }
}

export function drainNamespace(ast, deps, opts = {}) {

    const actorState = opts.actorState ?? createActorState({ maxCommands: 200_000, ...opts })
    actorState.rehearsal = true
    try {
        const gen = execute(ast, deps, { maxCommands: 200_000, ...opts, actorState })
        while (!gen.next().done) {  }
        return { functions: actorState.functions, userspace: deps.mathParser.userspace, error: null }
    } catch (error) {
        return { functions: actorState.functions, userspace: deps.mathParser.userspace, error }
    }
}

function cannotRepeat(state) {
    if (state.paced !== true) return 'loop: an unbounded walk needs a finite timeslice (withSlice)'

    const cadence = state.breathEvery
    if (!Number.isInteger(cadence) || cadence <= 0) {
        return `loop: an unbounded walk needs a usable breath cadence (breathEvery is ${cadence})`
    }
    return null
}

function* walkPlaces(places, scope, state, stroke) {
    if (!places.length) throw new Error("a path needs at least one place")
    for (let i = 0; i < places.length && !state.close; i++) {
        const place = yield* acquireArgument(places[i], scope, state, "measure", true)
        yield* callCommand(i === 0 ? "jmpto" : "goto", [place], state, stroke)
    }
}

export function recordAcceptedSegment(state, from, to, continuous) {
    const recorded = state.traceBuilder.recordSegment(from, to, continuous, state.traceSpan, state.rebased)
    state.rebased = false
    return recorded
}

function retainPlace(state, continuous, convert, fromWorld, fromLocal) {
    const basis = convert ?? state.deps.space.sample()
    const start = continuous && (state.rebased || state.traceBuilder.pointCount === 0)
    return recordAcceptedSegment(state, start ? fromWorld ?? basis.toWorldPoint(fromLocal) : null,
        basis.toWorldPoint(state.transform.position), continuous)
}

function cueLedgerIn(state, basis) {
    const ledger = state.cueLedger
    if (!ledger) return null
    if (state.cueBasis === undefined) state.cueBasis = basis
    if (basis === state.cueBasis) return ledger
    const hosted = state.hostedCueLedgers ??= new Map()
    if (!hosted.has(basis)) hosted.set(basis, createCueLedger(ledger.provenance))
    return hosted.get(basis)
}

// ink lands at sink admission while turns land where they happen: the step is the walk clock both share
export const cueWalkStep = (state) => (state.cueStep = (state.cueStep ?? 0) + 1)

export function recordCueTravel(state, from, to, draw, rot, tag = state.stmtTag, points = null,
    basis = state.cueSink, projection = state.cueTransform, ledger = null, rebasedOverride = null,
    step = cueWalkStep(state)) {
    const target = ledger ?? cueLedgerIn(state, basis)
    if (!target) return
    const rebased = rebasedOverride ?? state.cueRebased
    state.cueRebased = false
    if (projection) {
        from = SE3.apply(projection, from)
        to = SE3.apply(projection, to)
        rot = projection.rotation.multiply(rot)
        if (points) points = points.map(p => SE3.apply(projection, p))
    }
    if (points) target.recordPolyline(points, tag, rot, draw, rebased, step)
    else if (draw) target.recordStroke(from, to, tag, rot, rebased, step)
    else target.recordGlide(from, to, tag, rot, step)
}

function recordCueTurn(state, position, name, args, from, to) {
    const ledger = cueLedgerIn(state, state.cueSink)
    if (!ledger) return
    const projection = state.cueTransform
    if (projection) {
        position = SE3.apply(projection, position)
        from = projection.rotation.multiply(from)
        to = projection.rotation.multiply(to)
    }
    ledger.recordTurn(position, name, args, from, to, state.stmtTag, cueWalkStep(state))
}

const DEG_TO_RAD = Math.PI / 180

function resolveScrewStep(result, from, style) {
    if (result.travel === "screw" && result.screw) {
        const { omegaRad, vDisp, distance, angleDeg, segments } = result.screw
        const tLinear = distance > 0 && Number.isFinite(style.speed) ? (distance / style.speed) * 1000 : 0
        const tAngular = angleDeg > 0 && Number.isFinite(style.turnSpeed) ? (angleDeg / style.turnSpeed) * 1000 : 0
        const durationMs = Math.max(tLinear, tAngular)
        if (durationMs > 0) {
            return { omegaRad, vDisp, durationMs, draw: result.stroke === "extend", segments, isPureTurn: false }
        }
        return null
    }
    if (!result.travel && result.turn && Number.isFinite(style.turnSpeed)) {
        let omegaRad, angleDeg
        if (result.turn.axis) {
            angleDeg = Math.abs(result.turn.angle)
            const rad = result.turn.angle * DEG_TO_RAD
            omegaRad = [result.turn.axis.x * rad, result.turn.axis.y * rad, result.turn.axis.z * rad]
        } else if (result.turn.omegaRad) {
            omegaRad = result.turn.omegaRad
            angleDeg = result.turn.angleDeg
        } else if (result.turn.shortestArc && result.transform?.rotation) {
            ({ omegaRad, angleDeg } = shortestArcTwist(from.rotation, result.transform.rotation))
        } else {
            return null
        }
        if (angleDeg > 1e-9) {
            return {
                omegaRad,
                vDisp: [0, 0, 0],
                durationMs: (angleDeg / style.turnSpeed) * 1000,
                draw: false,
                segments: 1,
                isPureTurn: true,
            }
        }
    }
    return null
}

function retainPolyline(state, points, continuous, convert, fromWorld, fromLocal) {
    const basis = convert ?? state.deps.space.sample()
    let prev = fromWorld ?? basis.toWorldPoint(fromLocal)
    let recorded = false
    for (let i = 0; i < points.length; i++) {
        const next = basis.toWorldPoint(points[i])
        const start = i === 0 && continuous && (state.rebased || state.traceBuilder.pointCount === 0)
        if (recordAcceptedSegment(state, start ? prev : null, next, continuous)) recorded = true
        prev = next
    }
    return recorded
}

function extendStrokePoints(stroke, points, style, tag, strokeMax) {
    let flushed = null
    for (let i = 0; i < points.length; i++) {
        strokeExtend(stroke, points[i], style, tag)
        if (strokeMax !== 0 && stroke.path.points.length >= strokeMax) {
            const event = strokeFlush(stroke)
            if (event) (flushed ??= []).push(event)
        }
    }
    return flushed
}

function runDirectCommand(name, spec, args, state, stroke, observedFw, witness) {
    const cmd = spec?.fn ?? COMMANDS.get(name)
    if (!cmd) {
        throw new Error(`Function ${name} not defined`)
    }
    chargeCommand(state)
    adoptRebase(state)

    const from = state.transform
    const ctx = {
        transform: from,
        style: state.style,
        random: state.random,
        as: consumerOf(state),
    }
    const result = args.length === 0 ? cmd(ctx)
        : args.length === 1 ? cmd(ctx, args[0])
        : args.length === 2 ? cmd(ctx, args[0], args[1])
        : cmd(ctx, ...args)

    if (witness) witness.stroke = result.stroke
    const patch = result.transform
    const effects = result.effects
    if (effects) {
        for (let i = 0; i < effects.length; i++) {
            const event = effects[i]
            if (event.type === "wait") {
                measure(state.elapsedTime + event.duration, { as: consumerOf(state), expr: "elapsed time" })
            }
        }
    }

    let nextTransform = null
    if (patch) {
        nextTransform = {
            rotation: patch.rotation ?? from.rotation,
            position: patch.position ?? from.position,
        }
        state.transform = nextTransform
    }
    stroke.lastPos = [from.position[0], from.position[1], from.position[2]]

    if (result.travel) {
        const continuous = result.stroke === 'extend'
        if (state.traceBuilder) {
            const recorded = result.points
                ? retainPolyline(state, result.points, continuous, null, undefined, from.position)
                : retainPlace(state, continuous, null, undefined, from.position)
            if (observedFw && recorded && continuous && args.length === 1 && Number.isFinite(args[0]) && args[0] !== 0) {
                const site = state.sourceAdmission?.argumentSite(observedFw, 0)
                if (site) state.fwOccurrences.append(site, args[0], state.traceBuilder.pointCount - 1)
            }
        }
        if (state.cueLedger) {
            const endPos = nextTransform ? nextTransform.position : (result.point ?? state.transform.position)
            const poly = result.points ? [[...from.position], ...result.points] : null
            if (continuous) {
                strokeCue(stroke, { from: [...from.position], to: [...endPos], draw: true,
                    rot: state.transform.rotation, tag: state.stmtTag, points: poly, rebased: state.cueRebased,
                    step: cueWalkStep(state) })
                state.cueRebased = false
            } else {
                recordCueTravel(state, from.position, endPos, false, state.transform.rotation, state.stmtTag, poly)
            }
        }
    } else if (!result.travel && nextTransform && state.cueLedger) {
        recordCueTurn(state, from.position, name, args, from.rotation, nextTransform.rotation)
    }
    if (result.style) {
        state.style = { ...state.style, ...result.style }
    }
    if (result.limits) {
        if (result.limits.maxRecurseDepth !== undefined) {
            state.maxRecurseDepth = adoptRecurseLimit(state, result.limits.maxRecurseDepth)
        }
        if (result.limits.maxCommands !== undefined) {
            state.maxCommands = adoptCommandLimit(state, result.limits.maxCommands)
        }
    }

    let out = null
    if (result.stroke) {
        if (result.stroke === "extend") {
            if (result.points) {
                const flushed = extendStrokePoints(stroke, result.points, state.style, state.stmtTag, state.strokeMax)
                if (flushed) (out ??= []).push(...flushed)
            } else {
                strokeExtend(stroke, nextTransform ? nextTransform.position : result.point, state.style, state.stmtTag)
                if (state.strokeMax !== 0 && stroke.path.points.length >= state.strokeMax) {
                    const event = strokeFlush(stroke)
                    if (event) (out ??= []).push(event)
                }
            }
        } else if (result.stroke === "fill") {
            const event = strokeFill(stroke)
            if (event) (out ??= []).push(event)
        } else {
            const event = strokeBreak(stroke)
            if (event) (out ??= []).push(event)
        }
    }
    if (effects) {
        for (let i = 0; i < effects.length; i++) {
            const event = effects[i]
            if (event.type === "wait") {
                if (state.beatLines.size) {
                    const lines = [...state.beatLines]
                    ;(out ??= []).push({ type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines })
                    state.beatLines.clear()
                }
                state.elapsedTime += event.duration
            }
            ;(out ??= []).push(event)
        }
    }
    return out
}

const stepDistance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

function alongHeading(from, to, rotation) {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
    const length = Math.hypot(d[0], d[1], d[2])
    if (!(length > 0)) return false
    const h = rotation.rotateVec(1, 0, 0)
    return Math.abs((d[0] * h[0] + d[1] * h[1] + d[2] * h[2]) / length) >= 1 - 1e-6
}

function* runPacedMotion(state, stroke, arm) {
    const { name, guard, hit, draw } = arm
    const flushed = arm.flush ? strokeFlush(stroke) : strokeBreak(stroke)
    if (flushed) yield flushed
    if (state.beatLines.size) {
        const lines = [...state.beatLines]
        yield { type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines }
        state.beatLines.clear()
    }
    let cursor = arm.start()
    while (arm.more(cursor)) {
        const prepared = arm.prepare(cursor, state)
        const durationMs = prepared.durationMs
        measure(state.elapsedTime + durationMs, { as: consumerOf(state), expr: "elapsed time" })
        const outcome = yield {
            type: "flow",
            ...prepared.flow,
            duration: durationMs,
            draw,
            color: state.style.color,
            thickness: state.style.thickness,
            headSize: state.style.showTurtle,
            tag: state.stmtTag,
        }
        adoptRebase(state)
        const actualMs = outcome?.durationMs ?? durationMs
        const landed = arm.land(cursor, outcome, actualMs)
        const covered = stepDistance(cursor.from, landed.position)
        const held = state.transform.position
        const displaced = covered > 1e-9 &&
            stepDistance(held, landed.position) > 1e-9 && stepDistance(held, cursor.from) > 1e-9
        if (!displaced) state.transform = { rotation: landed.rotation, position: landed.position }
        state.elapsedTime += actualMs
        stroke.lastPos = [...state.transform.position]
        arm.ink(state, stroke, cursor, landed, { actualMs, covered, displaced, outcome })
        const remainder = outcome?.remainder ?? null
        if (!remainder) break
        cursor = arm.retarget(cursor, landed, remainder, { actualMs, displaced, state })
        if (!arm.more(cursor)) break
        if (state.motionProtocol) {
            const request = arm.request(cursor)
            const admission = yield {
                type: "motion",
                command: name,
                from: state.transform,
                requested: request.requested,
                baseRevision: undefined,
                guarded: guard != null,
                paced: true,
                ...(request.extras ?? {}),
            }
            if (admission.kind === "stale" || admission.kind === "refuse") {
                if (admission.kind === "refuse" && admission.ink !== "continue" && draw) {
                    const broken = strokeBreak(stroke)
                    if (broken) yield broken
                }
                break
            }
            if (admission.componentMoved) {
                state.transform = SE3.clone(admission.pose)
                stroke.lastPos = [...state.transform.position]
                if (draw) strokeExtendContour(stroke, cursor.from, state.transform.position, state.style, state.stmtTag)
                if (state.traceBuilder) retainPlace(state, draw, null, null, cursor.from)
                if (state.cueLedger) recordCueTravel(state, cursor.from, state.transform.position, draw, state.transform.rotation)
                break
            }
            cursor = arm.accept(cursor, admission)
        }
    }
    arm.finish?.(state)
    if (hit) state.close = { loop: guard.loop }
}

function screwPacedArm({ step, from, fromWorld, convert, coupledFlow, name, args, guard, hit }) {
    const { draw, isPureTurn } = step
    const durSec0 = step.durationMs / 1000
    const mid = (c, actualSec, steps, k) => screwPosition(c.from, c.r0, c.omegaBody, c.vBody, actualSec * (k / steps))
    return {
        name, guard, hit, draw,
        flush: isPureTurn || draw,
        start: () => ({
            from: [from.position[0], from.position[1], from.position[2]],
            r0: from.rotation,
            omegaBody: [step.omegaRad[0] / durSec0, step.omegaRad[1] / durSec0, step.omegaRad[2] / durSec0],
            vBody: [step.vDisp[0] / durSec0, step.vDisp[1] / durSec0, step.vDisp[2] / durSec0],
            segs: step.segments,
            durMs: step.durationMs,
            coupled: coupledFlow,
            fromWorld,
        }),
        more: c => c.durMs > 1e-9,
        prepare: (c, state) => ({
            durationMs: c.durMs,
            flow: {
                kind: "screw",
                from: c.from,
                r0: c.r0,
                rotation: c.r0,
                omegaBody: c.omegaBody,
                vBody: c.vBody,
                segments: c.segs,
                trace: !isPureTurn && state.traceBuilder ? { continuous: draw, fromWorld: c.fromWorld ?? null, fromLocal: c.from } : null,
                coupledFlow: c.coupled,
            },
        }),
        land: (c, outcome, actualMs) => {
            const actualSec = actualMs / 1000
            return {
                position: outcome?.position ? [...outcome.position] : screwPosition(c.from, c.r0, c.omegaBody, c.vBody, actualSec),
                rotation: screwRotation(c.r0, c.omegaBody, actualSec),
            }
        },
        ink: (state, stroke, c, landed, { actualMs, displaced, outcome }) => {
            const walked = !isPureTurn && actualMs > 0 && !displaced
            const contour = draw && actualMs > 0
            const trace = walked && state.traceBuilder && !outcome?.traceRecorded
            const cue = walked && state.cueLedger && !outcome?.cueRecorded
            if (!contour && !trace && !cue) return
            const actualSec = actualMs / 1000
            const steps = Math.max(2, Math.ceil(c.segs * (actualMs / c.durMs)))
            const mids = []
            for (let k = 1; k < steps; k++) mids.push(mid(c, actualSec, steps, k))
            if (contour) {
                let prevPt = c.from
                for (let i = 0; i < mids.length; i++) {
                    strokeExtendContour(stroke, prevPt, mids[i], state.style, state.stmtTag)
                    prevPt = mids[i]
                }
                strokeExtendContour(stroke, prevPt, landed.position, state.style, state.stmtTag)
            }
            if (trace) retainPolyline(state, [...mids, landed.position], draw, convert, c.fromWorld, c.from)
            if (cue) recordCueTravel(state, c.from, landed.position, draw, landed.rotation, state.stmtTag, [c.from, ...mids, landed.position])
        },
        retarget: (c, landed, remainder, { actualMs, state }) => ({
            from: [...state.transform.position],
            r0: state.transform.rotation,
            omegaBody: remainder.omegaBody ?? c.omegaBody,
            vBody: remainder.vBody ?? c.vBody,
            durMs: remainder.durationMs ?? Math.max(0, c.durMs - actualMs),
            segs: remainder.segments ?? c.segs,
            coupled: null,
            fromWorld: null,
        }),
        request: c => {
            const remSec = c.durMs / 1000
            const remOmegaRad = [c.omegaBody[0] * remSec, c.omegaBody[1] * remSec, c.omegaBody[2] * remSec]
            const remVDisp = [c.vBody[0] * remSec, c.vBody[1] * remSec, c.vBody[2] * remSec]
            return {
                requested: {
                    rotation: screwRotation(c.r0, remOmegaRad, 1),
                    position: screwPosition(c.from, c.r0, remOmegaRad, remVDisp, 1),
                },
                extras: { screw: isPureTurn ? null : { omegaRad: remOmegaRad, vDisp: remVDisp } },
            }
        },
        accept: (c, admission) => ({ ...c, coupled: admission.coupledFlow ?? null }),
        finish: state => { if (isPureTurn && state.cueLedger) recordCueTurn(state, from.position, name, args, from.rotation, state.transform.rotation) },
    }
}

function linearPacedArm({ from, to, convert, fromWorld, coupledFlow, name, guard, hit, draw }) {
    return {
        name, guard, hit, draw,
        flush: draw,
        start: () => ({
            from: [from.position[0], from.position[1], from.position[2]],
            to: [to.position[0], to.position[1], to.position[2]],
            rot: to.rotation,
            dist: stepDistance(from.position, to.position),
            coupled: coupledFlow,
            fromWorld,
        }),
        more: c => c.dist > 1e-9,
        prepare: (c, state) => ({
            durationMs: (c.dist / state.style.speed) * 1000,
            flow: {
                from: c.from,
                to: c.to,
                rotation: c.rot,
                trace: state.traceBuilder ? { continuous: draw, fromWorld: c.fromWorld ?? null, fromLocal: c.from } : null,
                coupledFlow: c.coupled,
            },
        }),
        land: (c, outcome) => ({ position: outcome?.position ? [...outcome.position] : c.to, rotation: c.rot }),
        ink: (state, stroke, c, landed, { covered, displaced, outcome }) => {
            if (draw && covered > 0) strokeExtendContour(stroke, c.from, landed.position, state.style, state.stmtTag)
            if (covered > 0 && !displaced) {
                if (state.traceBuilder && !outcome?.traceRecorded) retainPlace(state, draw, convert, c.fromWorld, c.from)
                if (state.cueLedger && !outcome?.cueRecorded) recordCueTravel(state, c.from, landed.position, draw, c.rot)
            }
        },
        retarget: (c, landed, remainder, { displaced, state }) => {
            const nextFrom = [...state.transform.position]
            const remaining = stepDistance(landed.position, c.to)
            let nextTo = [...remainder.to]
            if (displaced && alongHeading(c.from, c.to, state.transform.rotation)) {
                const h = state.transform.rotation.rotateVec(1, 0, 0)
                nextTo = [nextFrom[0] + h[0] * remaining, nextFrom[1] + h[1] * remaining, nextFrom[2] + h[2] * remaining]
            }
            return {
                from: nextFrom,
                to: nextTo,
                rot: remainder.rotation ?? state.transform.rotation,
                dist: stepDistance(nextFrom, nextTo),
                coupled: null,
                fromWorld: null,
            }
        },
        request: c => ({ requested: { rotation: c.rot, position: c.to } }),
        accept: (c, admission) => ({
            ...c,
            coupled: admission.coupledFlow ?? null,
            to: [...admission.pose.position],
            rot: admission.pose.rotation,
            dist: stepDistance(c.from, admission.pose.position),
        }),
    }
}

function* callCommand(name, args, state, stroke, baseRevision, witness) {
    const cmd = COMMANDS.get(name)
    if (!cmd) {
        throw new Error(`Function ${name} not defined`)
    }

    chargeCommand(state)

    const spec = contractOf(name)
    const target = isTargetCall(spec)
    let convert, world
    const sampleCursor = () => {
        adoptRebase(state)
        convert = state.deps.space.sample()
        world = convert.toWorld(state.transform)
        return world.position[2]
    }
    if (target) {
        if (state.reuseStroke && args.length === 1 && (typeof args[0] === 'string' || isBeing(args[0]))) state.reuseStroke = false

        args = [yield* bindTarget(args, state, sampleCursor)]
        if (!convert) sampleCursor()
    } else adoptRebase(state)
    const ctx = {
        transform: convert ? world : state.transform,
        style: state.style,
        random: state.random,
        as: consumerOf(state)
    }

    const from = state.transform
    const result = cmd(ctx, ...args)
    const patch = result.transform
    const guard = state.touch
    const basis = convert ?? (guard && result.travel === "segment" ? state.deps.space.sample() : null)
    const fromWorld = world?.position ?? basis?.toWorldPoint(from.position)
    let hit = false
    let position = patch?.position
    if (guard && (result.travel || (position && position !== ctx.transform.position))) {
        if (result.travel !== "segment") throw new Error(`touch: ${name} is not a represented straight step`)

        if (guard.mode === 'while') {
            const toWorld = convert ? position : basis.toWorldPoint(position)
            if (!incidence(guard.screen, toWorld)) {
                const exit = firstMeeting(guard.screen, toWorld, fromWorld)
                if (exit.kind === 'unresolved') throw new Error(`touch: ${exit.reason}`)
                if (exit.kind === 'point' && exit.t >= 1 - STEP_START) {
                    state.close = { loop: guard.loop }
                    state.commandCount--
                    return 'touch'
                }
                hit = true
                position = exit.kind === 'point'
                    ? (convert ? exit.at : basis.toLocalPoint(exit.at))
                    : (convert ? fromWorld : from.position)
            }
        } else if (incidence(guard.screen, fromWorld)) {
            state.close = { loop: guard.loop }
            state.commandCount--
            return 'touch'
        } else {
            const meeting = firstMeeting(guard.screen, fromWorld, convert ? position : basis.toWorldPoint(position))
            if (meeting.kind === 'unresolved') throw new Error(`touch: ${meeting.reason}`)
            if (meeting.kind === 'point') {
                hit = true
                position = convert ? meeting.at : basis.toLocalPoint(meeting.at)
            }
        }
    }
    if (patch) {

        result.transform = {
            rotation: patch.rotation ? (convert?.toLocalRotation(patch.rotation) ?? patch.rotation) : from.rotation,
            position: position ? (convert?.toLocalPoint(position) ?? position) : from.position,
        }
        if (result.stroke === "extend") result.point = result.transform.position
    }
    let moved = Boolean(result.travel)
    stroke.lastPos = [...from.position]

    if (result.effects) {
        for (const event of result.effects) {
            if (event.type === "wait") {
                measure(state.elapsedTime + event.duration, { as: consumerOf(state), expr: "elapsed time" })
            }
        }
    }

    const wantsPaced = result.travel === "segment" && Number.isFinite(state.style.speed)
    let screwStep = resolveScrewStep(result, from, state.style)
    const requestedPos = result.transform?.position
    let atomicCouple = false
    let coupledFlow = null

    if (result.transform && state.motionProtocol) {
        const admission = yield {
            type: "motion",
            command: name,
            from: state.transform,
            requested: result.transform,
            baseRevision,
            guarded: guard != null,
            paced: (wantsPaced && stepDistance(from.position, result.transform.position) > 0) || Boolean(screwStep),
            screw: screwStep && !screwStep.isPureTurn ? { omegaRad: screwStep.omegaRad, vDisp: screwStep.vDisp } : null,
        }

        if (admission.kind === 'stale') {
            state.commandCount--
            if (guard) {
                state.close = { loop: guard.loop, reason: 'the screen step went stale' }
                return 'touch'
            }
            return 'stale'
        }
        if (admission.kind === "refuse") {
            if (guard) state.close = { loop: guard.loop, reason: 'the screen step was refused' }
            moved = false
            screwStep = null
            result.points = undefined
            result.transform = state.transform

            if (admission.ink === "continue" && result.stroke === "extend") {
                result.point = [...state.transform.position]
            } else if (result.stroke) {
                result.stroke = "break"
            }
        } else {
            if (admission.componentMoved) atomicCouple = true
            if (admission.coupledFlow) coupledFlow = admission.coupledFlow
            const admittedPose = SE3.clone(admission.pose)
            if (screwStep && !screwStep.isPureTurn && requestedPos && stepDistance(admittedPose.position, requestedPos) > 1e-9) {
                screwStep = null
                result.points = undefined
            }
            if (!screwStep || !screwStep.isPureTurn) result.transform = admittedPose
            if (result.stroke === "extend") result.point = [...result.transform.position]
        }
    }

    if (witness) witness.stroke = result.stroke
    if (screwStep && !atomicCouple && result.transform) {
        yield* runPacedMotion(state, stroke, screwPacedArm({
            step: screwStep, from, fromWorld, convert: basis, coupledFlow, name, args, guard, hit,
        }))
        return
    }

    const flowDist = moved && wantsPaced && !atomicCouple && result.transform
        ? stepDistance(from.position, result.transform.position) : 0
    if (flowDist > 0) {
        yield* runPacedMotion(state, stroke, linearPacedArm({
            from, to: result.transform, convert: basis, fromWorld, coupledFlow, name, guard, hit,
            draw: result.stroke === "extend",
        }))
        return
    }

    if (result.transform) {
        state.transform = result.transform
    }

    if (moved && hit) state.close = { loop: guard.loop }
    if (moved) {
        if (state.traceBuilder) {
            if (result.points) retainPolyline(state, result.points, result.stroke === "extend", basis, fromWorld, from.position)
            else retainPlace(state, result.stroke === "extend", basis, fromWorld, from.position)
        }
        if (state.cueLedger) {
            const endPos = result.transform ? result.transform.position : (result.point ?? state.transform.position)
            const drawing = result.stroke === "extend"
            const poly = result.points ? [[...from.position], ...result.points] : null
            if (drawing) {
                strokeCue(stroke, { from: [...from.position], to: [...endPos], draw: true,
                    rot: state.transform.rotation, tag: state.stmtTag, points: poly, rebased: state.cueRebased,
                    step: cueWalkStep(state) })
                state.cueRebased = false
            } else {
                recordCueTravel(state, from.position, endPos, false, state.transform.rotation, state.stmtTag, poly)
            }
        }
    } else if (!moved && result.transform && state.cueLedger) {
        recordCueTurn(state, from.position, name, args, from.rotation, result.transform.rotation)
    }

    if (result.style) {
        state.style = { ...state.style, ...result.style }
    }

    if (result.limits) {
        if (result.limits.maxRecurseDepth !== undefined) {
            state.maxRecurseDepth = adoptRecurseLimit(state, result.limits.maxRecurseDepth)
        }
        if (result.limits.maxCommands !== undefined) {
            state.maxCommands = adoptCommandLimit(state, result.limits.maxCommands)
        }
    }

    if (result.stroke) {
        if (result.stroke === "extend") {
            if (result.points) {
                const flushed = extendStrokePoints(stroke, result.points, state.style, state.stmtTag, state.strokeMax)
                if (flushed) {
                    for (let i = 0; i < flushed.length; i++) yield flushed[i]
                }
            } else {
                strokeExtend(stroke, result.point, state.style, state.stmtTag)

                if (state.strokeMax !== 0 && stroke.path.points.length >= state.strokeMax) {
                    const event = strokeFlush(stroke)
                    if (event) yield event
                }
            }
        } else if (result.stroke === "fill") {
            const event = strokeFill(stroke)
            if (event) yield event
        } else {

            const event = strokeBreak(stroke)
            if (event) yield event
        }
    }

    if (result.effects) {
        for (const event of result.effects) {
            if (event.type === "wait") {

                if (state.beatLines.size) {
                    const lines = [...state.beatLines]
                    yield { type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines }
                    state.beatLines.clear()
                }
                state.elapsedTime += event.duration
            }
            yield event
        }
    }
}

export function drainEvents(ast, deps, opts = {}) {
    const events = []
    for (const event of execute(ast, deps, opts)) {
        events.push(event)
    }
    return events
}
