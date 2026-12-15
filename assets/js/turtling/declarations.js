import { ASTNode } from './ast.js'
import { COMMANDS } from './commands.js'
import { readArguments } from './parse.js'
import { SE3 } from './se3.js'
import { isBeing } from './frame.js'
import { Drawing, markLocal, project } from './bindings.js'
import { toSpace } from './space.js'
import { spellingOf } from './numerics.js'
import { notice } from './report.js'
import { kindOf } from './mafs/tower.js'
import { parseMemo } from './mafs/parse_memo.js'
import { driveOf } from './laws/authored.js'
import { reactiveReading, unsampled } from './laws/reactive.js'
import { acquireArgument } from './arguments.js'
import { bindingReader, evalOrBlock, evaluateExpr, readExpr, readOrBlock, retryBlocked } from './expressions.js'
import { isGeometry, isPath, isWalkName } from './geometry.js'

function followBinding(expr, parser, initial, term = null) {
    let epoch = initial?.error ? null : parser.epoch
    let held = initial?.reads?.samples.length ? { value: initial.value } : null
    return (scope, deps, sample = null) => {
        if (held) return held.value
        if (epoch === deps.mathParser.epoch) return evaluateExpr(expr, scope, deps, 'measure', term)
        const next = readExpr(expr, scope, deps, 'measure', sample, null, term)
        if (next.error) throw next.error
        if (!sample && !next.reads.waiting) {
            if (next.reads.samples.length) held = { value: next.value }
            else epoch = deps.mathParser.epoch
        }
        return next.value
    }
}

function readingSource(node, scope, deps, initial, revisable) {
    const expr = node.meta.expr
    if (!revisable) return { initial }
    const resolve = followBinding(expr, deps.mathParser, initial, node)
    const read = () => resolve(scope, deps)
    read.capture = () => resolve(scope, deps, unsampled)
    const observe = (sample, bind, facet, domain, functions) => {
        if (!facet) return readExpr(expr, scope, deps, 'measure', sample, bind, node)
        const evaluator = Object.create(deps.mathEvaluator)
        evaluator.resolveExternal = facet
        evaluator.resolveSubjectFacet = (being, property) => facet(`@${being.id}.${property}`)
        evaluator.owns = null
        evaluator.userFunctions = functions
        evaluator.domain = domain
        return readExpr(expr, scope, { mathEvaluator: evaluator, mathParser: deps.mathParser }, 'measure', sample, bind, node)
    }
    observe.current = functions => {
        for (const [key, entry] of functions) if (deps.mathEvaluator.userFunctions?.get(key) !== entry) return false
        return true
    }
    return { initial, read, observe }
}

function* declarationSource(node, scope, deps) {
    parseMemo(deps.mathParser, node.meta.expr, node)
    const initial = yield* retryBlocked(bindingReader(node.meta.expr, scope, deps, 'measure', node))
    if (initial.reads.samples.length) {
        if (initial.error) throw initial.error
        return { initial: { value: initial.value } }
    }
    if (['TowerRefusal', 'DomainRefusal'].includes(initial.error?.name)) throw initial.error

    return readingSource(node, scope, deps, initial, !isGeometry(initial.value))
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
        return { type: 'parameter', name, owner, value,
            path: { name, runs: value.runs, color: state.style.color, thickness: state.style.thickness, ...cueTag(state) } }
    }
    if (source.read && typeof value === 'number' && source.initial.reads) {
        source.read.projection = reactiveReading(source.initial, source.observe).projection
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
        markLocal(scope, name)
        return
    }
    if (call) {
        yield* declareFigure(name, call, owner, scope, state)
        return
    }
    const source = yield* declarationSource(node, scope, state.deps)
    const kind = source.initial.error ? null : kindOf(source.initial.value)
    const effect = (VALUE_EFFECTS.get(kind) ?? valueEffect)(name, source, owner, state)
    yield effect
    if (effect.type === 'scalar' || effect.type === 'parameter') markLocal(scope, name)
}

export function* declareTrace(name, args, node, scope, state) {
    if (args.length < 1 || args.length > 2) throw new Error('trace needs a point and optionally a receiving frame')
    const target = yield* evalOrBlock(args[0], scope, state.deps, 'word')
    const sink = args.length === 2 ? yield* evalOrBlock(args[1], scope, state.deps, 'word') : null
    yield { type: 'trace', name, target, subject: args[0], sink, owner: node.span,
        color: state.style.color, thickness: state.style.thickness, ...cueTag(state) }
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
    if (feature === 'affine') {
        yield { type: 'law', feature, target, subjects, value: meta.weights,
            owner: node.span ?? null, expression: `${meta.lhs} = ${meta.expr}` }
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
    const inputs = [], argReaders = []
    const domain = fn ? 'input' : 'measure'
    for (const arg of figure.args) {
        const read = bindingReader(arg, scope, state.deps, domain)
        let reading
        const capture = state.deps.mathEvaluator.beginReads ? () => (reading = read()) : null
        inputs.push(yield* acquireArgument(arg, scope, state, domain, false, capture))
        argReaders.push(followBinding(arg, state.deps.mathParser, reading, figure.args))
    }
    while (inputs.length < arity) inputs.push(0)
    const call = new ASTNode('Call', figure.recipe, inputs.map(input => new ASTNode('Value', input)))
    call.span = owner
    yield birthEvent(name, state, owner, 'derived')
    yield spawnEvent(state, scope, name, [call], state.functions, {
        profile: 'derived', question: inputs, recipe: figure.recipe, argReaders, owner, parentTag: state.stmtTag,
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
        if (name === 'trace' && /^\s+["'A-Za-z_]/.test(tail)) return { trace: true, args: readArguments(tail.trim()) }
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
