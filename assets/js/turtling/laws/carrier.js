import { placementHeads, worldTransform } from '../frame_tree.js'
import { hasFixedPivot } from '../flow.js'
import { measureRotor } from '../dynamics.js'
import { boundReferences, inputFrames } from './authored.js'
import { componentOf } from './component.js'
import { lawViolation } from './verdict.js'
import { judgeTransition } from './transition.js'

function continuous(before, after) {
    const q = before.rotation, r = after.rotation
    const dot = q.w * r.w + q.x * r.x + q.y * r.y + q.z * r.z
    return Math.abs(1 - Math.abs(dot)) <= 1e-10 &&
        before.position.every((v, i) => Math.abs(v - after.position[i]) <= 1e-10)
}

function obligation(law, registry) {
    const endpoints = new Set(law.endpoints)
    for (const { id } of boundReferences(law)) endpoints.add(id)
    const bases = new Set()
    for (const id of endpoints) {
        const frame = registry.get(id)
        if (frame) for (const parent of placementHeads(frame)) bases.add(parent.id)
    }
    return { law, endpoints: [...endpoints], bases }
}

export function carrierTransition(law, changes) {
    const before = [], after = []
    for (const { prior, next, reading, start } of changes) {
        if (!hasFixedPivot(prior.flow) || !hasFixedPivot(next.flow) ||
            [...placementHeads(next.frame)].some(frame => frame.inFlight)) {
            return Object.freeze({ ok: false, reason: 'unsupported-cohort' })
        }
        const basis = worldTransform(next.frame, reading.t, true)
        if (!basis) return Object.freeze({ ok: false, reason: 'unmeasured-balance' })
        const row = ({ phase, rotation, t }, system) => {
            const knot = { t: t / 1000, R: rotation, Lb: phase?.Lb, sampleKind: phase?.sampleKind }
            const { H, Ls } = measureRotor({ knot, system })
            return { id: next.frameId, phase: { H, Ls: basis.rotation.rotateVec(...Ls) } }
        }
        try {
            before.push(row(reading, prior.system))
            after.push(row(start, next.system))
        } catch {
            return Object.freeze({ ok: false, reason: 'unmeasured-balance' })
        }
    }
    return judgeTransition(law, before, after)
}

export function carrierConflict(changes, { laws, registry, execution }, world) {
    const candidates = new Map(changes.map(change => [change.next.frameId, change]))
    const editing = !!changes[0].reading
    const poses = new Map()
    for (const { prior, next, reading, start } of changes) {
        if (!editing) continue
        if (prior.frame.inFlight !== prior.flow || reading.t !== changes[0].reading.t) return 'stale-basis'
        if (!execution.permits(prior.frame) || !execution.permits(prior.owner)) return 'busy'
        if (!continuous(reading, start)) return 'discontinuous-flow'
        for (const parent of placementHeads(next.frame)) {
            if (parent.inFlight && !candidates.has(parent.id)) return 'incomplete-cohort'
        }
    }
    if (!laws.count()) return null
    const edges = laws.active().map(law => obligation(law, registry))
    const moving = id => candidates.has(id) || !!registry.get(id)?.inFlight
    for (const edge of edges) {
        if ([...edge.bases].some(id => candidates.has(id))) return 'unsupported-cohort'
    }
    const scope = componentOf(edges, candidates.keys())
    if (!scope.laws.length) return null
    for (const id of scope.frames) {
        const peer = registry.get(id), candidate = candidates.get(id)
        if (!peer || editing && peer.inFlight && !candidate) return 'incomplete-cohort'
        if (peer.inFlight && !hasFixedPivot(peer.inFlight)) return 'unsupported-cohort'
        if (candidate) {
            if (!hasFixedPivot(candidate.next.flow)) return 'unsupported-cohort'
            poses.set(peer, candidate.start)
        }
    }
    for (const { law, bases } of scope.laws) {
        const reads = boundReferences(law)
        if (!reads.length || reads.some(ref => ref.aspect !== 'position')) return 'unsupported-cohort'
        if ([...bases].some(moving) || inputFrames(law).some(moving)) return 'unsupported-cohort'
    }
    const check = lawViolation(scope.laws.map(edge => edge.law), poses, registry, world)
    return check.status === 'valid' ? null : 'law-conflict'
}
