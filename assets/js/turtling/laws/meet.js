import { meetPlaneSphere, REL_TOL, ACCEPT_TOL } from "./relationships.js"
import { selectAngle } from "./angle.js"
import { sub, add, scale, dot, cross, len, finite3, unit as unitKernel, directionBetween, INVALID } from "./vec3.js"
import { openAngle, coneLateral } from "./cone.js"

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

export const conic = (shape, origin, u, v, normal, Q) => ({ kind: "conic", shape, origin: [...origin], u: [...u], v: [...v], normal: [...normal], Q: [...Q] })

function alignedEllipse(origin, u, v, normal, a, b) {
    const Q = [(b / a) ** 2, 0, 1, 0, 0, -(b ** 2)]
    return Q.every(Number.isFinite) && Q[0] > 0 && Q[5] < 0
        ? { ...conic("ellipse", origin, u, v, normal, Q), axes: [a, b] } : null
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
        return { min: axes.map(i => Math.min(set.from[i], set.to[i])),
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

const finiteLocus = roots => !roots.length ? EMPTY : roots.length === 1 ? point(roots[0]) : points(roots)

function meetBox(box, set) {
    const region = boxLocus(box)
    if (set.kind === "space" || region === EMPTY || region === UNRESOLVED) return region
    if (set.kind === 'circle' || set.kind === 'sphere') {
        let cut = set
        for (const i of axes) {
            const radius = set.kind === 'sphere' ? set.radius : set.radius * Math.hypot(...set.normal.filter((_, j) => j !== i))
            const lo = set.center[i] - radius, hi = set.center[i] + radius
            if (hi < box.min[i] - ACCEPT_TOL || lo > box.max[i] + ACCEPT_TOL) return EMPTY
            for (const sign of [1, -1]) {
                const limit = sign > 0 ? box.min[i] : box.max[i]
                if (sign * (set.center[i] - limit) >= radius - ACCEPT_TOL) continue
                if (set.kind === 'sphere') { cut = null; continue }
                const dir = basisOf(set.normal, axes.map(j => i === j ? sign : 0))?.u
                if (!dir) continue
                const offset = (limit - set.center[i]) / dir[i]
                cut = clipToHalf(cut, halfplane(add(set.center, scale(dir, offset)), set.normal, dir))
            }
        }
        if (cut) return cut
    }
    if (set.kind === "point" || set.kind === "points") {
        const roots = set.kind === "point" ? [set.at] : set.at
        if (!roots.every(finite3)) return UNRESOLVED
        const keep = roots.filter(p => axes.every(i => p[i] >= box.min[i] - ACCEPT_TOL && p[i] <= box.max[i] + ACCEPT_TOL))
        return finiteLocus(keep)
    }
    const other = boxOf(set)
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
    if (cut.kind === 'point') return onSegment(cut.at, s) ? cut : EMPTY
    if (cut.kind === 'points') return finiteLocus(cut.at.filter((p) => onSegment(p, s)))
    return cut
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
    if (cut.kind === 'point') return memberOfArc(arc, cut.at) ? cut : EMPTY
    if (cut.kind === 'points') return finiteLocus(cut.at.filter(p => memberOfArc(arc, p)))
    return cut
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
    if (set.kind === "point") return onHalf(hp, set.at) ? set : EMPTY
    if (set.kind === "points") {
        const keep = set.at.filter((p) => onHalf(hp, p))
        return finiteLocus(keep)
    }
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
    const half = Math.sqrt(Math.max(0, gap) * (sp.radius + distance))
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

function meetsPoint(pt, set) {
    switch (set.kind) {
        case "plane": return Math.abs(dot(set.normal, sub(pt.at, set.point))) <= ACCEPT_TOL
        case "line": return len(cross(sub(pt.at, set.point), set.dir)) <= ACCEPT_TOL
        case "circle": return Math.abs(dot(set.normal, sub(pt.at, set.center))) <= ACCEPT_TOL
            && Math.abs(len(sub(pt.at, set.center)) - set.radius) <= ACCEPT_TOL
        case "sphere": return Math.abs(len(sub(pt.at, set.center)) - set.radius) <= ACCEPT_TOL
        case "cone": return meetsCone(pt, set)
        default: return false
    }
}

const ORDER = ["space", "empty", "uncertain", "unresolved", "point", "points", "ray", "line", "segment", "circle", "halfplane", "plane", "sphere", "angle", "cone", "conic", "ellipsoid", "box"]
const rank = (k) => ORDER.indexOf(k)

export function copyLocus(set) {
    if (!set || rank(set.kind) < 0 ||
        [SPACE, EMPTY, UNCERTAIN, UNRESOLVED].some((result) => result.kind === set.kind)) return null
    return structuredClone(set)
}

export function meet(a, b) {
    if (!a) return b ?? UNRESOLVED
    if (!b) return a
    if (a.kind === "space") return b
    if (b.kind === "space") return a
    if (a.kind === "empty" || b.kind === "empty") return EMPTY
    if (a.kind === "uncertain" || b.kind === "uncertain") return UNCERTAIN
    if (a.kind === "unresolved" || b.kind === "unresolved") return UNRESOLVED
    if (a.parts) return arcUnion(a, a.parts.map(part => meet(part, b)))
    if (b.parts) return arcUnion(b, b.parts.map(part => meet(a, part)))
    if (a.kind === "circle" && a.keep) return meetArc(a, b)
    if (b.kind === "circle" && b.keep) return meetArc(b, a)
    if (a.kind === "box") return meetBox(a, b)
    if (b.kind === "box") return meetBox(b, a)
    if (a.kind === "halfplane") return meetHalfplane(a, b)
    if (b.kind === "halfplane") return meetHalfplane(b, a)
    if (a.kind === 'points' || b.kind === 'points') {
        const [roots, other] = a.kind === 'points' ? [a, b] : [b, a]
        const keep = []
        for (const p of roots.at) {
            const cut = other.kind === 'points'
                ? (other.at.some(q => samePoint(p, q)) ? point(p) : EMPTY)
                : meet(point(p), other)
            if (cut.kind === 'point') keep.push(p)
            else if (cut.kind !== 'empty') return cut
        }
        return finiteLocus(keep)
    }
    if (a.kind === 'ray') return clipToHalf(meet(line(a.point, a.dir), b), a)
    if (b.kind === 'ray') return clipToHalf(meet(a, line(b.point, b.dir)), b)
    const [x, y] = rank(a.kind) <= rank(b.kind) ? [a, b] : [b, a]
    switch (`${x.kind}∩${y.kind}`) {
        case "point∩point": return samePoint(x.at, y.at) ? x : EMPTY
        case "point∩line": return meetsPoint(x, y) ? x : EMPTY
        case "point∩circle": return meetsPoint(x, y) ? x : EMPTY
        case "point∩plane": return meetsPoint(x, y) ? x : EMPTY
        case "point∩sphere": return meetsPoint(x, y) ? x : EMPTY
        case "point∩cone": return meetsPoint(x, y) ? x : EMPTY
        case "line∩line": return meetLineLine(x, y)
        case "line∩circle": return meetLineCircle(x, y)
        case "line∩plane": return meetPlaneLine(y, x)
        case "line∩sphere": return meetLineSphere(x, y)
        case "circle∩circle": return meetCircleCircle(x, y)
        case "circle∩plane": return meetCirclePlane(x, y)
        case "circle∩sphere": return meetCircleSphere(x, y)
        case "plane∩plane": return meetPlanePlane(x, y)
        case "plane∩sphere": return meetPlaneSphere(x, y.center, y.radius)
        case "sphere∩sphere": return meetSphereSphere(x, y)
        case "line∩cone": return meetLineCone(x, y)
        case "circle∩cone": return UNRESOLVED
        case "plane∩cone": return meetPlaneCone(x, y)
        case "sphere∩cone": return UNRESOLVED
        case "cone∩cone": return UNRESOLVED
        case "point∩conic": return meetsConic(x, y) ? x : EMPTY
        case "line∩conic": return meetLineConic(x, y)
        case "plane∩conic": return meetConicPlane(y, x)
        case "circle∩conic": return UNRESOLVED
        case "sphere∩conic": return UNRESOLVED
        case "cone∩conic": return UNRESOLVED
        case "conic∩conic": return UNRESOLVED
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

function meetsCone(pt, c) {
    const d = sub(pt.at, c.apex)
    const r = len(d)
    if (r <= REL_TOL) return true
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(d, c.axis) / r))) * DEG
    return Math.abs(angle - c.halfAngle) <= ACCEPT_TOL || Math.abs(angle - (180 - c.halfAngle)) <= ACCEPT_TOL
}

function meetLineCone(ln, c) {
    const m = sub(ln.point, c.apex)
    const A = dot(ln.dir, c.axis), B = dot(m, c.axis), C = dot(m, ln.dir), M = dot(m, m)
    const cs2 = coneCos(c) ** 2
    const qa = A * A - cs2
    const qb = 2 * (B * A - cs2 * C)
    const qc = B * B - cs2 * M
    if (Math.abs(qa) <= REL_TOL) {
        if (Math.abs(qb) <= REL_TOL) return Math.abs(qc) <= ACCEPT_TOL ? ln : EMPTY
        return point(add(ln.point, scale(ln.dir, -qc / qb)))
    }
    const disc = qb * qb - 4 * qa * qc

    const at = (t) => add(ln.point, scale(ln.dir, t))
    const mid = -qb / (2 * qa)
    const apart = Math.sqrt(Math.abs(disc)) / (2 * Math.abs(qa))
    if (apart <= ACCEPT_TOL) return point(at(mid))
    if (disc < 0) return EMPTY
    return points([at(mid - apart), at(mid + apart)])
}

function meetPlaneCone(pl, c) {

    if (Math.abs(Math.abs(dot(pl.normal, c.axis)) - 1) <= 1e-9) {
        const h = dot(c.axis, sub(pl.point, c.apex))
        if (Math.abs(h) <= ACCEPT_TOL) return point([...c.apex])
        if (c.halfAngle >= 90 - 1e-9) return UNRESOLVED
        return circle(add(c.apex, scale(c.axis, h)), c.axis, coneLateral(h, c.halfAngle))
    }
    return coneSection(pl, c)
}

function coneSection(pl, c) {
    const n = unit(pl.normal)
    const b = basisOf(n)
    if (!b) return UNRESOLVED
    const e1 = b.u, e2 = b.v
    const w = sub(pl.point, c.apex)
    const L0 = dot(w, c.axis), L1 = dot(e1, c.axis), L2 = dot(e2, c.axis)
    const w1 = dot(w, e1), w2 = dot(w, e2), ww = dot(w, w)
    const cc = coneCos(c), cc2 = cc * cc
    const A = L1 * L1 - cc2
    const B = 2 * L1 * L2
    const C = L2 * L2 - cc2
    const D = 2 * L0 * L1 - 2 * cc2 * w1
    const E = 2 * L0 * L2 - 2 * cc2 * w2
    const F = L0 * L0 - cc2 * ww
    const disc = B * B - 4 * A * C
    const shape = disc < -1e-9 ? "ellipse" : Math.abs(disc) <= 1e-9 ? "parabola" : "hyperbola"
    return conic(shape, pl.point, e1, e2, n, [A, B, C, D, E, F])
}

function localOf(co, p) {
    const d = sub(p, co.origin)
    return [dot(d, co.u), dot(d, co.v)]
}

function meetsConic(pt, co) {
    const [u, v] = localOf(co, pt.at)
    const [A, B, C, D, E, F] = co.Q
    return Math.abs(A * u * u + B * u * v + C * v * v + D * u + E * v + F) <= ACCEPT_TOL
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
    const world = (t) => add(co.origin, add(scale(co.u, u0 + t * du), scale(co.v, v0 + t * dv)))
    if (Math.abs(qa) <= REL_TOL) {
        if (Math.abs(qb) <= REL_TOL) return Math.abs(qc) <= ACCEPT_TOL ? ln : EMPTY
        return point(world(-qc / qb))
    }
    const disc = qb * qb - 4 * qa * qc
    const mid = -qb / (2 * qa)
    const apart = Math.sqrt(Math.abs(disc)) / (2 * Math.abs(qa))
    if (apart <= ACCEPT_TOL) return point(world(mid))
    if (disc < 0) return EMPTY
    return points([world(mid - apart), world(mid + apart)])
}

function meetConicPlane(co, pl) {
    if (Math.abs(Math.abs(dot(co.normal, pl.normal)) - 1) <= 1e-9) {
        return Math.abs(dot(co.normal, sub(pl.point, co.origin))) <= ACCEPT_TOL ? co : EMPTY
    }
    const cut = meetPlanePlane(plane(co.origin, co.normal), pl)
    return cut.kind === "line" ? meetLineConic(cut, co) : (cut.kind === "empty" ? EMPTY : UNRESOLVED)
}

function conicScale(co) {
    const [A, B, C, D, E, F] = co.Q
    const lead = Math.max(Math.abs(A), Math.abs(C), Math.abs(B) / 2)
    const base = Math.abs(F) + Math.max(Math.abs(D), Math.abs(E)) + 1
    return Math.min(1e6, Math.max(2, Math.sqrt(base / Math.max(1e-9, lead))))
}

const ellipseAt = (co, t) => add(co.origin,
    add(scale(co.u, co.axes[0] * Math.cos(t)), scale(co.v, co.axes[1] * Math.sin(t))))

function nearestAlignedEllipse(co, target) {
    const count = 96, step = 2 * Math.PI / count
    const d = (t) => len(sub(ellipseAt(co, t), target))
    let best = 0
    for (let i = 1; i < count; i++) if (d(i * step) < d(best * step)) best = i
    let low = (best - 1) * step, high = (best + 1) * step
    for (let i = 0; i < 26; i++) {
        const l = low + (high - low) / 3, r = high - (high - low) / 3
        if (d(l) <= d(r)) high = r
        else low = l
    }
    return { ok: true, at: ellipseAt(co, (low + high) / 2) }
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
        if (Math.abs(C) > 1e-12) {
            const disc = qb * qb - 4 * C * qc
            if (disc < -1e-9) continue
            const s = Math.sqrt(Math.max(0, disc))
            branches[0].push(world((-qb + s) / (2 * C)))
            if (s > 1e-9) branches[1].push(world((-qb - s) / (2 * C)))
        } else if (Math.abs(qb) > 1e-12) {
            branches[0].push(world(-qc / qb))
        }
    }
    return branches.filter((b) => b.length > 1)
}

export function meetAll(sets) {
    let limits = null, cur = SPACE
    const rest = [], halves = []
    for (const s of sets) {
        if (!s) continue
        if (s.kind === 'plane' || s.kind === 'line') {
            cur = meet(cur, s)
            continue
        }
        const box = boxOf(s)
        if (box) limits = limits ? intersectBoxes(limits, box) : box
        else if (s.kind === 'halfplane') halves.push(s)
        else rest.push(s)
    }
    if (limits) {
        const region = boxLocus(limits)
        if ((!rest.length && cur === SPACE) || region === EMPTY || region === UNRESOLVED) return region
        const free = freeAxes(limits)
        if (free.length < 3) {
            const support = { min: [...limits.min], max: [...limits.max] }
            for (const i of free) {
                support.min[i] = -Infinity
                support.max[i] = Infinity
            }
            cur = meet(cur, boxLocus(support))
        }
        if (!free.some(i => Number.isFinite(limits.min[i]) || Number.isFinite(limits.max[i]))) limits = null
    }
    for (const s of [...rest, ...halves]) {
        cur = meet(cur, s)
        if (cur.kind === "empty" || cur.kind === "uncertain" || cur.kind === "unresolved") return cur
    }
    return limits ? meet({ ...limits, kind: 'box' }, cur) : cur
}

export function dofOf(set) {
    switch (set?.kind) {
        case "space": return 3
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

export function nearest(set, target, { keep = null, margin = 0, policy = null } = {}) {
    if (!set || !finite3(target)) return { ok: false, kind: "unresolved" }
    switch (set.kind) {
        case "space": return { ok: true, at: [...target] }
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
            if (set.parts) {
                const projected = set.parts.map(part => nearest(part, target, { keep, margin }))
                if (!projected.every(answer => answer.ok)) return { ok: false, kind: "unresolved" }
                return nearest(points(projected.map(answer => answer.at)), target, { keep, margin })
            }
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
