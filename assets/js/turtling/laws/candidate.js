import { bindWorld } from "./authored.js"
import { freePoint } from "./batch.js"
import { heldFrame } from "./constraints.js"
import { toLocalPoint } from "../localize.js"

export function lawContext(registry, overrides, world, extras = {}) {
    return bindWorld((id) => registry.get(id), {
        live: (f) => world.read(f, overrides),
        placement: (f) => world.transform(f),
        ...extras,
    })
}

export const positionPose = (world, frame, at) => ({
    rotation: frame.transform.deref().rotation,
    position: toLocalPoint(world.transform(frame), at) })

export function pinnedLaw(laws, frameId) {
    for (const law of Array.isArray(laws) ? laws : laws.active()) {
        if (law.feature === 'position' && law.endpoints[0] === frameId) return law
    }
    return null
}

export const availableToMove = frame => freePoint(frame) && !heldFrame(frame)

export const canMove = (frame, laws) =>
    availableToMove(frame) && pinnedLaw(laws, frame.id) == null
