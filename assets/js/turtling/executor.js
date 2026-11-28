import { COMMANDS, DEFAULT_STYLE, contractOf } from "./commands.js"
import { SE3 } from "./se3.js"
import { recenterPose } from "./view.js"
import { createStroke, extend as strokeExtend, extendContour as strokeExtendContour, flush as strokeFlush, breakStroke as strokeBreak, fill as strokeFill } from "./stroke.js"
import { matchPattern } from "./match.js"
import { storageSpace } from "./localize.js"
import { parseMemo } from "./mafs/parse_memo.js"
import { demand, measure, conditionOf, FINITE } from "./numerics.js"
import { notice } from "./report.js"
import { isBeing } from "./frame.js"
import { extend, project, isLocal } from "./bindings.js"
import { evalOrBlock, readOrBlock, readsDeferred } from "./expressions.js"
import { acquireArgument, acquireArgumentSync, bindTarget, bindDisplay, readPointArgs, consumerOf, holeDomain, isTargetCall } from "./arguments.js"
import { declareExistence, declareValue, declareLaw, spawnEvent } from "./declarations.js"

import { firstMeeting, incidence, isPath, recordPlace } from "./geometry.js"

const envNum = (name) => {
    if (typeof process === "undefined") return 0
    return Number(process.env?.[name] ?? 0) || 0
}

const DEFAULT_BREATH_EVERY = envNum("DOJO_BREATH") || 512

const DEFAULT_STROKE_MAX = envNum("DOJO_STROKE_MAX") || 512

const DEFAULT_TRACE_MAX = envNum("DOJO_TRACE_MAX") || 100_000

function chargeReductions(state) {
    state.reductions++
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

export function createActorState(opts = {}) {
    const commandCeiling = positiveCeiling(opts.commandCeiling)
    const recurseCeiling = positiveCeiling(opts.recurseCeiling, "recurse ceiling")
    return {

        transform: opts.lens ? recenterPose() : SE3.identity(),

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

        trace: opts.traceGeometry === true ? [] : null,
        tracePlaces: 0,
        traceMax: opts.traceMax ?? DEFAULT_TRACE_MAX,

        traceOverflow: false,

        rebased: false,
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

    try {
        yield* walkBody(ast, opts.scope || {}, state, stroke)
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
    state.transform = state.rebase
    state.rebase = undefined

    state.rebased = true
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
                stack.pop()
                continue
            }
            const node = top.body[top.i++]
            const scope = top.scope
            adoptRebase(state)

            chargeReductions(state)
            if (state.breathEvery !== 0 && state.reductions % state.breathEvery === 0) {
                yield { type: "breath" }
            }

            if (node.span?.line != null && state.breakLine === node.span.line) {
                state.breakLine = null
                yield { type: "breakpoint", line: node.span.line }
            }
            if (node.span?.line != null && !(node.type === "Call" && node.value === "wait")) {
                state.beatLines.add(node.span.line)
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
                const loop = {}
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
                        const { params } = parser.extractSignature(parser.parseSignature(signature))
                        if (params.length === 0) {
                            const tree = parseMemo(parser, String(expression))
                            if (!readsDeferred(tree, deferred ?? new Set())) {
                                const value = yield* evalOrBlock(String(expression), scope, state.deps)
                                if (conditionOf(value) === FINITE) {
                                    expression = String(value)
                                }
                            }
                        }
                    }
                    parser.defineFunction(signature, expression, fnScope)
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
                        settled = (yield* callCommand(node.value, reading.args, state, stroke, reading.baseRevision)) !== 'stale'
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

                const raw = []
                for (let i = 0; i < node.children.length; i++) {
                    const child = node.children[i]
                    const domain = target ? "measure" : holeDomain(holes, i)
                    while (true) {
                        try {
                            raw.push(acquireArgumentSync(child, scope, state, domain, target))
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

                    stack.push({ kind: 'block', body: userFn.body, i: 0, scope: childScope, matched: false })
                } else if (!target && !state.motionProtocol && !state.touch && state.style.speed === Infinity) {
                    const emitted = runDirectCommand(node.value, spec, args, state, stroke)
                    if (emitted) {
                        for (let i = 0; i < emitted.length; i++) yield emitted[i]
                    }
                } else {
                    yield* callCommand(node.value, args, state, stroke)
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
                        }
                    }
                } else {

                    if (!top.matched && (yield* conditionHolds(node.value, scope, state, node.span ?? null))) {
                        top.matched = true
                        stack.push({ kind: 'block', body: node.children, i: 0, scope, matched: false })
                    }
                }
                break
            }

            case 'Ambient': {

                const selected = yield* evalOrBlock(node.value, scope, state.deps, "word")

                const receiver = isBeing(selected) ? selected : null
                const ambientName = receiver ? receiver.name : String(selected)
                yield spawnEvent(state, scope, ambientName, node.children, state.functions,
                    { frame: node.meta?.frame || null, receiver, site: node.span?.line != null ? String(node.span.line) : null })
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

function keepPlace(state, point, join) {
    if (state.tracePlaces >= state.traceMax) {
        state.traceOverflow = true
        return
    }
    recordPlace(state.trace, point, join)
    state.tracePlaces += 1
}

function retainPlace(state, continuous, convert, fromWorld, fromLocal) {
    if (state.tracePlaces >= state.traceMax) {
        state.traceOverflow = true
        state.rebased = false
        return
    }

    const basis = convert ?? state.deps.space.sample()
    const worldPlace = basis.toWorldPoint(state.transform.position)

    if (continuous && (state.rebased === true || !state.trace.length)) {
        keepPlace(state, fromWorld ?? basis.toWorldPoint(fromLocal), false)
    }
    keepPlace(state, worldPlace, continuous)
    state.rebased = false
}

function runDirectCommand(name, spec, args, state, stroke) {
    const cmd = spec?.fn ?? COMMANDS.get(name)
    if (!cmd) {
        throw new Error(`Function ${name} not defined`)
    }
    if (state.commandCount >= state.maxCommands) {
        throw new Error(`Maximum command limit of ${state.maxCommands} reached`)
    }
    state.commandCount++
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

    if (result.travel && state.trace) {
        retainPlace(state, result.stroke === "extend", null, undefined, from.position)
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
            strokeExtend(stroke, nextTransform ? nextTransform.position : result.point, state.style)
            if (state.strokeMax !== 0 && stroke.path.points.length >= state.strokeMax) {
                const event = strokeFlush(stroke)
                if (event) (out ??= []).push(event)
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

function* callCommand(name, args, state, stroke, baseRevision) {
    const cmd = COMMANDS.get(name)
    if (!cmd) {
        throw new Error(`Function ${name} not defined`)
    }

    if (state.commandCount >= state.maxCommands) {
        throw new Error(`Maximum command limit of ${state.maxCommands} reached`)
    }
    state.commandCount++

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
    const stepDistance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    let atomicCouple = false

    if (result.transform && state.motionProtocol) {
        const admission = yield {
            type: "motion",
            command: name,
            from: state.transform,
            requested: result.transform,
            baseRevision,
            guarded: guard != null,
            paced: wantsPaced && stepDistance(from.position, result.transform.position) > 0,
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
            result.transform = state.transform

            if (admission.ink === "continue" && result.stroke === "extend") {
                result.point = [...state.transform.position]
            } else if (result.stroke) {
                result.stroke = "break"
            }
        } else {
            if (admission.componentMoved) atomicCouple = true
            result.transform = SE3.clone(admission.pose)
            if (result.stroke === "extend") result.point = [...result.transform.position]
        }
    }

    const flowDist = moved && wantsPaced && !atomicCouple && result.transform
        ? stepDistance(from.position, result.transform.position) : 0
    if (flowDist > 0) {
        const durationMs = (flowDist / state.style.speed) * 1000
        measure(state.elapsedTime + durationMs, { as: consumerOf(state), expr: "elapsed time" })
        const draw = result.stroke === "extend"
        const flushed = draw ? strokeFlush(stroke) : strokeBreak(stroke)
        if (flushed) yield flushed
        if (state.beatLines.size) {
            const lines = [...state.beatLines]
            yield { type: "beat", time: state.elapsedTime / 1000, birthtime: state.birthtime / 1000, line: lines[lines.length - 1], lines }
            state.beatLines.clear()
        }
        const fromPos = [from.position[0], from.position[1], from.position[2]]
        const toPos = [result.transform.position[0], result.transform.position[1], result.transform.position[2]]
        const outcome = yield {
            type: "flow",
            from: fromPos,
            to: toPos,
            rotation: result.transform.rotation,
            duration: durationMs,
            draw,
            color: state.style.color,
            thickness: state.style.thickness,
            headSize: state.style.showTurtle,
            trace: state.trace ? { continuous: draw, fromWorld: fromWorld ?? null, fromLocal: fromPos } : null,
        }
        const landedPos = outcome?.position ? [...outcome.position] : toPos
        const actualMs = outcome?.durationMs ?? durationMs
        state.transform = { rotation: result.transform.rotation, position: landedPos }
        state.elapsedTime += actualMs
        stroke.lastPos = [...landedPos]
        if (draw) strokeExtendContour(stroke, fromPos, landedPos, state.style)
        if (hit) state.close = { loop: guard.loop }
        if (state.trace && !outcome?.traceRecorded) {
            retainPlace(state, draw, basis, fromWorld, fromPos)
        }
        return
    }

    if (result.transform) {
        state.transform = result.transform
    }

    if (moved && hit) state.close = { loop: guard.loop }
    if (moved && state.trace) retainPlace(state, result.stroke === "extend", basis, fromWorld, from.position)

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
            strokeExtend(stroke, result.point, state.style)

            if (state.strokeMax !== 0 && stroke.path.points.length >= state.strokeMax) {
                const event = strokeFlush(stroke)
                if (event) yield event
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
