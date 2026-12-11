import { allRows, measure, policyOf, RELATIVE, stepBalance, stronger, toleranceOf, verdict } from './verdict.js'
import { dyadicValue } from '../turtling/mafs/dyadic.js'

const freeze = Object.freeze
const vec = (p) => typeof p === 'number' ? [p] : p
const finiteVec = (p, size) => Array.isArray(p) && size > 0 && p.length === size &&
    Array.from(p).every(Number.isFinite)

const judge = (status, reason, measurement, policy, binding = null) =>
    verdict(status, reason, measurement, policy, binding)

export function equalSteps(a, b, c, policy) {
    const chosen = policyOf(policy)
    if (!chosen) return judge('unavailable', 'policy', null, null)
    const u = vec(a), v = vec(b), w = vec(c)
    if (![u, v, w].every(p => finiteVec(p, u?.length))) {
        return judge('unavailable', 'non-finite', null, chosen)
    }
    const span = Math.hypot(...u.map((n, i) => w[i] - n))
    const error = u.map((n, i) => stepBalance(n, v[i], w[i]))
    const values = error.map(n => dyadicValue(n, 2n) || 0)
    const residual = Math.hypot(...values)
    const tol = toleranceOf(span, chosen)
    if (![span, residual, tol].every(Number.isFinite)) return judge('unavailable', 'non-finite', null, chosen)
    const holds = tol === 0 ? error.every(n => n === 0n) : residual <= tol
    return judge(holds ? 'holds' : 'misses', null, measure(values, residual, span), chosen)
}

function* triples(entries) {
    for (let i = 0; i < entries.length; i++) {
        for (let k = i + 1; k < entries.length; k++) {
            for (let j = 0; j < entries.length; j++) {
                if (j === i || j === k) continue
                const ends = [entries[i], entries[k]], mid = entries[j]
                yield { a: ends[0], c: ends[1], b: mid, ends, mid }
            }
        }
    }
}


export function findSome(cut, rows, policy, budget = Infinity, eligible = () => true) {
    const chosen = policyOf(policy)
    if (!cut) return judge('unavailable', 'missing-scope', null, chosen)
    if (!chosen) return judge('unavailable', 'policy', null, null)
    if (cut.coverage === 'unsettled') return judge('waiting', 'unsettled', null, chosen)
    if (cut.scope.extent === 'faulted') return judge('unavailable', 'faulted', null, chosen)
    const domain = triples(cut.entries)
    const n = cut.entries.length
    const domainSize = n < 3 ? 0 : n * (n - 1) / 2 * (n - 2)
    const cap = budget?.maxCandidates ?? budget
    let examined = 0, unresolved = null, minResidual = null
    while (examined < domainSize) {
        if (examined >= cap) return judge('waiting', 'budget-exhausted', freeze({ examined, domainSize }), chosen)
        const { value: triple } = domain.next()
        examined++
        if (!eligible(triple)) continue
        const answer = allRows(rows, triple, chosen)
        if (answer.status === 'holds') {
            return judge('holds', null, answer.measurement ?? null, chosen, freeze({
                mid: triple.mid,
                ends: freeze(triple.ends),
            }))
        }
        if (answer.status === 'misses' && answer.minResidual != null) {
            minResidual = minResidual === null ? answer.minResidual : Math.min(minResidual, answer.minResidual)
        }
        if (['unavailable', 'waiting', 'holds-so-far'].includes(answer.status) && (!unresolved || stronger(answer, unresolved))) {
            unresolved = answer
        }
    }
    const sealed = cut.scope.extent === 'sealed'
    const measurement = freeze({ examined, domainSize, ...(sealed && !unresolved ? { minResidual } : {}) })
    if (unresolved) return judge(unresolved.status === 'unavailable' ? 'unavailable' : 'waiting',
        unresolved.reason ?? 'incomplete-binding', measurement, chosen)
    if (!sealed) return judge('waiting', 'open-domain', measurement, chosen)
    return judge('misses', 'no-matching-binding', measurement, chosen)
}

export const midpointOf = (triple, policy) => equalSteps(triple.a.position, triple.b.position, triple.c.position, policy)
const distinctEnds = ({ a, c }) => {
    const u = vec(a.position), w = vec(c.position)
    return !finiteVec(u, u?.length) || !finiteVec(w, u.length) || u.some((n, i) => n !== w[i])
}

export function midpoint(cut, policy = RELATIVE, budget = Infinity) {
    return findSome(cut, [midpointOf], policy, budget, distinctEnds)
}
