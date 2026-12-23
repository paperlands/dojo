import { kindOf, sameValue, tupleText } from '../turtling/mafs/value.js'
import { finiteScalar } from '../turtling/mafs/number.js'
const peaks = new WeakMap()

export function magnitude(values) {
    if (!values) return 0
    const known = peaks.get(values)
    if (known !== undefined) return known
    let peak = 0
    for (const v of values) if (finiteScalar(v)) peak = Math.max(peak, Math.abs(Number(v)))
    peaks.set(values, peak)
    return peak
}

export function sameReading(a, b) {
    if (sameValue(a, b)) return true
    if (a?.refusal || b?.refusal) return a?.refusal?.message === b?.refusal?.message
    return Array.isArray(a) && Array.isArray(b) && kindOf(a) === kindOf(b) &&
        a.length === b.length && a.every((v, i) => sameReading(v, b[i]))
}

export function formatReading(value) {
    if (value == null) return ''
    if (value.refusal) return 'no ' + value.refusal.op
    if (Array.isArray(value)) {
        return tupleText(value, (_, i) => displayed(value, i))
    }
    if (typeof value !== 'number') return String(value)
    if (Number.isNaN(value)) return 'undefined'
    if (!Number.isFinite(value)) return value < 0 ? '−∞' : '∞'
    return String(Number(value.toPrecision(6)))
}

export const inputLabel = (caller, at) => caller.input + ' = ' + formatReading(caller.domain[at])

function displayed(values, at) {
    const v = values?.[at]
    if (Number.isFinite(v) && v !== 0 && Math.abs(v) < Number.EPSILON * Math.min(100, magnitude(values))) return '≈0'
    return formatReading(v)
}

export function procession(values) {
    const first = values.slice(0, 3).map(formatReading).join(' · ')
    return values.length > 3 ? first + ' …' : first
}

export function seriesReading({ values, ghost, preview, phase, holding = phase === 'holding' }, at) {
    if (at === null) return { number: procession(values) }
    const old = displayed(ghost, at)
    const number = displayed(values, at)
    let join = ''
    if (old) {
        if (sameReading(ghost[at], values[at]) && !values[at]?.refusal && !Number.isNaN(values[at])) join = ' = '
        else if (old === number && Number.isFinite(values[at])) join = ' ≈ '
        else join = preview ? ' ⇢ ' : ' → '
    }
    return { old, join, number: holding && !preview ? '…' : number, preview, holding: holding && !preview,
        refusal: values[at]?.refusal?.message }
}
