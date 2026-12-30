export const isVec3 = (v) => Array.isArray(v) && v.length === 3 &&
    Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

export const cloneVec3 = (v) => Object.freeze([v[0], v[1], v[2]])

export function snapshotVec3(v) {
    const fixed = Object.isFrozen(v) && [0, 1, 2].every(i => Number.isFinite(Object.getOwnPropertyDescriptor(v, i)?.value))
    return fixed ? v : cloneVec3(v)
}

export function distSq3(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    return dx * dx + dy * dy + dz * dz
}

export function sameVec3(a, b, epsSq = 1e-10) {
    return distSq3(a, b) <= epsSq
}

export function normalize3(v, eps = 1e-9) {
    if (!isVec3(v)) return null
    const len = Math.hypot(v[0], v[1], v[2])
    return len > eps ? [v[0] / len, v[1] / len, v[2] / len] : null
}

export function unitDir3(a, b, eps = 1e-9) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    return len > eps ? Object.freeze([dx / len, dy / len, dz / len]) : null
}

export function cross3(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

export function rotateVec3ByQuatRaw(qx, qy, qz, qw, vx, vy, vz) {
    const tx = 2 * (qy * vz - qz * vy)
    const ty = 2 * (qz * vx - qx * vz)
    const tz = 2 * (qx * vy - qy * vx)
    return [
        vx + qw * tx + (qy * tz - qz * ty),
        vy + qw * ty + (qz * tx - qx * tz),
        vz + qw * tz + (qx * ty - qy * tx),
    ]
}

export function sweep3(v, axis, angleRad) {
    const s = Math.sin(angleRad / 2)
    return rotateVec3ByQuatRaw(axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angleRad / 2), ...v)
}
export function rotateVec3ByQuat(rot, vx, vy, vz) {
    if (!rot) return null
    if (typeof rot.rotateVec === 'function') {
        const out = rot.rotateVec(vx, vy, vz)
        return isVec3(out) ? [out[0], out[1], out[2]] : null
    }
    const { w, x, y, z } = rot
    if (![w, x, y, z].every(Number.isFinite)) return null
    return rotateVec3ByQuatRaw(x, y, z, w, vx, vy, vz)
}
