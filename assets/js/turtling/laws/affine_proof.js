import { affineSums, exactCoefficients } from './affine.js'
import { boundTerm } from './authored.js'
import { finite3 } from './vec3.js'
import { dyadicUnits } from '../mafs/dyadic.js'

function coefficientText(units) {
    const one = dyadicUnits(1)
    if (units % one === 0n) return String(units / one)
    const divisor = units & -units
    return `${units / divisor}/${one / divisor}`
}

const termOf = law => law?.feature === 'affine' ? boundTerm(law) : null

// Integer combination only: matching samples never constitute a proof. (D058)
export function checkAffineCombination(goal, premises, { scale = 1, weights } = {}) {
    const conclusion = termOf(goal)
    if (!conclusion || !Number.isSafeInteger(scale) || scale < 1 || !Array.isArray(premises) ||
        premises.length > 64 || !Array.isArray(weights) || weights.length !== premises.length) {
        return { status: 'unknown', reason: 'expected a bounded integer combination of affine equations' }
    }
    const terms = [...premises].map(termOf)
    if (terms.some(t => !t) || [...weights].some(w => !Number.isSafeInteger(w))) {
        return { status: 'unknown', reason: 'a premise or coefficient is not an admissible affine input' }
    }
    const remainder = new Map()
    const add = (t, weight) => {
        for (const [id, c] of exactCoefficients(t)) {
            remainder.set(id, (remainder.get(id) ?? 0n) + c * BigInt(weight))
        }
    }
    add(conclusion, -scale)
    terms.forEach((term, i) => add(term, weights[i]))
    const uncancelled = [...remainder].flatMap(([id, coefficient]) => coefficient === 0n ? []
        : [{ id, coefficient: coefficientText(coefficient) }])
    return uncancelled.length ? { status: 'not-derived', uncancelled } : { status: 'derived' }
}

// Check premises before conclusion in exact binary64; never recovers exact reals.
export function checkAffineCounterexample(goal, premises, read) {
    const conclusion = termOf(goal)
    if (!conclusion || !Array.isArray(premises) || premises.length > 64) return { status: 'unknown' }
    const terms = [...premises].map(termOf)
    if (terms.some(term => !term)) return { status: 'unknown' }
    const positions = new Map()
    for (const { references } of [conclusion, ...terms]) for (const id of references) {
        if (positions.has(id)) continue
        const at = read(id)
        if (!finite3(at)) return { status: 'unknown' }
        positions.set(id, [...at])
    }
    const holds = term => affineSums(term, id => positions.get(id)).every(n => n === 0n)
    const premise = terms.findIndex(term => !holds(term))
    if (premise !== -1) return { status: 'premise-failed', premise }
    return { status: holds(conclusion) ? 'goal-holds' : 'refuted' }
}
