import { SE3 } from '../se3.js'
import { toLocalPoint } from '../localize.js'
import { ACCEPT_TOL } from './realize.js'
import { AUTHORED } from './authored.js'
import { affineImage } from './affine.js'
import { finite3, len, sub } from './vec3.js'

const crossSection = (r, h) => Math.sqrt((r - h) * (r + h))

function follow(edge, positions) {
    if (edge.offset) {
        const parent = positions.get(edge.parent)
        return { position: SE3.apply(parent, edge.offset), reach: parent.reach }
    }
    const { radius, at, fixed, terms } = edge
    if (terms) {
        const position = [...at]
        let reach = 0
        for (const { source, delta, scale } of terms) {
            const input = positions.get(source)
            for (let i = 0; i < 3; i++) position[i] += delta(input.position[i], i)
            reach += scale * input.reach
        }
        return { position, reach }
    }
    const { position: centre, reach } = positions.get(edge.parent)
    if (!radius) return { position: centre, reach }
    const offset = sub(at, centre)
    const h = Math.hypot(...Array.from(fixed, i => offset[i]))
    for (const i of fixed) offset[i] = 0
    const d = len(offset)
    const far = fixed.size ? h + reach : 0
    if (!(far < radius && d > reach)) return null
    const rho = crossSection(radius, h)
    const position = centre.map((x, i) => fixed.has(i) ? at[i] : x + rho * (offset[i] / d))
    const spread = crossSection(radius, Math.max(0, h - reach)) - crossSection(radius, far)
    const stretch = Math.max(1, radius / (d - reach) - 1)
    return { position, reach: stretch * reach + spread }
}

function distanceRange({ fixed, radius, at }, input, axis, origin) {
    if (fixed.has(axis)) return [at[axis], at[axis]]
    const [lo, hi] = input[axis]
    const sign = Math.sign(at[axis] - origin[axis])
    if (!sign || fixed.size !== 2) return [lo - radius, hi + radius]
    const near = [], far = []
    for (const i of fixed) {
        const [a, b] = input[i]
        near.push(Math.max(0, a - at[i], at[i] - b))
        far.push(Math.max(b - at[i], at[i] - a))
    }
    const offset = distances => sign * crossSection(radius, Math.min(radius, Math.hypot(...distances)))
    const a = offset(near), b = offset(far)
    return [lo + Math.min(a, b), hi + Math.max(a, b)]
}

function enclose(link, ranges) {
    if (link.range) return link.range
    if (!link.terms) {
        const input = ranges.get(link.parent)
        return input.map((_, i) => distanceRange(link, input, i, link.origin))
    }
    const result = link.at.map(x => [x, x])
    for (const { source, gain, delta } of link.terms) {
        const input = ranges.get(source)
        if (!input) return null
        for (const [i, [lo, hi]] of input.entries()) {
            if (gain[i] == null && lo !== hi) return null
            const a = delta(lo, i), b = delta(hi, i)
            result[i][0] += Math.min(a, b)
            result[i][1] += Math.max(a, b)
        }
    }
    return result
}

function restrict(range, { position, reach }) {
    return range.map(([lo, hi], i) => [Math.max(lo, position[i] - reach), Math.min(hi, position[i] + reach)])
}

function capture(rootId, steps, laws, bases, start, rootRange, rangeOf) {
    const ranges = new Map([[rootId, rootRange]])
    const initial = id => SE3.apply(bases.get(id), start.get(id).position)
    const images = new Map(), links = new Map()
    for (const [child, { parent, plan, radius, sources, offset }] of steps) {
        const terms = sources?.map(source => {
            if (!images.has(source)) images.set(source, affineImage(plan, source, initial(source)))
            const { gain, at: delta } = images.get(source)(child, [0, 0, 0])
            return { source, gain, delta, scale: Math.max(...gain.map(x => Math.abs(x ?? 0))) }
        })
        links.set(child, { parent, child, radius, offset, range: offset && rangeOf(offset),
            at: initial(child), terms, base: bases.get(child), fixed: new Set(), bounds: [] })
    }
    for (const law of laws) {
        if (law.feature !== 'coordinate') continue
        const link = links.get(law.endpoints[0])
        if (!link || link.offset || (link.terms?.length === 1 && link.terms[0].source === rootId)) continue
        const axis = 'xyz'.indexOf(law.axis)
        const cut = AUTHORED.coordinate.set(law)
        if (cut?.kind === 'plane') link.fixed.add(axis)
        else if (cut?.kind === 'box') link.bounds.push({ axis, min: cut.min[axis], max: cut.max[axis] })
        else return null
    }
    for (const link of links.values()) {
        const { parent, child, terms, radius, fixed, at } = link
        if (!terms && !link.offset) {
            const input = ranges.get(parent)
            if (!input) return null
            link.origin = initial(parent)
            for (const [i, [lo, hi]] of input.entries()) {
                if (radius === 0 && fixed.has(i) && lo !== hi) return null
                if (lo === hi && at[i] === lo) fixed.add(i)
            }
        }
        const range = enclose(link, ranges)
        if (!range) return null
        ranges.set(child, range)
    }
    return links
}

export function pulledPath(rootId, steps, laws, driverAt, travel, bases, start, end, times) {
    const rootBase = bases.get(rootId)
    const extrema = [0, 1, ...times].map(u => SE3.compose(rootBase, driverAt(u)))
    const rangeOf = offset => {
        const points = extrema.map(pose => offset ? SE3.apply(pose, offset) : pose.position)
        return [0, 1, 2].map(i => {
            const xs = points.map(p => p[i])
            return [Math.min(...xs), Math.max(...xs)]
        })
    }
    const rootRange = rangeOf()
    const links = capture(rootId, steps, laws, bases, start, rootRange, rangeOf)
    if (!links) return null
    const bounded = [...links.values()].some(link => link.bounds.length)
    const evaluate = (u, reach, driver = driverAt(u)) => {
        const root = { ...SE3.compose(rootBase, driver), reach }
        const positions = new Map([[rootId, root]])
        const ranges = bounded && reach ? new Map([[rootId, restrict(rootRange, root)]]) : null
        for (const link of links.values()) {
            const next = follow(link, positions)
            if (!next || !finite3(next.position)) return null
            if (ranges) {
                const range = enclose(link, ranges)
                if (!range) return null
                ranges.set(link.child, restrict(range, next))
            }
            for (const { axis, min, max } of link.bounds) {
                const x = next.position[axis]
                const [lo, hi] = ranges ? ranges.get(link.child)[axis] : [x, x]
                if (min - lo > ACCEPT_TOL || hi - max > ACCEPT_TOL) return null
            }
            positions.set(link.child, next)
        }
        return positions
    }
    let remaining = 2048
    function covers(lo, hi) {
        if (--remaining < 0) return false
        const mid = (lo + hi) / 2
        if (evaluate(mid, travel * (hi - lo) / 2)) return true
        return hi - lo > 1e-10 && covers(lo, mid) && covers(mid, hi)
    }
    if (!covers(0, 1)) return null
    for (const u of [0, 1]) {
        const positions = evaluate(u, 0)
        if (!positions) return null
        for (const [id, link] of links) {
            const expected = (u ? end : start).get(id)
            if (len(sub(positions.get(id).position, SE3.compose(link.base, expected).position)) > ACCEPT_TOL) return null
        }
    }
    return u => {
        const driver = driverAt(u)
        const positions = evaluate(u, 0, driver)
        const poses = new Map([[rootId, driver]])
        for (const [id, link] of links) {
            poses.set(id, { rotation: end.get(id).rotation, position: toLocalPoint(link.base, positions.get(id).position) })
        }
        return poses
    }
}
