import { isTraversal, kindOf, sameValue, traversalText, tupleText } from '../turtling/mafs/value.js'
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
    if (isTraversal(value)) return traversalText(value, formatReading, 8)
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

export const singleReading = values => values.length > 2 && values.every(v => sameReading(v, values[0]))
export const REEL_SIZE = 3
export function procession(values) {
    if (singleReading(values)) return formatReading(values[0])
    const first = values.slice(0, REEL_SIZE).map(formatReading).join(' · ')
    return values.length > REEL_SIZE ? first + ' …' : first
}

const observations = new WeakMap()

export function observeVisit(state, comparison = null) {
    if (!state || state.phase === 'idle' || state.phase === 'stale' || comparison?.unaligned) return null
    const series = comparison ?? state
    const cached = observations.get(state)
    if (cached?.series === series) return cached.observation

    const { term, line, visitIndex: index, selectedSighting } = state
    const count = state.phase === 'active' ? state.visits.length : state.values.length
    const pending = state.following && !selectedSighting
    const reading = pending ? { number: '…', holding: true } : seriesReading(series, index)
    const kind = reading.holding ? 'pending' : reading.preview ? 'preview'
        : state.caller ? 'trial' : index == null ? 'overview' : 'recorded'
    const sighting = kind === 'recorded' ? selectedSighting ?? null : null
    const observation = Object.freeze({
        kind, term, line, index, count, sighting, atMs: sighting?.atMs ?? null,
        value: reading.holding ? null : series.values[index] ?? null,
        reading: Object.freeze(reading),
    })
    if (Object.isFrozen(state) && Object.isFrozen(series)) observations.set(state, { series, observation })
    return observation
}
export function seriesReading({ values, ghost, preview, phase, holding = phase === 'holding' }, at) {
    if (at === null) {
        if (holding && !preview) return { number: '…', holding: true }
        const number = procession(values)
        if (!preview) return { number }
        const old = ghost && procession(ghost)
        if (old === number) return { number, preview }
        return { number, preview, old, join: old ? ' ⇢ ' : '' }
    }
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
