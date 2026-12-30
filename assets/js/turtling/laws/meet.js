import { meetPlaneSphere, REL_TOL, ACCEPT_TOL } from "./relationships.js"
import { selectAngle } from "./angle.js"
import { sub, add, scale, dot, cross, len, finite3, unit as unitKernel, directionBetween, INVALID } from "./vec3.js"
import { openAngle, coneLateral } from "./cone.js"
import { dyadicUnits } from '../mafs/dyadic.js'

const unit = (v) => unitKernel(v, REL_TOL)


export function basisOf(normal, axis = null) {
    const n = unit(normal)
    if (!n) return null
    const seed = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const u = axis ? unit(sub(axis, scale(n, dot(axis, n)))) : unit(cross(n, seed))
    if (!u) return null
    return { n, u, v: cross(n, u) }
}

export function circleDomain({ center, normal, radius, keep, keepAt, halfSweep, parts }) {
    if (parts || !finite3(center) || !finite3(normal) || !(radius > 0)) return null
    const basis = basisOf(normal, keep)
    if (!basis) return null
    const { u, v } = basis
    const offset = keep ? dot(sub(keepAt ?? center, center), u) : -radius
    const end = halfSweep ?? (keep ? Math.acos(clamp(offset / radius, -1, 1)) : 2 * Math.PI)
    const start = keep ? -end : 0
    const direction = phi => add(scale(u, Math.cos(phi)), scale(v, Math.sin(phi)))
    const angleOf = d => Math.atan2(dot(d, v), dot(d, u))
    const point = phi => add(center, scale(direction(phi), radius))
    const phaseOf = p => angleOf(sub(p, center))
    return { point, phaseOf, direction, angleOf, start, end, bounded: !!keep }
}

export function circleSamples(locus, segments = 72) {
    const arc = circleDomain(locus)
    if (!arc) return null
    const out = []
    for (let i = 0; i <= segments; i++)
        out.push(arc.point(arc.start + (arc.end - arc.start) * (i / segments)))
    return out
}

export function ringOf(center, normal, radius, segments = 72) {
    return circleSamples({ center, normal, radius }, segments)
}

export const SPACE = Object.freeze({ kind: "space" })
export const EMPTY = Object.freeze({ kind: "empty" })
export const UNCERTAIN = Object.freeze({ kind: "uncertain" })
export const UNRESOLVED = Object.freeze({ kind: "unresolved" })

export const point = (at) => ({ kind: "point", at: [...at] })
export const points = (at) => ({ kind: "points", at: at.map((p) => [...p]) })
export const line = (p, dir) => ({ kind: "line", point: [...p], dir: [...unit(dir) ?? dir] })
export const ray = (p, dir) => ({ kind: "ray", point: [...p], dir: [...unit(dir) ?? dir] })
export const circle = (center, normal, radius) => ({ kind: "circle", center: [...center], normal: [...unit(normal) ?? normal], radius })
export const plane = (point, normal) => ({ kind: "plane", point: [...point], normal: [...unit(normal) ?? normal] })
export const halfplane = (point, normal, dir) => ({ kind: "halfplane", point: [...point], normal: [...unit(normal) ?? normal], dir: [...unit(dir) ?? dir] })
export const sphere = (center, radius) => ({ kind: "sphere", center: [...center], radius })
export const cone = (apex, axis, halfAngle) => ({ kind: "cone", apex: [...apex], axis: [...unit(axis) ?? axis], halfAngle })

export const angle = (apex, axis, degrees) => ({ kind: "angle", apex: [...apex], axis: [...unit(axis) ?? axis], degrees })

const quadratic = (shape, origin, u, v, normal, Q) => ({ kind: "conic", shape, origin: [...origin], u: [...u], v: [...v], normal: [...normal], Q: [...Q] })

export function conic(shape, origin, u, v, normal, Q) {
    const weight = Math.max(Math.abs(Q[0]), Math.abs(Q[1]) / 2, Math.abs(Q[2]))
    if (weight) Q = Q.map(c => c / weight)
    if (!Q.every(Number.isFinite)) return UNRESOLVED
    if (shape === 'ellipse') {
        const chart = ellipseChart(origin, u, v, normal, Q)
        if (chart) return chart
    }
    return quadratic(shape, origin, u, v, normal, Q)
}

function ellipseChart(origin, u, v, normal, [A, B, C, D, E, F]) {
    if (B) {
        const t = Math.atan(B / (A - C)) / 2
        const c = Math.cos(t), s = Math.sin(t), shift = (B / 2) * Math.tan(t)
        const first = add(scale(u, c), scale(v, s)), second = sub(scale(v, c), scale(u, s))
        return ellipseChart(origin, first, second, normal, [A + shift, 0, C - shift, c*D + s*E, c*E - s*D, F])
    }
    const x = -D / (2 * A), y = -E / (2 * C)
    const center = add(origin, add(scale(u, x), scale(v, y)))
    const level = -F - (D * x + E * y) / 2
    const a = Math.sqrt(level / A), b = Math.sqrt(level / C)
    if (!finite3(center) || roundoffAt(Math.max(a, b)) >= ACCEPT_TOL) return null
    return a >= b ? alignedEllipse(center, u, v, normal, a, b)
        : alignedEllipse(center, v, scale(u, -1), normal, b, a)
}

function alignedEllipse(origin, u, v, normal, a, b) {
    const Q = [(b / a) ** 2, 0, 1, 0, 0, -(b ** 2)]
    return Q.every(Number.isFinite) && Q[0] > 0 && Q[5] < 0
        ? { ...quadratic("ellipse", origin, u, v, normal, Q), axes: [a, b] } : null
}

export function twoFocus(f, g, budget) {
    const d = sub(g, f), gap = len(d)
    if (!Number.isFinite(gap) || !Number.isFinite(budget)) return UNRESOLVED
    if (budget < gap - ACCEPT_TOL) return EMPTY
    if (gap === 0) return budget <= 0 ? point(f) : sphere(f, budget / 2)
    if (budget === gap) return { kind: 'segment', from: [...f], to: [...g] }
    if (budget < gap) return UNCERTAIN
    const a = budget / 2, b = Math.sqrt((budget - gap) / 2) * Math.sqrt(a + gap / 2)
    const center = add(f, scale(d, 0.5))
    return finite3(center) && Number.isFinite(b) && b > 0
        ? { kind: 'ellipsoid', center, axis: scale(d, 1 / gap), a, b, foci: [f, g] } : UNRESOLVED
}

export function centralSection(e, pl) {
    if (Math.abs(dot(pl.normal, sub(e.center, pl.point))) > ACCEPT_TOL) return UNRESOLVED
    const s = dot(e.axis, pl.normal)
    const arm = sub(e.axis, scale(pl.normal, s))
    const c = len(arm)
    if (c <= REL_TOL) return circle(e.center, pl.normal, e.b)
    const u = scale(arm, 1 / c)
    const a = 1 / Math.hypot(c / e.a, s / e.b)
    const cut = alignedEllipse(e.center, u, cross(pl.normal, u), pl.normal, a, e.b)
    return cut ? { ...cut, foci: Math.abs(s) <= REL_TOL ? e.foci : null } : UNRESOLVED
}

function ellipsoidDistance(e, at) {
    return len(sub(at, e.foci[0])) + len(sub(at, e.foci[1]))
}

const samePoint = (a, b) => len(sub(a, b)) <= ACCEPT_TOL

const axes = [0, 1, 2]
const unbounded = () => ({ kind: "box", min: axes.map(() => -Infinity), max: axes.map(() => Infinity) })
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export function radialBound(center, op, radius) {
    if (!finite3(center) || !Number.isFinite(radius) || radius < 0 || !['>=', '<='].includes(op)) return UNRESOLVED
    return { kind: 'radial', center: [...center], min: op === '>=' ? radius : 0, max: op === '<=' ? radius : Infinity }
}
export function axisBound(axis, op, value) {
    if (!axes.includes(axis) || !Number.isFinite(value) || !["<=", ">="].includes(op)) return UNRESOLVED
    const box = unbounded()
    if (op === ">=") box.min[axis] = value
    else box.max[axis] = value
    return box
}

function boxOf(set) {
    if (set.kind === "box") return set
    if (set.kind === "segment") {
        if (!finite3(set.from) || !finite3(set.to) || axes.filter(i => set.from[i] !== set.to[i]).length > 1) return null
        return { kind: 'box', min: axes.map(i => Math.min(set.from[i], set.to[i])),
            max: axes.map(i => Math.max(set.from[i], set.to[i])) }
    }
    if (!["plane", "line", "ray"].includes(set.kind)) return null
    const dir = set.normal ?? set.dir
    if (!finite3(set.point) || !finite3(dir)) return null
    const aligned = axes.filter(i => dir[i] !== 0)
    if (aligned.length !== 1) return null
    const axis = aligned[0], box = unbounded()
    const fixed = set.kind === "plane" ? [axis] : axes.filter(i => i !== axis)
    for (const i of fixed) box.min[i] = box.max[i] = set.point[i]
    if (set.kind === "ray") {
        if (dir[axis] > 0) box.min[axis] = set.point[axis]
        else box.max[axis] = set.point[axis]
    }
    return box
}

const freeAxes = ({ min, max }) => axes.filter(i => min[i] !== max[i])

function boxLocus(box) {
    const { min, max } = box
    if (axes.some(i => Number.isNaN(min[i]) || Number.isNaN(max[i]))) return UNRESOLVED
    if (axes.some(i => min[i] > max[i])) return EMPTY
    const free = freeAxes(box)
    if (!free.length) return point(min)
    const at = axes.map(i => clamp(0, min[i], max[i]))
    if (free.length === 2 && free.every(i => min[i] === -Infinity && max[i] === Infinity))
        return plane(at, axes.map(i => min[i] === max[i] ? 1 : 0))
    if (free.length > 1) return box
    const k = free[0], dir = axes.map(i => i === k ? 1 : 0)
    const lo = Number.isFinite(min[k]), hi = Number.isFinite(max[k])
    if (lo && hi) return { kind: "segment", from: min, to: max }
    if (lo || hi) return ray(lo ? min : max, lo ? dir : scale(dir, -1))
    return line(at, dir)
}

const boxFoot = (p, box) => axes.map(i => clamp(p[i], box.min[i], box.max[i]))

const intersectBoxes = (a, b) => ({ kind: "box",
    min: axes.map(i => Math.max(a.min[i], b.min[i])),
    max: axes.map(i => Math.min(a.max[i], b.max[i])) })

const finiteSet = s => s?.kind === 'point' || s?.kind === 'points'
const rootsOf = s => s.kind === 'point' ? [s.at] : s.at
const finiteLocus = roots => !roots.length ? EMPTY : roots.length === 1 ? point(roots[0]) : points(roots)

function filterRoots(set, accepts) {
    if (set.kind === 'point') return accepts(set.at) ? set : EMPTY
    if (set.kind === 'points') return finiteLocus(set.at.filter(accepts))
    return set
}

function radialExtent(box, center) {
    const foot = boxFoot(center, box)
    const ends = axes.map(i => [box.min[i], box.max[i]])
    const far = ends.map(([a,b], i) => Math.max(Math.abs(a-center[i]), Math.abs(b-center[i])))
    const corners = () => finiteLocus(ends.reduce((prefixes, pair, i) =>
        prefixes.flatMap(p => [...new Set(pair)].filter(x => Math.abs(x-center[i]) === far[i]).map(x => [...p,x])), [[]]))
    return { foot, min: len(sub(foot, center)), max: Math.hypot(...far), corners }
}

export function radialContact(set, center, radius) {
    if (!set || !finite3(center) || !Number.isFinite(radius) || radius < 0) return UNRESOLVED
    if (set.kind === 'point') return set
    if (set.kind === 'space') return radius === 0 ? point(center) : sphere(center, radius)
    const box = boxOf(set)
    if (!box) return UNRESOLVED
    const range = radialExtent(box, center)
    if (radius <= range.min) return point(range.foot)
    if (radius >= range.max) return range.corners()
    return meetAll([set, sphere(center, radius)])
}

function halfChord(radius, distance) {
    if (distance >= radius) return 0
    const square = (radius - distance) * (radius + distance)
    if (Number.isFinite(square) && square > 0) return Math.sqrt(square)
    return radius * Math.sqrt(((radius - distance) / radius) * (1 + distance / radius))
}

function orderedBox(box) {
    return box && axes.every(i => {
        const lo = box.min?.[i], hi = box.max?.[i]
        return lo <= hi && lo < Infinity && hi > -Infinity
    })
}
function axialReach(radius, x, y) {
    const major = Math.max(x, y), minor = Math.min(x, y)
    if (major > radius) return null
    if (minor === 0) return halfChord(radius, major)
    const rest = (radius - major) * (radius + major) - minor * minor
    if (Number.isFinite(rest) && (rest !== 0 || minor * minor > 0)) return rest < 0 ? null : Math.sqrt(rest)
    const distance = Math.hypot(major, minor)
    return distance > radius ? null : halfChord(radius, distance)
}
export function reachSupport(set) {
    const track = set?.kind === 'space' ? unbounded() : set && boxOf(set)
    if (!orderedBox(track)) return null
    const free = freeAxes(track)
    return free.length ? { track, free } : null
}

function reachBoxes(spans) {
    const boxes = []
    for (const { set, min, max } of spans) {
        if (!set || !Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) return null
        if (set.kind === 'space') continue
        const box = set.kind === 'point' ? { min: set.at, max: set.at } : boxOf(set)
        if (!orderedBox(box)) return null
        boxes.push({ box, min, max })
    }
    return boxes
}

export function railWindows(rail, spans) {
    const support = reachSupport(rail)
    if (support?.free.length !== 1) return UNRESOLVED
    const boxes = reachBoxes(spans)
    return boxes ? windowsOnRail(support, boxes) : UNRESOLVED
}

function windowsOnRail({ track, free: [axis] }, boxes) {
    const [u, v] = axes.filter(i => i !== axis)
    const base = [...track.min]
    base[axis] = 0
    if (!finite3(base)) return UNRESOLVED
    let lo = track.min[axis], hi = track.max[axis]
    const gaps = []
    for (const { box, min, max } of boxes) {
        const [a, b] = [box.min[axis], box.max[axis]]
        const near = i => Math.max(0, box.min[i] - base[i], base[i] - box.max[i])
        const far = i => Math.max(base[i] - box.min[i], box.max[i] - base[i])
        const outer = axialReach(max, near(u), near(v))
        if (outer === null) {
            lo = Infinity
            continue
        }
        lo = Math.max(lo, a - outer)
        hi = Math.min(hi, b + outer)
        const inner = axialReach(min, far(u), far(v))
        if (!inner) continue
        if (b - inner < a + inner) gaps.push([b - inner, a + inner])
    }
    const intervals = []
    for (const [left, right] of gaps.sort(([a], [b]) => a - b)) {
        if (left > hi || lo > hi) break
        if (lo <= left) intervals.push([lo, left])
        lo = Math.max(lo, right)
    }
    if (lo <= hi && lo < Infinity) intervals.push([lo, hi])
    return { kind: 'windows', axis, base, intervals }
}

export function nearestWindow(windows, wish) {
    if (windows.kind !== 'windows' || !finite3(wish)) return null
    const { axis, intervals, base } = windows
    let best = null
    for (const [lo, hi] of intervals) {
        const x = clamp(wish[axis], lo, hi)
        if (best === null || Math.abs(x - wish[axis]) < Math.abs(best - wish[axis])) best = x
    }
    if (!Number.isFinite(best)) return null
    const at = [...base]
    at[axis] = best
    return at
}

export function nearestReach(support, spans, wish) {
    if (!support || !finite3(wish)) return null
    const boxes = reachBoxes(spans)
    if (!boxes) return null
    if (support.free.length === 1) return nearestWindow(windowsOnRail(support, boxes), wish)
    if (support.free.length === 2) return nearestOnPlane(support, boxes, wish)
    return nearestInVolume(support.track, boxes, wish)
}

function withinReach(boxes, p) {
    return boxes.every(({ box, min, max }) => {
        const range = radialExtent(box, p)
        const slack = roundoffAt(Math.max(max, ...p.map(Math.abs)))
        return range.min <= max + slack && range.max >= min - slack
    })
}

function reachBounds(track, boxes, free) {
    const lo = [...track.min], hi = [...track.max]
    for (const { box, max: outer } of boxes) for (const i of free) {
        lo[i] = Math.max(lo[i], box.min[i] - outer)
        hi[i] = Math.min(hi[i], box.max[i] + outer)
    }
    for (const i of free) {
        if (lo[i] > hi[i] + ACCEPT_TOL) return null
        if (lo[i] > hi[i]) lo[i] = hi[i] = clamp(lo[i], track.min[i], track.max[i])
    }
    return { kind: 'box', min: lo, max: hi }
}

function nearestInVolume(track, boxes, wish) {
    const bounds = reachBounds(track, boxes, axes)
    if (!bounds) return null
    const foot = boxFoot(wish, bounds)
    if (!finite3(foot)) return null
    if (withinReach(boxes, foot)) return foot
    const exact = boxes.filter(({ box, min, max }) => min === max && !freeAxes(box).length)
    if (exact.length > 1) {
        const surfaces = exact.map(({ box, max }) => max ? sphere(box.min, max) : point(box.min))
        const section = meetAll([track, ...surfaces])
        const locus = section.kind === 'points'
            ? finiteLocus(section.at.filter(p => withinReach(boxes, p))) : section
        const best = nearest(locus, wish)
        if (best.ok && withinReach(boxes, best.at)) return best.at
    }
    const feasible = p => p && axes.every(i => p[i] >= track.min[i] && p[i] <= track.max[i]) && withinReach(boxes, p)
    const holes = [], caps = []
    for (const { box, min, max } of boxes) {
        if (axes.every(i => box.min[i] === box.max[i] || bounds.max[i] <= box.min[i] || bounds.min[i] >= box.max[i])) {
            const surface = sphere(boxFoot(foot, box), max)
            const p = len(sub(surface.center, wish)) <= max ? wish : nearest(surface, wish).at
            if (feasible(p)) return p
            if (p) caps.push({ surface, p })
        }
        const range = radialExtent(box, wish)
        if (range.min <= max && range.max >= min) continue
        const inside = range.max < min
        const locus = inside ? range.corners() : point(range.foot)
        for (const end of locus.kind === 'points' ? locus.at : [locus.at]) {
            const surface = sphere(end, inside ? min : max)
            const p = nearest(surface, wish).at
            if (feasible(p)) return p
            if (inside && p && farThroughout(box, end, bounds)) holes.push({ surface, p })
        }
    }
    for (const [contacts, sign] of [[holes, -1], [caps, 1]]) {
        const outside = ({ surface }, p) => sign * (len(sub(p, surface.center)) - surface.radius) > 0
        for (const [i, a] of contacts.entries()) for (let j = 0; j < i; j++) {
            const b = contacts[j]
            if (!outside(a, b.p) || !outside(b, a.p)) continue
            const p = nearest(meet(a.surface, b.surface), wish).at
            if (feasible(p)) return p
        }
    }
    return searchSlabs(bounds, boxes, wish, foot)
}

function farThroughout(box, end, track) {
    return axes.every(i => {
        const a = box.min[i], b = box.max[i], mid = a / 2 + b / 2
        if (a === b) return true
        return end[i] === a ? track.min[i] >= mid : track.max[i] <= mid
    })
}

function searchSlabs(track, boxes, wish, foot) {
    const w = axes.find(i => foot[i] === track.min[i] || foot[i] === track.max[i]) ?? 2
    const free = axes.filter(i => i !== w)
    let lo = track.min[w], hi = track.max[w]
    let bottom = foot[w], top = foot[w]
    for (const { box } of boxes) {
        bottom = Math.min(bottom, box.max[w])
        top = Math.max(top, box.min[w])
    }
    if (lo === -Infinity) lo = bottom
    if (hi === Infinity) hi = top
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi + ACCEPT_TOL) return null
    const plane = { track: { min: track.min.with(w, 0), max: track.max.with(w, 0) }, free }
    const target = wish.with(w, 0)
    let best = null, cost = Infinity
    const pending = []
    function consider(at) {
        if (!at || !withinReach(boxes, at)) return
        const d = len(sub(at, wish))
        if (d < cost) {
            best = at
            cost = d
        }
    }

    for (const i of axes) for (const limit of [track.min[i], track.max[i]]) {
        if (Math.abs(limit - wish[i]) >= cost) continue
        const face = { min: track.min.with(i, limit), max: track.max.with(i, limit) }
        consider(nearestOnPlane({ track: face, free: axes.filter(j => j !== i) }, boxes, wish))
    }

    function search(a, b) {
        const radius = cost - ACCEPT_TOL
        a = Math.max(a, wish[w] - radius)
        b = Math.min(b, wish[w] + radius)
        if (a > b) return
        const height = clamp(wish[w], a, b)
        const shadows = boxes.map(({ box, min, max }) => ({ min, max, box: {
            min: box.min.with(w, box.min[w] - b), max: box.max.with(w, box.max[w] - a)
        } }))
        const xy = nearestOnPlane(plane, shadows, target)
        if (!xy) return
        const p = xy.with(w, height)
        const lower = len(sub(p, wish))
        if (lower >= cost - ACCEPT_TOL) return
        if (withinReach(boxes, p)) {
            best = p
            cost = lower
            return
        }
        const rail = { min: xy.with(w, a), max: xy.with(w, b) }
        consider(nearestWindow(windowsOnRail({ track: rail, free: [w] }, boxes), wish))
        if (lower >= cost - ACCEPT_TOL || a === b) return
        if (best) {
            const half = halfChord(cost - ACCEPT_TOL, len(sub(xy, target)))
            a = Math.max(a, wish[w] - half)
            b = Math.min(b, wish[w] + half)
        }
        if (a < b) pending.push({ a, b, lower })
    }

    if (foot[w] > lo && foot[w] < hi) search(foot[w], foot[w])
    search(lo, hi)
    const budget = 96
    for (let i = 0; i < budget && pending.length; i++) {
        pending.sort((a, b) => b.lower - a.lower)
        const { a, b, lower } = pending.pop()
        if (lower >= cost - ACCEPT_TOL) break
        const mid = a / 2 + b / 2
        if (mid === a || mid === b) continue
        search(a, mid)
        search(mid, b)
    }
    return best
}

function nearestOnPlane({ track, free }, boxes, wish) {
    const [u, v] = free
    const w = axes.find(i => !free.includes(i))
    const height = track.min[w], normal = axes.map(i => Number(i === w))
    const sections = []
    for (const { box, min, max } of boxes) {
        const gap = Math.max(0, box.min[w] - height, height - box.max[w])
        if (gap > max + roundoffAt(Math.max(Math.abs(height), gap))) return null
        const outer = halfChord(max, gap)
        const inner = halfChord(min, Math.max(height - box.min[w], box.max[w] - height))
        sections.push({ box, min: inner, max: outer })
    }
    const bounds = reachBounds(track, sections, free)
    if (!bounds) return null
    const { min: lo, max: hi } = bounds
    const foot = boxFoot(wish, bounds)
    if (!finite3(foot)) return null
    if (withinReach(boxes, foot)) return foot

    const rings = new Map()
    for (const { box, min: inner, max: outer } of sections) {
        function corners(i, far) {
            const a = box.min[i], b = box.max[i]
            if (a === b) return [a]
            const mid = a / 2 + b / 2
            const ends = []
            if (far ? hi[i] >= mid : lo[i] <= a) ends.push(a)
            if (far ? lo[i] <= mid : hi[i] >= b) ends.push(b)
            return ends
        }
        function arc(radius, far) {
            if (!radius) return
            const xs = corners(u, far), ys = corners(v, far)
            for (const x of xs) for (const y of ys) {
                if (!Number.isFinite(x) || !Number.isFinite(y)) continue
                const near = Math.hypot(Math.max(0,lo[u]-x,x-hi[u]), Math.max(0,lo[v]-y,y-hi[v]))
                const away = Math.hypot(Math.max(x-lo[u],hi[u]-x), Math.max(y-lo[v],hi[v]-y))
                if (near > radius + ACCEPT_TOL || away < radius - ACCEPT_TOL) continue
                rings.set(`${x},${y},${radius}`, circle(foot.with(u, x).with(v, y), normal, radius))
            }
        }
        arc(outer, false)
        if (box.min.every(Number.isFinite) && box.max.every(Number.isFinite)) arc(inner, true)
    }
    const edges = [...rings.values()]
    for (const i of free) for (const limit of [lo[i], hi[i]]) {
        if (Number.isFinite(limit)) edges.push(line(foot.with(i, limit), axes.map(j => Number(j !== w && j !== i))))
    }
    let best = null
    function consider(p) {
        if (!finite3(p) || !admits(bounds, p)) return
        const at = boxFoot(p, bounds)
        if (best && (distanceOrder(at, best, wish) || best[u] - at[u] || best[v] - at[v]) >= 0) return
        if (withinReach(boxes, at)) best = at
    }
    for (const [i, edge] of edges.entries()) {
        const near = nearest(edge, wish)
        if (near.ok) consider(near.at)
        for (let j = 0; j < i; j++) {
            const cut = meet(edge, edges[j])
            if (cut.kind === 'point') consider(cut.at)
            if (cut.kind === 'points') cut.at.forEach(consider)
        }
    }
    return best
}

export function sectionsOf({ support, guard, boundary }) {
    const box = guard.kind === 'radial' && boxOf(support)
    if (!box) return [...boundary]
    const { min, max, center } = guard
    const free = freeAxes(box)
    const pieces = free.length === 1 ? [] : [...boundary]
    const stops = i => [...new Set([box.min[i], box.max[i]])].filter(Number.isFinite)
    for (const i of free) {
        const [j,k] = axes.filter(axis => axis !== i)
        for (const a of stops(j)) for (const b of stops(k)) {
            const foot = center.with(j,a).with(k,b)
            const d = len(sub(foot,center))
            if (d > max) continue
            const outer = Number.isFinite(max) ? halfChord(max, d) : Infinity
            const inner = halfChord(min, d)
            const spans = inner ? [[-outer,-inner],[inner,outer]] : [[-outer,outer]]
            for (const [from,to] of spans) {
                const lo = Math.max(box.min[i], center[i] + from)
                const hi = Math.min(box.max[i], center[i] + to)
                if (lo < hi || (lo === hi && free.length === 1))
                    pieces.push(boxLocus({ min: foot.with(i,lo), max: foot.with(i,hi) }))
            }
        }
    }
    return pieces
}

function intersection(support, guard, boundary) {
    const failed = boundary.find(s => s.kind === 'unresolved' || s.kind === 'uncertain')
    if (failed) return failed
    return { kind: 'intersection', support, guard, boundary: boundary.filter(s => s.kind !== 'empty') }
}

function clipSphere(box, set) {
    const { center, radius } = set
    if (!finite3(center) || !Number.isFinite(radius) || radius < 0) return UNRESOLVED
    const range = radialExtent(box, center)
    if (radius < range.min - ACCEPT_TOL || radius > range.max + ACCEPT_TOL) return EMPTY
    if (radius <= range.min) return point(range.foot)
    if (radius >= range.max) return range.corners()
    const boundary = []
    for (const i of axes) for (const limit of [box.min[i], box.max[i]]) {
        const offset = Math.abs(limit - center[i])
        if (offset >= radius) continue
        const r = halfChord(radius, offset)
        if (!Number.isFinite(r)) return UNRESOLVED
        const edge = circle(center.with(i, limit), axes.map(j => Number(i === j)), r)
        boundary.push(meetBox(box, edge))
    }
    return boundary.length ? intersection(set, box, boundary) : set
}
function clipTrack(box, track) {
    const { point: origin, dir } = track
    let lo = track.kind === 'ray' ? 0 : -Infinity, hi = Infinity
    for (const i of axes) {
        const a = box.min[i], b = box.max[i]
        if (dir[i] === 0) {
            if (origin[i] < a - ACCEPT_TOL || origin[i] > b + ACCEPT_TOL) return EMPTY
            continue
        }
        const t = (a - origin[i]) / dir[i], u = (b - origin[i]) / dir[i]
        if (Number.isFinite(a) && !Number.isFinite(t) || Number.isFinite(b) && !Number.isFinite(u)) return UNRESOLVED
        lo = Math.max(lo, Math.min(t, u))
        hi = Math.min(hi, Math.max(t, u))
    }
    if (lo > hi) return lo - hi <= ACCEPT_TOL ? UNCERTAIN : EMPTY
    if (lo === -Infinity && hi === Infinity) return track
    const at = t => add(origin, scale(dir, t))
    if (lo === -Infinity) return finite3(at(hi)) ? ray(at(hi), scale(dir, -1)) : UNRESOLVED
    const from = at(lo)
    if (!finite3(from)) return UNRESOLVED
    if (hi === Infinity) return ray(from, dir)
    if (lo === hi) return point(from)
    const to = at(hi)
    return finite3(to) && len(sub(to, from)) > 0 ? { kind: 'segment', from, to } : UNRESOLVED
}

function clipPlane(box, set) {
    const active = axes.filter(i => set.normal[i] !== 0)
    for (const sign of [-1, 1]) {
        const limit = i => sign * set.normal[i] > 0 ? box.min[i] : box.max[i]
        if (!active.every(i => Number.isFinite(limit(i)))) continue
        let gap = 0n
        for (const i of active)
            gap += dyadicUnits(sign * set.normal[i]) * (dyadicUnits(limit(i)) - dyadicUnits(set.point[i]))
        if (gap > 0n) return gap > dyadicUnits(ACCEPT_TOL) * dyadicUnits(1) ? EMPTY : UNCERTAIN
        if (!gap) {
            const face = { min: [...box.min], max: [...box.max] }
            for (const i of active) face.min[i] = face.max[i] = limit(i)
            return boxLocus(face)
        }
    }
    const boundary = []
    for (const i of axes) for (const limit of [box.min[i], box.max[i]]) {
        if (!Number.isFinite(limit)) continue
        const face = plane([0,0,0].with(i, limit), axes.map(j => Number(i === j)))
        const edge = meetPlanePlane(set, face)
        if (edge.kind !== 'line') return edge.kind === 'empty' ? UNCERTAIN : UNRESOLVED
        boundary.push(clipTrack(box, edge))
    }
    if (!boundary.length) return set
    const cut = intersection(set, box, boundary)
    return cut.boundary?.length === 0 ? EMPTY : cut
}
function meetBox(box, set) {
    const region = boxLocus(box)
    if (set.kind === "space" || region === EMPTY || region === UNRESOLVED) return region
    if (set.kind === 'sphere') {
        if (freeAxes(box).length < 3) return meetAll([box, set])
        return clipSphere(box, set)
    }
    if (set.kind === 'circle') {
        let cut = set
        for (const i of axes) {
            const radius = set.radius * Math.hypot(...set.normal.filter((_, j) => j !== i))
            const lo = set.center[i] - radius, hi = set.center[i] + radius
            if (hi < box.min[i] - ACCEPT_TOL || lo > box.max[i] + ACCEPT_TOL) return EMPTY
            for (const sign of [1, -1]) {
                const limit = sign > 0 ? box.min[i] : box.max[i]
                if (sign * (set.center[i] - limit) >= radius - ACCEPT_TOL) continue
                const dir = basisOf(set.normal, axes.map(j => i === j ? sign : 0))?.u
                if (!dir) continue
                const offset = (limit - set.center[i]) / dir[i]
                cut = clipToHalf(cut, halfplane(add(set.center, scale(dir, offset)), set.normal, dir))
            }
        }
        return cut
    }
    if (finiteSet(set)) {
        const roots = rootsOf(set)
        return roots.every(finite3) ? finiteLocus(roots.filter(p => admits(box, p))) : UNRESOLVED
    }
    const other = boxOf(set)
    if (!other && (set.kind === 'line' || set.kind === 'ray')) return clipTrack(box, set)
    if (!other && set.kind === 'plane' && freeAxes(box).length === 3) return clipPlane(box, set)
    if (!other) return region.kind === "box" ? UNRESOLVED : meet(set, region)
    const clipped = intersectBoxes(box, other)
    if (set.kind !== "box") {
        for (const i of axes) {
            if (other.min[i] === other.max[i] && clipped.min[i] - clipped.max[i] <= ACCEPT_TOL)
                clipped.min[i] = clipped.max[i] = other.min[i]
        }
    }
    return boxLocus(clipped)
}

function segmentFoot(p, s) {
    const box = boxOf(s)
    if (box) return boxFoot(p, box)
    const arm = sub(s.to, s.from), length = len(arm)
    const dir = arm.map((x) => x / length)
    const t = Math.max(0, Math.min(length, dot(sub(p, s.from), dir)))
    return add(s.from, scale(dir, t))
}

const onSegment = (p, s) => samePoint(p, segmentFoot(p, s))

function cutSegment(s, other) {
    const cut = meet(line(s.from, sub(s.to, s.from)), other)
    if (cut.kind === 'line') return s
    return filterRoots(cut, at => onSegment(at, s))
}

function meetPlanePlane(a, b) {
    const c = dot(a.normal, b.normal)
    const cr = cross(a.normal, b.normal)
    const s2 = dot(cr, cr)
    const d1 = dot(a.normal, a.point), d2 = dot(b.normal, b.point)
    if (s2 === 0) {

        return Math.abs(dot(a.normal, b.point) - d1) <= ACCEPT_TOL ? a : EMPTY
    }
    if (s2 <= REL_TOL * REL_TOL) {

        return UNCERTAIN
    }
    const p = add(scale(a.normal, (d1 - c * d2) / s2), scale(b.normal, (d2 - c * d1) / s2))
    if (!finite3(p)) return UNRESOLVED
    const dir = unit(cr)
    return dir ? line(p, dir) : UNRESOLVED
}

function onHalf(hp, p) {
    return dot(sub(p, hp.point), hp.dir) >= -ACCEPT_TOL
}

function supporting(hp) {
    return plane(hp.point, hp.normal)
}

function meetArc(arc, other) {
    const cut = meet(circle(arc.center, arc.normal, arc.radius), other)
    if (cut.parts) return arcUnion(arc, cut.parts.map(part => meetArc(arc, part)))
    if (cut.kind === 'circle') return cut.keep ? commonArcs(arc, cut) : arc
    return filterRoots(cut, at => memberOfArc(arc, at))
}

export function memberOfArc(arc, p) {
    if (arc.kind === 'point') return samePoint(arc.at, p)
    if (!meetsPoint({ at: p }, arc)) return false
    const domain = circleDomain(arc)
    return !!domain && Math.abs(domain.phaseOf(p)) <= domain.end + ACCEPT_TOL / arc.radius
}

function arcUnion(support, cuts) {
    const arcs = [], roots = []
    for (const cut of cuts) {
        if (cut.kind === 'empty') continue
        if (cut.kind === 'uncertain' || cut.kind === 'unresolved') return cut
        if (cut.kind === 'points') roots.push(...cut.at)
        else for (const part of cut.parts ?? [cut]) {
            if (part.kind === 'point') roots.push(part.at)
            else if (part.kind === 'circle') arcs.push(part)
            else return UNRESOLVED
        }
    }
    const distinct = finiteChoices(roots)
    if (!arcs.length) return finiteLocus(distinct)
    const parts = [...arcs, ...distinct.map(point)]
    return parts.length === 1 ? parts[0] : { ...circle(support.center, support.normal, support.radius), parts }
}

function commonArcs(a, b) {
    const first = circleDomain(a), second = circleDomain(b)
    if (!first || !second) return UNRESOLVED
    const shift = first.angleOf(second.direction(0))
    const cuts = []
    const roundoff = 64 * Number.EPSILON
    for (const turn of [-2 * Math.PI, 0, 2 * Math.PI]) {
        const lo = Math.max(first.start, shift + turn + second.start)
        const hi = Math.min(first.end, shift + turn + second.end)
        if (hi < lo - roundoff) continue
        if (hi - lo >= first.end - first.start - roundoff) return a
        if (hi - lo >= second.end - second.start - roundoff) return b
        const mid = (lo + hi) / 2
        if (hi - lo <= roundoff) cuts.push(point(first.point(mid)))
        else cuts.push({ ...circle(a.center, a.normal, a.radius), keep: first.direction(mid), halfSweep: (hi - lo) / 2 })
    }
    return arcUnion(a, cuts)
}
function clipToHalf(set, hp) {
    if (!set || set.kind === "empty") return EMPTY
    if (set.kind === "uncertain" || set.kind === "unresolved") return set
    if (set.parts) return arcUnion(set, set.parts.map(part => clipToHalf(part, hp)))
    if (finiteSet(set)) return filterRoots(set, at => onHalf(hp, at))
    if (set.kind === "plane") {
        if (Math.abs(Math.abs(dot(set.normal, hp.normal)) - 1) <= 1e-9) return hp
        return clipToHalf(meetPlanePlane(set, supporting(hp)), hp)
    }
    if (set.kind === "line" || set.kind === "ray") {
        const g0 = dot(sub(set.point, hp.point), hp.dir)
        const gd = dot(set.dir, hp.dir)
        if (gd === 0) return g0 >= -ACCEPT_TOL ? set : EMPTY
        if (Math.abs(gd) <= REL_TOL) return UNCERTAIN
        const t = -g0 / gd
        if (!Number.isFinite(t)) return UNRESOLVED
        if (set.kind === "ray") {
            if (gd > 0 && t <= 0) return set

            if (gd < 0) return t < 0 ? EMPTY : t === 0 ? point(set.point) : UNRESOLVED
        }
        const origin = add(set.point, scale(set.dir, t))
        if (!finite3(origin)) return UNRESOLVED
        return ray(origin, gd > 0 ? set.dir : scale(set.dir, -1))
    }
    if (set.kind === "circle") {
        const dir = basisOf(set.normal, hp.dir)?.u
        if (!dir) return onHalf(hp, set.center) ? set : EMPTY
        const offset = dot(sub(hp.point, set.center), dir)
        if (offset > set.radius + ACCEPT_TOL) return EMPTY
        if (offset >= set.radius) {
            const tip = add(set.center, scale(dir, set.radius))
            return memberOfArc(set, tip) ? point(tip) : EMPTY
        }
        if (offset <= -set.radius) return set
        const arc = { ...circle(set.center, set.normal, set.radius), keep: [...hp.dir], keepAt: [...hp.point] }
        return set.keep ? commonArcs(set, arc) : arc
    }
    return UNRESOLVED
}

function meetHalfplane(hp, other) {
    if (other.kind !== "halfplane") return clipToHalf(meet(supporting(hp), other), hp)
    const cut = meetPlanePlane(supporting(hp), supporting(other))
    if (cut.kind !== "plane") return clipToHalf(clipToHalf(cut, hp), other)

    if (len(cross(hp.dir, other.dir)) !== 0) return UNRESOLVED
    const boundary = unit(cross(hp.normal, hp.dir))
    if (!boundary || !unit(other.dir)) return UNRESOLVED
    const gap = dot(sub(other.point, hp.point), hp.dir)
    if (!Number.isFinite(gap)) return UNRESOLVED
    if (dot(hp.dir, other.dir) > 0) return gap > 0 ? other : hp
    if (gap < 0) return EMPTY
    return gap === 0 ? line(hp.point, boundary) : UNRESOLVED
}

function meetPlaneLine(pl, ln) {
    const den = dot(pl.normal, ln.dir)
    const d = dot(pl.normal, pl.point)
    const offset = dot(pl.normal, ln.point) - d
    if (den === 0) {

        return Math.abs(offset) <= ACCEPT_TOL ? ln : EMPTY
    }
    if (Math.abs(den) <= REL_TOL) {

        return UNCERTAIN
    }
    const t = -offset / den
    return point(add(ln.point, scale(ln.dir, t)))
}

function meetLineSphere(ln, sp) {
    if (!finite3(ln.dir) || Math.abs(len(ln.dir) - 1) > REL_TOL || sp.radius < 0) return UNRESOLVED
    const normal = cross(sub(ln.point, sp.center), ln.dir)
    const distance = len(normal)
    if (!Number.isFinite(distance) || !Number.isFinite(sp.radius)) return UNRESOLVED
    const gap = sp.radius - distance
    if (gap < -ACCEPT_TOL) return EMPTY
    const foot = add(sp.center, cross(ln.dir, normal))
    const half = halfChord(sp.radius, distance)
    if (!finite3(foot) || !Number.isFinite(half)) return UNRESOLVED
    if (half <= ACCEPT_TOL) return point(foot)
    const offset = scale(ln.dir, half)
    const ends = [add(foot, offset), sub(foot, offset)]
    return ends.every(finite3) && !samePoint(...ends) ? points(ends) : UNRESOLVED
}

function meetSphereSphere(a, b) {
    if (!finite3(a.center) || !finite3(b.center) || !Number.isFinite(a.radius) ||
        !Number.isFinite(b.radius) || a.radius < 0 || b.radius < 0) return UNRESOLVED
    if (a.radius > b.radius) return meetSphereSphere(b, a)
    const r = a.radius, R = b.radius
    const d = len(sub(b.center, a.center))
    if (!Number.isFinite(d)) return UNRESOLVED
    if (r === 0) return Math.abs(d - R) <= ACCEPT_TOL ? point(a.center) : EMPTY
    if (d <= REL_TOL) return R - r <= ACCEPT_TOL ? a : EMPTY
    const small = Math.min(r, d), large = Math.max(r, d)
    const delta = large - R
    const near = small - delta, far = small + delta
    if (near < -ACCEPT_TOL || far < -ACCEPT_TOL) return EMPTY
    const u = directionBetween(a.center, b.center)
    if (!u || u === INVALID) return UNRESOLVED
    const x = (d >= r ? delta : r * (delta / d)) + (near / d) * (far / 2)
    const center = add(a.center, scale(u, x))
    const left = (near / d) * (R / 2 + (large - small) / 2)
    const right = (far / d) * (R / 2 + large / 2 + small / 2)
    const half = Math.sqrt(Math.max(0, left * right))
    if (!finite3(center) || !Number.isFinite(half)) return UNRESOLVED
    if (half > ACCEPT_TOL) return circle(center, u, half)
    const q = point(center)
    return meetsPoint(q, a) && meetsPoint(q, b) ? q : UNRESOLVED
}

function meetsPoint(pt, set, tolerance = ACCEPT_TOL) {
    if (!finite3(pt.at)) return null
    if (set.kind === 'sphere' || set.kind === 'circle') {
        if (!finite3(set.center) || !Number.isFinite(set.radius) || set.radius < 0) return null
        if (set.kind === 'circle' && !unit(set.normal)) return null
    } else if (set.kind === 'cone') {
        if (!finite3(set.apex) || !unit(set.axis) || !Number.isFinite(set.halfAngle) || openAngle(set.halfAngle) < 0) return null
    } else if (!finite3(set.point) || !unit(set.normal ?? set.dir)) return null
    const delta = sub(pt.at, set.center ?? set.apex ?? set.point)
    if (!finite3(delta)) return null
    if (set.kind === 'cone') return meetsCone(pt, set)
    let distance
    switch (set.kind) {
        case 'plane': distance = Math.abs(dot(set.normal, delta)); break
        case 'line': distance = len(cross(delta, set.dir)); break
        case 'sphere': distance = Math.abs(len(delta) - set.radius); break
        case 'circle': distance = Math.max(Math.abs(dot(set.normal, delta)), Math.abs(len(delta) - set.radius)); break
        default: return false
    }
    return Number.isFinite(distance) ? distance <= tolerance : null
}

const ORDER = ["space", "empty", "uncertain", "unresolved", "point", "points", "ray", "line", "segment", "circle", "halfplane", "plane", "sphere", "angle", "cone", "conic", "sections", "ellipsoid", "box", "intersection", "radial"]
const VALID_LOCUS = new Set(ORDER.slice(4))
const rank = (k) => ORDER.indexOf(k)

function cloneValue(v) {
    if (v === null || typeof v !== "object") return v
    if (Array.isArray(v)) {
        const out = new Array(v.length)
        for (let i = 0; i < v.length; i++) out[i] = cloneValue(v[i])
        return out
    }
    const out = {}
    for (const k in v) {
        if (Object.hasOwn(v, k)) out[k] = cloneValue(v[k])
    }
    return out
}

export function copyLocus(set) {
    if (!set || !VALID_LOCUS.has(set.kind)) return null
    return cloneValue(set)
}

export function meet(a, b) {
    if (composed(a) || composed(b)) return meetAll([a, b])
    if (!a) return b ?? UNRESOLVED
    if (!b) return a
    if (a.kind === "space") return b
    if (b.kind === "space") return a
    if (a.kind === "empty" || b.kind === "empty") return EMPTY
    if (a.kind === "uncertain" || b.kind === "uncertain") return UNCERTAIN
    if (a.kind === "unresolved" || b.kind === "unresolved") return UNRESOLVED
    if (a.kind === 'sections') return sections(a.cuts.map(cut => meet(cut, b)))
    if (b.kind === 'sections') return sections(b.cuts.map(cut => meet(a, cut)))
    if (a.parts) return arcUnion(a, a.parts.map(part => meet(part, b)))
    if (b.parts) return arcUnion(b, b.parts.map(part => meet(a, part)))
    if (a.kind === "circle" && a.keep) return meetArc(a, b)
    if (b.kind === "circle" && b.keep) return meetArc(b, a)
    if (a.kind === "box") return meetBox(a, b)
    if (b.kind === "box") return meetBox(b, a)
    if (a.kind === "halfplane") return meetHalfplane(a, b)
    if (b.kind === "halfplane") return meetHalfplane(b, a)
    if (a.kind === 'points' || b.kind === 'points') return meetSupports([a, b])
    if (a.kind === 'ray') return clipToHalf(meet(line(a.point, a.dir), b), a)
    if (b.kind === 'ray') return clipToHalf(meet(a, line(b.point, b.dir)), b)
    const [x, y] = rank(a.kind) <= rank(b.kind) ? [a, b] : [b, a]
    switch (`${x.kind}∩${y.kind}`) {
        case "point∩point": return samePoint(x.at, y.at) ? x : EMPTY
        case "point∩line":
        case "point∩circle":
        case "point∩plane":
        case "point∩sphere":
        case "point∩cone": {
            const hit = meetsPoint(x, y)
            return hit == null ? UNRESOLVED : hit ? x : EMPTY
        }
        case "line∩line": return meetLineLine(x, y)
        case "line∩circle": return meetLineCircle(x, y)
        case "line∩plane": return meetPlaneLine(y, x)
        case "line∩sphere": return meetLineSphere(x, y)
        case "circle∩circle": return meetCircleCircle(x, y)
        case "circle∩plane": return meetCirclePlane(x, y)
        case "circle∩sphere": return meetCircleSphere(x, y)
        case "plane∩plane": return meetPlanePlane(x, y)
        case "plane∩sphere": return meetPlaneSphere(x, y.center, y.radius) ?? UNRESOLVED
        case "sphere∩sphere": return meetSphereSphere(x, y)
        case "line∩cone": return meetLineCone(x, y)
        case "plane∩cone": return meetPlaneCone(x, y)
        case "sphere∩cone": return meetSphereCone(x, y)
        case "point∩conic": return meetsConic(x, y) ? x : EMPTY
        case "line∩conic": return meetLineConic(x, y)
        case "plane∩conic": return meetConicPlane(y, x)
        case "point∩ellipsoid": return Math.abs(ellipsoidDistance(y, x.at) - 2 * y.a) <= ACCEPT_TOL ? x : EMPTY
        case "plane∩ellipsoid": return centralSection(y, x)
        case "point∩segment": return onSegment(x.at, y) ? x : EMPTY
        case "line∩segment": return cutSegment(y, x)
        case "segment∩circle":
        case "segment∩plane":
        case "segment∩sphere":
        case "segment∩cone":
        case "segment∩conic": return cutSegment(x, y)
        default: return UNRESOLVED
    }
}

function meetLineLine(a, b) {
    if (!finite3(a.point) || !finite3(b.point) || !unit(a.dir) || !unit(b.dir)) return UNRESOLVED
    const n = cross(a.dir, b.dir)
    const sine = len(n)
    const between = sub(b.point, a.point)
    if (!finite3(between)) return UNRESOLVED
    if (sine === 0) {
        return len(cross(between, a.dir)) <= ACCEPT_TOL ? a : EMPTY
    }
    if (sine <= REL_TOL) return UNCERTAIN

    const separation = Math.abs(dot(between, n)) / sine
    if (!Number.isFinite(separation)) return UNRESOLVED
    if (separation > ACCEPT_TOL) return EMPTY
    const t = dot(cross(between, b.dir), n) / dot(n, n)
    const at = add(a.point, scale(a.dir, t))
    return finite3(at) && meetsPoint({ at }, a) && meetsPoint({ at }, b) ? point(at) : UNRESOLVED
}

function meetLineCircle(ln, ci) {
    const cut = meetPlaneLine(plane(ci.center, ci.normal), ln)
    if (cut.kind === 'line') return meetLineSphere(ln, ci)
    return cut.kind === 'point' ? meet(cut, ci) : cut
}

function meetCircleCircle(a, b) {
    if (!finite3(a.center) || !finite3(b.center)) return UNRESOLVED
    const support = meetPlanePlane(plane(a.center, a.normal), plane(b.center, b.normal))
    if (support.kind === 'line') return meet(meetLineSphere(support, a), b)
    if (support.kind !== 'plane') return support
    const section = meetSphereSphere(a, b)
    if (section === a || section === b || section.kind !== 'circle') return section
    const direction = unit(cross(a.normal, section.normal))
    if (!direction) return UNRESOLVED
    const offset = scale(direction, section.radius)
    const ends = [add(section.center, offset), sub(section.center, offset)]
    return ends.every(p => finite3(p) && meetsPoint({ at: p }, a) && meetsPoint({ at: p }, b))
        && !samePoint(...ends) ? points(ends) : UNRESOLVED
}

function meetCirclePlane(ci, pl) {
    const cut = meetPlanePlane(plane(ci.center, ci.normal), pl)
    if (cut.kind === 'plane') return ci
    return cut.kind === 'line' ? meetLineSphere(cut, ci) : cut
}

function meetCircleSphere(ci, sp) {
    const inPlane = meetPlaneSphere(plane(ci.center, ci.normal), sp.center, sp.radius)
    if (!inPlane) return UNRESOLVED
    if (inPlane.kind === "empty") return EMPTY
    if (inPlane.kind === "uncertain") return UNCERTAIN
    if (inPlane.kind === "point") {
        return Math.abs(len(sub(inPlane.at, ci.center)) - ci.radius) <= ACCEPT_TOL ? point(inPlane.at) : EMPTY
    }
    return inPlane.kind === "circle" ? meetCircleCircle(ci, inPlane) : UNRESOLVED
}

const RAD = Math.PI / 180
const DEG = 180 / Math.PI
const coneCos = (c) => Math.cos(openAngle(c.halfAngle) * RAD)

function sections(cuts) {
    if (cuts.some(s => s.kind === 'unresolved' || s.kind === 'uncertain')) return UNRESOLVED
    const live = cuts.filter(s => s.kind !== 'empty')
    if (!live.length) return EMPTY
    if (live.length === 1) return live[0]
    if (live.every(finiteSet)) return finiteLocus(finiteChoices(live.flatMap(rootsOf)))
    return { kind: 'sections', cuts: live }
}

function meetSphereCone(sp, c) {
    const { axis, apex } = c, r = sp.radius, open = openAngle(c.halfAngle)
    if (!unit(axis) || !finite3(apex) || !finite3(sp.center) || !Number.isFinite(r) || r < 0 ||
        !(open >= 0 && open <= 90)) return UNRESOLVED
    if (open === 0) return meetLineSphere(line(apex, axis), sp)
    if (open === 90) return meetPlaneSphere(plane(apex, axis), sp.center, r)
    const offset = sub(sp.center, apex)
    if (!finite3(offset) || cross(offset, axis).some(n => n !== 0)) return UNRESOLVED
    const d = dot(offset, axis)
    const sine = Math.sin(open * RAD), cosine = Math.cos(open * RAD)
    const distance = Math.abs(d) * sine
    if (!Number.isFinite(distance)) return UNRESOLVED
    if (distance > r + ACCEPT_TOL) return EMPTY
    const span = halfChord(r, distance)
    const far = d * cosine + (d < 0 ? -span : span)
    const roots = span === 0 ? [far] : [far, (d - r) * (d / far + r / far)]
    return sections(roots.map(t => {
        const center = add(apex, scale(axis, t * cosine))
        if (!finite3(center) || !Number.isFinite(t)) return UNRESOLVED
        return t === 0 ? point(apex) : circle(center, axis, Math.abs(t) * sine)
    }))
}
function meetsCone(pt, c) {
    const d = sub(pt.at, c.apex)
    const r = len(d)
    if (!Number.isFinite(r)) return null
    if (r <= REL_TOL) return true
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(d, c.axis) / r))) * DEG
    return Math.abs(angle - c.halfAngle) <= ACCEPT_TOL || Math.abs(angle - (180 - c.halfAngle)) <= ACCEPT_TOL
}

function quadraticRoots(a, b, c) {
    if (Math.abs(a) <= 8 * Number.EPSILON) {
        if (Math.abs(b) <= 8 * Number.EPSILON) return Math.abs(c) <= ACCEPT_TOL ? null : []
        return [-c / b]
    }
    const disc = b * b - 4 * a * c
    const span = Math.sqrt(Math.abs(disc))
    if (span <= 2 * Math.abs(a) * ACCEPT_TOL) return [-b / (2 * a)]
    if (disc < 0) return []
    const q = -0.5 * (b < 0 ? b - span : b + span)
    const x = q / a, y = c / q
    return x < y ? [x, y] : [y, x]
}

function quadraticOnLine(ln, a, b, c) {
    const roots = quadraticRoots(a, b, c)
    if (!roots) return ln
    const hits = roots.map(t => add(ln.point, scale(ln.dir, t)))
    return hits.every(finite3) ? finiteLocus(hits) : UNRESOLVED
}

function meetLineCone(ln, c) {
    const m = sub(ln.point, c.apex)
    const A = dot(ln.dir, c.axis), B = dot(m, c.axis), C = dot(m, ln.dir), M = dot(m, m)
    const cs2 = coneCos(c) ** 2
    const qa = A * A - cs2
    const qb = 2 * (B * A - cs2 * C)
    const qc = B * B - cs2 * M
    return quadraticOnLine(ln, qa, qb, qc)
}

function meetPlaneCone(pl, c) {
    const open = openAngle(c.halfAngle)
    if (open <= REL_TOL) return meet(pl, line(c.apex, c.axis))
    if (open >= 90 - REL_TOL) return meet(pl, plane(c.apex, c.axis))
    const n = pl.normal, across = cross(c.axis, n)
    const delta = sub(pl.point, c.apex), offset = dot(delta, n)
    const height = Math.abs(offset) <= roundoffAt(len(delta)) ? 0 : offset
    const foot = add(c.apex, scale(n, height))
    const sine = len(across), cosine = dot(n, c.axis)
    if (sine <= roundoffAt(1)) return height ? circle(foot, n, coneLateral(height, open)) : point(c.apex)
    const v = unitKernel(cross(n, across), 0)
    if (!v) return UNRESOLVED
    const u = cross(v, n)
    const A = coneCos(c) ** 2
    const gap = A - sine * sine
    const C = Math.abs(gap) <= roundoffAt(A) ? 0 : gap
    if (!height && C >= 0) return C ? point(c.apex) : line(c.apex, v)
    const shape = C === 0 ? "parabola" : C > 0 ? "ellipse" : "hyperbola"
    const E = -2 * height * cosine * sine, F = height * height * (A - cosine * cosine)
    return conic(shape, foot, u, v, n, [A, 0, C, 0, E, F])
}

function localOf(co, p) {
    const d = sub(p, co.origin)
    return [dot(d, co.u), dot(d, co.v)]
}

const roundoffAt = size => Math.min(ACCEPT_TOL, 8 * Number.EPSILON * size)

function meetsConic(pt, co, tolerance = ACCEPT_TOL) {
    if (Math.abs(dot(co.normal, sub(pt.at, co.origin))) > tolerance) return false
    const [u, v] = localOf(co, pt.at)
    const [A, B, C, D, E, F] = co.Q
    const residual = A * u * u + B * u * v + C * v * v + D * u + E * v + F
    const slope = Math.hypot(2 * A * u + B * v + D, 2 * C * v + B * u + E)
    return Number.isFinite(slope) && Number.isFinite(residual) && Math.abs(residual) <= tolerance * slope
}

function meetLineConic(ln, co) {
    const nd = dot(co.normal, ln.dir)
    const m = sub(ln.point, co.origin)
    if (Math.abs(nd) > REL_TOL) {
        const q = add(ln.point, scale(ln.dir, -dot(co.normal, m) / nd))
        return meetsConic({ at: q }, co) ? point(q) : EMPTY
    }
    if (Math.abs(dot(co.normal, m)) > ACCEPT_TOL) return EMPTY
    const [u0, v0] = localOf(co, ln.point)
    const du = dot(ln.dir, co.u), dv = dot(ln.dir, co.v)
    const [A, B, C, D, E, F] = co.Q
    const qa = A * du * du + B * du * dv + C * dv * dv
    const qb = 2 * A * u0 * du + B * (u0 * dv + v0 * du) + 2 * C * v0 * dv + D * du + E * dv
    const qc = A * u0 * u0 + B * u0 * v0 + C * v0 * v0 + D * u0 + E * v0 + F
    return quadraticOnLine(ln, qa, qb, qc)
}

function meetConicPlane(co, pl) {
    if (Math.abs(Math.abs(dot(co.normal, pl.normal)) - 1) <= 1e-9) {
        return Math.abs(dot(co.normal, sub(pl.point, co.origin))) <= ACCEPT_TOL ? co : EMPTY
    }
    const cut = meetPlanePlane(plane(co.origin, co.normal), pl)
    return cut.kind === "line" ? meetLineConic(cut, co) : (cut.kind === "empty" ? EMPTY : UNRESOLVED)
}

function conicScale(co) {
    const [,,, D, E, F] = co.Q
    return Math.min(1e6, Math.max(2, Math.sqrt(Math.abs(F) + Math.max(Math.abs(D), Math.abs(E)) + 1)))
}

const ellipseAt = (co, t) => add(co.origin,
    add(scale(co.u, co.axes[0] * Math.cos(t)), scale(co.v, co.axes[1] * Math.sin(t))))

function nearestAlignedEllipse(co, target) {
    const [u, v] = localOf(co, target)
    const [a, b] = co.axes
    const ratio = b / a, cusp = (a - b) * (1 + ratio)
    let lo = 0, hi = Math.PI / 2
    for (let i = 0; i < 54; i++) {
        const t = (lo + hi) / 2, c = Math.cos(t), s = Math.sin(t)
        if ((Math.abs(u) - cusp * c) * s < ratio * Math.abs(v) * c) lo = t
        else hi = t
    }
    const t = u < 0 ? Math.PI - hi : hi
    const at = ellipseAt(co, v < 0 ? -t : t)
    return { ok: true, at: len(sub(at, target)) <= roundoffAt(a) ? [...target] : at }
}
export function conicSamples(co, { range: rangeOverride = null, steps = 96 } = {}) {
    if (co.axes && rangeOverride == null) {
        return [Array.from({ length: steps + 1 }, (_, i) => ellipseAt(co, 2 * Math.PI * i / steps))]
    }
    const range = rangeOverride ?? conicScale(co)
    const uMin = -range, uMax = range
    const [A, B, C, D, E, F] = co.Q
    const branches = [[], []]
    for (let i = 0; i <= steps; i++) {
        const u = uMin + (uMax - uMin) * (i / steps)
        const qb = B * u + E, qc = A * u * u + D * u + F
        const world = (v) => add(co.origin, add(scale(co.u, u), scale(co.v, v)))
        const roots = quadraticRoots(C, qb, qc)
        roots?.forEach((v, j) => {
            if (roundoffAt(Math.abs(v)) < ACCEPT_TOL) branches[j].push(world(v))
        })
    }
    return branches.filter((b) => b.length > 1)
}

const composed = s => s?.kind === 'intersection' || s?.kind === 'radial'

function admits(guard, at) {
    if (!finite3(at)) return false
    if (guard.kind === 'box') return axes.every(i => at[i] >= guard.min[i] - ACCEPT_TOL && at[i] <= guard.max[i] + ACCEPT_TOL)
    const d = len(sub(at, guard.center))
    return Number.isFinite(d) ? d >= guard.min - ACCEPT_TOL && d <= guard.max + ACCEPT_TOL : null
}

export function admitsSegment({ support, guard }, from, to) {
    if (guard.kind !== 'radial' || !finite3(from) || !finite3(to)) return false
    const box = support.kind === 'space' ? unbounded() : boxOf(support)
    if (!box || !admits(box, from) || !admits(box, to)) return false
    const { center, min, max } = guard
    const a = sub(from, center), b = sub(to, center)
    const far = Math.max(len(a), len(b))
    if (!Number.isFinite(far) || !finite3(sub(to, from)) || far > max + roundoffAt(max)) return false
    if (!min) return true
    const normal = unitKernel(sub(segmentFoot(center, { kind: 'segment', from, to }), center), 0)
    return !!normal && Math.min(dot(a, normal), dot(b, normal)) >= min - roundoffAt(min)
}

function clipRound(surface, guard) {
    const { center, radius } = surface
    const delta = sub(guard.center, center)
    const circle = surface.kind === 'circle'
    const height = circle ? dot(delta, surface.normal) : 0
    const along = circle ? sub(delta, scale(surface.normal, height)) : delta
    const gap = len(along)
    const lo = Math.hypot(gap - radius, height), hi = Math.hypot(gap + radius, height)
    if (!Number.isFinite(hi)) return UNRESOLVED
    if (guard.max < lo) return lo - guard.max > roundoffAt(lo) ? EMPTY : UNCERTAIN
    if (guard.min > hi) return guard.min - hi > roundoffAt(hi) ? EMPTY : UNCERTAIN
    if (guard.min <= lo && guard.max >= hi) return surface
    const axis = scale(along, 1 / gap)
    if (guard.max <= lo || guard.min >= hi) {
        const tip = add(center, scale(axis, guard.max <= lo ? radius : -radius))
        return meet(surface, point(tip))
    }
    const edges = []
    let cut = surface
    for (const limit of [guard.min, guard.max]) {
        if (limit <= lo || limit >= hi) continue
        if (circle) {
            const offset = radius - ((limit - lo) / gap) * (limit / 2 + lo / 2)
            const dir = limit === guard.min ? scale(axis, -1) : axis
            cut = clipToHalf(cut, halfplane(add(center, scale(axis, offset)), surface.normal, dir))
        } else edges.push(meetSphereSphere(surface, sphere(guard.center, limit)))
    }
    return circle ? cut : intersection(surface, guard, edges)
}



function separatedSupports(tests, roots) {
    const supports = tests.filter(s => s.kind === 'plane' || s.kind === 'line' || s.kind === 'sphere')
    if (supports.length < 2) return false
    for (const s of supports) {
        if (roots.every(at => meetsPoint({ at }, s, ACCEPT_TOL / 2))) continue
        if (supports.some(other => other !== s && meet(s, other).kind === 'empty')) return true
    }
    return false
}

function narrow(current, terms, guards) {
    let pending
    for (const s of terms) {
        if (s.kind === 'radial') {
            const hit = admits(s, current.at)
            if (hit === false) return EMPTY
            if (hit == null) pending ??= UNRESOLVED
            continue
        }
        const cut = meet(current, s)
        if (cut.kind === 'empty') return EMPTY
        if (cut.kind === 'uncertain') pending = UNCERTAIN
        else if (cut.kind === 'unresolved') pending ??= UNRESOLVED
        else current = cut
    }
    const result = guards ? clipToRadii(current, guards) : current
    return result.kind === 'empty' ? EMPTY : pending ?? result
}

function meetFinite(sources, tests) {
    if (!sources.every(roots => roots.every(finite3))) return UNRESOLVED
    const keep = []
    let pending
    for (const roots of sources) for (const at of roots) {
        if (sources.some(other => other !== roots && !other.some(q => samePoint(at, q)))) continue
        const cut = narrow(point(at), tests)
        if (cut.kind === 'point') keep.push(at)
        else if (cut.kind === 'uncertain') pending = UNCERTAIN
        else if (cut.kind !== 'empty') pending ??= UNRESOLVED
    }
    if (pending) return pending
    if (keep.length && sources.length > 1) {
        const passed = new Set(keep)
        for (const at of keep) {
            if (sources.some(roots => !roots.some(q => passed.has(q) && samePoint(at, q)))) return UNCERTAIN
        }
    }
    if (keep.length && tests.length > 1 && separatedSupports(tests, keep)) return EMPTY
    return finiteLocus(keep.length > 1 ? finiteChoices(keep) : keep)
}

export function meetAll(sets) {
    if (!sets.some(composed)) return meetSupports(sets)
    const supports = [], bounds = new Map()
    function gather(s) {
        if (!s) return
        if (s.kind === 'intersection') {
            gather(s.support)
            gather(s.guard)
        } else if (s.kind === 'radial') {
            const key = s.center.join(',')
            const other = bounds.get(key)
            if (!other) bounds.set(key, { ...s })
            else {
                other.min = Math.max(other.min, s.min)
                other.max = Math.min(other.max, s.max)
            }
        } else supports.push(s)
    }
    sets.forEach(gather)
    const covered = new Set()
    for (const s of supports) {
        if (s.kind !== 'sphere' || !finite3(s.center) || !Number.isFinite(s.radius) || s.radius < 0) continue
        const bound = bounds.get(s.center.join(','))
        if (!bound) continue
        if (s.radius < bound.min || s.radius > bound.max) return EMPTY
        covered.add(bound)
    }
    const guards = []
    for (const bound of bounds.values()) {
        const { center, min, max } = bound
        if (min > max) return EMPTY
        if (max === 0) supports.push(point(center))
        else if (covered.has(bound) || (min === 0 && max === Infinity)) continue
        else if (min === max) supports.push(sphere(center, min))
        else guards.push(bound)
    }
    return meetSupports(supports, guards)
}

function clipToRadii(support, guards) {
    if (!guards.length) return support
    if (finiteSet(support)) return meetFinite([rootsOf(support)], guards)
    if (guards.length > 1) return UNRESOLVED
    const [guard] = guards
    const { center, min, max } = guard
    if (support.kind === 'circle' || support.kind === 'sphere') return clipRound(support, guard)
    const box = support.kind === 'space' ? unbounded() : boxOf(support)
    if (!box) return UNRESOLVED
    const range = radialExtent(box, center)
    if (max < range.min || min > range.max) return EMPTY
    if (max === range.min) return point(range.foot)
    if (min === range.max) return range.corners()
    if (min <= range.min && max >= range.max) return support
    const edges = []
    for (const radius of [min, max]) {
        if (radius > range.min && radius < range.max)
            edges.push(meet(support, sphere(center, radius)))
    }
    return intersection(support, guard, edges)
}

function meetSupports(sets, guards = []) {
    const sources = [], terms = [], rest = [], halves = []
    let limits
    for (const s of sets) {
        if (!s) continue
        if (finiteSet(s)) sources.push(rootsOf(s))
        else if (s.kind === 'plane' || s.kind === 'line') terms.push(s)
        else if (s.kind === 'halfplane') halves.push(s)
        else {
            const box = boxOf(s)
            if (box) limits = limits ? intersectBoxes(limits, box) : box
            else rest.push(s)
        }
    }
    if (sources.length) {
        if (sets.length === 1 && !guards.length) return sets[0]
        const tests = sets.filter(s => s && !finiteSet(s) && s.kind !== 'box')
        if (limits) tests.push(limits)
        return meetFinite(sources, tests.concat(guards))
    }
    if (limits) {
        const region = boxLocus(limits)
        if (region === EMPTY || region === UNRESOLVED) return region
        if (!terms.length && !rest.length && !halves.length) return clipToRadii(region, guards)
        const free = freeAxes(limits)
        if (free.length < 3) {
            const support = unbounded()
            for (const i of axes) if (limits.min[i] === limits.max[i]) support.min[i] = support.max[i] = limits.min[i]
            terms.push(boxLocus(support))
        }
        if (!free.some(i => Number.isFinite(limits.min[i]) || Number.isFinite(limits.max[i]))) limits = null
    }
    for (const s of rest) terms.push(s)
    for (const s of halves) terms.push(s)
    if (limits) terms.push(limits)
    return narrow(SPACE, terms, guards)
}

export function dofOf(set) {
    switch (set?.kind) {
        case "space": return 3
        case "intersection": return dofOf(set.support)
        case "radial": return set.max === 0 ? 0 : 3
        case "box": return freeAxes(set).length
        case "plane": return 2
        case "halfplane": return 2
        case "sphere": return 2
        case "cone": return (set.halfAngle <= 1e-9 || set.halfAngle >= 180 - 1e-9) ? 1 : 2

        case "angle": return (set.degrees <= 1e-9 || set.degrees >= 180 - 1e-9) ? 1 : 2
        case "conic": return 1
        case "ellipsoid": return 2
        case "line": return 1
        case "segment": return 1
        case "ray": return 1
        case "sections": return Math.max(...set.cuts.map(dofOf))
        case "circle": return 1
        case "point": return 0
        case "points": return 0
        case "empty": return 0
        default: return null
    }
}

export function finiteChoices(roots) {
    const choices = []
    const sorted = roots.filter(finite3).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
    for (const p of sorted) if (!choices.some(q => samePoint(p, q))) choices.push([...p])
    return choices
}

function distanceOrder(a, b, target) {
    if (a === b) return 0
    const delta = sub(a, b), from = sub(a, target), to = sub(b, target)
    const span = Math.max(...delta.map(Math.abs))
    const size = Math.max(...from.map(Math.abs), ...to.map(Math.abs))
    if (!Number.isFinite(span) || !Number.isFinite(size)) return distanceOrder(scale(a, 0.5), scale(b, 0.5), scale(target, 0.5))
    let gap = 0, error = 0
    for (const i of axes) {
        const d = delta[i] / span
        gap += d * (from[i] / size + to[i] / size)
        error += Math.abs(d) * (Math.abs(from[i] / size) + Math.abs(to[i] / size))
    }
    return Math.abs(gap) <= 4 * Number.EPSILON * error ? 0 : Math.sign(gap)
}

function nearestAmong(pieces, target, options) {
    const choices = pieces.map(piece => nearest(piece, target, options))
    if (!choices.every(c => c.ok)) return { ok: false, kind: 'unresolved' }
    return nearest(points(choices.map(c => c.at)), target, options)
}

export function nearest(set, target, options = {}) {
    const { keep = null, margin = 0, policy = null } = options
    if (!set || !finite3(target)) return { ok: false, kind: "unresolved" }
    switch (set.kind) {
        case "space": return { ok: true, at: [...target] }
        case 'sections': return nearestAmong(set.cuts, target, options)
        case 'radial': return nearest(meetAll([set]), target, options)
        case 'intersection': {
            const base = nearest(set.support, target, options)
            if (!base.ok || admits(set.guard, base.at)) return base
            return nearestAmong(set.boundary, target, options)
        }
        case "box": return { ok: true, at: boxFoot(target, set) }
        case "point": return { ok: true, at: [...set.at] }
        case "points": {
            const candidates = finiteChoices(set.at)
            if (!candidates.length) return { ok: false, kind: "unresolved" }
            let best = candidates[0]
            for (const p of candidates) if (distanceOrder(p, best, target) < 0) best = p
            const tied = candidates.filter(p => distanceOrder(p, best, target) === 0)
            const held = finite3(keep) && candidates.find(p => samePoint(p, keep))
            if (held && (tied.includes(held) || (margin > 0 && len(sub(held, target)) <= len(sub(best, target)) + margin))) {
                return { ok: true, at: [...keep], branch: "kept" }
            }
            return tied.length > 1 ? { ok: true, at: [...tied.at(-1)], branch: "tie", tied }
                : { ok: true, at: [...best], branch: "nearest" }
        }
        case "plane": {
            const off = dot(set.normal, sub(target, set.point))
            return { ok: true, at: sub(target, scale(set.normal, off)) }
        }
        case "halfplane": {
            const foot = nearest(supporting(set), target)
            if (!foot.ok) return foot
            const s = dot(sub(foot.at, set.point), set.dir)
            return s >= -REL_TOL ? foot : { ok: true, at: sub(foot.at, scale(set.dir, 2 * s)) }
        }
        case "segment": return { ok: true, at: segmentFoot(target, set) }
        case "line": {
            const t = dot(sub(target, set.point), set.dir)
            return { ok: true, at: add(set.point, scale(set.dir, t)) }
        }
        case "ray": {
            const box = boxOf(set)
            if (box) return { ok: true, at: boxFoot(target, box) }
            const t = Math.max(0, dot(sub(target, set.point), set.dir))
            return { ok: true, at: add(set.point, scale(set.dir, t)) }
        }
        case "sphere": {
            const u = directionBetween(set.center, target)
            if (u === INVALID) return { ok: false, kind: "unresolved" }
            if (!u && finite3(keep) && meetsPoint({ at: keep }, set)) return { ok: true, at: [...keep], branch: "kept" }
            return { ok: true, at: add(set.center, scale(u ?? [1, 0, 0], set.radius)) }
        }
        case "circle": {
            if (set.parts) return nearestAmong(set.parts, target, options)
            if (!set.keep) {
                const d = sub(target, set.center)
                const u = unit(sub(d, scale(set.normal, dot(d, set.normal))))
                if (u) return { ok: true, at: add(set.center, scale(u, set.radius)) }
                if (finite3(keep) && meetsPoint({ at: keep }, set)) return { ok: true, at: [...keep], branch: "kept" }
                const basis = basisOf(set.normal)
                const sign = basis?.u.find(v => Math.abs(v) > REL_TOL) < 0 ? -1 : 1
                return basis ? { ok: true, at: add(set.center, scale(basis.u, sign * set.radius)), branch: "tie" }
                    : { ok: false, kind: "unresolved" }
            }
            if (finite3(keep) && memberOfArc(set, keep) &&
                len(cross(sub(target, set.center), set.normal)) <= REL_TOL) {
                return { ok: true, at: [...keep], branch: 'kept' }
            }
            const arc = circleDomain(set)
            if (!arc) return { ok: false, kind: "unresolved" }
            const phi = arc.phaseOf(target)
            if (Math.abs(phi) <= arc.end) return { ok: true, at: arc.point(phi) }
            if (Math.abs(phi) < Math.PI) return { ok: true, at: arc.point(Math.sign(phi) * arc.end) }
            return nearest(points([arc.point(arc.start), arc.point(arc.end)]), target, { keep, margin })
        }
        case "cone": {
            const d = sub(target, set.apex)
            const r = len(d)
            if (r <= REL_TOL) return { ok: true, at: [...set.apex] }
            const open = openAngle(set.halfAngle)
            const held = Array.isArray(keep) && finite3(keep)
            const h = dot(d, set.axis)
            const perpRaw = sub(d, scale(set.axis, h))
            let dir = perpRaw
            if (len(dir) <= REL_TOL) {
                const kd = held ? sub(keep, set.apex) : null
                const kp = kd ? sub(kd, scale(set.axis, dot(kd, set.axis))) : null
                dir = kp && len(kp) > REL_TOL
                    ? kp
                    : cross(set.axis, Math.abs(set.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])
            }
            const p = unit(dir) ?? [1, 0, 0]
            if (held) {

                if (!(open < 90 - 1e-9)) return { ok: true, at: add(set.apex, perpRaw) }
                const lateral = coneLateral(h, open)
                return { ok: true, at: add(set.apex, add(scale(set.axis, h), scale(p, lateral))) }
            }

            const axial = h / r
            const ax = scale(set.axis, axial < 0 ? -1 : 1)
            const u = add(scale(ax, Math.cos(open * RAD)), scale(p, Math.sin(open * RAD)))
            return { ok: true, at: add(set.apex, scale(u, r)) }
        }
        case "ellipsoid": {
            const d = sub(target, set.center)
            const side = sub(d, scale(set.axis, dot(d, set.axis)))
            const v = unit(side) ?? basisOf(set.axis)?.u
            return v ? nearestAlignedEllipse({ origin: set.center, u: set.axis, v, axes: [set.a, set.b] }, target)
                : { ok: false, kind: "unresolved" }
        }
        case "conic": {
            if (set.axes) return nearestAlignedEllipse(set, target)
            if (meetsConic({ at: target }, set, roundoffAt(len(sub(target, set.origin))))) return { ok: true, at: [...target] }
            const branches = conicSamples(set, { steps: 128 })
            let best = null, bestD = Infinity
            for (const b of branches) for (const p of b) { const d = len(sub(p, target)); if (d < bestD) { bestD = d; best = p } }
            return best ? { ok: true, at: [...best], branch: "sampled" } : { ok: false, kind: "unresolved" }
        }
        case "angle": {

            const picked = selectAngle(set, target, policy ?? undefined)
            if (!picked.ok) return { ok: false, kind: "unresolved", reason: picked.reason }
            const declared = picked.azimuth === "declared" || picked.arm === "declared"
            return { ok: true, at: picked.at, selection: picked.selection,
                ...(declared ? { branch: "declared" } : {}) }
        }
        case "empty": return { ok: false, kind: "contradiction" }
        case "uncertain": return { ok: false, kind: "unresolved" }
        default: return { ok: false, kind: "unresolved" }
    }
}
