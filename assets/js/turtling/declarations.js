import { ASTNode } from './ast.js'
import { COMMANDS } from './commands.js'
import { readArguments } from './parse.js'
import { SE3 } from './se3.js'
import { isBeing } from './frame.js'
import { Drawing, markLocal, project, bindProducer, producerSlotOf, producersIn, slotRebound, snapshotProducers } from './bindings.js'
import { toSpace } from './space.js'
import { spellingOf } from './numerics.js'
import { notice } from './report.js'
import { kindOf, sameValue } from './mafs/tower.js'
import { parseMemo } from './mafs/parse_memo.js'
import { driveOf } from './laws/authored.js'
import { linearForm } from './laws/linear.js'
import { reactiveReading, unsampled, bindFactorProducer, constantFactorProducer, unprojectableFactorProducer } from './laws/reactive.js'
import { acquireArgument } from './arguments.js'
import { bindingReader, evalOrBlock, evaluateExpr, readExpr, readOrBlock, retryBlocked } from './expressions.js'
import { isGeometry, isPath, isWalkName } from './geometry.js'

const producersOf = (scope, deps) => ({
    scope: producersIn(scope),
    frame: deps.frameProducers ?? producersIn(deps.frameScope),
})

const snapshotAllProducers = (scope, deps) => ({
    scope: snapshotProducers(scope),
    frame: snapshotProducers(deps.frameScope),
})

function bindFrameSlot(deps, scope, name, producer, depSlots, rawFrames) {
    const slot = bindProducer(deps.frameScope, name, producer, depSlots, true, rawFrames)
    const paramSlot = producerSlotOf(scope, name)
    if (paramSlot) {
        paramSlot.rebound = true
        if (slot) (paramSlot.replacements ??= []).push(slot)
    }
    return slot
}

export function makeObserver(expr, scope, deps, node = null, readDomain = 'measure') {
    const observe = (sample, bind, facet, evalDomain, functions) => {
        if (!facet) return readExpr(expr, scope, deps, readDomain, sample, bind, node)
        const evaluator = Object.create(deps.mathEvaluator)
        evaluator.resolveExternal = facet
        evaluator.resolveSubjectFacet = (being, property) => facet(`@${being.id}.${property}`)
        evaluator.owns = null
        evaluator.userFunctions = functions
        evaluator.domain = evalDomain
        return readExpr(expr, scope, { mathEvaluator: evaluator, mathParser: deps.mathParser }, readDomain, sample, bind, node)
    }
    observe.current = functions => {
        for (const [key, entry] of functions) if (deps.mathEvaluator.userFunctions?.get(key) !== entry) return false
        return true
    }
    const checkedVersions = new WeakMap()
    observe.scopedCurrent = scoped => {
        if (!scoped?.length || !deps.readStatic) return true
        const version = deps.bindingVersion?.() ?? 0
        if (checkedVersions.get(scoped) === version) return true
        for (const [name, value] of scoped) {
            const entry = deps.readStatic(name)
            if (!entry.ok || !sameValue(entry.value, value)) return false
        }
        checkedVersions.set(scoped, version)
        return true
    }
    return observe
}

const bindingEpoch = deps => `${deps.mathParser.epoch}:${deps.bindingVersion?.() ?? 0}`

function followBinding(expr, deps, initial, term = null, domain = 'measure', onReading = null, initialProducer = null) {
    let epoch = initial?.error ? null : bindingEpoch(deps)
    let held = initial?.reads?.samples.length ? { value: initial.value, producer: initialProducer ?? null } : null
    const read = (scope, currentDeps, sample = null) => {
        if (held) return held.value
        if (epoch === bindingEpoch(currentDeps)) return evaluateExpr(expr, scope, currentDeps, domain, term)
        const next = readExpr(expr, scope, currentDeps, domain, sample, null, term)
        if (next.error) throw next.error
        if (!sample && !next.reads.waiting) {
            if (next.reads.samples.length) {
                const producer = currentDeps.inFigure
                    ? bindFactorProducer(expr, next, makeObserver(expr, scope, currentDeps, term, domain), producersOf(scope, currentDeps), currentDeps.readouts, true, currentDeps.isLocalFrame)
                    : null
                held = { value: next.value, producer }
            } else {
                epoch = bindingEpoch(currentDeps)
                onReading?.(next)
            }
        }
        return next.value
    }
    read.readWithProducer = (scope, currentDeps) => {
        if (held) return { value: held.value, producer: held.producer }
        if (!currentDeps.mathEvaluator?.beginReads) return { value: read(scope, currentDeps), producer: null }
        const next = readExpr(expr, scope, currentDeps, domain, null, null, term)
        if (next.error) throw next.error
        const producer = next.reads.samples.length
            ? (currentDeps.inFigure
                ? bindFactorProducer(expr, next, makeObserver(expr, scope, currentDeps, term, domain), producersOf(scope, currentDeps), currentDeps.readouts, true, currentDeps.isLocalFrame)
                : null)
            : bindFactorProducer(expr, next, makeObserver(expr, scope, currentDeps, term, domain), producersOf(scope, currentDeps), currentDeps.readouts, false, currentDeps.isLocalFrame)
        if (!next.reads.waiting) {
            if (next.reads.samples.length) held = { value: next.value, producer }
            else {
                epoch = bindingEpoch(currentDeps)
                onReading?.(next)
            }
        }
        return { value: next.value, producer }
    }
    return read
}

function readingSource(node, scope, deps, initial, revisable) {
    const expr = node.meta.expr
    if (!revisable) return { initial }
    const resolve = followBinding(expr, deps, initial, node, 'measure', next => read.onReading?.(next))
    const read = () => resolve(scope, deps)
    read.capture = () => resolve(scope, deps, unsampled)
    return { initial, read, observe: makeObserver(expr, scope, deps, node) }
}

function* declarationSource(node, scope, deps) {
    parseMemo(deps.mathParser, node.meta.expr, node)
    const initial = yield* retryBlocked(bindingReader(node.meta.expr, scope, deps, 'measure', node))
    if (initial.reads.samples.length) {
        if (initial.error) throw initial.error
        return { initial: { value: initial.value }, sampled: initial }
    }
    if (['TowerRefusal', 'DomainRefusal'].includes(initial.error?.name)) throw initial.error

    const constructed = initial.reads.constructedPath && (initial.reads.live ||
        initial.reads.inputs.some(([origin]) => origin === 'external' || origin === 'function'))
    return readingSource(node, scope, deps, initial, !isGeometry(initial.value) || constructed)
}

function lawEffect(feature, target, source, { axis = null, owner = null, ...details }) {
    const { initial, observe } = source
    return {
        type: 'law', feature, target,
        value: feature === 'position' ? (toSpace(initial.value) ?? initial.value) : initial.value,
        ...details, axis, owner,

        read: initial.reads?.live || initial.reads?.inputs?.length
            ? reactiveReading(initial, observe) : null,

        sources: initial.reads?.frames?.size ? [...initial.reads.frames].map((f) => f.id ?? f) : [],

        reads: initial.reads ?? null,
    }
}

function pointEffect(name, source, owner) {
    return lawEffect('position', name, source, { owner })
}

const cueTag = state => state.stmtTag ? { tag: state.stmtTag, tagSpace: state.sourceAdmission.provenance } : null

function vectorEffect(name, source, owner, state) {
    const value = source.initial.value, displacement = toSpace(value)
    if (!displacement) {
        return notice({ kind: 'vector',
            message: `a displacement needs at least one finite component, not ${spellingOf(value)}`, span: owner })
    }
    const pose = state.transform, style = state.style
    return { type: 'scalar', name, owner, initial: displacement,
        vector: { name, from: [...pose.position], rotation: pose.rotation, color: style.color,
            thickness: style.thickness, textSize: style.label ?? 5, ...cueTag(state) },
        read: source.read ?? (() => value) }
}

function valueEffect(name, source, owner, state) {
    const value = source.initial.value
    if (isPath(value)) {
        return { type: 'parameter', name, owner, value, read: source.read,
            path: { name, color: state.style.color, thickness: state.style.thickness, ...cueTag(state) } }
    }
    return source.read
        ? { type: 'scalar', name, owner, read: source.read }
        : { type: 'parameter', name, owner, value: source.initial.value }
}

const VALUE_EFFECTS = new Map([['point', pointEffect], ['vector', vectorEffect]])

function birthEvent(name, state, owner, profile = null) {
    return { type: 'birth', name, origin: SE3.clone(state.transform), cue: cueTag(state),
        ...(profile ? { profile } : {}), owner }
}

export function* declareExistence(node, scope, state) {
    const name = String(yield* evalOrBlock(node.value, scope, state.deps, 'word'))
    yield birthEvent(name, state, node.span ?? null)
}

export function* declareValue(node, scope, state) {
    const owner = node.span ?? null
    const name = node.value.startsWith('"') || node.value.startsWith("'")
        ? String(yield* evalOrBlock(node.value, scope, state.deps, 'word')) : node.value
    const call = figureCallOf(node.meta.expr, state.functions, scope)
    if (call?.trace) {
        yield* declareTrace(name, call.args, node, scope, state)
        if (state.deps.inFigure) bindFrameSlot(state.deps, scope, name, null, [], [])
        markLocal(scope, name)
        return
    }
    if (call) {
        yield* declareFigure(name, call, owner, scope, state)
        if (state.deps.inFigure) bindFrameSlot(state.deps, scope, name, null, [], [])
        return
    }
    const source = yield* declarationSource(node, scope, state.deps)
    const kind = source.initial.error ? null : kindOf(source.initial.value)
    const allProducers = snapshotAllProducers(scope, state.deps)
    const sameProjection = (a, b) => {
        if (a === b) return true
        if (!a || !b || !!a.project !== !!b.project || a.inputs.size !== b.inputs.size) return false
        if (!sameValue(a.scoped ?? [], b.scoped ?? []) || !sameValue(a.context ?? [], b.context ?? [])) return false
        if (a.current && !a.current()) return false
        for (const input of a.inputs) if (!b.inputs.has(input)) return false
        return true
    }
    if (source.read && (kind === 'number' || kind === 'vector')) {
        source.read.projection = reactiveReading(source.initial, source.observe, allProducers).projection
        source.read.onReading = next => {
            const refreshed = reactiveReading(next, source.observe, allProducers).projection
            if (!sameProjection(source.read.projection, refreshed)) source.read.projection = refreshed
        }
    }
    const effect = (VALUE_EFFECTS.get(kind) ?? valueEffect)(name, source, owner, state)
    let producer = null
    if (state.deps.inFigure && (kind === 'number' || kind === 'vector')) {
        if (source.observe) {
            producer = bindFactorProducer(node.meta.expr, source.initial, source.observe, allProducers, state.deps.readouts, true, state.deps.isLocalFrame)
        } else if (source.sampled) {
            const observe = makeObserver(node.meta.expr, scope, state.deps, node)
            producer = bindFactorProducer(node.meta.expr, source.sampled, observe, allProducers, state.deps.readouts, true, state.deps.isLocalFrame)
        }
    }
    if (state.deps.inFigure) {
        const depSlots = []
        const rawInputs = source.initial.reads?.inputs ?? source.sampled?.reads?.inputs ?? []
        const seen = new Set()
        for (const [origin, ref] of rawInputs) {
            if (origin !== 'scope' && origin !== 'external') continue
            const map = origin === 'scope' ? allProducers.scope : allProducers.frame
            const key = `${origin}:${ref}`
            if (map?.has(ref) && !seen.has(key)) {
                seen.add(key)
                depSlots.push(map.get(ref))
            }
        }
        const rawFrames = [...(source.initial.reads?.frames ?? source.sampled?.reads?.frames ?? [])]
        bindFrameSlot(state.deps, scope, name, producer, depSlots, rawFrames)
    }
    yield effect
    if (effect.type === 'scalar' || effect.type === 'parameter') markLocal(scope, name)
}

export function* declareTrace(name, args, node, scope, state) {
    const mark = { type: 'trace', name, owner: node.span,
        color: state.style.color, thickness: state.style.thickness, ...cueTag(state) }
    if (args.length < 1 || args.length > 2) throw new Error('trace needs a point and optionally a receiving frame')
    const target = yield* evalOrBlock(args[0], scope, state.deps, 'word')
    const sink = args.length === 2 ? yield* evalOrBlock(args[1], scope, state.deps, 'word') : null
    yield { ...mark, target, subject: args[0], sink }
}
function* lawSubjects(meta, scope, deps) {
    const selectors = meta.subjects ?? [meta.target], subjects = []
    for (const selector of selectors) {
        if (selector != null && typeof selector === 'object') { subjects.push(selector); continue }
        const bound = selector.startsWith('"') || Object.hasOwn(scope, selector) || deps.mathEvaluator.owns?.(selector) === true
        const subject = bound ? (yield* evalOrBlock(selector, scope, deps, 'word')) : selector
        if (!isBeing(subject) && (typeof subject !== 'string' || !subject)) throw new Error('a law subject must name a thing')
        subjects.push(subject)
    }
    if (meta.movers != null && !Array.isArray(meta.movers)) throw new Error('law movers must be selectors')
    const movers = meta.movers?.map(selector => {
        const index = selectors.indexOf(selector), subject = subjects[index]
        if (index < 0 || (typeof subject !== 'string' && !isBeing(subject))) throw new Error('a law mover must name a live subject')
        return subject
    })
    return { target: subjects.find(subject => typeof subject === 'string' || isBeing(subject)) ?? subjects[0], subjects, movers }
}

export function* declareLaw(node, scope, state) {
    const meta = node.meta, feature = node.value, position = feature === 'position'
    const { target, subjects, movers } = yield* lawSubjects(meta, scope, state.deps)
    if (feature === 'turn' || feature === 'affine') {
        let bound = meta
        let live = null
        if (meta.factors) {
            const values = []
            const sampled = []
            const readings = []
            for (const name of meta.factors) {
                const reading = feature === 'affine' && state.deps.inFigure
                    ? (yield* readOrBlock(name, scope, state.deps))
                    : { value: yield* evalOrBlock(name, scope, state.deps), reads: null }
                const n = reading.value
                if (!Number.isFinite(n)) throw new Error(`'${name}' must be a finite ${feature} factor`)
                values.push(n)
                sampled.push((reading.reads?.samples?.length ?? 0) > 0)
                readings.push(reading)
            }
            let i = 0
            bound = linearForm(meta.form, () => values[i++])
            if (feature === 'affine' && state.deps.inFigure) {
                const allProducers = producersOf(scope, state.deps)
                const slotMemo = new Map()
                const factors = meta.factors.map((name, idx) => {
                    const reads = readings[idx]?.reads
                    let slot = null
                    if (reads?.inputs?.some(([origin, ref]) => origin === 'scope' && ref === name)) {
                        slot = allProducers.scope?.get(name) ?? null
                    } else if (reads?.inputs?.some(([origin, ref]) => origin === 'external' && ref === name)) {
                        if (reads.captured?.has(name)) {
                            return bindFactorProducer(name, readings[idx],
                                makeObserver(name, scope, state.deps, node), allProducers, state.deps.readouts, true, state.deps.isLocalFrame)
                        }
                        slot = allProducers.frame?.get(name) ?? null
                    }
                    if (slot?.producer) return slot.producer
                    if (slot && slotRebound(slot, slotMemo)) return unprojectableFactorProducer(name, [], [slot])
                    const hasLocal = state.deps.isLocalFrame && [...(reads?.frames ?? [])].some(state.deps.isLocalFrame)
                    if (reads?.consumed?.size || reads?.captured?.size || hasLocal) {
                        return bindFactorProducer(name, readings[idx],
                            makeObserver(name, scope, state.deps, node), allProducers, state.deps.readouts, true, state.deps.isLocalFrame)
                    }
                    return null
                })
                if (factors.some(Boolean)) {
                    live = {
                        form: meta.form,
                        factors: factors.map((p, idx) => p ?? (sampled[idx]
                            ? unprojectableFactorProducer(meta.factors[idx])
                            : constantFactorProducer(values[idx]))),
                        values,
                    }
                }
            }
        }
        const { weights, sections } = bound
        const payload = feature === 'turn' ? { weights } :
            { value: weights, sections, factors: meta.factors, live, expression: `${meta.lhs} = ${meta.expr}` }
        yield { type: 'law', feature, target, subjects, ...payload, owner: node.span }
        return
    }
    const revisable = !!driveOf(feature)
    const initial = revisable ? (yield* readOrBlock(meta.expr, scope, state.deps, node))
        : { value: yield* evalOrBlock(meta.expr, scope, state.deps), reads: null }
    const source = readingSource(node, scope, state.deps, initial, revisable)
    yield lawEffect(feature, target, source, {
        owner: node.span ?? null,
        ...(!position ? {
            ...(meta.subjects ? { subjects } : {}),
            ...(meta.spanSum ? { spanSum: true } : {}),
            ...(movers ? { movers } : {}),
            ...(meta.reachPolicy !== undefined ? { reachPolicy: meta.reachPolicy } : {}),
            expression: meta.expr, axis: meta.axis ?? null,
            ...(meta.op ? { op: meta.op } : {}),
        } : {}),
    })
}

function* declareFigure(name, figure, owner, scope, state) {
    const bound = scope[figure.recipe]
    const fn = bound instanceof Drawing ? bound : state.functions?.[figure.recipe]
    const arity = fn?.parameters?.length ?? 0
    const inputs = [], argReaders = [], producers = []
    const domain = fn ? 'input' : 'measure'
    const allProducers = snapshotAllProducers(scope, state.deps)
    for (const arg of figure.args) {
        const read = bindingReader(arg, scope, state.deps, domain)
        let reading
        const capture = state.deps.mathEvaluator.beginReads ? () => {
            const index = inputs.length
            reading = read()
            if (!reading.error) {
                if (!reading.reads?.samples?.length) {
                    producers[index] = bindFactorProducer(arg, reading,
                        makeObserver(arg, scope, state.deps, figure.args, domain),
                        allProducers, state.deps.readouts, false, state.deps.isLocalFrame)
                } else if (state.deps.inFigure) {
                    producers[index] = bindFactorProducer(arg, reading,
                        makeObserver(arg, scope, state.deps, figure.args, domain),
                        allProducers, state.deps.readouts, true, state.deps.isLocalFrame)
                }
            }
            return reading
        } : null
        const index = inputs.length
        inputs.push(yield* acquireArgument(arg, scope, state, domain, false, capture))
        argReaders.push(followBinding(arg, state.deps, reading, figure.args, domain, null, producers[index] ?? null))
    }
    while (inputs.length < arity) inputs.push(0)
    const call = new ASTNode('Call', figure.recipe, inputs.map((input, i) => {
        const arg = new ASTNode('Value', input)
        if (producers[i]) arg.producer = producers[i]
        return arg
    }))
    call.span = owner
    yield birthEvent(name, state, owner, 'derived')
    yield spawnEvent(state, scope, name, [call], state.functions, {
        profile: 'derived', question: inputs, recipe: figure.recipe,
        argReaders, inputProducers: allProducers, owner, parentTag: state.stmtTag,
    })
}

export function spawnEvent(state, scope, name, body, functions, extra = {}) {
    return {
        type: 'spawn', name, ...extra,
        frame: extra.frame ?? null, profile: extra.profile ?? null, question: extra.question ?? null,
        receiver: extra.receiver ?? null, site: extra.site ?? null,
        origin: SE3.clone(state.transform), style: { ...state.style },
        code: { ast: body, functions: { ...(functions ?? state.functions) } },
        env: { userspace: new Map(state.deps.mathParser.userspace), loopCounter: state.loopCounter,
            scope: project(scope), birthtime: state.birthtime + state.elapsedTime },
    }
}

function figureCallOf(expr, functions, scope) {
    if (typeof expr !== 'string') return null
    const head = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(expr)
    if (!head) return null
    const name = head[1]
    const tail = expr.slice(head[0].length)

    const walk = isWalkName(name) && tail[0] !== '('
    if (!(scope[name] instanceof Drawing) && !functions?.[name] && !COMMANDS.get(name) && !walk) {
        if (name === 'trace' && /^\s+/.test(tail)) return { trace: true, args: readArguments(tail.trim()) }
        return null
    }
    const rest = tail.trim()
    if (rest.startsWith('[') && rest.endsWith(']')) {
        const inner = rest.slice(1, -1).trim()
        return { recipe: name, args: inner === '' ? [] : splitTopLevel(inner).map(arg => arg.trim()) }
    }
    return { recipe: name, args: readArguments(rest) }
}

function splitTopLevel(source) {
    const parts = []
    let depth = 0, start = 0
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '[' || source[i] === '(') depth++
        else if (source[i] === ']' || source[i] === ')') depth--
        else if (source[i] === ',' && depth === 0) { parts.push(source.slice(start, i)); start = i + 1 }
    }
    parts.push(source.slice(start))
    return parts
}
