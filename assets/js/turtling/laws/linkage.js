import { affineCoefficients, minimumNorm } from './affine.js'
import { boundTerm, freeAxes, hasTwoLiveInputs } from './authored.js'
import { REALIZE_TOL } from './realize.js'
import { finite3, len, sub } from './vec3.js'

const GRIP_SCALE = 1e-3
const RADIAL_DAMPING = 1e-8

function linearRows(rows, free, width) {
    const equations = []
    for (const row of rows) {
        const norm = Math.hypot(...row.values())
        if (!norm) continue
        for (let axis = 0; axis < 3; axis++) {
            const eq = Array(width + 1).fill(0)
            free.forEach(([id,i],k) => { if (i === axis) eq[k] = (row.get(id) ?? 0) / norm })
            if (eq.some(Boolean)) equations.push(eq)
        }
    }
    return equations
}

function rodRows(bars, at, free, width, equations) {
    let error = 0
    for (const [index, { references: [a,b], radius }] of bars.entries()) {
        const p = at(a), q = at(b)
        if (!finite3(p) || !finite3(q)) return null
        const d = sub(p,q), length = len(d)
        if (!(length > REALIZE_TOL) || !Number.isFinite(length)) return null
        const eq = Array(width + 1).fill(0)
        free.forEach(([id,i],k) => { eq[k] = id === a ? d[i]/length : id === b ? -d[i]/length : 0 })
        eq[free.length + index] = RADIAL_DAMPING
        eq[width] = radius - length
        error = Math.max(error, Math.abs(eq[width]))
        equations.push(eq)
    }
    return error
}

function aimAtGrip(equations, free, width, writer, wish) {
    for (const eq of equations) {
        eq[width] = 0
        free.forEach(([id,i],k) => {
            if (id !== writer) return
            eq[width] -= eq[k]*wish[i]
            eq[k] *= GRIP_SCALE
        })
    }
}
export function closeLinkage(laws, followers, writer, goal, read) {
    const bars = [], rows = []
    for (const law of laws) {
        if (law.witnesses?.length) return null
        if (law.feature === 'coordinate' || law.feature === 'position') continue
        const term = boundTerm(law)
        if (!term) return null
        if (law.feature === 'affine') rows.push(affineCoefficients(term))
        else if (law.feature === 'distance' && hasTwoLiveInputs(term) && term.radius > 0) bars.push(term)
        else return null
    }
    if (bars.length < 2 || bars.length > 32 || rows.length > 32 || !followers.size) return null
    const axes = freeAxes(laws, [writer, ...followers.keys()])
    if (!axes.has(writer)) return null
    const free = [...axes].flatMap(([id,dirs]) => [...dirs].map(i => [id,i]))
    const points = new Map()
    for (const id of axes.keys()) {
        const at = read(id)
        if (!finite3(at)) return null
        points.set(id, [...at])
    }
    const at = id => points.get(id) ?? read(id)
    const width = free.length + bars.length
    if (width > 48) return null
    const linear = linearRows(rows, free, width)
    const limit = Math.min(...bars.map(bar => bar.radius)) / 4
    let step = limit, best = Infinity, saved = null, retry = false
    for (let pass = 0; pass < 80; pass++) {
        const equations = linear.map(row => row.slice())
        const error = rodRows(bars, at, free, width, equations)
        if (error == null) break
        const reaching = error <= REALIZE_TOL
        const wish = sub(goal, at(writer))
        const distance = len(wish)
        if (reaching) {
            if (!retry && distance >= best) {
                if (distance <= best + REALIZE_TOL || step < REALIZE_TOL) break
                step /= 2
                free.forEach(([id,i],k) => { at(id)[i] = saved[k] })
                retry = true
                continue
            }
            retry = false
            best = distance
            saved = free.map(([id,i]) => at(id)[i])
            if (best <= REALIZE_TOL) break
            aimAtGrip(equations, free, width, writer, wish)
        }
        const change = minimumNorm(equations, width, { reorthogonalize: true })
        if (!change) break
        const move = free.map(([id,i],k) => reaching && id === writer ? wish[i] + GRIP_SCALE*change[k] : change[k])
        const fraction = Math.min(1, (reaching ? step : limit) / Math.hypot(...move))
        free.forEach(([id,i],k) => { at(id)[i] += fraction*move[k] })
    }
    if (!saved || !(best < len(sub(goal, read(writer))) - REALIZE_TOL)) return null
    free.forEach(([id,i],k) => { at(id)[i] = saved[k] })
    return points
}
