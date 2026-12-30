import { compassOf } from "./relations.js"
import { DEFAULT_ARM } from "./realize.js"
import { sub, dot, len, finite3, unit } from "./vec3.js"

export const REL_TOL = 1e-9
export const ACCEPT_TOL = 1e-6

export function wrapDegrees(degrees) {
    let w = degrees % 360
    if (w <= -180) w += 360
    if (w > 180) w -= 360
    return w
}

const dirOf = (compass) => {
    const r = (compass * Math.PI) / 180
    return [Math.sin(r), Math.cos(r)]
}

export function signedAngle(vertex, a, b) {
    if (!finite3(vertex) || !finite3(a) || !finite3(b)) return null
    const da = sub(a, vertex), db = sub(b, vertex)
    if (Math.hypot(da[0], da[1]) <= REL_TOL || Math.hypot(db[0], db[1]) <= REL_TOL) return null
    return wrapDegrees(compassOf(db[0], db[1]) - compassOf(da[0], da[1]))
}

export function realizeAngle({ vertex, fixed, moving }, want) {
    if (!finite3(vertex) || !finite3(fixed) || !finite3(moving)) return { ok: false, reason: "non-finite geometry" }
    if (!Number.isFinite(want)) return { ok: false, reason: "the required angle must be finite" }
    const df = sub(fixed, vertex), dm = sub(moving, vertex)
    if (Math.hypot(df[0], df[1]) <= REL_TOL) return { ok: false, reason: "the fixed arm has no direction" }
    const r = len(dm)
    if (r <= REL_TOL) return { ok: false, reason: "the moving arm has zero length" }
    const [ux, uy] = dirOf(compassOf(df[0], df[1]) + want)
    const pose = [vertex[0] + ux * r, vertex[1] + uy * r, vertex[2]]
    return { ok: true, pose, moved: len(sub(pose, moving)) > REL_TOL }
}

export function validateAngle({ vertex, fixed, moving }, want, tol = ACCEPT_TOL) {
    const s = signedAngle(vertex, fixed, moving)
    if (s === null) return { ok: false, reason: "an arm has no direction (zero length or non-finite)" }
    if (!Number.isFinite(want)) return { ok: false, reason: "the required angle must be finite" }
    const residual = Math.abs(wrapDegrees(s - want))
    return residual <= tol
        ? { ok: true, angle: s, residual }
        : { ok: false, angle: s, residual, reason: `the opening is ${s}, not ${want}` }
}

export function arcSamples(vertex, radius, fromCompass, toCompass, segments = 32) {
    if (!finite3(vertex) || !(radius > 0) || !Number.isFinite(fromCompass) || !Number.isFinite(toCompass)) return []
    const out = []
    for (let i = 0; i <= segments; i++) {
        const [dx, dy] = dirOf(fromCompass + (toCompass - fromCompass) * (i / segments))
        out.push([vertex[0] + radius * dx, vertex[1] + radius * dy, vertex[2]])
    }
    return out
}

export function compassFrom(vertex, p) {
    if (!finite3(vertex) || !finite3(p)) return null
    const d = sub(p, vertex)
    if (Math.hypot(d[0], d[1]) <= REL_TOL) return null
    return compassOf(d[0], d[1])
}

export function pointAtBearing(vertex, bearing, distance) {
    if (!finite3(vertex) || !Number.isFinite(bearing) || !(distance > 0)) return null
    const [ux, uy] = dirOf(bearing)
    return [vertex[0] + ux * distance, vertex[1] + uy * distance, vertex[2]]
}

export function validateBearing({ vertex, moving }, bearing, tol = ACCEPT_TOL) {
    if (!Number.isFinite(bearing)) return { ok: false, reason: "the required bearing must be finite" }
    const c = compassFrom(vertex, moving)
    if (c === null) return { ok: false, reason: "the arm has no direction (zero length or non-finite)" }
    const residual = Math.abs(wrapDegrees(c - bearing))
    return residual <= tol
        ? { ok: true, bearing: c, residual }
        : { ok: false, bearing: c, residual, reason: `the arm bears ${c}, not ${bearing}` }
}

export function realizeBearing({ vertex, moving }, bearing, distance = null, arm = DEFAULT_ARM) {
    if (!finite3(vertex) || !finite3(moving)) return { ok: false, reason: "non-finite geometry" }
    if (!Number.isFinite(bearing)) return { ok: false, reason: "the required bearing must be finite" }
    const reach = Math.hypot(moving[0] - vertex[0], moving[1] - vertex[1])
    const r = distance ?? (reach > REL_TOL ? reach : arm)
    if (!(r > REL_TOL)) return { ok: false, reason: "the arm has zero length" }
    const pose = pointAtBearing(vertex, bearing, r)
    pose[2] = moving[2]
    return { ok: true, pose, moved: true }
}

export function rotatePointAbout(vertex, p, deltaDegrees) {
    const c = compassFrom(vertex, p)
    const r = len(sub(p, vertex))
    if (c === null || !Number.isFinite(deltaDegrees)) return null
    const [ux, uy] = dirOf(c + deltaDegrees)
    return [vertex[0] + ux * r, vertex[1] + uy * r, vertex[2]]
}

export function realizeRigidOpening({ vertex, a, b }, requestedA) {
    const ca = compassFrom(vertex, a), cb = compassFrom(vertex, b)
    const ra = len(sub(a, vertex)), rb = len(sub(b, vertex))
    if (ca === null || cb === null) return { ok: false, reason: "an arm has no direction (zero length or non-finite)" }
    const want = compassFrom(vertex, requestedA)
    if (want === null) return { ok: false, reason: "the request has no direction (on the vertex)" }
    const delta = wrapDegrees(want - ca)
    const [ax, ay] = dirOf(want)
    const [bx, by] = dirOf(cb + delta)
    return {
        ok: true, delta,
        a: [vertex[0] + ax * ra, vertex[1] + ay * ra, vertex[2]],
        b: [vertex[0] + bx * rb, vertex[1] + by * rb, vertex[2]],
    }
}

export function planeOf(pose) {
    if (!pose || !finite3(pose.position) || !pose.rotation?.rotateVec) return null
    const normal = pose.rotation.rotateVec(0, 0, 1)
    if (!normal || !normal.every(Number.isFinite)) return null
    return { point: [...pose.position], normal }
}

export function projectToPlane(p, plane) {
    if (!plane || !finite3(p)) return finite3(p) ? [...p] : null
    const d = dot(sub(p, plane.point), plane.normal)
    return [p[0] - d * plane.normal[0], p[1] - d * plane.normal[1], p[2] - d * plane.normal[2]]
}

export function validateInPlane(p, plane, tol = ACCEPT_TOL) {
    if (!plane || !finite3(p)) return { ok: false, reason: "non-finite geometry" }
    const offset = dot(sub(p, plane.point), plane.normal)
    return Math.abs(offset) <= tol
        ? { ok: true, offset }
        : { ok: false, offset, reason: `the point is ${offset} off the plane` }
}

const AXIS_VEC = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }
export const AXES = Object.freeze(Object.keys(AXIS_VEC))

export function planeOfAxis(pose, axis, value) {
    const e = AXIS_VEC[axis]
    if (!e || !pose || !finite3(pose.position) || typeof pose.rotation?.rotateVec !== "function") return null
    if (!Number.isFinite(value)) return null
    const normal = pose.rotation.rotateVec(e[0], e[1], e[2])
    if (!normal || !normal.every(Number.isFinite)) return null
    return { point: pose.position.map((c, i) => c + value * normal[i]), normal }
}

export function meetPlaneSphere(plane, center, radius, tol = ACCEPT_TOL) {
    if (!plane || !finite3(center) || !Number.isFinite(radius) || radius < 0) return null
    const n = plane.normal
    const d = dot(sub(center, plane.point), n)
    if (radius <= REL_TOL) {
        return Math.abs(d) <= tol
            ? { kind: "point", at: [...center], d, gap: -Math.abs(d) }
            : { kind: "empty", gap: -Math.abs(d), d }
    }
    const foot = [center[0] - d * n[0], center[1] - d * n[1], center[2] - d * n[2]]
    const gap = radius - Math.abs(d)
    if (gap < -tol) return { kind: "empty", gap, d }
    if (Math.abs(gap) <= tol) return { kind: "uncertain", gap, d }
    const rho = Math.sqrt(gap * (radius + Math.abs(d)))
    return { kind: "circle", center: foot, radius: rho, normal: [...n], d, gap }
}

export function nearestOnMeet(feasible, request) {
    if (!feasible || !finite3(request)) return { ok: false, kind: "unresolved", reason: "non-finite geometry" }
    if (feasible.kind === "empty") return { ok: false, kind: "contradiction", reason: "the plane misses the sphere" }
    if (feasible.kind === "uncertain") return { ok: false, kind: "unresolved", reason: "within the tangency tolerance" }
    if (feasible.kind === "point") return { ok: true, at: [...feasible.at] }
    if (feasible.kind === "circle") {
        const n = feasible.normal
        const off = dot(sub(request, feasible.center), n)
        let u = sub(request, feasible.center).map((x, i) => x - off * n[i])
        if (len(u) <= REL_TOL) {
            const seed = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
            u = [n[1] * seed[2] - n[2] * seed[1], n[2] * seed[0] - n[0] * seed[2], n[0] * seed[1] - n[1] * seed[0]]
        }

        const dir = unit(u)
        if (!dir) return { ok: false, kind: "unresolved", reason: "the request direction is not finite" }
        return { ok: true, at: feasible.center.map((c, i) => c + feasible.radius * dir[i]) }
    }
    return { ok: false, kind: "unresolved", reason: "no named meet for this component" }
}
