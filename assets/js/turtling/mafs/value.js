import { Rule } from './rule.js'
import { finiteScalar, isWide, represented } from './number.js'
import { isRatio, ratioEqual } from './rational.js'

export const KIND = 'kind'

export class Translation {
    constructor(offset) {
        this.offset = Object.freeze(offset)
        Object.freeze(this)
    }

    toString() {
        return 'translation(' + valueText(this.offset) + ')'
    }
}
export class Multivector {
    constructor(kind, dimension, coefficients) {
        this.kind = kind
        this.dimension = dimension
        this.coefficients = Object.freeze(coefficients)
        Object.freeze(this)
    }

    toString() {
        if (this.kind === 'odd') {
            const [x,y,z,t] = this.coefficients
            return `odd(${valueText([x,y,z])}, x∧y∧z: ${valueText(t)})`
        }
        const terms = this.kind === 'even' ? [valueText(this.coefficients[0])] : []
        const axis = i => this.dimension <= 3 ? 'xyz'[i] : 'e' + (i + 1)
        for (let i = 0; i < this.dimension; ++i) {
            for (let j = i + 1; j < this.dimension; ++j) {
                terms.push(`${axis(i)}∧${axis(j)}: ${valueText(this.coefficients[terms.length])}`)
            }
        }
        return `${this.kind}(${terms.join(', ') || '0'})`
    }
}

export function tupleKind(value) {
    const kind = Object.getOwnPropertyDescriptor(value, KIND)?.value
    return typeof kind === 'string' ? kind : undefined
}

export function kindOf(value) {
    if (Array.isArray(value)) return tupleKind(value) ?? 'vector'
    if (typeof value === 'number' || isWide(value) || isRatio(value)) return 'number'
    if (typeof value === 'string' || typeof value === 'boolean') return typeof value
    if (value instanceof Translation) return 'translation'
    if (value instanceof Multivector) return value.kind
    if (value instanceof Rule) return 'rule'
    return 'unknown'
}

export const tagTuple = (items, kind) => kind === undefined ? items :
    Object.defineProperty(items, KIND, { value: kind, enumerable: false })

export const asKind = (items, kind) => tagTuple([...items], kind)
export const mapTuple = (value, map) => tagTuple(value.map(map), tupleKind(value))

export const snapshotValue = value => Array.isArray(value)
    ? Object.freeze(mapTuple(value, snapshotValue)) : value

export const isTraversal = value => value?.kind === 'span' || value?.kind === 'stops'
export const isTermValue = value => finiteScalar(value) || isTraversal(value)

export function traversalText(value, render, limit = 64) {
    if (value.kind === 'span') return render(value.start) + '..' + render(value.end)
    const { values } = value
    if (values.length <= limit) return 'stops(' + values.map(render).join(', ') + ')'
    return 'stops(' + values.slice(0, 3).map(render).join(', ') + ', …, ' + render(values.at(-1)) + ') · ' + values.length
}
export function tupleText(items, render, kind = tupleKind(items)) {
    const body = items.map(render).join(', ') + (items.length === 1 ? ',' : '')
    return kind === 'point' ? '(' + body + ')' : '[' + body + ']'
}

export function valueText(value) {
    if (isTraversal(value)) return traversalText(value, valueText)
    if (value instanceof Rule) return value.operands
        ? `${value.name}(${value.operands.map(valueText).join(', ')})` : value.name
    return Array.isArray(value) ? tupleText(value, valueText) : String(represented(value))
}

export class PathValue {
    constructor(runs, image) {
        Object.defineProperty(this, KIND, { value: 'path' })
        const sealed = !image && Object.isFrozen(runs) &&
            runs.every(run => Object.isFrozen(run) && run.every(Object.isFrozen))
        const visit = image ? p => Object.freeze(image(p)) : p => Object.freeze([p[0], p[1], p[2]])
        this.runs = sealed ? runs : Object.freeze(runs.map(run => Object.freeze(run.map(visit))))
        Object.freeze(this)
    }
}

function sameRuns(a, b) {
    if (a === b) return true
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
        const left = a[i], right = b[i]
        if (left === right) continue
        if (left.length !== right.length) return false
        for (let j = 0; j < left.length; j++) {
            const p = left[j], q = right[j]
            if (!Object.is(p[0], q[0]) || !Object.is(p[1], q[1]) || !Object.is(p[2], q[2])) return false
        }
    }
    return true
}

export function sameValue(a, b) {
    if (Object.is(a, b)) return true
    if (a instanceof PathValue || b instanceof PathValue)
        return a instanceof PathValue && b instanceof PathValue && sameRuns(a.runs, b.runs)
    if (a instanceof Translation || b instanceof Translation)
        return a instanceof Translation && b instanceof Translation && sameValue(a.offset, b.offset)
    if (a instanceof Multivector || b instanceof Multivector)
        return a instanceof Multivector && b instanceof Multivector && a.kind === b.kind &&
            a.dimension === b.dimension && sameValue(a.coefficients, b.coefficients)
    if (a instanceof Rule || b instanceof Rule)
        return a instanceof Rule && b instanceof Rule && a.entry === b.entry && sameValue(a.operands, b.operands)
    if (isRatio(a) || isRatio(b)) return ratioEqual(a, b)
    if (isWide(a) || isWide(b)) return (typeof a === 'number' || typeof b === 'number') && a == b
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && kindOf(a) === kindOf(b) &&
            a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
    }
    if (a?.kind === 'span' && b?.kind === 'span') return Object.is(a.start, b.start) && Object.is(a.end, b.end)
    return a?.kind === 'stops' && b?.kind === 'stops' && sameValue(a.values, b.values)
}

export function valueKey(_, value) {
    if (Array.isArray(value)) {
        const kind = kindOf(value)
        return kind === 'vector' ? value : { kind, items: [...value] }
    }
    if (isRatio(value)) return { fraction: String(value) }
    const x = represented(value)
    return isWide(x) ? { integer: String(x) } : x
}
