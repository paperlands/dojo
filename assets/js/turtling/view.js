import { Versor } from "./mafs/versors.js"

export const TURTLE_TO_CAMERA = Versor.raw(0.5, 0.5, -0.5, -0.5)

export const CAMERA_TO_TURTLE = Versor.raw(0.5, -0.5, 0.5, 0.5)

export function viewVectors(rotation) {
    return {
        forward: rotation.rotateVec(1, 0, 0),
        up: rotation.rotateVec(0, 0, 1)
    }
}

export function eyeCameraPose(worldPose) {
    return {
        rotation: worldPose.rotation.multiply(TURTLE_TO_CAMERA),
        position: [worldPose.position[0], worldPose.position[1], worldPose.position[2]]
    }
}

export function followPosition(camera, target, subject) {
    return [
        subject[0] + camera[0] - target[0],
        subject[1] + camera[1] - target[1],
        subject[2] + camera[2] - target[2]
    ]
}

export function recenterPose() {
    return { rotation: CAMERA_TO_TURTLE, position: [0, 0, 0] }
}
