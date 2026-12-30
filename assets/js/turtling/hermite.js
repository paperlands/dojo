import { createCurveFlow } from './flow.js'
import { add, sub, scale, len, finite3 } from './laws/vec3.js'
import { SE3, cloneQuat } from './se3.js'
import { cloneVec3 } from './vec3.js'

const passages = new WeakMap()

export function hermiteBounds(flow) {
    if (flow.kind !== 'curve' || flow.atU || !flow.pureSampler) return null
    const span = passages.get(flow.sample)
    return span && span.t0 <= flow.t0 && flow.t1 <= span.t1 ? span : null
}

function vector(value) {
    if (!Array.isArray(value) || value.length !== 3) throw new TypeError('expected a three-vector')
    const held = cloneVec3(value)
    if (!finite3(held)) throw new TypeError('Hermite knots require finite three-vectors')
    return held
}

function passage(t0, t1, positions, velocities, rotation) {
    const p = Array.from(positions, vector), v = Array.from(velocities, vector)
    const n = p.length - 1
    const seconds = (t1 - t0) / 1000, h = seconds / n
    if (n < 1 || v.length !== p.length || !(h > 0) || !Number.isFinite(h)) {
        throw new RangeError('Hermite flow needs a positive interval and at least two paired knots')
    }
    const pieces = []
    let radius = 0, speed = 0, acceleration = 0
    for (let i = 0; i < n; i++) {
        const a = v[i], b = v[i+1]
        const middle = sub(scale(sub(p[i+1], p[i]), 3 / h), add(a, b))
        const c = sub(middle, a), d = sub(b, middle)
        pieces.push({ c, d: scale(sub(d, c), 1/3) })
        radius = Math.max(radius, len(p[i]), len(p[i+1]), len(add(p[i], scale(a, h/3))), len(sub(p[i+1], scale(b, h/3))))
        speed = Math.max(speed, len(a), len(middle), len(b))
        acceleration = Math.max(acceleration, 2 * len(c) / h, 2 * len(d) / h)
    }
    if (![radius, speed, acceleration].every(Number.isFinite)) throw new RangeError('unbounded Hermite passage')
    function sample(ms) {
        const s = (ms - t0) / (t1 - t0) * n
        if (s <= 0) return { position: p[0], velocity: v[0], rotation }
        if (s >= n) return { position: p[n], velocity: v[n], rotation }
        const i = Math.floor(s), u = s - i, { c, d } = pieces[i]
        return {
            position: add(p[i], scale(add(v[i], scale(add(c, scale(d, u)), u)), h*u)),
            velocity: add(v[i], scale(add(scale(c, 2), scale(d, 3*u)), u)),
            rotation,
        }
    }
    const bounds = Object.freeze({ t0, t1, radius, speed, acceleration })
    passages.set(sample, bounds)
    return { sample, bounds: { angularRate: 0, acceleration: acceleration * seconds**2 } }
}

export function createHermiteFlow({ t0, t1, positions, velocities, rotation = SE3.identity().rotation, ...style }) {
    const basis = Object.freeze(cloneQuat(rotation))
    if (!SE3.isValid({ rotation: basis, position: [0,0,0] })) throw new TypeError('invalid Hermite orientation')
    return createCurveFlow({
        ...style, t0, t1, ...passage(t0, t1, positions, velocities, basis),
        pureSampler: true, atU: undefined,
    })
}
