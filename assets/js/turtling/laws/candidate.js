import { bindWorld, pairSections, pointQuery } from "./authored.js"
import { freedom, roundPartner, sharedEquation } from './freedom.js'
import { freePoint } from "./batch.js"
import { heldFrame } from "./constraints.js"
import { toLocalPoint } from "../localize.js"

export function lawContext(registry, overrides, world, extras = {}) {
    return bindWorld((id) => registry.get(id), {
        live: (f) => world.read(f, overrides),
        placement: (f) => world.transform(f, overrides),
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

function pairRoom(writer, laws, follows, ctx) {
    const pair = pairSections(writer, laws, follows, ctx)
    if (!pair) return null
    const { fold, term, partner, cuts, other } = pair
    if (!fold) return roundPartner(term, writer, partner, cuts, other, ctx.worldOf)
    return {
        fold, locus: fold.locus(writer),
        project: wish => fold.project(writer, wish, ctx.worldOf(fold.ring)),
    }
}

export function handRoom(writer, { laws, pins }, ctx) {
    if (!laws.some(sharedEquation) || pins.has(writer.id)) return null
    const follows = id => {
        const f = ctx.frameOf(id)
        return f && f.parent === writer.parent && !pins.has(id) && availableToMove(f)
    }
    const linear = [], tracks = [], other = new Set()
    for (const law of laws) {
        if (law.feature === 'equation' || law.feature === 'coordinate' || law.feature === 'affine') linear.push(law)
        else {
            for (const id of law.endpoints) if (id !== writer.id && follows(id)) other.add(id)
            tracks.push(law)
        }
    }
    if (tracks.length) {
        const pair = pairRoom(writer.id, laws, follows, ctx)
        if (pair || other.size) return pair
    }
    const query = pointQuery(writer.id, tracks, ctx)
    if (!query.complete || query.unavailable.length) return null
    return freedom(linear, writer.id, follows, ctx.worldOf, query.sets)
}
