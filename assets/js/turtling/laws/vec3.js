import { conditionOf, FINITE } from "../numerics.js"

export const EPS = 1e-12

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (v) => Math.hypot(v[0], v[1], v[2])

export const finite3 = (p) => Array.isArray(p) && p.length === 3 &&
    conditionOf(p[0]) === FINITE && conditionOf(p[1]) === FINITE && conditionOf(p[2]) === FINITE

const normalized = (v) => {
    const m = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))
    if (!(m > 0) || conditionOf(m) !== FINITE) return null
    const w = [v[0] / m, v[1] / m, v[2] / m]
    return scale(w, 1 / len(w))
}

export const unit = (v, eps = EPS) => (finite3(v) && len(v) > eps ? normalized(v) : null)

export function unitAxis(v) {
    const axis = unit(v, 0)
    return axis && axis.every((x, i) => x !== 0 || v[i] === 0) ? axis : null
}

export function planeReflection(normal) {
    const n = unit(normal, 0)
    if (!n) return null
    return (p, origin) => {
        const distance = dot(n, origin ? sub(p,origin) : p)
        return p.map((x,i) => x - 2*n[i]*distance)
    }
}

const coordinates = { difference: sub, inner: dot, scaled: scale, quotient: (a,b) => a/b, valueOf: x => x }

function directionScale(v) {
    const peak = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))
    if (!peak) return v
    const divisor = 2 ** Math.min(1023, Math.ceil(Math.log2(peak)))
    return v.map(x => x / divisor)
}

export function planeCast(light, origin, normal, parallel = false, algebra = coordinates) {
    const { difference, inner, scaled, quotient, valueOf } = algebra
    if (algebra === coordinates) {
        if (!finite3(light) || !finite3(origin) || !finite3(normal)) return null
        normal = directionScale(normal)
        if (parallel) light = directionScale(light)
    }
    const height = point => inner(normal, difference(point, origin))
    const source = parallel ? inner(normal, light) : height(light)
    const h = valueOf(source)
    if (!h || !Number.isFinite(h)) return null
    return point => {
        const ray = parallel ? light : difference(point, light)
        const divisor = parallel ? source : inner(normal, ray)
        const d = valueOf(divisor)
        if (!Number.isFinite(d) || !parallel && Math.sign(d) !== -Math.sign(h)) return null
        const t = quotient(height(point), divisor)
        return Number.isFinite(valueOf(t)) ? difference(point, scaled(ray, t)) : null
    }
}
export const INVALID = Symbol("invalid direction request")

export const directionBetween = (a, b) => {
    if (!finite3(a) || !finite3(b)) return INVALID
    let d = sub(b, a)
    if (!finite3(d)) {

        const m = Math.max(
            Math.abs(a[0]), Math.abs(a[1]), Math.abs(a[2]),
            Math.abs(b[0]), Math.abs(b[1]), Math.abs(b[2]))
        d = [0, 1, 2].map((i) => {
            const di = b[i] - a[i]
            return conditionOf(di) === FINITE ? di / m : b[i] / m - a[i] / m
        })
    }
    return d[0] === 0 && d[1] === 0 && d[2] === 0 ? null : normalized(d)
}
