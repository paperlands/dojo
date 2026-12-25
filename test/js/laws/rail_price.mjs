import { sub, dot } from '../../../assets/js/turtling/laws/vec3.js'

const miss = reason => ({ kind: 'unresolved', reason })
const square = x => x * x

function trials({ min, max }, m, n, wish, weight) {
    const ends = new Set([min, max])
    if (min === max) return ends
    if (n === 0) {
        ends.add(Math.min(max, Math.max(min, wish + m / (2 * weight))))
        return ends
    }
    const slope = t => 2 * weight * (t - wish) - m + n / t / t
    let lo = Math.max(min, Math.cbrt(n / weight)), hi = max
    if (lo >= hi) return ends
    if (![slope(lo), slope(hi)].every(Number.isFinite)) return null
    if (slope(lo) >= 0 || slope(hi) <= 0) return ends
    for (let i = 0; i < 80; i++) {
        const mid = lo + (hi - lo) / 2
        if (mid === lo || mid === hi || slope(mid) === 0) {
            ends.add(mid)
            return ends
        }
        if (slope(mid) < 0) lo = mid
        else hi = mid
    }
    return null
}

export function railPrice(tip, base, held, { edges, steps }, limits, at) {
    if (edges.size !== 1 || held.size !== 1) return miss('one held end required')
    const [[anchor, reach]] = edges
    const a = held.get(anchor)
    if (!a) return miss('the tip cannot be held')
    const span = sub(base.get(tip), a)
    const axis = span.findIndex(v => v !== 0)
    const axial = v => v.every((x, i) => Number.isFinite(x) && (i === axis || x === 0))
    if (axis < 0 || !axial(span)) return miss('expected a nonzero axis-aligned rail')
    const sign = Math.sign(span[axis])
    if (a.some((x, i) => i !== axis && (x < limits.min[i] || x > limits.max[i]))) return miss('rail outside cuts')
    const band = {
        min: Math.max(reach.min, sign > 0 ? limits.min[axis] - a[axis] : a[axis] - limits.max[axis]),
        max: Math.min(reach.max, sign > 0 ? limits.max[axis] - a[axis] : a[axis] - limits.min[axis]),
    }
    if (band.min > band.max) return miss('rail outside reach')
    const circles = new Map()
    let c = 0, m = 0, n = 0, folded = 0
    for (const step of steps) {
        const { id, x, y } = step
        if (!(step.a === anchor && step.b === tip || step.a === tip && step.b === anchor) ||
            x.min !== x.max || y.min !== y.max) return miss('dependent elbows')
        const offset = sub(base.get(id), a)
        const rho = Math.hypot(...offset.filter((_, i) => i !== axis))
        const u = sign * offset[axis]
        const [r, s] = step.a === anchor ? [x.min, y.min] : [y.min, x.min]
        if (rho) {
            const lo = Math.abs(r - s), hi = r + s
            const key = `${lo}:${hi}`
            const circle = circles.get(key) ?? { lo, hi, radius: 0 }
            circle.radius += rho
            circles.set(key, circle)
        }
        c += square(r) + dot(offset, offset)
        m += u
        const term = u * (r - s) * (r + s)
        if (u !== 0 && r !== s && term === 0) return miss('scale')
        n += term
        folded += square(r - Math.hypot(u, rho))
    }
    if (![c, m, n, folded].every(Number.isFinite)) return miss('scale')

    function cost(t) {
        if (!Number.isFinite(t) || t < band.min || t > band.max) return null
        if (t === 0) return folded
        let value = c - m * t - n / t
        for (const { lo, hi, radius } of circles.values()) {
            const diameter = Math.sqrt(hi - t) * Math.sqrt(hi + t) * Math.sqrt((t - lo) / t) * Math.sqrt(1 + lo / t)
            value -= radius * diameter
        }
        if (!Number.isFinite(value) || value < -resolution(value)) return null
        return Math.max(0, value)
    }

    const scale = c + Math.abs(m) * band.max + (band.min ? Math.abs(n) / band.min : 0)
    const resolution = value => 64 * Number.EPSILON * base.size * (scale + Math.abs(value))
    if (!Number.isFinite(scale)) return miss('scale')

    function quote(t) {
        const price = cost(t)
        if (price === null) return miss('outside priced reach')
        const p = [...a]
        p[axis] += sign * t
        const pose = at(p).lift?.()
        if (pose?.kind !== 'witness') return miss('unverified placement')
        let bends = 0
        for (const { id } of steps) {
            const delta = sub(pose.positions.get(id), base.get(id))
            bends += dot(delta, delta)
        }
        const travel = sign * (pose.positions.get(tip)[axis] - a[axis])
        if (Math.abs(travel - t) > 16 * Number.EPSILON * band.max || !Number.isFinite(bends) ||
            Math.abs(bends - price) > resolution(price)) return miss('unverified price')
        return { kind: 'quote', t: travel, bends, positions: pose.positions }
    }

    function choose(wish, weight) {
        if (circles.size) return miss('bent elbows: quote a distance instead')
        if (!Number.isFinite(wish) || !Number.isFinite(weight) || weight <= 0) return miss('tip preference')
        const ts = trials(band, m, n, wish, weight)
        if (!ts) return miss('stationary point')
        const candidates = []
        for (const t of ts) {
            const value = cost(t)
            if (value === null) return miss('scale')
            candidates.push({ t, total: value + weight * square(t - wish) })
        }
        const best = Math.min(...candidates.map(p => p.total))
        const tolerance = resolution(best)
        if (!Number.isFinite(tolerance) || candidates.some(p => !Number.isFinite(p.total))) return miss('scale')
        const choices = []
        for (const { t, total } of candidates) {
            if (total > best + tolerance) continue
            const pose = quote(t)
            if (pose.kind !== 'quote') return pose
            const penalty = weight * square(pose.t - wish)
            if (Math.abs(pose.bends + penalty - total) > tolerance) return miss('unverified penalty')
            choices.push({ ...pose, penalty, total: pose.bends + penalty })
        }
        return { kind: 'priced', choices: choices.sort((a, b) => a.t - b.t) }
    }

    return { kind: 'rail', ...band, c, m, n, folded, circles: circles.size, cost, quote, choose }
}
