import { dyadicUnits, dyadicValue } from '../mafs/dyadic.js'
import { unitAxis } from './vec3.js'

const refuse = reason => Object.freeze({ ok: false, reason })
const vector = x => Array.isArray(x) && x.length === 3 && [x[0], x[1], x[2]].every(Number.isFinite)
const laws = new WeakSet()

function participants(ids) {
    if (!Array.isArray(ids) || !Array.from(ids).every(Number.isSafeInteger) || new Set(ids).size !== ids.length) {
        throw new TypeError('a transition needs distinct participant ids on each side')
    }
    return Object.freeze([...ids])
}

export function transitionLaw({ before, after = before, balances }) {
    const left = participants(before), right = participants(after)
    if (!(left.length || right.length) || !Array.isArray(balances) || !balances.length) {
        throw new TypeError('a transition needs participants and balances')
    }
    const terms = Array.from(balances, ({ quantity, along, exchange = 0, tolerance = 0 }) => {
        if (typeof quantity !== 'string' || !quantity || !Number.isFinite(tolerance) || tolerance < 0 ||
            !(Number.isFinite(exchange) || vector(exchange))) throw new TypeError('invalid balance')
        if (along !== undefined) {
            const axis = vector(along) && unitAxis(along)
            if (!axis || !Number.isFinite(exchange)) throw new TypeError('an axial balance needs a direction and a scalar exchange')
            return Object.freeze({ quantity, along: Object.freeze([...along]), exchange, tolerance })
        }
        return Object.freeze({ quantity, exchange: vector(exchange) ? Object.freeze([...exchange]) : exchange, tolerance })
    })
    const closed = terms.every(({ exchange }) => Array.isArray(exchange) ? exchange.every(x => x === 0) : exchange === 0)
    const law = Object.freeze({ before: left, after: right, balances: Object.freeze(terms), closed })
    laws.add(law)
    return law
}

export function converseTransition(law) {
    if (!laws.has(law)) throw new TypeError('invalid transition law')
    const negate = x => x === 0 ? x : -x
    const balances = law.balances.map(({ exchange, ...term }) => ({
        ...term, exchange: Array.isArray(exchange) ? exchange.map(negate) : negate(exchange),
    }))
    return transitionLaw({ before: law.after, after: law.before, balances })
}

function index(rows, ids) {
    if (!Array.isArray(rows) || rows.length !== ids.length) return null
    const readings = new Map()
    for (const row of rows) {
        if (!row || readings.has(row.id) || !row.phase) return null
        readings.set(row.id, row.phase)
    }
    return ids.every(id => readings.has(id)) ? readings : null
}

function total(readings, quantity, width) {
    const sum = Array(width).fill(0n)
    for (const phase of readings.values()) {
        if (!Object.hasOwn(phase, quantity)) return null
        const value = phase[quantity]
        if (width === 1 ? !Number.isFinite(value) : !vector(value)) return null
        for (let i = 0; i < width; i++) sum[i] += dyadicUnits(width === 1 ? value : value[i])
    }
    return sum
}

export function judgeTransition(law, before, after) {
    if (!laws.has(law)) return refuse('invalid-transition')
    const left = index(before, law.before), right = index(after, law.after)
    if (!left || !right) return refuse('participant-mismatch')
    const balances = []
    for (const term of law.balances) {
        const { quantity, along, exchange, tolerance } = term
        const width = along || Array.isArray(exchange) ? 3 : 1
        const a = total(left, quantity, width), b = total(right, quantity, width)
        if (!a || !b) return refuse('unmeasured-balance')
        const delta = b.map((x, i) => x - a[i])
        const scale = along ? dyadicUnits(1) : 1n
        const axis = along && unitAxis(along)
        const measured = axis ? [delta.reduce((sum, x, i) => sum + x * dyadicUnits(axis[i]), 0n)] : delta
        const expected = Array.isArray(exchange) ? exchange : [exchange]
        const errors = measured.map((x, i) => x - dyadicUnits(expected[i]) * scale)
        const limit = dyadicUnits(tolerance) * scale
        const ok = errors.reduce((sum, x) => sum + x * x, 0n) <= limit * limit
        const residual = errors.map(x => dyadicValue(x, scale))
        if (!residual.every(Number.isFinite)) return refuse('unmeasured-balance')
        balances.push(Object.freeze({ ...term, ok, residual: residual.length === 1 ? residual[0] : Object.freeze(residual) }))
    }
    const ok = balances.every(term => term.ok)
    return Object.freeze({
        ok, reason: ok ? null : 'balance-conflict',
        retained: Object.freeze(law.before.filter(id => right.has(id))),
        born: Object.freeze(law.after.filter(id => !left.has(id))),
        retired: Object.freeze(law.before.filter(id => !right.has(id))),
        balances: Object.freeze(balances),
    })
}
