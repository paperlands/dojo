import { SE3 } from './se3.js'

const isIdentityBasis = (b) => {
    const r = b.rotation, p = b.position
    return r.w === 1 && r.x === 0 && r.y === 0 && r.z === 0
        && p[0] === 0 && p[1] === 0 && p[2] === 0
}

const IDENTITY_SAMPLE = Object.freeze({
    toWorld: (local) => ({ rotation: local.rotation, position: [local.position[0], local.position[1], local.position[2]] }),
    toWorldRotation: (rotation) => rotation,
    toWorldPoint: (point) => [point[0], point[1], point[2]],
    toLocal: (world) => ({ rotation: world.rotation, position: [world.position[0], world.position[1], world.position[2]] }),
    toLocalRotation: (rotation) => rotation,
    toLocalPoint: (point) => [point[0], point[1], point[2]],
})

const pointProjection = basis => point => toWorldPoint(basis, point)

export function storageSpace(basisOf) {
    let lastBasis = null
    let lastSample = null
    return {
        basisOf,
        sample: () => {
            const basis = basisOf()
            if (basis === lastBasis) return lastSample
            lastBasis = basis
            if (isIdentityBasis(basis)) return (lastSample = IDENTITY_SAMPLE)
            let inv = null
            const inverse = () => (inv ??= SE3.invert(basis))
            lastSample = {
                toWorld: (local) => SE3.compose(basis, local),
                toWorldRotation: (rotation) => basis.rotation.multiply(rotation),
                toWorldPoint: pointProjection(basis),
                toLocal: (world) => SE3.compose(inverse(), world),
                toLocalRotation: (rotation) => inverse().rotation.multiply(rotation),
                toLocalPoint: (point) => toLocalPoint(basis, point),
            }
            return lastSample
        },
    }
}

export const toWorldPose = (basis, local) => SE3.compose(basis, local)
export const toLocalPose = (basis, world) => SE3.compose(SE3.invert(basis), world)

export const toLocalRotation = (basis, world) => SE3.invert(basis).rotation.multiply(world)

export const toWorldPoint = (basis, local) => SE3.apply(basis, local)
export const toLocalPoint = (basis, world) => SE3.unapply(basis, world)

export const toWorldVector = (basis, local) => basis.rotation.rotateVec(local[0], local[1], local[2])
export const toLocalVector = (basis, world) => SE3.invert(basis).rotation.rotateVec(world[0], world[1], world[2])
