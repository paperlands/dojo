import { isBeing } from './frame.js'
import { Drawing } from './bindings.js'
import { conditionOf, FINITE, measure, spellingOf } from './numerics.js'
import { evalOrBlock, evaluateExpr, retryBlocked } from './expressions.js'

export const consumerOf = state => state.strict ? 'construction' : state.rehearsal ? 'vocabulary' : 'walk'
export const holeDomain = (holes, i) => holes?.[i] ?? 'measure'
export const isTargetCall = spec => spec?.holes?.length === 1 && spec.holes[0] === 'target'

const unwrapSingleton = value => Array.isArray(value) && value.length === 1 && (0 in value)
    && !Array.isArray(value[0]) && conditionOf(value[0]) === FINITE ? value[0] : value

function admit(value, expr, domain, state) {
    if (value instanceof Drawing && domain !== 'input') throw new Error(`${value.name} is a drawing, not a command argument`)
    if (domain !== 'finite') return value
    const scalar = unwrapSingleton(value)
    return conditionOf(scalar) === FINITE ? scalar : measure(scalar, { as: consumerOf(state), expr })
}

const IDENT_RE = /^[A-Za-z_][\w-]*$/

export function acquireArgumentSync(child, scope, state, domain, target, read) {
    if (child?.type === 'Value') {
        return target ? child.value : admit(child.value, spellingOf(child.value), domain, state)
    }
    const source = typeof child === 'string' ? child : child?.value
    if (typeof source === 'string' && IDENT_RE.test(source) && !Object.hasOwn(scope ?? {}, source)) {
        const being = state.deps.mathEvaluator.resolveSubject?.(source)
        if (being) return being
        if (domain === 'input' && Object.hasOwn(state.functions, source)) {
            const { mathParser, mathEvaluator } = state.deps
            if (!mathParser.isConstant?.(source) && !mathEvaluator.namespace_check(source)) {
                const value = mathEvaluator.resolveExternal?.(source)
                if (value !== undefined) return value
                const fn = state.functions[source]
                return fn instanceof Drawing ? fn : new Drawing(source, fn.parameters, fn.body)
            }
        }
    }
    if (read) {
        const { value, error } = read()
        if (error) throw error
        return admit(value, source, domain, state)
    }
    return admit(evaluateExpr(source, scope, state.deps, domain), source, domain, state)
}

export function acquireArgument(child, scope, state, domain, target, read) {
    return retryBlocked(() => acquireArgumentSync(child, scope, state, domain, target, read))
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
        if (!(i in value) || value[i] == null || conditionOf(value[i]) !== FINITE) return refusePoint(value, state)
    }
    return value
}

function completePoint(components, cursorHeight, state) {
    const point = [components[0] ?? 0, components[1] ?? 0, components[2] ?? cursorHeight]
    const bad = point.find(component => conditionOf(component) !== FINITE)
    return bad === undefined ? point : refusePoint(bad, state)
}

export function* bindTarget(raw, state, readCursorHeight) {
    const parts = raw.map(unwrapSingleton)
    if (parts.length === 1 && (isBeing(parts[0]) || typeof parts[0] === 'string')) {
        return yield* projectPosition(parts[0], state.deps)
    }
    if (parts.length === 1 && Array.isArray(parts[0])) {
        return completePoint(validateVector(parts[0], state), readCursorHeight(), state)
    }
    if (parts.some(value => isBeing(value) || Array.isArray(value))) {
        throw new Error('a coordinate target takes one point or its components, not both')
    }
    return completePoint(parts, readCursorHeight(), state)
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
