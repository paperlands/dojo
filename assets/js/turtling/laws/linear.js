import { affineOperators } from '../mafs/tower.js'
import { finiteScalar, projected, scalarOperations } from '../mafs/number.js'

function scalar(a, op, b) {
    if (a == null || b == null) return null
    const value = scalarOperations[op](a, b)
    if (!finiteScalar(value)) throw new Error('a ratio must be finite')
    return value
}

const numeric = { scalar, literal: x => x, weight: projected, one: 1, zero: 0, isZero: x => x === 0 || x === 0n }
const kindOf = term => term?.weights ? term.kind : 'number'

export const affineKind = (left, op, right) =>
    affineOperators.find(([symbol, x, y]) => symbol === op && x === left && y === right)?.[3]

function combine(a, op, b, { scalar, one, zero, isZero }) {
    if (op === '/' && isZero(b)) throw new Error('a ratio cannot divide by zero')
    const left = kindOf(a), right = kindOf(b)
    if (left === 'number' && right === 'number') return scalar(a, op, b)
    const kind = affineKind(left, op, right)
    if (!kind) throw new Error(`cannot combine ${left} ${op} ${right}`)
    if (op === '+' || op === '-') {
        const negate = x => scalar(zero, '-', x)
        const tail = op === '+' ? b.weights : b.weights.map(negate)
        const vectors = op === '-' && a.leaf != null && b.leaf != null
            ? [{ index: a.leaf, factor: one }]
            : a.vectors.concat(op === '+' ? b.vectors : b.vectors.map(({ index, factor }) => ({ index, factor: negate(factor) })))
        return { kind, weights: a.weights.concat(tail), vectors }
    }
    const [form, factor] = left === 'number' ? [b, a] : [a, b]
    const by = x => scalar(x, op, factor)
    return { kind, weights: form.weights.map(by),
        vectors: form.vectors.map(({ index, factor }) => ({ index, factor: by(factor) })) }
}

export function linearForm(form, read, locate, arithmetic = numeric) {
    const affine = form.length === 2
    const subjects = [], sections = [], factors = []
    const { weight } = arithmetic
    function section(first, vectors) {
        const terms = vectors.map(({ index, factor }) => Object.freeze({ index, factor: weight(factor) }))
        sections.push(Object.freeze({ first, end: subjects.length, vectors: Object.freeze(terms) }))
    }
    function visit(node) {
        const first = subjects.length
        const result = evaluate(node)
        if (affine) {
            locate?.(node, sections.length)
            section(first, result?.vectors ?? [])
        }
        return result
    }
    function evaluate(node) {
        const { type, value, children } = node
        if (type === 'literal' && finiteScalar(value)) return arithmetic.literal(value)
        if (type === 'operand' && /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)?$/.test(value)) {
            const suffix = affine ? '.position' : '.turn'
            if (value.endsWith(suffix)) {
                subjects.push(value.slice(0, -suffix.length))
                return { kind: affine ? 'point' : 'vector', weights: [arithmetic.one], vectors: [], leaf: subjects.length - 1 }
            }
            if (affine && value.includes('.')) throw new Error('a ratio must be a scalar')
            if (read) return arithmetic.literal(read(value))
            factors.push(value)
            return null
        }
        if (affine && type === 'vector' && [2, 3].includes(children.length) &&
            children.every(c => c.type === 'literal' && c.value === 0)) return { kind: 'vector', weights: [], vectors: [] }
        if (type === 'unary_operator' && (value === '-' || value === '+')) {
            const operand = visit(children[0])
            const kind = kindOf(operand)
            if (kind !== 'number' && !affineKind(kind, value)) throw new Error(`cannot apply ${value} to a ${kind}`)
            return value === '+' ? operand : combine(arithmetic.literal(-1), '*', operand, arithmetic)
        }
        if (type === 'operator' && Object.hasOwn(scalarOperations, value) && children.length === 2) {
            return combine(visit(children[0]), value, visit(children[1]), arithmetic)
        }
        throw new Error('expected a linear expression')
    }
    const [a, b] = form.map(visit)
    if (!subjects.length || (affine && (subjects.length > 64 || a?.kind !== b?.kind))) return null
    const row = affine ? combine(a, '-', b, arithmetic) : a
    if (row?.kind !== 'vector') return null
    if (factors.length) return { subjects, factors, form }
    if (!affine) return { subjects, weights: row.weights, form }
    section(0, a.vectors.concat(b.vectors))
    return { subjects, weights: row.weights.map(weight), sections: Object.freeze(sections), form }
}
