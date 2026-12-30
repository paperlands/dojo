import { frameWorldTransform, worldHeadAt, worldTransform } from '../frame_tree.js'
import { identicalPose } from '../se3.js'
import { affineWitness } from '../participation.js'
import { bindWorld, constraintsView, indexByIdentities, pointSubjects } from './authored.js'
import { stateOf, heldIdentity, componentHolds } from './constraints.js'
import { exposed, hasBody } from './batch.js'
import { handRoom, availableToMove } from './candidate.js'
import { isBoundEquality } from './equality.js'
import { finite3 } from './vec3.js'
import { methodEpoch } from './authority.js'
import { motionScope } from './component.js'
import { sharedEquation } from './freedom.js'
import { awaitingPlacement } from './replacement.js'

const indexes = new WeakMap()
const empty = Object.freeze([])

function fixedData(value, seen, row = false) {
    if (value === null || typeof value !== 'object') return typeof value !== 'function'
    if (seen.has(value) || isBoundEquality(value)) return true
    if (!Object.isFrozen(value)) return false
    const proto = Object.getPrototypeOf(value)
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return false
    seen.add(value)
    for (const key of Object.keys(value)) {
        if (row && (key === 'owner' || key === 'source' || key === 'cue')) continue
        const field = Object.getOwnPropertyDescriptor(value, key)
        if (!('value' in field) || !fixedData(field.value, seen)) return false
    }
    return true
}

const fixedQuestion = law => fixedData(law, new Set(), true)

function pointIndex(active) {
    const known = indexes.get(active)
    if (known && known.methods === methodEpoch) return known
    const laws = indexByIdentities(active, law => [...pointSubjects(law), ...(law.witnesses ?? empty)])
    const fixed = Object.isFrozen(active) && active.every(fixedQuestion)
    const joint = active.some(sharedEquation)
    const index = { laws, fixed, active, joint, methods: methodEpoch, stamp: {}, domains: fixed && joint ? new Map() : null }
    if (fixed) indexes.set(active, index)
    return index
}

function memo(read, values = new Map()) {
    return key => {
        if (!values.has(key)) values.set(key, read(key))
        return values.get(key)
    }
}

function inputs(scheduler, laws, t, heldOf, joint, head = worldHeadAt) {
    const { registry } = scheduler
    return {
        frameOf: id => registry.get(id),
        ...(joint && { participant: f => f && availableToMove(f) ? f.parent : null }),
        live: frame => head(frame, t) ?? frameWorldTransform(frame, t),
        placement: frame => worldTransform(frame, t),
        heldOf: heldOf ?? (id => heldIdentity(registry.get(id), laws, registry)),
    }
}

function memoInputs(reads, trace) {
    const pass = {}
    for (const kind of Object.keys(reads)) {
        const read = reads[kind]
        if (!trace) {
            pass[kind] = memo(read)
            continue
        }
        let seen
        pass[kind] = key => {
            const value = read(key)
            if (!(seen ??= new Set()).has(key)) {
                seen.add(key)
                trace.push(kind, key, value)
            }
            return value
        }
    }
    return pass
}
function question(frame, scheduler, index, prior) {
    const rows = index.laws.get(frame.id) ?? empty
    const joint = index.joint && rows.some(law => sharedEquation(law) || law.feature === 'affine') ? index.stamp : null
    const headed = hasBody(frame), shown = exposed(frame), isPlace = frame.isPlace === true
    const error = frame.error ?? null
    const unresolved = frame.unresolved ?? frame.held ?? awaitingPlacement(frame, scheduler)
    if (prior && prior.joint === joint && prior.methods === methodEpoch &&
        prior.headed === headed && prior.exposed === shown && prior.isPlace === isPlace &&
        Object.is(prior.error, error) && Object.is(prior.unresolved, unresolved) &&
        (prior.rows === rows || prior.rows.length === rows.length && prior.rows.every((row, i) => row === rows[i])))
        return prior
    return { rows, joint, methods: methodEpoch, headed, exposed: shown, isPlace, error, unresolved }
}

function handDomain(frame, component, ctx, domains, participant) {
    const parent = participant(frame)
    let free = !!domains && !!parent && !component.pins.size
    for (const id of component.frames) {
        const other = ctx.frameOf(id)
        if (participant(other) !== parent || !finite3(ctx.worldOf(id))) free = false
    }
    const constant = free && component.laws.every(l => l.feature === 'equation' || l.feature === 'coordinate')
    if (constant && domains.has(frame.id)) return domains.get(frame.id)
    const domain = handRoom(frame, component, ctx)?.locus
    if (constant && domain) domains.set(frame.id, domain)
    return domain
}

function interpret(frame, { rows, joint, exposed, ...status }, { frameOf, live, placement, heldOf, participant }, index) {
    const ctx = bindWorld(frameOf, { writerId: frame.id, live, placement, heldOf })
    const { constraints, unavailable } = constraintsView(frame.id, rows, ctx)
    const domain = joint && handDomain(frame, motionScope(index.active, [frame.id]), ctx, index.domains, participant)
    const witness = affineWitness(frame, rows)
    const state = stateOf({ ...status, domain, at: live(frame).position, exposed: exposed && !witness, constraints, unavailable })
    return witness ? { ...state, private: true } : state
}

export function pointStateOf(frame, scheduler, active = null, t) {
    const raw = active ?? scheduler.laws.active()
    const index = raw instanceof Map
        ? { laws: raw, joint: true, stamp: {}, active: [...new Set([...raw.values()].flat())] }
        : pointIndex(Array.isArray(raw) ? raw : raw.active())
    return interpret(frame, question(frame, scheduler, index), inputs(scheduler, index.laws, t, null, index.joint), index)
}

function unchanged(trace, reads) {
    for (let i = 0; i < trace.length; i += 3) {
        const kind = trace[i], prior = trace[i+2]
        const next = reads[kind](trace[i+1])
        if (prior !== next && !((kind === 'live' || kind === 'placement') && identicalPose(prior, next))) return false
    }
    return true
}

function retain(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const child of Object.values(value)) retain(child)
    }
    return value
}

function pointPass(scheduler, t, cache) {
    let index, reads
    const { entries, heads } = cache ?? {}
    const head = memo(frame => worldHeadAt(frame, t, heads))
    const read = memo(frame => {
        if (!index) {
            index = pointIndex(scheduler.laws.active())
            const holds = index.fixed ? componentHolds(index.laws, scheduler.registry) : null
            reads = memoInputs(inputs(scheduler, index.laws, t, holds, index.joint, head))
        }
        const prior = index.fixed ? entries?.get(frame) : null
        const ask = question(frame, scheduler, index, prior?.ask)
        if (!index.fixed || !entries) return interpret(frame, ask, reads, index)
        if (ask === prior?.ask && unchanged(prior.trace, reads)) return prior.state

        const trace = []
        const state = retain(interpret(frame, ask, memoInputs(reads, trace), index))
        entries.set(frame, { ask, trace, state })
        return state
    })
    read.head = head
    return read
}

export function preparePointRead(scheduler, t) {
    return pointPass(scheduler, t)
}

export function createPointReadCache() {
    let worlds = new WeakMap()
    return {
        clear() { worlds = new WeakMap() },
        read(scheduler, t) {
            if (!worlds.has(scheduler)) worlds.set(scheduler, { entries: new WeakMap(), heads: new WeakMap() })
            return pointPass(scheduler, t, worlds.get(scheduler))
        },
    }
}
