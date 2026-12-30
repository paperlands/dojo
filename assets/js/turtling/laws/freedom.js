import { accumulate, one, zero } from '../mafs/polynomial.js'
import { ratioMul, ratioAdd, ratioDiv, ratioNeg, rationalOfValue as scalar } from '../mafs/rational.js'
import { minimumNorm, affineCoefficients } from './affine.js'
import { chart, scaleOf } from './equality.js'
import { axisBound, meetAll, nearest, SPACE } from './meet.js'
import { finite3, cross, len } from './vec3.js'
import { ACCEPT_TOL } from './realize.js'

const axes = [0, 1, 2]
const constant = -1
export const sharedEquation = law => law.feature === 'equation' && law.endpoints?.length > 1

function system(laws, ids, worldOf) {
    if (laws.some(l => l.endpoints.some(id => !ids.includes(id) && !finite3(worldOf(id))))) return null
    const origins = ids.map(worldOf)
    if (!origins.every(finite3)) return null
    const rows = [], bounds = []
    function row(c = zero) {
        const terms = new Map()
        if (c.numerator) terms.set(constant, c)
        return terms
    }
    function add(terms, id, j, q) {
        if (!q.numerator) return
        const index = ids.indexOf(id)
        if (index < 0) accumulate(terms, constant, ratioMul(q, scalar(worldOf(id)[j])))
        else accumulate(terms, 3*index+j, q)
    }
    for (const law of laws) {
        if (!law.endpoints.some(id => ids.includes(id))) continue
        const { references, value, axis, op } = law.expression
        if (law.feature === 'equation') {
            const eq = row(value.constant)
            references.forEach((id,i) => axes.forEach(j => add(eq, id, j, value.blocks[i][j])))
            rows.push(eq)
        } else if (law.feature === 'coordinate') {
            const eq = row(scalar(op === '>=' ? value : -value))
            add(eq, references[0], 'xyz'.indexOf(axis), op === '>=' ? ratioNeg(one) : one)

            if (op === '=') rows.push(eq)
            else bounds.push(eq)
        } else if (law.feature === 'affine' && !law.expression.live && !law.witnesses?.length) {
            const weights = affineCoefficients(law.expression)
            for (const j of axes) {
                const eq = row()
                for (const [id,w] of weights) add(eq, id, j, scalar(w))
                rows.push(eq)
            }
        } else return null
        if (rows.length + bounds.length > 64) return null
    }
    return { rows, bounds, origins }
}

function projectBounds(bounds, width) {
    for (let j = 3; j < width; j++) {
        const lower = [], upper = [], rest = []
        for (const bound of bounds) {
            if (!bound.has(j)) rest.push(bound)
            else (bound.get(j).numerator > 0n ? upper : lower).push(bound)
        }
        if (lower.length * upper.length + rest.length > 64) return null
        for (const a of lower) for (const b of upper) {
            const reduced = new Map(a)
            const k = ratioNeg(ratioDiv(a.get(j), b.get(j)))
            for (const [i,q] of b) accumulate(reduced, i, ratioMul(k,q))
            rest.push(reduced)
        }
        bounds = rest
    }
    return bounds
}
function eliminate(rows, bounds, width) {
    const remaining = new Set(rows)
    for (let j = 3; j < width; j++) {
        const pivot = rows.find(r => remaining.has(r) && r.has(j))
        if (!pivot) continue
        remaining.delete(pivot)
        for (const r of [...rows, ...bounds]) {
            if (r === pivot || !r.has(j)) continue
            const factor = ratioNeg(ratioDiv(r.get(j), pivot.get(j)))
            for (const [k,q] of pivot) accumulate(r, k, ratioMul(q, factor))
        }
    }
    const guards = projectBounds(bounds, width)
    if (!guards) return null
    const cuts = []
    for (const row of remaining) {
        const coefficients = axes.map(j => row.get(j) ?? zero)
        if (coefficients.some(q => q.numerator)) cuts.push(chart(coefficients, row.get(constant) ?? zero).locus)
    }
    for (const bound of guards) {
        const columns = [...bound.keys()].filter(j => j !== constant)
        if (!columns.length) continue
        const [axis] = columns
        if (columns.length !== 1 || axis >= 3) return null
        const q = bound.get(axis)
        const edge = Number(ratioDiv(ratioNeg(bound.get(constant) ?? zero), q))
        cuts.push(axisBound(axis, q.numerator > 0n ? '<=' : '>=', edge))
    }
    return { cuts, lift: rows.filter(r => !remaining.has(r)) }
}

function recover(ids, origins, rows, hand, bounds) {
    if (!bounds.length) return closest(ids, origins, rows, hand)
    const at = (poses, j) => poses.get(ids[Math.floor(j/3)])[j%3]
    let best = null, distance = Infinity, budget = 64
    function face(equations, remaining) {
        if (--budget < 0) return
        const answer = closest(ids, origins, equations, hand)
        if (!answer) return
        const move = Math.hypot(...ids.flatMap((id,i) => axes.map(j => answer.get(id)[j] - origins[i][j])))
        if (move >= distance) return
        const violated = remaining.filter(r => {
            let gap = 0
            for (const [j,q] of r) gap += Number(q) * (j === constant ? 1 : at(answer,j))
            return gap > ACCEPT_TOL
        })
        if (!violated.length) {
            best = answer
            distance = move
        }
        for (const bound of violated)
            face([...equations, bound], remaining.filter(r => r !== bound))
    }
    face(rows, bounds)
    return budget < 0 ? null : best
}

function closest(ids, origins, rows, hand) {
    const start = origins.flat()
    if (hand) start.splice(0, 3, ...hand)
    const skip = hand ? 3 : 0
    const equations = [], singles = new Map()
    for (const row of rows) {
        let residual = row.get(constant) ?? zero
        const columns = [], coefficients = []
        for (const [j, q] of row) {
            if (j === constant || !q.numerator) continue
            if (start[j]) residual = ratioAdd(residual, ratioMul(q, scalar(start[j])))
            if (j >= skip) {
                columns.push(j)
                coefficients.push(q)
            }
        }
        if (!columns.length) {
            if (Math.abs(Number(residual)) > ACCEPT_TOL) return null
            continue
        }
        equations.push({ columns, coefficients, residual })
        if (columns.length === 1)
            singles.set(columns[0], -Number(ratioDiv(residual, coefficients[0])))
    }
    const change = singles.size === equations.length ? start.map((_, j) => singles.get(j) ?? 0)
        : minimumNorm(equations.map(({ columns, coefficients, residual }) => {
            const { pivot, row: a, length } = scaleOf(coefficients)
            const dense = Array(start.length + 1).fill(0)
            for (let i = 0; i < columns.length; i++) dense[columns[i]] = a[i] / length
            dense[start.length] = -Number(ratioDiv(residual, pivot)) / length
            return dense
        }), start.length, { skip, reorthogonalize: true })
    if (!change?.every(Number.isFinite)) return null
    const worlds = new Map()
    for (const [i,id] of ids.entries()) {
        const at = axes.map(j => start[3*i+j] + change[3*i+j])
        if (!finite3(at)) return null
        worlds.set(id, at)
    }
    return worlds
}

function bounded(solve) {
    try { return solve() }
    catch (error) {
        if (error.message === 'Coefficient limit exceeded' || error.message === 'The plane is outside the representable range') return null
        throw error
    }
}
export function placement(laws, ids, worldOf) {
    if (ids.length > 16) return null
    return bounded(() => {
        const task = system(laws, ids, worldOf)
        return task && recover(ids, task.origins, task.rows, null, task.bounds)
    })
}

export function roundPartner(term, writer, partner, cuts, round, worldOf) {
    if (round.kind !== 'sphere' && (round.kind !== 'circle' || round.keep || round.parts)) return null
    const { references, value } = term
    const i = references.indexOf(writer), j = references.indexOf(partner)
    if (i < 0 || j < 0 || references.length !== 2) return null
    const carried = axes.filter(k => value.blocks[i][k].numerator)
    if (carried.length !== 1) return null
    const [axis] = carried, coefficient = value.blocks[i][axis]
    const gain = value.blocks[j].map(q => Number(ratioDiv(q, coefficient)))
    const middle = value.slice(references, { writerId: writer, worldOf: () => round.center })
    if (!middle || !finite3(gain)) return null
    const width = round.radius * len(round.normal ? cross(round.normal, gain) : gain)
    const centre = middle.point[axis]
    const locus = meetAll([...cuts, axisBound(axis, '>=', centre-width), axisBound(axis, '<=', centre+width)])
    const before = worldOf(partner)
    return { locus, project(wish) {
        const hand = nearest(locus, wish, { keep: worldOf(writer) })
        if (!hand.ok) return null
        const section = value.slice(references, { writerId: partner, worldOf: () => hand.at })
        if (!section) return null
        const answer = nearest(meetAll([section, round]), before, { keep: before })
        return answer.ok ? new Map([[writer, hand.at], [partner, answer.at]]) : null
    } }
}
export function freedom(laws, writer, follows, worldOf, tracks = []) {
    return bounded(() => project(laws, writer, follows, worldOf, tracks))
}

function project(laws, writer, follows, worldOf, tracks) {
    const ids = new Set([writer])
    for (const law of laws) for (const id of law.endpoints) if (follows(id)) ids.add(id)
    if (ids.size > 16) return null
    const order = [...ids]
    const task = system(laws, order, worldOf)
    if (!task) return null
    const result = eliminate(task.rows, task.bounds.map(r => new Map(r)), 3*order.length)
    if (!result) return null
    const cuts = [...result.cuts, ...tracks]
    const locus = cuts.length ? meetAll(cuts) : SPACE
    return { locus, linear: !tracks.length, project(wish) {
        const hand = nearest(locus, wish, { keep: task.origins[0] })
        return hand.ok ? recover(order, task.origins, result.lift, hand.at, task.bounds) : null
    } }
}
