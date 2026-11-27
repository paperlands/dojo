import { SE3 } from './se3.js'

export function storageSpace(basisOf) {
    return {
        sample: () => {
            const basis = basisOf()
            return {
                toWorld: (local) => toWorldPose(basis, local),
                toWorldPoint: (point) => toWorldPoint(basis, point),
                toLocal: (world) => toLocalPose(basis, world),
                toLocalRotation: (rotation) => toLocalRotation(basis, rotation),
                toLocalPoint: (point) => toLocalPoint(basis, point),
            }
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
