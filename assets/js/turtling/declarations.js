import { ASTNode } from './ast.js'
import { COMMANDS } from './commands.js'
import { inheritedStyle } from './instruments.js'
import { readArguments } from './parse.js'
import { SE3 } from './se3.js'
import { isBeing } from './frame.js'
import { Drawing, markLocal, project, bindUse, useOf } from './bindings.js'
import { toSpace } from './space.js'
import { finiteScalar, projected, spellingOf } from './numerics.js'
import { notice } from './report.js'
import { kindOf } from './mafs/tower.js'
import { parseMemo } from './mafs/parse_memo.js'
import { driveOf } from './laws/authored.js'
import { linearForm } from './laws/linear.js'
import { reactiveReading, unsampled } from './laws/reactive.js'
import { makeUse, constantUse, unavailableUse, guardedUse, useFrames, projectionOfReading } from './laws/use.js'
import { acquireArgument, bareName, namedArgument } from './arguments.js'
import { bindingReader, evalOrBlock, evaluateExpr, readExpr, readOrBlock, retryBlocked } from './expressions.js'
import { isGeometry, isPath, isWalkName } from './geometry.js'

export function makeObserver(expr, scope, deps, node = null, readDomain = 'measure') {
    const observe = (sample, bind) => readExpr(expr, scope, deps, readDomain, sample, bind, node)
    observe.mathEvaluator = deps.mathEvaluator
    return observe
}

const bindingEpoch = deps => `${deps.mathParser.epoch}:${deps.bindingVersion?.() ?? 0}`

function inputUse(expr, reading, deps) {
    if (!deps.inFigure && !reading.reads.waiting && (reading.reads.samples.length || isGeometry(reading.value)))
        return constantUse(reading.value, expr, reading.reads.tree)
    return makeUse(expr, reading, deps)
}
function followBinding(expr, deps, initial, term = null, domain = 'measure', onReading = null) {
    let epoch = initial?.error ? null : bindingEpoch(deps)
    let held = initial?.reads?.samples.length ? { value: initial.value } : null
    const accept = (reading, currentDeps) => {
        if (reading.reads.waiting) return
        if (reading.reads.samples.length) held = { value: reading.value }
        else {
            epoch = bindingEpoch(currentDeps)
            onReading?.(reading)
        }
    }
    const read = (scope, currentDeps, sample = null) => {
        if (held) return held.value
        if (epoch === bindingEpoch(currentDeps)) return evaluateExpr(expr, scope, currentDeps, domain, term)
        const next = readExpr(expr, scope, currentDeps, domain, sample, null, term)
        if (next.error) throw next.error
        if (!sample) accept(next, currentDeps)
        return next.value
    }
    read.readingWithUse = (scope, currentDeps) => {
        if (held) return { value: held.value,
            use: currentDeps.inFigure ? unavailableUse(expr, 'sampled') : constantUse(held.value, expr) }
        if (!currentDeps.mathEvaluator?.beginReads) return { value: read(scope, currentDeps), use: null }
        const next = readExpr(expr, scope, currentDeps, domain, null, null, term)
        if (next.error) throw next.error
        accept(next, currentDeps)
        const use = inputUse(expr, next, currentDeps)
        return { value: next.value, use }
    }
    let refreshing = false
    read.refreshUse = (scope, currentDeps) => {
        if (held || epoch === bindingEpoch(currentDeps)) return true
        if (refreshing) return false
        refreshing = true
        try {
            const next = readExpr(expr, scope, currentDeps, domain, unsampled, null, term)
            if (next.error || next.reads.waiting || next.reads.samples.length) return false
            accept(next, currentDeps)
            return true
        } finally { refreshing = false }
    }
    return read
}

function readingSource(node, scope, deps, initial, observe = null) {
    const { expr } = node.meta
    let currentUse = makeUse(expr, initial, deps)
    const resolve = followBinding(expr, deps, initial, node, 'measure', next => {
        const refreshed = makeUse(expr, next, deps)
        if (currentUse.current() && currentUse.sameSupport(refreshed)) return
        currentUse = refreshed
        if (observe) read.projection = projectionOfReading(next, deps.mathEvaluator)
    })
    const read = () => resolve(scope, deps)
    read.capture = () => resolve(scope, deps, unsampled)
    read.currentUse = () => resolve.refreshUse(scope, deps) ? currentUse : unavailableUse(expr, 'unresolved')
    if (observe) read.projection = projectionOfReading(initial, deps.mathEvaluator)
    return { initial, read, observe, use: currentUse }
}

function* declarationSource(node, scope, deps) {
    const { expr } = node.meta
    parseMemo(deps.mathParser, expr, node, scope)
    const initial = yield* retryBlocked(bindingReader(expr, scope, deps, 'measure', node))
    if (isBeing(initial.value)) return { initial }
    if (initial.reads.samples.length) {
        if (initial.error) throw initial.error
        return { initial: { value: initial.value }, sampled: initial,
            use: inputUse(node.meta.expr, initial, deps) }
    }
    if (['TowerRefusal', 'DomainRefusal'].includes(initial.error?.name)) throw initial.error

    const constructed = initial.reads.constructedPath && (initial.reads.live ||
        initial.reads.inputs.some(([origin]) => origin === 'external' || origin === 'function'))
    if (isGeometry(initial.value) && !constructed)
        return { initial, use: makeUse(expr, initial, deps) }
    return readingSource(node, scope, deps, initial, makeObserver(expr, scope, deps, node))
}

function lawEffect(feature, target, source, { axis = null, owner = null, ...details }) {
    const { initial, observe } = source
    return {
        type: 'law', feature, target,
        value: feature === 'position' ? (toSpace(initial.value) ?? initial.value) : projected(initial.value),
        ...details, axis, owner,

        read: initial.reads?.live || initial.reads?.inputs?.length
            ? reactiveReading(initial, observe, projected) : null,

        sources: initial.reads?.frames?.size ? [...initial.reads.frames].map((f) => f.id ?? f) : [],

        reads: initial.reads ?? null,
    }
}

function pointEffect(name, source, owner, state) {
    return lawEffect('position', name, source, state.deps.inFigure ? { owner, positionUse: source.use } : { owner })
}

const cueTag = state => state.stmtTag ? { tag: state.stmtTag, tagSpace: state.sourceAdmission.provenance } : null

function vectorEffect(name, source, owner, state) {
    const value = source.initial.value, displacement = toSpace(value)
    if (!displacement) {
        return notice({ kind: 'vector',
            message: `a displacement needs at least one finite component, not ${spellingOf(value)}`, span: owner })
    }
    const { transform: pose, pen, labelSize } = state
    return { type: 'scalar', name, owner, initial: displacement, use: source.use ?? null,
        vector: { name, from: [...pose.position], rotation: pose.rotation, color: pen.color,
            thickness: pen.thickness, textSize: labelSize, ...cueTag(state) },
        read: source.read ?? (() => value) }
}

function valueEffect(name, source, owner, state) {
    const value = source.initial.value
    if (isPath(value)) {
        return { type: 'parameter', name, owner, value, read: source.read, use: source.use ?? null,
            path: { name, color: state.pen.color, thickness: state.pen.thickness, ...cueTag(state) } }
    }
    return source.read
        ? { type: 'scalar', name, owner, read: source.read, use: source.use ?? null }
        : { type: 'parameter', name, owner, value: source.initial.value, use: source.use ?? null }
}

const VALUE_EFFECTS = new Map([['point', pointEffect], ['vector', vectorEffect]])

function birthEvent(name, state, owner, profile = null) {
    return { type: 'birth', name, origin: SE3.clone(state.transform), cue: cueTag(state),
        ...(profile ? { profile } : {}), owner }
}

export function* declareExistence(node, scope, state) {
    const value = yield* evalOrBlock(node.value, scope, state.deps, 'word')
    yield birthEvent(isBeing(value) ? node.value : String(value), state, node.span ?? null)
}

export function* declareValue(node, scope, state, witnessEntry = null) {
    const owner = node.span ?? null
    const name = node.value.startsWith('"') || node.value.startsWith("'")
        ? String(yield* evalOrBlock(node.value, scope, state.deps, 'word')) : node.value
    const { expr } = node.meta
    const subject = namedArgument(expr, scope, state, 'measure')
    const call = subject || isBeing(scope[expr]) ? null : figureCallOf(expr, state.functions, scope)
    if (call?.trace) {
        yield* declareTrace(name, call.args, node, scope, state)
        markLocal(scope, name)
        return
    }
    if (call) {
        yield* declareFigure(name, call, owner, scope, state)
        return
    }
    const source = isBeing(subject) ? { initial: { value: subject } } : yield* declarationSource(node, scope, state.deps)
    const kind = source.initial.error ? null : kindOf(source.initial.value)
    const use = source.use ?? null
    const effect = (VALUE_EFFECTS.get(kind) ?? valueEffect)(name, source, owner, state)
    if (effect.read?.currentUse) effect.useProvider = effect.read.currentUse
    if (use) bindUse(scope, name, use, source.initial.value ?? source.sampled?.value)
    if (witnessEntry && !source.initial.error && finiteScalar(source.initial.value)) {
        witnessEntry.scalar = source.initial.value
        witnessEntry.law = { kind: 'binding', name, live: Boolean(use?.live || source.initial.reads?.live) }
    }
    yield effect
    if (effect.type === 'scalar' || effect.type === 'parameter') markLocal(scope, name)
}

export function* declareTrace(name, args, node, scope, state) {
    const mark = { type: 'trace', name, owner: node.span,
        color: state.pen.color, thickness: state.pen.thickness, ...cueTag(state) }
    if (args.length < 1 || args.length > 2) throw new Error('trace needs a point and optionally a receiving frame')
    const target = yield* evalOrBlock(args[0], scope, state.deps, 'word')
    const sink = args.length === 2 ? yield* evalOrBlock(args[1], scope, state.deps, 'word') : null
    yield { ...mark, target, subject: args[0], sink }
}
const namesSubject = (expr, scope, deps) => bareName(expr, scope) && !deps.mathEvaluator.owns?.(expr)
function* lawSubjects(meta, scope, deps) {
    const selectors = meta.subjects ?? [meta.target], subjects = []
    for (const selector of selectors) {
        if (selector != null && typeof selector === 'object') { subjects.push(selector); continue }
        const subject = namesSubject(selector, scope, deps) ? selector : yield* evalOrBlock(selector, scope, deps, 'word')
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

function staleBindingUse(oldUse, freshUse) {
    if (!freshUse) return unavailableUse(oldUse?.expr ?? '', 'stale binding')
    const frames = new Set([...(freshUse.frames ?? []), ...useFrames(oldUse, new Set())])
    return Object.freeze({
        ...freshUse,
        expr: oldUse?.expr ?? freshUse.expr,
        get live() { return oldUse?.live === true || freshUse.live === true },
        get unprojectable() { return true },
        get reason() { return 'stale binding' },
        initialReading: oldUse?.initialReading ?? freshUse.initialReading,
        frames: [...frames],
        current: () => false,
        evaluate: () => ({ ok: false, kind: 'unprojectable' }),
        readAt: () => ({ ok: false, kind: 'unprojectable' }),
        readNodeAt: () => ({ ok: false, kind: 'unprojectable' }),
        exactAt: () => ({ ok: false, kind: 'unprojectable' }),
        readIds: () => [...new Set([...(oldUse?.readIds?.() ?? []), ...(freshUse.readIds?.() ?? [])])],
        stableAt: () => false,
        tokens: [...(oldUse?.tokens ?? []), ...(freshUse.tokens ?? [])],
        sameSupport: () => false,
    })
}

function* affineFactor(name, scope, state, node) {
    const local = useOf(scope, name)
    const live = local?.use && (typeof local.use.current !== 'function' || local.use.current())
    const reading = yield* readOrBlock(name, scope, state.deps, node)
    const fresh = makeUse(name, reading, state.deps)
    if (!live) return { value: reading.value, use: local?.use ? staleBindingUse(local.use, fresh) : fresh }
    const only = fresh?.wrappedUse ?? null
    if (!only || !(only === local.use || only.sameSupport?.(local.use) === true)) {
        return { value: reading.value, use: fresh }
    }
    const value = local.value !== undefined ? local.value : local.use.initialReading?.value
    return { value, use: guardedUse(local.use, local.token) }
}

function* pointSource(node, scope, deps) {
    const { expr } = node.meta
    if (namesSubject(expr, scope, deps)) return expr
    const initial = yield* readOrBlock(expr, scope, deps, node)
    if (isBeing(initial.value) || typeof initial.value === 'string') return initial.value
    const { currentUse } = readingSource(node, scope, deps, initial).read
    return () => {
        const use = currentUse()
        if (!use.current()) return null
        const { value } = use.initialReading
        if (!use.live) return toSpace(value) ? use : null
        return Array.isArray(value) && value.length && value.every(x => kindOf(x) === 'number') ? use : null
    }
}

export function* declareLaw(node, scope, state, witnessEntry = null) {
    const meta = node.meta, feature = node.value, position = feature === 'position'
    const { target, subjects, movers } = yield* lawSubjects(meta, scope, state.deps)
    const subjectNames = subjects.map(s => isBeing(s) ? s.name : (typeof s === 'string' ? s : null)).filter(Boolean)
    const stampLaw = (scalar = null, extra = null) => {
        if (!witnessEntry) return
        if (finiteScalar(scalar)) witnessEntry.scalar = scalar
        witnessEntry.law = {
            kind: 'law',
            feature,
            subjects: subjectNames,
            op: meta.op ?? '=',
            settled: false,
            ...(meta.axis ? { axis: meta.axis } : null),
            ...extra,
        }
    }
    if (feature === 'facing') {
        const aim = yield* pointSource(node, scope, state.deps)
        const aimLabel = isBeing(aim)
            ? aim.name
            : (typeof aim === 'string' ? aim : (typeof meta.expr === 'string' ? meta.expr : null))
        stampLaw(null, aimLabel ? { aim: aimLabel } : null)
        yield { type: 'law', feature, target, aim, owner: node.span, cue: cueTag(state) }
        return
    }
    if (feature === 'turn' || feature === 'affine') {
        const active = feature === 'affine' && state.deps.inFigure
        const values = [], factors = []
        for (const name of meta.factors ?? []) {
            const { value, use } = active ? yield* affineFactor(name, scope, state, node)
                : { value: yield* evalOrBlock(name, scope, state.deps) }
            if (!finiteScalar(value)) {
                throw new Error(`'${name}' must be a finite ${feature} factor`)
            }
            values.push(value)
            if (active) factors.push(use ?? constantUse(value, name))
        }
        let i = 0
        const bound = meta.factors ? linearForm(meta.form, () => values[i++]) : meta
        if (!bound) throw new Error(`a ${feature} ratio must be finite`)
        let live = null
        for (const factor of factors) {
            if (!factor.captured) continue
            const frames = useFrames(factor, new Set(subjects.filter(isBeing)))
            state.deps.guardConstruction?.({ frames, current: factor.current })
        }
        if (factors.some(f => f.live || f.unprojectable || (typeof f.current === 'function' && !f.current()))) {
            live = { form: meta.form, factors, values: Object.freeze(values) }
        }
        const { weights, sections } = bound
        const payload = feature === 'turn' ? { weights } :
            { value: weights, sections, factors: meta.factors, live, expression: `${meta.lhs} = ${meta.expr}` }
        stampLaw()
        yield { type: 'law', feature, target, subjects, ...payload, owner: node.span,
            ...(feature === 'affine' ? { cue: cueTag(state) } : {}) }
        return
    }
    const revisable = !!driveOf(feature)
    const initial = revisable ? (yield* readOrBlock(meta.expr, scope, state.deps, node))
        : { value: yield* evalOrBlock(meta.expr, scope, state.deps), reads: null }
    const source = { initial, observe: revisable ? makeObserver(meta.expr, scope, state.deps, node) : null }
    if (position && state.deps.inFigure) source.use = makeUse(meta.expr, initial, state.deps)
    stampLaw(initial?.value)
    yield lawEffect(feature, target, source, {
        ...(position && state.deps.inFigure ? { positionUse: source.use } : {}),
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
    const inputs = [], argReaders = [], uses = []
    const domain = fn ? 'input' : 'measure'
    for (const arg of figure.args) {
        const read = bindingReader(arg, scope, state.deps, domain)
        let reading
        const capture = state.deps.mathEvaluator.beginReads ? () => {
            reading = read()
            return reading
        } : null
        const index = inputs.length
        inputs.push(yield* acquireArgument(arg, scope, state, domain, false, capture))
        uses[index] = reading && !reading.error
            ? inputUse(arg, reading, state.deps)
            : null
        argReaders.push(followBinding(arg, state.deps, reading, figure.args, domain))
    }
    while (inputs.length < arity) inputs.push(0)
    const call = new ASTNode('Call', figure.recipe, inputs.map((input, i) => {
        const arg = new ASTNode('Value', input)
        if (uses[i]) arg.use = uses[i]
        return arg
    }))
    call.span = owner
    yield birthEvent(name, state, owner, 'derived')
    yield spawnEvent(state, scope, name, [call], state.functions, {
        profile: 'derived', question: inputs, recipe: figure.recipe,
        argReaders, argUses: uses, owner, parentTag: state.stmtTag,
    })
}

export function spawnEvent(state, scope, name, body, functions, extra = {}) {
    return {
        type: 'spawn', name, ...extra,
        frame: extra.frame ?? null, profile: extra.profile ?? null, question: extra.question ?? null,
        receiver: extra.receiver ?? null, site: extra.site ?? null,
        origin: SE3.clone(state.transform), style: inheritedStyle(state),
        code: { ast: body, functions: { ...(functions ?? state.functions) } },
        env: {
            limits: state.authoredLimits, userspace: new Map(state.deps.mathParser.userspace),
            loopCounter: state.loopCounter, scope: project(scope), birthtime: state.birthtime + state.elapsedTime,
        },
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
