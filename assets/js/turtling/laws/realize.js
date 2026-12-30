import { sub, add, scale, dot, len, finite3, directionBetween, INVALID, unit as unitKernel } from "./vec3.js"
import { openAngle, RAD } from "./cone.js"

export const REALIZE_TOL = 1e-9
export const ACCEPT_TOL = 1e-6

export const DEFAULT_ARM = 100

const unit = (v) => unitKernel(v, REALIZE_TOL)

export function realizeDistance(target, observer, want) {
    if (!finite3(observer)) {
        return { ok: false, reason: 'observer position is unknown' }
    }

    if (!finite3(target)) {
        return { ok: false, reason: 'target position is unknown' }
    }
    if (!Number.isFinite(want) || want < 0) {
        return { ok: false, reason: 'distance must be a non-negative finite number' }
    }

    const d = len(sub(target, observer))
    if (Number.isFinite(d) && Math.abs(d - want) <= REALIZE_TOL) return { ok: true, pose: [...target], moved: false }
    const dir = d > REALIZE_TOL ? directionBetween(observer, target) : null
    if (dir === INVALID) return { ok: false, reason: 'distance direction is unknown' }
    const u = dir ?? [1, 0, 0]
    const pose = [observer[0] + u[0] * want, observer[1] + u[1] * want, observer[2] + u[2] * want]
    return { ok: true, pose, moved: true }
}

export function realizeFreeDistance(a, b, want, tie) {
    if (!finite3(a) || !finite3(b) || !Number.isFinite(want) || want < 0) {
        return { ok: false, reason: 'free distance needs finite positions and a non-negative finite radius' }
    }
    if (validateDistance(a, b, want).ok) return { ok: true, positions: [[...a], [...b]] }
    const direction = directionBetween(a, b)
    if (direction === INVALID) return { ok: false, reason: 'free distance has invalid seed geometry' }
    const axis = direction ?? unitKernel(tie, 0)
    if (!axis) return { ok: false, reason: 'coincident seeds need an explicit tie direction' }
    const center = a.map((x, i) => x / 2 + b[i] / 2)
    const half = want / 2
    const positions = [center.map((x, i) => x - half * axis[i]), center.map((x, i) => x + half * axis[i])]
    return positions.every(finite3) ? { ok: true, positions }
        : { ok: false, reason: 'free distance candidate is outside finite geometry' }
}

export function realizeTilt(apex, nose, up, target, want, arm = DEFAULT_ARM) {
    if (!finite3(apex) || !finite3(nose) || !finite3(up)) return { ok: false, reason: 'observer pose is unknown' }
    if (!Number.isFinite(want)) return { ok: false, reason: 'the tilt must be a finite number' }
    const axis = unit(nose)
    if (!axis) return { ok: false, reason: 'the observer has no nose' }
    const d = finite3(target) ? sub(target, apex) : [0, 0, 0]
    const r = len(d)
    const apart = r > REALIZE_TOL

    const side = apart && dot(d, axis) < 0 ? -1 : 1

    let lateral = apart ? sub(d, scale(axis, dot(d, axis))) : [0, 0, 0]
    if (len(lateral) <= REALIZE_TOL) {
        const u = unit(up) ?? [0, 0, 1]
        lateral = sub(u, scale(axis, dot(u, axis)))
    }
    const across = unit(lateral)
    if (!across) return { ok: false, reason: 'the cone has no generator' }

    const w = Math.min(Math.max(want, 0), 180)
    const rad = openAngle(w) * RAD
    const dir = add(scale(axis, side * Math.cos(rad)), scale(across, Math.sin(rad)))
    const pose = add(apex, scale(dir, apart ? r : arm))
    return { ok: true, pose, moved: !finite3(target) || len(sub(pose, target)) > REALIZE_TOL }
}

export function validateDistance(target, observer, want) {
    if (!finite3(target) || !finite3(observer)) return { ok: false, reason: 'non-finite geometry' }
    if (!Number.isFinite(want) || want < 0) return { ok: false, reason: 'distance domain' }
    const d = len(sub(target, observer))
    return Math.abs(d - want) <= ACCEPT_TOL
        ? { ok: true, distance: d }
        : { ok: false, reason: `distance is ${d}, not ${want}` }
}
