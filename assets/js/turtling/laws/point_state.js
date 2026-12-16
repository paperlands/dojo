import { frameWorldTransform, worldTransform } from "../scheduler.js"
import { bindWorld, constraintsView, indexByIdentities, pointSubjects } from "./authored.js"
import { stateOf, heldIdentity, hasBody } from "./constraints.js"
import { exposed } from "./batch.js"
import { awaitingPlacement } from "./replacement.js"
import { affineWitness } from '../participation.js'

export function preparePointRead(scheduler, t = undefined) {
    let laws = null
    const states = new Map()
    const held = new Map()
    return (frame) => {
        if (!laws) laws = indexByIdentities(scheduler.laws.active(), law => [...pointSubjects(law), ...(law.witnesses ?? [])])
        if (!states.has(frame)) states.set(frame, readPointState(frame, scheduler, laws, (id) => {
            if (!held.has(id)) held.set(id, heldIdentity(scheduler.registry.get(id), laws, scheduler.registry))
            return held.get(id)
        }, t))
        return states.get(frame)
    }
}

export function pointStateOf(frame, scheduler, active = null, t = undefined) {
    const laws = active ?? scheduler.laws.active()
    return readPointState(frame, scheduler, laws,
        (id) => heldIdentity(scheduler.registry.get(id), laws, scheduler.registry), t)
}

function readPointState(frame, scheduler, laws, heldOf, t) {
    const ctx = bindWorld((id) => scheduler.registry.get(id), {
        writerId: frame.id,

        live: (f) => frameWorldTransform(f, t),
        placement: (f) => worldTransform(f, t),
        heldOf,
    })

    const view = constraintsView(frame.id, laws, ctx)
    const subjectLaws = laws instanceof Map ? (laws.get(frame.id) ?? []) : laws
    const isWitness = affineWitness(frame, subjectLaws)
    const state = stateOf({
        at: frameWorldTransform(frame, t).position,
        headed: hasBody(frame),
        exposed: exposed(frame) && !isWitness,
        isPlace: frame.isPlace === true,
        error: frame.error ?? null,

        unresolved: frame.unresolved ?? frame.held ?? awaitingPlacement(frame, scheduler),

        unavailable: view.unavailable,
        constraints: view.constraints,
    })
    return isWitness ? { ...state, private: true } : state
}
