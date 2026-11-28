import { affineCoefficients } from './affine.js'
import { boundTerm } from './authored.js'
import { finite3 } from './vec3.js'
import { dyadicParts } from '../mafs/dyadic.js'

const termOf = law => law?.feature === 'affine' ? boundTerm(law) : null

// Check a supplied integer combination of bound affine equations. No world or
// placement reader can turn matching samples into a proof. (D058)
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
        for (const [id, c] of affineCoefficients(t)) {
            remainder.set(id, (remainder.get(id) ?? 0n) + BigInt(c) * BigInt(weight))
        }
    }
    add(conclusion, -scale)
    terms.forEach((term, i) => add(term, weights[i]))
    const uncancelled = [...remainder].flatMap(([id, coefficient]) => coefficient === 0n ? []
        : [{ id, coefficient: String(coefficient) }])
    return uncancelled.length ? { status: 'not-derived', uncancelled } : { status: 'derived' }
}

// Reject the premises before the conclusion. Evaluate the submitted binary64
// coordinates exactly; this does not recover exact real values from a drawing.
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
        positions.set(id, at.map(value => {
            const { significand, shift } = dyadicParts(value)
            return significand << shift
        }))
    }
    const holds = term => {
        const sums = [0n, 0n, 0n]
        for (const [id, coefficient] of affineCoefficients(term)) {
            const at = positions.get(id)
            for (let axis = 0; axis < 3; axis++) sums[axis] += at[axis] * BigInt(coefficient)
        }
        return sums.every(n => n === 0n)
    }
    const premise = terms.findIndex(term => !holds(term))
    if (premise !== -1) return { status: 'premise-failed', premise }
    return { status: holds(conclusion) ? 'goal-holds' : 'refuted' }
}
