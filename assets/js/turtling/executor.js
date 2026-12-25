import { COMMANDS, contractOf, screwTravel } from "./commands.js"
import { instruments, instant } from "./instruments.js"
import { identicalPose, SE3 } from "./se3.js"
import { recenterPose } from "./view.js"
import { createStroke, drawPassage, extendContour, flush as strokeFlush, lift, fill } from "./stroke.js"
import { meets } from "./ink.js"
import { matchPattern } from "./match.js"
import { storageSpace } from "./localize.js"
import { parseMemo } from "./mafs/parse_memo.js"
import { demand, measure, finiteScalar } from "./numerics.js"
import { notice } from "./report.js"
import { isBeing } from "./frame.js"
import { Drawing, LOCAL, bindParameter, bindUse, extend, project, isLocal } from "./bindings.js"
import { evalOrBlock, readOrBlock, readsDeferred, readExpr } from "./expressions.js"
import { acquireArgument, acquireArgumentSync, bindTarget, bindDisplay, readPointArgs, consumerOf, holeDomain, isTargetCall } from "./arguments.js"
import { declareExistence, declareValue, declareLaw, declareTrace, spawnEvent } from "./declarations.js"
import { makeUse, componentUse, useFrames } from "./laws/use.js"

import { firstMeeting, incidence, isPath, visits } from "./geometry.js"
import { finiteVisits } from "./traversal.js"
import { TraceBuilder, retainTravel } from './trace_builder.js'
import { recordTravel } from './standing_trace.js'
import { createCueLedger, inkCue, recordCueTravel, recordCueTurn, recordFlightCue } from './cue_ledger.js'
import { strokeSite, recordStrokeWalk, saveStroke, replayStroke } from './local_stroke.js'
import { axialInterval, flowPoseAt, flowPassage, linearContinuation, paceMotion, screwPosition, turnRotation, screwVertices } from "./flow.js"
import { isBrokenOpen, isStrayEnd } from "./parse.js"

const envNum = (name) => {
    if (typeof process === "undefined") return 0
    return Number(process.env?.[name] ?? 0) || 0
}

const DEFAULT_BREATH_EVERY = envNum("DOJO_BREATH") || 512

const DEFAULT_STROKE_MAX = envNum("DOJO_STROKE_MAX") || 512

const DEFAULT_TRACE_MAX = envNum("DOJO_TRACE_MAX") || 100_000

function chargeCommand(state) {
    if (state.trialBudget && --state.trialBudget.commands < 0) throw new Error("Trial budget exhausted")
    if (state.commandCount >= state.maxCommands) {
        throw new Error(`Maximum command limit of ${state.maxCommands} reached`)
    }
    state.commandCount++
}

function atBreath(state) {
    return state.breathEvery !== 0 && state.reductions % state.breathEvery === 0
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
    return atBreath(state) || (budget?.pollEvery && state.reductions % budget.pollEvery === 0)
}

function positiveCeiling(value, what = "command ceiling") {
    if (value == null) return null
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${what} must be a positive integer`)
    }
    return value
}

function boundedLimit(requested, ceiling, command) {
    if (!Number.isInteger(requested) || requested < 1) {
        throw new Error(`${command} needs a positive integer`)
    }
    return ceiling == null ? requested : Math.min(requested, ceiling)
}

function adoptLimits(state, { maxRecurseDepth, maxCommands }) {
    const next = { ...state.authoredLimits }
    if (maxRecurseDepth !== undefined) {
        next.maxRecurseDepth = boundedLimit(maxRecurseDepth, state.recurseCeiling, "limitRecurse")
    }
    if (maxCommands !== undefined) {
        next.maxCommands = boundedLimit(maxCommands, state.commandCeiling, "limitCommand")
    }
    state.authoredLimits = Object.freeze(next)
    Object.assign(state, next)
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

export function createActorState(opts = {}, inheritedLimits = null) {
    const commandCeiling = positiveCeiling(opts.commandCeiling)
    const recurseCeiling = positiveCeiling(opts.recurseCeiling, "recurse ceiling")
    const state = {
        authoredLimits: null,

        transform: initialTransform(opts),
        lens: !!opts.lens,

        ...instruments(opts),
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
        flushOnBreath: opts.flushOnBreath === true,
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
        cueBreak: null,
        callTag: opts.parentTag ?? 0,
        stmtTag: 0,
        frameName: opts.frameName ?? null,
        witnessObserver: typeof opts.witnessObserver === "function" ? opts.witnessObserver : null,
        witnessReturn: opts.witnessReturn ?? null,
        readingsOnly: opts.readingsOnly === true,
        observeEmpty: opts.observeEmpty === true,
        witnessRun: opts.witnessObserver ? Object.freeze({ name: opts.frameName, launchedBy: opts.launchedBy ?? null }) : null,
        touch: null,
        loop: null,
        close: null,
    }
    if (inheritedLimits) adoptLimits(state, inheritedLimits)
    return state
}

export function* execute(ast, deps, opts = {}) {

    const state = opts.actorState || createActorState(opts)

    const stroke = createStroke(state.strokeMax)

    deps.space ??= storageSpace(SE3.identity)
    state.deps = deps
    deps.mathEvaluator.traceMax = state.traceMax
    if (opts.actorState) state.loopCounter = opts.loopCounter ?? state.loopCounter

    deps.mathEvaluator.userFunctions = deps.mathParser.userspace
    deps.mathEvaluator.parser = deps.mathParser
    deps.mathParser.hasValue = name => deps.mathEvaluator.owns?.(name)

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

export const timedRunOf = state => state ? (state.timedRun ??= Symbol()) : null

export function headEventOf(state, pose = state?.transform) {
    return {
        type: 'head', position: [...pose.position], rotation: pose.rotation,
        headSize: state?.headSize, color: state?.pen?.color,
    }
}

function adoptRebase(state) {
    if (state.rebase === undefined) return
    state.reuseStroke = false
    state.transform = state.rebase
    state.rebase = undefined

    state.rebased = true
    state.cueBreak = 'rebase'
    state.timedRun = null
}

const PURE_POINT_READ = /^[A-Za-z_][A-Za-z_0-9]*\.(?:x|y|z)$/

// A meeting this close to a step's own start is no travel: the guard closes the extent in place.
const STEP_START = 1e-9

export function mayAffectBindings(nodes, scope, state, seen = new Set()) {
    if (!Array.isArray(nodes)) return false
    for (const node of nodes) {
        if (!node) continue
        if (node.type === 'Declaration' || node.type === 'Law' || node.type === 'Define' ||
            node.type === 'Existence' || node.type === 'Construct' || node.type === 'Ambient') return true
        if (node.type === 'Call') {
            if (node.value === 'fn' || node.value === 'func' || node.value === 'stop') return true
            const bound = scope?.[node.value]
            const userFn = bound instanceof Drawing ? bound : state?.functions?.[bound || node.value]
            if (userFn) {
                if (seen.has(userFn)) continue
                seen.add(userFn)
                if (mayAffectBindings(userFn.body, scope, state, seen)) return true
                continue
            }
            if (!contractOf(node.value)) return true
        }
        if (node.children?.length && mayAffectBindings(node.children, scope, state, seen)) return true
    }
    return false
}

function decisionGuard(deps, use, value, { as = 'condition', expr = null, span = null } = {}) {
    const initial = demand(value, { as, expr, span })
    const same = next => as === 'count'
        ? next.value === initial.value
        : (next.value !== 0) === (initial.value !== 0)
    const guard = {
        frames: useFrames(use),
        stableAt(poseOf) {
            if (!use.current() || use.unprojectable || initial.verdict !== 'take') return false
            const result = use.evaluate(poseOf)
            if (!result.ok) return false
            const next = demand(result.value, { as, expr, span })
            return next.verdict === 'take' && same(next)
        },
    }
    return deps.bindDecision?.(guard) ?? guard
}

function guardLoop(expr, reading, state, decision = null) {
    const use = makeUse(expr, reading, state.deps)
    if (!(use.live || use.unprojectable)) return
    if (decision) state.deps.guardConstruction?.(decisionGuard(state.deps, use, reading.value, decision))
    else state.deps.guardConstruction?.({ frames: useFrames(use) })
}

function* conditionHolds(expr, scope, state, span, node = null, onLive = null, entry = null) {
    const reader = entry && state.deps.mathEvaluator.beginArgument ? state.deps.mathEvaluator : null
    if (reader) reader.beginArgument(state.sourceAdmission?.argumentSite(node, 0)?.range, entry, 0)
    let value
    if (onLive && state.deps.inFigure) {
        const reading = yield* readOrBlock(expr, scope, state.deps, node)
        const use = makeUse(expr, reading, state.deps)
        if (use.live || use.unprojectable) onLive(decisionGuard(state.deps, use, reading.value))
        value = reading.value
    } else {
        value = yield* evalOrBlock(expr, scope, state.deps)
    }
    const asked = demand(value, { as: 'condition', expr, span })
    if (reader) {
        reader.endArgument(value)
        if (asked.verdict === 'take') entry.condition = asked.value !== 0
    }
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

function turnContext(parent, line, index, readingsOnly) {
    const mark = Object.freeze({ line, index, parent: parent?.mark ?? null })
    if (readingsOnly) return { mark, turn: mark }
    return {
        mark, turn: mark, callStack: parent?.callStack ?? EMPTY_PATH,
        loopPath: Object.freeze([...(parent?.loopPath ?? EMPTY_PATH), Object.freeze([line, index])]),
    }
}

function callContext(parent, line, name, readingsOnly) {
    const mark = Object.freeze({ name, line, parent: parent?.mark ?? null })
    if (readingsOnly) return { mark, turn: null }
    return {
        mark, turn: null,
        callStack: Object.freeze([...(parent?.callStack ?? EMPTY_PATH), name]), loopPath: EMPTY_PATH,
    }
}
function definitionScope(scope, evaluator) {
    const captured = project(scope)
    for (const key of Object.keys(evaluator.constants)) {
        if (evaluator.deferred?.has(key) || key in captured || isLocal(scope, key)) continue
        captured[key] = evaluator.constants[key]()
    }
    return captured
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

function finishSighting(entry, state, scope, displaced) {
    const endWorld = state.deps.space.sample().toWorld(state.transform)
    entry.endPosition = endWorld.position
    entry.endRotation = endWorld.rotation
    entry.displaced = displaced
    entry.color = state.pen.color
    if (entry.draw) entry.thickness = state.pen.thickness
    if (entry.draw != null) entry.durationMs = state.elapsedTime - entry.departureMs
    entry.scope = witnessScopeOf(scope, state)
    const trace = state.traceBuilder
    if (entry.firstPoint === 0 && entry.draw) entry.firstPoint++
    if (trace && trace.pointCount > entry.firstPoint + 1 && !displaced) {
        entry.afterPoint = trace.pointCount
        entry.readTrace = state.readWitnessTrace ??= trace.seal.bind(trace)
    }
}

function* breathe(state, stroke) {
    if (state.flushOnBreath && atBreath(state)) {
        const path = strokeFlush(stroke)
        if (path) yield path
    }
    yield { type: "breath" }
}

function* walkBody(body, rootScope, state, stroke) {
    const stack = [{ kind: 'block', body, i: 0, scope: rootScope, matched: false }]
    try {
        while (stack.length > 0) {
            const top = stack[stack.length - 1]
            if (top.kind === 'loop') {
                const visit = !state.close && top.visits?.next()
                if (top.i >= top.times || state.close || visit?.done) {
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
                    if (chargeReductions(state)) yield* breathe(state, stroke)
                    state.loopCounter = i
                    if (state.witnessObserver) {
                        top.bodyFrame.context = turnContext(top.context, top.node.span?.line, i, state.readingsOnly)
                    }
                    if (!top.rehearsal && top.node.meta?.until != null) {
                        adoptRebase(state)
                        const onLive = top.liveAffects ? state.deps.guardConstruction : null
                        if (yield* conditionHolds(top.node.meta.until, top.scope, state, top.node.span ?? null, top.node, onLive)) {
                            stack.pop()
                            restoreLoop(top, state)
                            continue
                        }
                    }
                    if (!top.rehearsal && top.node.meta?.while != null) {
                        adoptRebase(state)
                        const onLive = top.liveAffects ? state.deps.guardConstruction : null
                        if (!(yield* conditionHolds(top.node.meta.while, top.scope, state, top.node.span ?? null, top.node, onLive))) {
                            stack.pop()
                            restoreLoop(top, state)
                            continue
                        }
                    }
                    const problem = top.unbounded && !top.rehearsal && cannotRepeat(state)
                    if (problem) throw new Error(problem)
                    if (visit) {
                        const name = top.node.meta.visit
                        const child = extend(top.scope, [name])
                        if (state.witnessObserver) state.deps.mathEvaluator.inheritParameters?.(top.scope, child, [name])
                        bindParameter(child, name, visit.value.place)
                        child[name + '.start'] = visit.value.start ? 1 : 0
                        top.bodyFrame.scope = child
                    }
                    top.bodyFrame.i = 0
                    top.bodyFrame.matched = false
                    top.bodyFrame.guards = null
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
                if (popped.returnTo && !state.close && state.rebase === undefined && !state.rebased) {
                    state.witnessReturn(popped.returnTo, state.deps.space.sample().toWorld(state.transform))
                }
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

            if (chargeReductions(state)) yield* breathe(state, stroke)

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
            const observeNode = node.type !== "Error" && (node.type !== "Empty" || (
                state.observeEmpty && !node.meta?.meadow && !node.meta?.cellFence && node.meta?.comment == null
            ))
            if (state.witnessObserver && node.span?.line != null && observeNode) {
                const entryWorld = state.readingsOnly ? null : state.deps.space.sample().toWorld(state.transform)
                witnessEntry = {
                    departureMs: state.elapsedTime,
                    context: top.context ?? null,
                    owner: state.witnessRun,
                    firstPoint: state.traceBuilder?.pointCount,
                    line: node.span.line,
                    endLine: node.span.endLine ?? node.span.line,
                    nodeType: node.type,
                    nodeValue: node.value ?? null,
                    frameName: state.frameName,
                    callDepth: scope["__depth__"] || 0,
                    stmtTag: state.stmtTag,
                    penDown: state.pen.down === true,
                    position: entryWorld?.position,
                    rotation: entryWorld?.rotation,
                }
            }
            state.activeWitness = witnessEntry
            try {
            switch (node.type) {

            case 'Loop': {
                const unbounded = node.value === '' || node.value == null
                const rehearsal = unbounded && state.rehearsal
                const liveAffects = state.deps.inFigure && mayAffectBindings(node.children, scope, state)
                let times = rehearsal ? 1 : Infinity
                let points
                if (node.meta?.visit != null) {
                    let ink
                    if (liveAffects) {
                        const reading = yield* readOrBlock(node.value, scope, state.deps, node)
                        guardLoop(node.value, reading, state)
                        ink = reading.value
                    } else {
                        ink = yield* evalOrBlock(node.value, scope, state.deps)
                    }
                    points = finiteVisits(ink, `loop ${node.meta.visit} in ${node.value}`)
                } else if (!unbounded) {
                    let rawCount
                    if (liveAffects) {
                        const reading = yield* readOrBlock(node.value, scope, state.deps, node)
                        guardLoop(node.value, reading, state, { as: 'count', expr: node.value, span: node.span ?? null })
                        rawCount = reading.value
                    } else {
                        rawCount = yield* evalOrBlock(node.value, scope, state.deps)
                    }
                    const asked = demand(rawCount,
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
                    visits: points,
                    unbounded,
                    rehearsal,
                    liveAffects,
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
                    if (liveAffects) {
                        guardLoop(node.meta.touch, reading, state)
                    }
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
                    if (node.children.length > 2) {
                        throw new Error(`fn takes a signature and a body, but ${node.children.length} arguments were given`)
                    }
                    const signature = node.children[0]?.value
                    let expression = node.children[1]?.value || 0
                    let writtenName
                    const parser = state.deps.mathParser
                    if (typeof parser.parseSignature === "function") {
                        const { name, params } = parser.signatureOf?.(signature) ??
                            parser.extractSignature(parser.parseSignature(signature))
                        if (params.length === 0) {
                            const tree = parseMemo(parser, String(expression), null, scope)
                            if (!readsDeferred(tree, state.deps.mathEvaluator, scope)) {
                                if (witnessEntry) state.deps.mathEvaluator.beginArgument?.(state.sourceAdmission?.argumentSite(node, 1)?.range, witnessEntry, 1)
                                const value = yield* evalOrBlock(String(expression), scope, state.deps)
                                if (finiteScalar(value)) {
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
                                    expression = value
                                }
                            }
                        }
                    }
                    const capture = finiteScalar(expression) && parser.signatureOf
                        ? undefined : definitionScope(scope, state.deps.mathEvaluator)
                    parser.defineFunction(signature, expression, capture)
                    state.deps.bindingsChanged?.()
                    if (witnessEntry) {
                        state.deps.mathEvaluator.endArgument?.(witnessEntry.scalar)
                        if (writtenName) witnessEntry.writes = parser.recordDefinition?.(writtenName, witnessEntry.line)
                        else parser.recordRule?.(signature, node, state.sourceAdmission, state.deps.mathEvaluator.parameters?.get(scope))
                    }
                    break
                }

                const bound = scope[node.value]
                const userFn = bound instanceof Drawing ? bound : state.functions[bound || node.value]
                if (node.value === "trace" && !userFn) {
                    yield* declareTrace(null, node.children.map(arg => arg.value), node, scope, state)
                    break
                }
                if (node.value === "path" && !userFn) {
                    yield* walkPlaces(node.children, scope, state, stroke)
                    break
                }

                const observeGoto = state.observePureGoto && node.value === 'goto' && !userFn
                const observeAim = node.value === 'faceto' && !userFn &&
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

                const spec = userFn ? null : contractOf(node.value)
                const holes = userFn
                    ? userFn.parameters.map(() => "input")
                    : (spec?.holes ?? [])

                const target = !userFn && isTargetCall(spec)

                const display = spec?.display === true
                const maxArity = target ? 3 : holes.length
                if (node.children.length > maxArity) {
                    throw new Error(`${node.value} takes ${maxArity} argument${maxArity === 1 ? "" : "s"}, but ${node.children.length} were given`)
                }

                const reader = witnessEntry && state.deps.mathEvaluator.beginArgument ? state.deps.mathEvaluator : null
                const raw = []
                const argUses = userFn && state.deps.inFigure ? [] : null
                for (let i = 0; i < node.children.length; i++) {
                    const child = node.children[i]
                    const domain = target ? "measure" : holeDomain(holes, i)
                    if (reader) reader.beginArgument(state.sourceAdmission?.argumentSite(node, i)?.range, witnessEntry, i)
                    while (true) {
                        try {
                            let read
                            if (child.type === 'Value') {
                                if (argUses) argUses[i] = child.use ?? null
                            } else if (argUses && state.deps.mathEvaluator.beginReads) {
                                read = () => {
                                    const result = readExpr(child.value, scope, state.deps, domain)
                                    if (!result.error) {
                                        argUses[i] = makeUse(child.value, result, state.deps)
                                    }
                                    return result
                                }
                            }
                            raw.push(acquireArgumentSync(child, scope, state, domain, target, read, reader))
                            break
                        } catch (error) {
                            if (!error.blocked) throw error
                            yield error.blockedRef != null
                                ? { type: 'blocked', target: error.blockedFrame ?? null, ref: error.blockedRef }
                                : { type: 'blocked', target: error.blockedFrame ?? null }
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
                    if (currDepth + 1 > state.maxRecurseDepth) {
                        if (!state.trialBudget && state.recurseCeiling != null && currDepth + 1 > state.recurseCeiling) {
                            throw new Error(`Maximum recurse depth of ${state.recurseCeiling} reached`)
                        }
                        state.truncated = true
                        break
                    }

                    const childScope = {}

                    userFn.parameters.forEach((param, i) => {
                        const val = i < args.length ? args[i] : 0
                        bindParameter(childScope, param, val)
                        const use = argUses?.[i] ?? node.children[i]?.use ?? null
                        if (use) {
                            bindUse(childScope, param, use, val)
                            if (Array.isArray(val)) {
                                for (const [index, axis] of ['x', 'y', 'z'].entries()) {
                                    bindUse(childScope, `${param}.${axis}`, componentUse(use, index, `${param}.${axis}`), val[index])
                                }
                            }
                        }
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
                        nextFrame.context = callContext(top.context, witnessEntry.line, userFn.name ?? (bound || node.value), state.readingsOnly)
                        witnessEntry.invocation = nextFrame.context.mark
                        if (state.witnessReturn) nextFrame.returnTo = witnessEntry.invocation
                    }
                    stack.push(nextFrame)
                } else if (!target && !state.motionProtocol && !state.touch && instant(state.pace)) {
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
                state.functions[node.value] = new Drawing(node.value, params, node.children)
                if (witnessEntry) state.deps.mathEvaluator.declareParameters?.(params, node, state.sourceAdmission)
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
                            if (witnessEntry) state.deps.mathEvaluator.inheritParameters?.(scope, childScope, boundCaptures)
                            Object.assign(childScope, captures)
                            if (node.meta.binding) {
                                childScope[node.meta.binding] = event.payload
                            }
                            stack.push({ kind: 'block', body: node.children, i: 0, scope: childScope, matched: false })
                            if (state.witnessObserver) stack.at(-1).context = top.context
                        }
                    }
                } else {
                    if (!top.matched) {
                        const holds = yield* conditionHolds(node.value, scope, state, node.span ?? null, node,
                            state.deps.inFigure ? guard => (top.guards ??= []).push(guard) : null, witnessEntry)
                        if (holds) {
                            top.matched = true
                            stack.push({ kind: 'block', body: node.children, i: 0, scope, matched: false })
                            if (state.witnessObserver) stack.at(-1).context = top.context
                        }
                    }
                    if (top.guards && mayAffectBindings(node.children, scope, state)) {
                        for (const guard of top.guards) state.deps.guardConstruction?.(guard)
                    }
                }
                break
            }

            case 'Ambient': {

                const selected = yield* evalOrBlock(node.value, scope, state.deps, "word")
                if (selected === false) break
                if (selected instanceof Drawing) throw new Error(`${selected.name} is a drawing, not a receiver`)

                const receiver = isBeing(selected) ? selected : null
                const ambientName = receiver ? receiver.name : String(selected)
                const event = spawnEvent(state, scope, ambientName, node.children, state.functions,
                    { frame: node.meta?.frame || null, receiver,
                        site: node.span?.line != null ? String(node.span.line) : null, parentTag: state.stmtTag })
                if (witnessEntry) {
                    event.launchedBy = witnessEntry.launch = Object.freeze({ line: witnessEntry.line })
                    state.deps.mathEvaluator.inheritParameters?.(scope, event.env.scope)
                }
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
                yield* declareLaw(node, scope, state, witnessEntry)
                break

            case 'Declaration':
                yield* declareValue(node, scope, state, witnessEntry)
                break

            case 'Empty':
                if (node.meta?.cellFence) top.brokenOpens = 0
                break

            case 'Error':
                if (isStrayEnd(node) && top.brokenOpens > 0) {
                    top.brokenOpens--
                    break
                }
                if (isBrokenOpen(node)) top.brokenOpens = (top.brokenOpens ?? 0) + 1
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
                if (witnessEntry.terms) Object.freeze(witnessEntry.terms)
                if (witnessEntry.applications) Object.freeze(witnessEntry.applications)
                if (!state.readingsOnly) finishSighting(witnessEntry, state, scope, displaced)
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
            } finally {
                state.activeWitness = null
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
        if (places.length === 1 && isPath(place)) {
            for (const { place: point, start } of visits(place)) {
                if (state.close) return
                yield* callCommand(start ? "jmpto" : "goto", [point], state, stroke)
            }
            return
        }
        yield* callCommand(i === 0 ? "jmpto" : "goto", [place], state, stroke)
    }
}

function resolveScrewStep(result, pace, draw) {
    const { turn } = result
    const screw = turn ?? result.screw
    if (!screw) return null
    const { omegaRad, steeringDeg = screw.angleDeg, distance = 0, vDisp = [0, 0, 0], segments = 1 } = screw
    const linear = distance > 0 && Number.isFinite(pace.speed) ? distance / pace.speed : 0
    const angular = steeringDeg > 0 && Number.isFinite(pace.turnSpeed) ? steeringDeg / pace.turnSpeed : 0
    const durationMs = Math.max(linear, angular) * 1000
    return durationMs > 0 ? { omegaRad, vDisp, durationMs, draw, segments, isPureTurn: !!turn, axial: screw.axial } : null
}

function propose(cmd, state, transform, args, route) {
    const ctx = { transform, pen: state.pen, headSize: state.headSize, labelSize: state.labelSize,
        random: state.random, as: consumerOf(state) }
    if (route) return screwTravel(ctx, route)
    return args.length === 0 ? cmd(ctx)
        : args.length === 1 ? cmd(ctx, args[0])
        : args.length === 2 ? cmd(ctx, args[0], args[1])
        : cmd(ctx, ...args)
}

function runDirectCommand(name, spec, args, state, stroke, observedFw, witness) {
    const cmd = spec?.fn ?? COMMANDS.get(name)
    if (!cmd) throw new Error(`Function ${name} not defined`)
    chargeCommand(state)
    adoptRebase(state)
    const from = state.transform
    const result = propose(cmd, state, from, args)
    const draw = draws(state, result)
    if (witness) {
        witness.draw = draw
        witness.sweep = result.turn
    }
    const before = observedFw && state.traceBuilder.pointCount
    const out = commitInstant(state, stroke, from, result, draw)
    if (observedFw && draw && state.traceBuilder.pointCount > before && args.length === 1 && Number.isFinite(args[0]) && args[0] !== 0) {
        const site = state.sourceAdmission?.argumentSite(observedFw, 0)
        if (site) state.fwOccurrences.append(site, args[0], state.traceBuilder.pointCount - 1)
    }
    return out
}

function draws(state, result) {
    return Boolean(result.travel && !result.jump && state.pen.down)
}

function commitInstant(state, stroke, from, result, draw, basis, fromWorld, atomicCouple) {
    const { transform, travel, turn, points, effects } = result
    if (transform) state.transform = transform
    if (travel) {
        const to = transform.position
        if (state.timedRun && (!draw || points?.length || !meets(from.position, to))) state.timedRun = null
        if (!atomicCouple && state.plots) recordTravel(state.plots, from.position, to, draw || (state.lens && !result.jump), points)
        if (state.traceBuilder) retainTravel(state, from.position, to, points, draw, basis, fromWorld)
        if (draw) return drawPassage(stroke, from.position, to, points, state.pen, state.stmtTag, inkCue(state, transform.rotation))
        if (state.cueLedger) recordCueTravel(state, points ? [from.position, ...points] : [from.position, to], false, transform.rotation)
        const path = lift(stroke)
        return path && [path]
    }
    if (turn && state.cueLedger) {
        recordCueTurn(state, from.position, turn.omegaRad, from.rotation, transform.rotation,
            state.stmtTag, state.cueSink, state.cueTransform, turn.axial)
    }
    if (result.pen) state.pen = { ...state.pen, ...result.pen }
    if (result.pace) state.pace = { ...state.pace, ...result.pace }
    if (result.headSize !== undefined) state.headSize = result.headSize
    if (result.limits) adoptLimits(state, result.limits)
    if (result.fill) return fill(stroke, state.pen.color)
    if (!effects) return null
    const out = []
    for (const event of effects) {
        if (event.type === "label" && state.sourceAdmission) {
            const admission = state.sourceAdmission
            event.tagSpace = admission.provenance
            event.inscription = Object.freeze({
                index: ++admission.labelCount, tag: state.stmtTag, line: state.traceSpan?.line, text: event.text,
            })
            if (state.activeWitness) state.activeWitness.inscription = event.inscription
        } else if (event.type === "wait") {
            measure(state.elapsedTime + event.duration, { as: consumerOf(state), expr: "elapsed time" })
            const path = strokeFlush(stroke)
            if (path) out.push(path)
            if (state.beatLines.size) {
                const lines = [...state.beatLines]
                out.push({ type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines.at(-1), lines })
                state.beatLines.clear()
            }
            state.elapsedTime += event.duration
        } else if (event.type === "clear") {
            const path = lift(stroke)
            if (path) out.push(path)
        }
        out.push(event)
    }
    return out
}

const stepDistance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

function* runPacedMotion(state, stroke, arm, pass, interval, walk, witness) {
    const { name, guard, hit, draw } = arm
    const { pen: { color, thickness }, pace: { speed }, headSize } = state
    const flushed = draw || arm.turning ? strokeFlush(stroke) : lift(stroke)
    if (flushed) yield flushed
    if (state.beatLines.size) {
        const lines = [...state.beatLines]
        yield { type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines }
        state.beatLines.clear()
    }
    let cursor = arm.start()
    while (arm.more(cursor)) {
        const prepared = arm.prepare(cursor, speed)
        const durationMs = prepared.durationMs
        measure(state.elapsedTime + durationMs, { as: consumerOf(state), expr: "elapsed time" })
        const departure = state.transform
        const step = {
            type: "flow",
            ...prepared.flow,
            interval, walk,
            duration: durationMs,
            pass,
            draw,
            strand: stroke.strand,
            timedRun: timedRunOf(state),
            color, thickness, headSize,
            trace: !arm.turning && state.traceBuilder
                ? { continuous: draw, fromWorld: cursor.fromWorld ?? null } : null,
            tag: state.stmtTag,
        }
        const outcome = yield step
        adoptRebase(state)
        const { pose: landed, durationMs: actualMs, points } = outcome?.pose ? outcome
            : localLanding(state, step, outcome, arm.convert, state.transform !== departure)
        const displaced = state.transform !== departure && !identicalPose(state.transform, landed)
        if (!displaced) state.transform = landed
        state.elapsedTime += actualMs
        if (draw && points) {
            for (let i = 1; i < points.length; i++) extendContour(stroke, points[i - 1], points[i])
        }
        const remainder = outcome?.remainder ?? null
        if (!remainder) {
            const complete = outcome?.pose ? !outcome.split : actualMs === durationMs
            if (witness && arm.turning && !displaced && complete) witness.sweep = step
            break
        }
        witness = null
        const { coupled } = cursor
        if (!displaced && outcome.reuse) {
            walk = remainder.walk
            interval = remainder.interval
            cursor = {
                ...cursor, from: landed.position, r0: landed.rotation, fromWorld: null,
                durMs: remainder.durationMs, advance: remainder.advance,
                axial: remainder.axial, omegaRad: remainder.omegaRad, vDisp: remainder.vDisp,
                u0: remainder.u0, coupled: coupled && { ...coupled, u0: remainder.u0 },
            }
            continue
        }
        if (remainder.walk != null) return { resume: remainder.walk }
        interval = null
        cursor = arm.retarget(cursor, remainder, state.transform)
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
                jump: !draw && !pass && !arm.turning,
                ...(request.extras ?? {}),
            }
            if (admission.kind === "stale" || admission.kind === "refuse") {
                if (admission.kind === "refuse" && admission.ink !== "continue" && draw) {
                    const broken = lift(stroke)
                    if (broken) yield broken
                }
                break
            }
            const changed = !identicalPose(admission.pose, request.requested)
            if (admission.componentMoved || (changed && arm.depositOnSubstitute)) {
                const admitted = SE3.clone(admission.pose)
                if (arm.turning) {
                    state.transform = admitted
                    break
                }
                const out = commitInstant(state, stroke, { position: cursor.from, rotation: cursor.r0 },
                    { transform: admitted, travel: 'segment', jump: !draw && !pass },
                    draw, arm.convert, cursor.fromWorld, admission.componentMoved)
                if (out) yield* out
                break
            }
            interval = admission.interval
            cursor = arm.accept(cursor, admission)
        }
    }
    if (hit) state.close = { loop: guard.loop }
}

function localLanding(state, step, outcome, basis, rebased) {
    const durationMs = outcome?.durationMs ?? step.duration
    const [flow] = paceMotion(step, { t0: 0, t1: step.duration })
    const sampled = flowPoseAt(flow, durationMs)
    const pose = { position: outcome?.position ?? sampled.position, rotation: outcome?.rotation ?? sampled.rotation }
    const passage = flowPassage(flow, durationMs, pose, outcome?.points)
    if (passage && (!rebased || identicalPose(state.transform, pose))) {
        if (flow.trace) retainTravel(state, flow.q0, pose.position, passage.points.slice(1), flow.draw, basis, flow.trace.fromWorld)
        if (state.cueLedger) recordFlightCue(state, passage)
    }
    return { pose, durationMs, points: flow.draw ? passage?.points : null }
}

function retainedStart({ u0, from, cutRotation }, pose) {
    return u0 && from && cutRotation && identicalPose(pose, { position: from, rotation: cutRotation }) ? u0 : 0
}
function screwPacedArm({ step, from, fromWorld, convert, coupledFlow, name, guard, hit }) {
    const { draw, isPureTurn } = step
    return {
        name, guard, hit, draw, convert, turning: isPureTurn, depositOnSubstitute: true,
        start: () => ({
            from: [...from.position], r0: from.rotation,
            omegaRad: step.omegaRad, vDisp: step.vDisp, segs: step.segments,
            axial: axialInterval(step.axial, step.durationMs),
            durMs: step.durationMs, coupled: coupledFlow, fromWorld,
        }),
        more: c => c.durMs > 0,
        prepare: c => ({
            durationMs: c.durMs,
            flow: {
                kind: "screw", from: c.from, r0: c.r0, rotation: c.r0,
                axial: c.axial, omegaRad: c.omegaRad, vDisp: c.vDisp,
                segments: c.segs, u0: c.u0, coupledFlow: c.coupled,
            },
        }),
        retarget: (c, remainder, pose) => ({
            from: [...pose.position], r0: pose.rotation,
            omegaRad: remainder.omegaRad, vDisp: remainder.vDisp,
            durMs: remainder.durationMs, segs: remainder.segments ?? c.segs,
            axial: remainder.axial, u0: retainedStart(remainder, pose),
            coupled: null, fromWorld: null,
        }),
        request: c => {
            const { omegaRad, vDisp, axial } = c
            const position = screwPosition(c.from, c.r0, omegaRad, vDisp, 1)
            return {
                requested: { rotation: turnRotation(c.r0, omegaRad, 1, axial), position },
                extras: isPureTurn ? { turn: omegaRad, axial } : {
                    screw: { omegaRad, vDisp },
                    points: draw ? screwVertices(c.from, c.r0, omegaRad, vDisp, 1, c.segs, position) : null,
                },
            }
        },
        accept: (c, admission) => ({ ...c, coupled: admission.coupledFlow ?? null }),
    }
}

function linearPacedArm({ from, to, advance, convert, fromWorld, coupledFlow, name, guard, hit, draw }) {
    return {
        name, guard, hit, draw, convert,
        start: () => ({
            from: [from.position[0], from.position[1], from.position[2]],
            to: [to.position[0], to.position[1], to.position[2]],
            rot: to.rotation,
            advance,
            dist: stepDistance(from.position, to.position),
            coupled: coupledFlow,
            fromWorld,
        }),
        more: c => c.dist > 0,
        prepare: (c, speed) => ({
            durationMs: c.durMs ?? (c.dist / speed) * 1000,
            flow: {
                from: c.from,
                to: c.to,
                advance: c.advance,
                u0: c.coupled ? c.coupled.u0 : c.u0,
                rotation: c.rot,
                coupledFlow: c.coupled,
            },
        }),
        retarget: (_, remainder, pose) => {
            const next = linearContinuation(remainder, pose)
            const u0 = retainedStart(remainder, pose)
            return {
                from: pose.position,
                to: next.position,
                rot: next.rotation,
                advance: remainder.advance,
                u0, durMs: u0 ? remainder.durationMs : undefined,
                dist: stepDistance(pose.position, next.position),
            }
        },
        request: c => ({ requested: { rotation: c.rot, position: c.to } }),
        accept: (c, admission) => {
            const same = identicalPose(admission.pose, { position: c.to, rotation: c.rot })
            return {
                ...c, coupled: admission.coupledFlow ?? null,
                ...(!same && { advance: null, u0: 0, durMs: undefined }),
                to: [...admission.pose.position],
                rot: admission.pose.rotation,
                dist: stepDistance(c.from, admission.pose.position),
            }
        },
    }
}

function* callCommand(name, args, state, stroke, baseRevision, witness) {
    const cmd = COMMANDS.get(name)
    if (!cmd) {
        throw new Error(`Function ${name} not defined`)
    }

    chargeCommand(state)

    const spec = contractOf(name)
    while (true) {
        const outcome = yield* runCommand(cmd, spec, name, args, state, stroke, baseRevision, witness)
        if (outcome?.resume == null) return outcome
        args = [outcome.resume]
        baseRevision = undefined
    }
}

function* runCommand(cmd, spec, name, args, state, stroke, baseRevision, witness) {
    const target = isTargetCall(spec)
    let sample, world
    const sampleCursor = () => {
        adoptRebase(state)
        sample = state.deps.space.sample()
        world = sample.toWorld(state.transform)
        return world.position[2]
    }
    if (target) {
        if (state.reuseStroke && args.length === 1 && (typeof args[0] === 'string' || isBeing(args[0]))) state.reuseStroke = false

        args = [yield* bindTarget(args, state, sampleCursor)]
        if (!sample) sampleCursor()
    } else adoptRebase(state)
    const from = spec.relative && state.motionProtocol && state.deps.departure
        ? state.deps.departure(state.transform) : state.transform
    if (!from) {
        yield { type: 'motionUnresolved', reason: 'there is no direction to the place being faced' }
        return
    }
    const route = spec.walk && state.motionProtocol && state.deps.walk?.(from, args[0])
    if (route?.reason) {
        yield { type: 'motionUnresolved', reason: route.reason }
        return
    }
    const convert = route ? null : sample
    const departure = convert ? world : from
    const result = propose(cmd, state, departure, args, route)
    const patch = result.transform
    const guard = state.touch
    const basis = sample ?? (guard && result.travel === "segment" ? state.deps.space.sample() : null)
    const fromWorld = world?.position ?? basis?.toWorldPoint(from.position)
    let hit = false
    let position = patch?.position
    if (guard && (result.travel || (position && position !== departure.position))) {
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
    const requested = patch
        ? {
            ...result,
            transform: {
                rotation: patch.rotation ? (convert?.toLocalRotation(patch.rotation) ?? patch.rotation) : from.rotation,
                position: position ? (convert?.toLocalPoint(position) ?? position) : from.position,
            },
        }
        : result
    const draw = draws(state, requested)
    const pass = Boolean(requested.travel && !requested.jump && state.lens)
    const wantsPaced = requested.travel === "segment" && Number.isFinite(state.pace.speed)
    const offeredStep = resolveScrewStep(requested, state.pace, draw)
    const requestPaced = Boolean(requested.transform) &&
        ((wantsPaced && stepDistance(from.position, requested.transform.position) > 0) || Boolean(offeredStep))
    let atomicCouple = false
    let coupledFlow = null
    let interval
    let walk = spec.walk && !guard ? args[0] : null

    let operation = requested
    let substituted = false
    if (requested.transform && state.motionProtocol) {
        const admission = yield {
            type: "motion",
            command: name,
            from: state.transform,
            requested: requested.transform,
            baseRevision,
            grounded: !!route,
            guarded: guard != null,
            jump: Boolean(requested.travel && !draw && !pass),
            segment: requested.travel === 'segment',
            points: requested.points,
            paced: requestPaced,
            turn: requested.turn?.omegaRad,
            axial: requested.turn?.axial ?? requested.screw?.axial,
            screw: requested.travel === 'screw' ? { omegaRad: requested.screw.omegaRad, vDisp: requested.screw.vDisp } : null,
        }

        if (admission.kind === 'stale') {
            if (route) {
                yield { type: 'motionUnresolved', reason: 'the ground changed during motion admission' }
                return
            }
            state.commandCount--
            if (guard) {
                state.close = { loop: guard.loop, reason: 'the screen step went stale' }
                return 'touch'
            }
            return 'stale'
        }
        if (admission.kind === "refuse") {
            if (guard) state.close = { loop: guard.loop, reason: 'the screen step was refused' }
            if (witness) witness.draw = false
            if (requested.travel && admission.ink !== "continue") {
                const path = lift(stroke)
                if (path) yield path
            }
            return
        }
        if (admission.componentMoved) atomicCouple = true
        if (admission.coupledFlow) coupledFlow = admission.coupledFlow
        interval = admission.interval
        const admittedPose = SE3.clone(admission.pose)
        substituted = !identicalPose(admittedPose, requested.transform)
        if (coupledFlow || substituted) walk = null
        operation = substituted
            ? requested.travel
                ? { transform: admittedPose, travel: requested.travel, jump: requested.jump }
                : { transform: admittedPose }
            : { ...requested, transform: admittedPose }
    }
    const screwStep = substituted ? null : offeredStep

    if (witness) witness.draw = draw
    if (screwStep && !atomicCouple && operation.transform) {
        return yield* runPacedMotion(state, stroke, screwPacedArm({
            step: screwStep, from, fromWorld, convert: basis, coupledFlow, name, guard, hit,
        }), pass, interval, walk, witness)
    }

    const flowDist = wantsPaced && !atomicCouple && operation.transform
        ? stepDistance(from.position, operation.transform.position) : 0
    if (flowDist > 0) {
        return yield* runPacedMotion(state, stroke, linearPacedArm({
            from, to: operation.transform, convert: basis, fromWorld, coupledFlow, name, guard, hit,
            advance: walk != null ? null : hit && operation.advance != null ? Math.sign(operation.advance) * flowDist : operation.advance,
            draw,
        }), pass, interval, walk)
    }

    if (operation.travel && hit) state.close = { loop: guard.loop }
    if (witness) witness.sweep = operation.turn
    const out = commitInstant(state, stroke, from, operation, draw, basis, fromWorld, atomicCouple)
    if (out) yield* out
}

export function drainEvents(ast, deps, opts = {}) {
    const events = []
    for (const event of execute(ast, deps, opts)) {
        events.push(event)
    }
    return events
}
