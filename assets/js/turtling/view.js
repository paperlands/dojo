import { Versor } from "./mafs/versors.js"

const TURTLE_TO_CAMERA = Versor.raw(0.5, 0.5, -0.5, -0.5)

const CAMERA_TO_TURTLE = Versor.raw(0.5, -0.5, 0.5, 0.5)

export function viewVectors(rotation) {
    return {
        forward: rotation.rotateVec(1, 0, 0),
        up: rotation.rotateVec(0, 0, 1)
    }
}

export function eyeCameraPose({rotation, position}) {
    const q = rotation instanceof Versor ? rotation : Versor.raw(rotation.w, rotation.x, rotation.y, rotation.z)
    return {
        rotation: q.multiply(TURTLE_TO_CAMERA),
        position: [...position]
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
