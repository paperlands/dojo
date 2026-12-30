import { finite3 } from './vec3.js'
import { ACCEPT_TOL } from './realize.js'
import { dyadicUnits, dyadicValue } from '../mafs/dyadic.js'

export function affineImage(plan, source, origin) {
    const zero = [0, 0, 0]
    const responses = zero.map((_, axis) => {
        const unit = zero.with(axis, 1)
        return plan.project({ worldOf: id => id === source ? unit : zero })
    })
    return (id, position) => {
        const gain = responses.map((response, i) => response?.get(id)?.[i])
        const at = (x, i) => position[i] + (gain[i] ?? 0) * (x - origin[i])
        return { gain, at }
    }
}

export function balancedWeights(weights) {
    let sum = 0n, size = 0
    for (const weight of weights) {
        if (!Number.isFinite(weight)) return false
        sum += dyadicUnits(weight)
        size += Math.abs(weight)
    }
    return sum === 0n && Number.isFinite(size)
}

export function exactCoefficients({ references, value }) {
    const row = new Map()
    for (const [i, id] of references.entries()) {
        row.set(id, (row.get(id) ?? 0n) + dyadicUnits(value[i]))
    }
    for (const [id, c] of row) if (!c) row.delete(id)
    return row
}

export function affineCoefficients(term) {
    return new Map([...exactCoefficients(term)].map(([id, units]) => [id, dyadicValue(units)]))
}

export function affineSums({ references, value }, read) {
    const sums = [0n, 0n, 0n]
    for (const [i, id] of references.entries()) {
        const at = read(id)
        if (!finite3(at)) return null
        const weight = dyadicUnits(value[i])
        for (let j = 0; j < 3; j++) sums[j] += weight * dyadicUnits(at[j])
    }
    return sums
}

export function affineResidual(term, read) {
    const sums = affineSums(term, read)
    if (!sums) return NaN
    const norm = dyadicUnits(Math.hypot(...affineCoefficients(term).values()) || 1)
    return Math.hypot(...sums.map(n => dyadicValue(n, norm)))
}

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0)

export function minimumNorm(equations, width, { skip = 0, tolerance = ACCEPT_TOL, reorthogonalize = false } = {}) {
    const basis = []
    for (const row of equations) {
        const a = row.slice(skip, -1)
        let b = row.at(-1)
        for (let pass = 0; pass < (reorthogonalize ? 2 : 1); pass++) for (const [u, v] of basis) {
            const k = dot(a, u)
            for (let i = 0; i < a.length; i++) a[i] -= k * u[i]
            b -= k * v
        }
        const norm = Math.hypot(...a)
        if (norm <= 1e-10) {
            if (Math.abs(b) > tolerance) return null
            continue
        }
        basis.push([a.map(v => v / norm), b / norm])
    }
    const change = Array(width).fill(0)
    for (const [u, v] of basis) for (let i = 0; i < u.length; i++) change[skip + i] += v * u[i]
    return change
}

export function affineProject(terms, read, axesOf, witnesses = new Set()) {
    const rows = terms.map(affineCoefficients)
    const positions = new Map()
    for (const term of terms) for (const id of term.references) {
        if (positions.has(id)) continue
        const at = read(id)
        if (!finite3(at)) return null
        positions.set(id, at)
    }
    if (rows.length > 32 || positions.size > 32) return null
    const result = new Map([...positions].filter(([id]) => axesOf(id).length > 0).map(([id, at]) => [id, [...at]]))
    for (let j = 0; j < 3; j++) {
        const movable = [...result.keys()].filter((id) => axesOf(id).includes(j))
        const locals = movable.filter(id => witnesses.has(id)), ports = movable.filter(id => !witnesses.has(id))
        const ids = [...locals, ...ports]
        const equations = []
        for (const terms of rows) {
            const scale = Math.hypot(...terms.values())
            if (scale === 0) continue
            const origin = positions.get(terms.keys().next().value)[j]
            let rhs = 0
            for (const [id, c] of terms) rhs -= (c / scale) * (positions.get(id)[j] - origin)
            equations.push([...ids.map(id => (terms.get(id) ?? 0) / scale), rhs])
        }
        const alreadySatisfied = equations.every(eq => Math.abs(eq.at(-1)) <= 1e-12)

        const pivots = []
        for (let i = 0; i < locals.length; i++) {
            let best = -1
            for (let k = 0; k < equations.length; k++) {
                if (best < 0 || Math.abs(equations[k][i]) > Math.abs(equations[best][i])) best = k
            }
            if (best < 0 || Math.abs(equations[best][i]) <= 1e-10) return null
            const [pivot] = equations.splice(best, 1)
            const normalized = pivot.map(x => x / pivot[i])
            pivots.push(normalized)
            for (const row of equations) {
                const k = row[i]
                for (let h = i; h < row.length; h++) row[h] -= k * normalized[h]
            }
        }
        if (alreadySatisfied) continue
        const change = minimumNorm(equations, ids.length, { skip: locals.length })
        if (!change) return null
        for (let i = pivots.length - 1; i >= 0; i--) change[i] = pivots[i].at(-1) - dot(change, pivots[i])
        for (let i = 0; i < ids.length; i++) result.get(ids[i])[j] += change[i]
    }
    return [...result.values()].every(finite3) ? result : null
}
