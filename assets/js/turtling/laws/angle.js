import { sub, add, scale, dot, cross, len, finite3, directionBetween, INVALID, unit as unitKernel } from "./vec3.js"
import { RAD, openAngle } from "./cone.js"
import { REALIZE_TOL, ACCEPT_TOL, DEFAULT_ARM } from "./realize.js"

const unit = (v) => unitKernel(v, REALIZE_TOL)

export const FALLBACK_GENERATORS = [[0, 0, 1], [0, 1, 0], [1, 0, 0]]

function arms(target, apex, toward) {
    if (!finite3(apex) || !finite3(toward) || !finite3(target)) return { ok: false, reason: 'an angle needs three finite points' }
    const arm = directionBetween(apex, target)
    const axis = directionBetween(apex, toward)
    if (arm === INVALID || !arm) return { ok: false, reason: 'the first arm has no direction: the vertex and A coincide' }
    if (axis === INVALID || !axis) return { ok: false, reason: 'the second arm has no direction: the vertex and C coincide' }
    return { ok: true, arm, axis }
}

export function angleOf(target, apex, toward) {
    const u = arms(target, apex, toward)
    if (!u.ok) return u

    return { ok: true, radians: Math.atan2(len(cross(u.arm, u.axis)), dot(u.arm, u.axis)) }
}

export const ANGLE_POLICY = Object.freeze({ generator: null, generators: FALLBACK_GENERATORS, arm: DEFAULT_ARM })

const conservedAcross = (dir, axis) => {
    if (!dir) return null
    const lat = sub(dir, scale(axis, dot(dir, axis)))
    return len(lat) > REALIZE_TOL ? unit(lat) : null
}

const declaredAcross = (axis, policy) => {
    for (const cand of [policy.generator, ...(policy.generators ?? FALLBACK_GENERATORS)]) {
        const c = Array.isArray(cand) ? unit(cand) : null
        if (!c) continue
        const lat = sub(c, scale(axis, dot(c, axis)))
        if (len(lat) > REALIZE_TOL) return unit(lat)
    }
    return null
}

export function selectAngle(locus, request, policy = ANGLE_POLICY) {
    const apex = locus?.apex, axis = locus?.axis, degrees = locus?.degrees

    if (!finite3(apex)) return { ok: false, reason: 'an angle locus needs a finite apex' }
    const along = finite3(axis) ? unit(axis) : null
    if (!along) return { ok: false, reason: 'an angle locus needs a nonzero, finite axis' }

    if (!Number.isFinite(degrees) || degrees < 0 || degrees > 180) {
        return { ok: false, reason: 'the angle must be a finite number of degrees in [0, 180]' }
    }
    const rad = degrees * RAD
    const sin = Math.sin(rad), cos = Math.cos(rad)
    const d = finite3(request) ? sub(request, apex) : null
    const r = d ? len(d) : 0
    const apart = r > REALIZE_TOL

    const arm = apart ? r : policy.arm
    if (!Number.isFinite(arm) || arm <= REALIZE_TOL) {
        return { ok: false, reason: 'the arm must be a finite, positive length' }
    }

    const straight = Math.abs(sin) <= REALIZE_TOL
    const conserved = straight ? null : conservedAcross(apart ? unit(d) : null, along)
    const across = straight ? null : (conserved ?? declaredAcross(along, policy))
    if (!straight && !across) return { ok: false, reason: 'the locus has no generator: the axis is not a direction' }
    const skirt = straight ? scale(along, cos) : add(scale(along, cos), scale(across, sin))
    const at = add(apex, scale(skirt, arm))
    if (!finite3(at)) return { ok: false, reason: 'the selected point is not finite geometry' }

    if (len(sub(at, apex)) <= REALIZE_TOL) return { ok: false, reason: 'the apex is excluded from this locus' }
    return {
        ok: true,
        at,
        azimuth: straight ? 'ray' : (conserved ? 'conserved' : 'declared'),
        arm: apart ? 'kept' : 'declared',
        selection: Object.freeze({
            policy: "angle-preserve-request-arm",
            azimuth: straight ? 'ray' : (conserved ? 'conserved' : 'declared'),
            arm: apart ? 'kept' : 'declared',
            length: arm,
            generator: across ? Object.freeze([...across]) : null,
        }),
    }
}

export function realizeAngle(target, apex, toward, want, up = null) {
    if (!finite3(apex) || !finite3(toward)) return { ok: false, reason: 'the vertex and the second arm must be known' }
    if (!Number.isFinite(want) || want < 0 || want > 180) {
        return { ok: false, reason: 'the angle must be a finite number of degrees in [0, 180]' }
    }
    const axis = directionBetween(apex, toward)
    if (axis === INVALID || !axis) return { ok: false, reason: 'the second arm has no direction: the vertex and C coincide' }
    const picked = selectAngle({ apex, axis, degrees: want }, target, { ...ANGLE_POLICY, generator: up })
    return picked.ok
        ? { ok: true, pose: picked.at, selection: picked.selection,
            moved: !finite3(target) || len(sub(picked.at, target)) > REALIZE_TOL }
        : { ok: false, reason: picked.reason }
}

export function realizeAngleNarrow(target, apex, toward, want, up = null) {
    if (!Number.isFinite(want)) return { ok: false, reason: 'the angle must be a finite number of degrees in [0, 180]' }
    return realizeAngle(target, apex, toward, openAngle(Math.min(Math.max(want, 0), 180)), up)
}

export function validateAngle(target, apex, toward, want) {
    if (!Number.isFinite(want) || want < 0 || want > 180) return { ok: false, reason: 'angle domain' }
    const a = angleOf(target, apex, toward)
    if (!a.ok) return { ok: false, reason: a.reason }
    const got = a.radians / RAD
    return Math.abs(got - want) <= ACCEPT_TOL
        ? { ok: true, degrees: got }
        : { ok: false, reason: `the angle is ${got}, not ${want}` }
}
