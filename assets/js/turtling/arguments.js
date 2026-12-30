import { isBeing, isReversed, referent } from './reference.js'
import { Drawing } from './bindings.js'
import { projected, finiteScalar } from './mafs/number.js'
import { conditionOf, FINITE, measure, spellingOf } from './numerics.js'
import { evalOrBlock, evaluateExpr, retryBlocked } from './expressions.js'
import { toSpace } from './space.js'

export const consumerOf = state => state.strict ? 'construction' : state.rehearsal ? 'vocabulary' : 'walk'
export const holeDomain = (holes, i) => holes?.[i] ?? 'measure'
export const isTargetCall = spec => spec?.holes?.length === 1 && spec.holes[0] === 'target'

const unwrapSingleton = value => Array.isArray(value) && value.length === 1 && (0 in value)
    && finiteScalar(value[0]) ? value[0] : value

const IDENT_RE = /^[A-Za-z_][\w-]*$/

export const bareName = (source, scope) =>
    typeof source === 'string' && IDENT_RE.test(source) && !Object.hasOwn(scope ?? {}, source)

export function namedArgument(source, scope, state, domain) {
    if (!bareName(source, scope)) return
    const { mathParser, mathEvaluator } = state.deps
    const being = mathEvaluator.resolveSubject?.(source)
    if (being) return being
    if (domain !== 'input' || !Object.hasOwn(state.functions, source) ||
        mathParser.isConstant?.(source) || mathEvaluator.namespace_check(source)) return
    const value = mathEvaluator.resolveExternal?.(source)
    if (value !== undefined) return value
    const fn = state.functions[source]
    return fn instanceof Drawing ? fn : new Drawing(source, fn.parameters, fn.body)
}

export function argumentRange(state, node, slot = 0, part = null) {
    const range = state.sourceAdmission?.argumentSite(node, part ? 0 : slot)?.range
    return part && range ? { from: range.from + part.start, to: range.from + part.end } : range
}

export function beginInput(state, node, entry, slot = 0, part = null) {
    if (!entry) return null
    const reader = state.deps.mathEvaluator
    if (!reader.beginArgument) return null
    const site = argumentRange(state, node, slot, part) ?? node.children?.[slot]?.site
    reader.beginArgument(site, entry, slot)
    return reader
}
export function acquireArgumentSync(child, scope, state, domain, target, read, reader) {
    const literal = child?.type === 'Value'
    const source = typeof child === 'string' ? child : child?.value
    const named = literal ? undefined : namedArgument(source, scope, state, domain)
    let value = literal ? child.value : named
    if (!literal && named === undefined) {
        if (read) {
            const result = read()
            if (result.error) throw result.error
            value = result.value
        } else {
            value = evaluateExpr(source, scope, state.deps, domain)
        }
    }
    const direct = named !== undefined || (literal && target)
    const scalar = domain === 'finite' || domain === 'angle'
    if (!direct && scalar) value = unwrapSingleton(value)
    reader?.endArgument(value)
    if (direct) return value
    if (value instanceof Drawing && domain !== 'input') throw new Error(`${value.name} is a drawing, not a command argument`)
    if (domain === 'measure') return projected(value)
    if (!scalar) return value
    if (finiteScalar(value)) return domain === 'angle' ? value : projected(value)
    const expr = literal ? spellingOf(value) : source
    return measure(value, { as: consumerOf(state), expr })
}

export function acquireArgument(child, scope, state, domain, target, read, reader) {
    return retryBlocked(() => acquireArgumentSync(child, scope, state, domain, target, read, reader))
}

function projectPosition(subject, deps) {
    return retryBlocked(() => {
        const evaluator = deps.mathEvaluator
        const at = isBeing(subject)
            ? evaluator?.resolveSubjectFacet?.(subject, 'position')
            : evaluator?.resolveExternal?.(`${subject}.position`)
        return Array.isArray(at) && at.length === 3 ? [...at] : at
    })
}

const refusePoint = (value, state) => measure(value, { as: consumerOf(state), expr: 'coordinate target' })

function validateVector(value, state) {
    if (value.length === 0) return refusePoint(value, state)
    for (let i = 0; i < Math.min(value.length, 3); i++) {
        if (!(i in value) || value[i] == null || !finiteScalar(value[i])) return refusePoint(value, state)
    }
    return value
}

function completePoint(components, cursorHeight, state) {
    const point = toSpace(components, cursorHeight)
    if (point) return point
    const bad = components.map(projected).find(x => conditionOf(x) !== FINITE)
    return refusePoint(bad ?? components, state)
}

export function* bindTarget(raw, state, readCursorHeight, spec) {
    const parts = raw.map(unwrapSingleton)
    const only = parts.length === 1 ? parts[0] : null
    const subject = referent(only)
    if (subject || typeof only === 'string') {
        state.reuseStroke = false
        const away = isReversed(only)
        if (away && !spec.bearing) throw new Error('a reversed bearing is not a destination')
        const at = yield* projectPosition(subject ?? only, state.deps)
        return away ? [at, true] : [at]
    }
    return [pointFrom(parts, state, readCursorHeight)]
}

function pointFrom(parts, state, readCursorHeight) {
    if (parts.length === 1 && Array.isArray(parts[0])) {
        return completePoint(validateVector(parts[0], state), readCursorHeight(), state)
    }
    if (parts.some(value => referent(value) || Array.isArray(value))) {
        throw new Error('a coordinate target takes one point or its components, not both')
    }
    const height = readCursorHeight()
    return completePoint([parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? height], height, state)
}

export function* bindDisplay(value, hole, display, state) {
    if (!display || hole !== 'word' || !isBeing(value)) return value
    return (yield* projectPosition(value, state.deps)) ?? value
}

export function readPointArgs(nodes, scope, state, command) {
    return retryBlocked(() => {
        const evaluator = state.deps.mathEvaluator
        const baseRevision = evaluator.beginObservation(command)
        if (baseRevision === undefined) return null
        try {
            return { args: nodes.map(node => evaluateExpr(node.value, scope, state.deps)), baseRevision }
        } finally {
            evaluator.endObservation()
        }
    })
}
