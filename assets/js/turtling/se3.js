import { Versor } from "./mafs/versors.js"
import { snapshotVec3 } from "./vec3.js"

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

function rotateAdd(r, vx, vy, vz, ox, oy, oz) {
    if (typeof r.rotateAdd === "function") return r.rotateAdd(vx, vy, vz, ox, oy, oz)
    const [rx, ry, rz] = r.rotateVec(vx, vy, vz)
    return [ox + rx, oy + ry, oz + rz]
}

export const SE3 = {
    identity() {
        return { rotation: Versor.raw(1, 0, 0, 0), position: [0, 0, 0] }
    },

    compose(a, b) {
        const ap = a.position, bp = b.position
        return {
            rotation: a.rotation.multiply(b.rotation),
            position: rotateAdd(a.rotation, bp[0], bp[1], bp[2], ap[0], ap[1], ap[2])
        }
    },

    translateLocal(t, dx, dy, dz) {
        const tp = t.position
        return {
            rotation: t.rotation,
            position: rotateAdd(t.rotation, dx, dy, dz, tp[0], tp[1], tp[2])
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
        const r = t.rotation
        return typeof r.unrotateVec === "function"
            ? r.unrotateVec(dx, dy, dz)
            : Versor.raw(r.w, -r.x, -r.y, -r.z).rotateVec(dx, dy, dz)
    },

    invert(t) {
        const r = t.rotation, tp = t.position
        const qi = Versor.raw(r.w, -r.x, -r.y, -r.z)
        const [px, py, pz] = qi.rotateVec(tp[0], tp[1], tp[2])
        return { rotation: qi, position: [-px, -py, -pz] }
    },

    clone(t) {
        const q = SO3.canonical(t.rotation)
        return {
            rotation: cloneQuat(q),
            position: [t.position[0], t.position[1], t.position[2]]
        }
    },

    snapshot(t) {
        const p = t?.position
        if (!Array.isArray(p) || p.length !== 3) throw new TypeError('cannot publish an invalid pose')
        const pose = {
            position: snapshotVec3(p),
            rotation: Object.freeze(cloneQuat(SO3.canonical(t.rotation))),
        }
        if (!SE3.isValid(pose)) throw new TypeError('cannot publish an invalid pose')
        return Object.freeze(pose)
    },

    apply(t, point) {
        const tp = t.position
        return rotateAdd(t.rotation, point[0], point[1], point[2], tp[0], tp[1], tp[2])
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
