import { cancel, evaluate, leading, rootsOf, splitCommon, zerosOf } from './polynomial.js'
import { isRatio, ratioCompare, rationalOfValue } from './rational.js'

export class Restriction {
    #pieces

    constructor(guards) {
        this.#pieces = disjoint(guards)
        const empty = this.#pieces[0]?.count === Infinity
        this.complete = empty || !guards.includes(null)
        this.excludedCount = this.complete && this.#pieces.every(piece => piece.count !== null)
            ? this.#pieces.reduce((n, piece) => n + piece.count, 0) : null
        this.rank = partition(this.#pieces)
        Object.freeze(this)
    }

    onSpan(start, end) {
        const rank = this.rank
        if (!rank || this.excludedCount === Infinity || start === end) return rank
        const lo = Math.min(start, end), hi = Math.max(start, end)
        function bracket(a, b, left, right, depth) {
            if (left !== null && left === right) return () => left
            const mid = a / 2 + b / 2
            if (!depth || mid <= a || mid >= b) return rank
            const center = rank(mid)
            const lower = bracket(a, mid, left, center, depth-1)
            const upper = bracket(mid, b, center, right, depth-1)
            return x => x < mid ? lower(x) : x > mid ? upper(x) : center
        }
        const inside = bracket(lo, hi, rank(lo), rank(hi), 5)
        return x => typeof x === 'number' && x >= lo && x <= hi ? inside(x) : rank(x)
    }
    meet(other) {
        if (other === this || other.excludedCount === 0) return this
        if (this.excludedCount === 0) return other
        const guards = [...this.#pieces, ...other.#pieces].map(piece => piece.terms)
        if (!this.complete || !other.complete) guards.push(null)
        return new Restriction(guards)
    }

    allows(input) {
        const x = rationalOfValue(input)
        if (!x) return null
        if (this.#pieces.some(({ terms }) => !evaluate(terms, x).numerator)) return false
        return this.complete ? true : null
    }

    admittedZeros(terms) {
        let remaining = zerosOf(terms).terms
        for (const piece of this.#pieces) remaining = cancel(remaining, piece.terms)[0]
        return zerosOf(remaining)
    }

    names() {
        if (!Number.isFinite(this.excludedCount)) return null
        const lists = this.#pieces.map(rationalNames)
        return lists.includes(null) ? null : lists.flat().sort(ratioCompare)
    }

    compare(other, common = this.meet(other)) {
        const total = common.excludedCount
        if (total === null || this.excludedCount === null || other.excludedCount === null) return {}
        if (this.excludedCount === total && other.excludedCount === total) return { sameDomain: true }
        const witness = common.#pieces.flatMap(piece => rationalNames(piece) ?? [])
            .sort(ratioCompare).find(x => this.allows(x) !== other.allows(x))
        return { sameDomain: false, witness }
    }
}

export function rationalNames(roots) {
    if (roots.count === 0) return []
    if (!Number.isFinite(roots.count) || leading(roots.terms).length > 2) return null
    try {
        const names = rootsOf(roots.terms)
        return names?.every(isRatio) ? names.sort(ratioCompare) : null
    } catch { return null }
}

function disjoint(guards) {
    const excluded = []
    for (const terms of new Set(guards)) {
        if (!terms) continue
        if (!terms.size) return [zerosOf(terms)]
        if (!leading(terms)) continue
        try {
            let fresh = zerosOf(terms)
            for (let i = excluded.length - 1; i >= 0 && fresh.count; i--) {
                const prior = excluded[i]
                if (!prior.rank) continue
                const split = splitCommon(fresh.terms,prior.terms)
                if (!split) continue
                const [left,right,common] = split
                if (leading(right)) {
                    const refined = [right,common].map(zerosOf).filter(piece => piece.count)
                    excluded.splice(i,1,...refined)
                }
                fresh = zerosOf(left)
            }
            if (fresh.count) excluded.push(fresh)
        } catch {
            excluded.push({ terms, count: null })
        }
    }
    return excluded
}

function partition(excluded) {
    const pieces = excluded.filter(piece => piece.rank)
    if (!pieces.length) return null
    return input => {
        const x = rationalOfValue(input)
        let side = 0
        for (const piece of pieces) {
            const changes = piece.rank(x)
            if (changes === null) return null
            side += changes
        }
        return side
    }
}
