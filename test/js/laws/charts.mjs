import { formal } from '../../../assets/js/turtling/mafs/fraction.js'
import { zero } from '../../../assets/js/turtling/mafs/polynomial.js'
import { awayFromZero, openFlight } from './pullback.mjs'
const unresolved = Object.freeze({ kind: 'unresolved' })

function seamVisit(place, rel, inputs, options) {
    if (!place) return null
    const row = rel.residuals(inputs, place, options)
    if (row.kind !== 'residuals') return unresolved
    if (row.restriction.excludedCount === Infinity) return null
    if (!row.ok) return unresolved
    return row.residuals.every(r => !r.n.size) ? { chart: 'v', input: zero, place: [...place] } : null
}

function assemble(affine, seam) {
    if (affine.kind === 'unresolved' || seam === unresolved) return unresolved
    if (affine.kind === 'family') return { kind: 'family', affine, seam }
    const count = (affine.visits?.length ?? affine.count) + Number(seam !== null)
    const result = { kind: 'finite', count, affine, seam }
    if (affine.visits) {
        result.visits = affine.visits.map(visit => ({ chart: 'u', ...visit }))
        if (seam) result.visits.push(seam)
    }
    return result
}

export function reciprocalCharts(first, second) {
    if (typeof first?.apply !== 'function' || typeof second?.apply !== 'function') return unresolved
    const u = openFlight(first)
    const overlap = openFlight({
        apply: (t, options) => second.apply(options.operation('/', 1, t), options),
    })
    if (!Array.isArray(u.candidate) || !Array.isArray(overlap.candidate)) return unresolved
    const { sameDomain, witness } = u.restriction.meet(awayFromZero).compare(overlap.restriction)
    if (sameDomain === false) return { kind: 'incompatible', reason: 'domain', witness }
    if (!sameDomain) return unresolved
    try {
        for (const [i, coord] of u.candidate.entries()) {
            if (formal.apply('-', coord, overlap.candidate[i]).n.size)
                return { kind: 'incompatible', reason: 'coordinate', axis: 'xyz'[i] }
        }
    } catch { return unresolved }

    const v = openFlight(second)
    const admitted = v.restriction.allows(zero)
    if (admitted === null) return unresolved
    const origin = v.at(zero)
    if (admitted && !origin) return unresolved
    return {
        kind: 'charts',
        pullback(rel, inputs, options) {
            return assemble(u.pullback(rel, inputs, options), seamVisit(origin, rel, inputs, options))
        },
    }
}
