import { Versor } from "./mafs/versors.js"

export const AXIS_X = Object.freeze({ x: 1, y: 0, z: 0 })
export const AXIS_Y = Object.freeze({ x: 0, y: 1, z: 0 })
export const AXIS_Z = Object.freeze({ x: 0, y: 0, z: 1 })

export const cloneQuat = q => Versor.raw(q.w, q.x, q.y, q.z)
export const SO3 = {
    canonical(q) {
        if (typeof q?.canonical === "function") return q.canonical()
        const { w, x, y, z } = q
        const negate = w < 0 || (w === 0 && (x < 0 || (x === 0 && (y < 0 || (y === 0 && z < 0)))))
        return negate ? Versor.raw(-w, -x, -y, -z) : q
    },

    eq(a, b) {
        if (a === b) return true
        return (a.w === b.w && a.x === b.x && a.y === b.y && a.z === b.z) ||
            (a.w === -b.w && a.x === -b.x && a.y === -b.y && a.z === -b.z)
    },
}

export const identicalPose = (a, b) => a && b &&
    a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2] &&
    SO3.eq(a.rotation, b.rotation)

export const SE3 = {
    identity() {
        return { rotation: Versor.raw(1, 0, 0, 0), position: [0, 0, 0] }
    },

    compose(a, b) {
        const [bx, by, bz] = a.rotation.rotateVec(b.position[0], b.position[1], b.position[2])
        return {
            rotation: a.rotation.multiply(b.rotation),
            position: [
                a.position[0] + bx,
                a.position[1] + by,
                a.position[2] + bz
            ]
        }
    },

    translateLocal(t, dx, dy, dz) {
        const [wx, wy, wz] = t.rotation.rotateVec(dx, dy, dz)
        return {
            rotation: t.rotation,
            position: [
                t.position[0] + wx,
                t.position[1] + wy,
                t.position[2] + wz
            ]
        }
    },

    rotateLocal(t, axis, angle) {
        return {
            rotation: t.rotation.multiply(Versor.fromAxisAngle(axis, angle)),
            position: t.position
        }
    },

    unapply(t, point) {
        const dx = point[0] - t.position[0]
        const dy = point[1] - t.position[1]
        const dz = point[2] - t.position[2]
        return Versor.raw(t.rotation.w, -t.rotation.x, -t.rotation.y, -t.rotation.z)
            .rotateVec(dx, dy, dz)
    },

    invert(t) {
        const qi = Versor.raw(t.rotation.w, -t.rotation.x, -t.rotation.y, -t.rotation.z)
        const [px, py, pz] = qi.rotateVec(t.position[0], t.position[1], t.position[2])
        return { rotation: qi, position: [-px, -py, -pz] }
    },

    clone(t) {
        const q = SO3.canonical(t.rotation)
        return {
            rotation: cloneQuat(q),
            position: [t.position[0], t.position[1], t.position[2]]
        }
    },

    apply(t, point) {
        const [rx, ry, rz] = t.rotation.rotateVec(point[0], point[1], point[2])
        return [t.position[0] + rx, t.position[1] + ry, t.position[2] + rz]
    },

    isValid(t) {
        const r = t?.rotation
        if (!r || !Number.isFinite(r.w) || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) return false
        const lenSq = r.w * r.w + r.x * r.x + r.y * r.y + r.z * r.z
        if (Math.abs(lenSq - 1) > 1e-6) return false
        const p = t.position
        if (!Array.isArray(p) || p.length !== 3 ||
            !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) return false
        return true
    }
}
