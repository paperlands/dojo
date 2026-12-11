import { dyadicUnits } from '../turtling/mafs/dyadic.js'

const freeze = Object.freeze
export const EXACT = freeze({ kind: 'exact' })
export const RELATIVE = freeze({ kind: 'relative', rel: 1e-9, abs: 0 })

export function policyOf(policy) {
    if (policy == null || policy === RELATIVE) return RELATIVE
    if (policy.kind === 'exact') return EXACT
    if (policy.kind === 'relative' && Number.isFinite(policy.rel) && policy.rel >= 0
        && Number.isFinite(policy.abs) && policy.abs >= 0) {
        return freeze({ kind: 'relative', rel: policy.rel, abs: policy.abs })
    }
    return null
}

export const toleranceOf = (scale, policy) => policy.kind === 'exact' ? 0 : policy.rel * scale + policy.abs
export const stepBalance = (a, b, c) => 2n * dyadicUnits(b) - dyadicUnits(a) - dyadicUnits(c)
export const measure = (values, residual, scale) => freeze({ values: freeze(values), residual, scale })
export const verdict = (status, reason, measurement, policy, binding) =>
    freeze({ status, reason, measurement, policy, ...(binding !== undefined ? { binding } : {}) })

const precedence = { 'not-applicable': 0, holds: 1, 'holds-so-far': 2, waiting: 3, unavailable: 4, misses: 5 }
export const stronger = (a, b) => precedence[a.status] > precedence[b.status] ||
    (a.status === b.status && a.reason != null && (b.reason == null || a.reason < b.reason))

export function allRows(rows, binding, policy) {
    let result = { status: 'not-applicable' }
    let held = null, measuredHolds = 0, minResidual = Infinity
    for (const row of rows) {
        const raw = row(binding, policy)
        const answer = raw === true ? { status: 'holds' } : raw === false ? { status: 'misses' } : raw
        if (stronger(answer, result)) result = answer
        const measurement = answer.measurement
        if (answer.status === 'misses' && Number.isFinite(measurement?.residual)) {
            minResidual = Math.min(minResidual, measurement.residual)
        }
        if (answer.status === 'holds' && measurement != null) {
            measuredHolds++
            held = measurement
        }
    }
    return { status: result.status, reason: result.reason ?? null,
        measurement: result.status === 'holds' && measuredHolds === 1 ? held : null,
        minResidual: Number.isFinite(minResidual) ? minResidual : null,
    }
}
