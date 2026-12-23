import { Rule } from './rule.js'
import { isWide, represented } from './number.js'
import { isRatio, ratioEqual } from './rational.js'

export const KIND = 'kind'

export function tupleKind(value) {
    const kind = Object.getOwnPropertyDescriptor(value, KIND)?.value
    return typeof kind === 'string' ? kind : undefined
}

export function kindOf(value) {
    if (Array.isArray(value)) return tupleKind(value) ?? 'vector'
    if (typeof value === 'number' || isWide(value) || isRatio(value)) return 'number'
    if (typeof value === 'string' || typeof value === 'boolean') return typeof value
    if (value instanceof Rule) return 'rule'
    return 'unknown'
}

export const tagTuple = (items, kind) => kind === undefined ? items :
    Object.defineProperty(items, KIND, { value: kind, enumerable: false })

export const asKind = (items, kind) => tagTuple([...items], kind)
export const mapTuple = (value, map) => tagTuple(value.map(map), tupleKind(value))

export const snapshotValue = value => Array.isArray(value)
    ? Object.freeze(mapTuple(value, snapshotValue)) : value

export function tupleText(items, render, kind = tupleKind(items)) {
    const body = items.map(render).join(', ') + (items.length === 1 ? ',' : '')
    return kind === 'point' ? '(' + body + ')' : '[' + body + ']'
}

export function valueText(value) {
    if (value instanceof Rule) return value.operands
        ? `${value.name}(${value.operands.map(valueText).join(', ')})` : value.name
    return Array.isArray(value) ? tupleText(value, valueText) : String(represented(value))
}

export function sameValue(a, b) {
    if (Object.is(a, b)) return true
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
