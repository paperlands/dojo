import { flowPoseAt, flowStateAt } from './flow.js'
import { SO3, SE3 } from './se3.js'
import { add } from './laws/vec3.js'
import { aimedCarrier, committedLocal, placementDomain, placementInputs, worldStateAt } from './frame_tree.js'
import { facingLinkOf } from './facing.js'
import { cloneVec3, cross3 } from './vec3.js'
import { prefixLength } from './timeline.js'
import { hermiteBounds } from './hermite.js'
export { distanceReading } from './quantity.js'

const still = Object.freeze([0, 0, 0])
const equal = (a, b) => a.every((x, i) => x === b[i])

export function hasMotionRates(flow) {
    if (flow.kind === 'curve') return hermiteBounds(flow) !== null
    return !flow.sample && !flow.atU && (flow.kind === 'linear' || flow.kind === 'screw')
}

export function placementMotion(target, local) {
    if (aimedCarrier(target)) return null
    const read = frame => frame._root?._readouts?.isDriven(frame) ? null : local(frame)
    const chain = [read(target), ...placementInputs(target, read)]
    return chain.every(f => f && (!f.kind || hasMotionRates(f))) ? chain : null
}

export function motionAt(chain, tMs, rate) {
    const read = rate ? flowStateAt : flowPoseAt
    let pose = SE3.identity(), velocity = still, angularVelocity = still
    for (const factor of chain) {
        const outer = factor.kind ? read(factor, tMs) : factor
        if (rate) {
            const carried = outer.angularVelocity ? add(velocity, cross3(outer.angularVelocity, pose.position)) : velocity
            velocity = add(outer.velocity ?? still, outer.rotation.rotateVec(...carried))
            angularVelocity = outer.rotation.rotateVec(...add(angularVelocity, outer.angularVelocity ?? still))
        }
        pose = SE3.compose(outer, pose)
    }
    return rate ? { ...pose, velocity, angularVelocity } : pose
}

function preceding(pieces, time, left = false) {
    const end = prefixLength(pieces, p => left ? p.t0 < time : p.t0 <= time)
    return pieces[end - 1]
}

export function walkClock(runs, spans, rests, missingPrefix, poseAt) {
    const start = runs[0].t0, end = runs.at(-1).t1
    function sample(time) {
        if (missingPrefix && time < start) return null
        const t = Math.max(start, Math.min(end, time))
        const rest = preceding(rests, t)
        if (rest && (t < rest.t1 || t === rest.t0)) return rest.reading
        const run = preceding(runs, t)
        return run && t <= run.t1 ? run.sample(t) : null
    }
    return { sample, observe: motionObserver(spans, rests, poseAt, start, end) }
}

export function spanMillis(span, time) {
    if (time === span.t0 / 1000) return span.t0
    if (time === span.t1 / 1000) return span.t1
    return time * 1000
}

export function motionObserver(spans, rests, poseAt, start, end) {
    function support(t, left) {
        if (left ? t <= start : t >= end) return null
        const rest = preceding(rests, t, left)
        if (rest && (left ? t <= rest.t1 : t < rest.t1)) return rest
        const index = prefixLength(spans, s => left ? s.t0 / 1000 < t : s.t0 / 1000 <= t)
        const span = spans[index - 1]
        return span && (left ? t <= span.t1 / 1000 : t < span.t1 / 1000) ? span : null
    }

    function read(piece, time) {
        if (!piece || piece.evidence === 'drawing') return null
        const pose = piece.reading
            ? { ...piece.reading, velocity: still, angularVelocity: still }
            : poseAt(piece, spanMillis(piece, time), true)
        return piece.evidence === 'position' ? { position: pose.position, velocity: pose.velocity } : pose
    }

    return function observe(time, side = 'at') {
        if (!Number.isFinite(time) || time < start || time > end) return null
        if (side !== 'left' && side !== 'right' && side !== 'at') throw new TypeError('unknown side of a time cut')
        const piece = support(time, side === 'left')
        const prior = side === 'at' ? support(time, true) : piece
        if (!piece && side === 'at') {
            const rest = preceding(rests, time)
            const landed = read(rest?.t0 === time ? rest : prior, time)
            return landed && witness(landed, time, side, null)
        }
        const pose = read(piece, time)
        return pose && witness(pose, time, side, prior === piece ? pose : read(prior, time))
    }
}

function witness(pose, time, side, before = pose) {
    const state = pose.rotation ? SE3.snapshot(pose) : { position: cloneVec3(pose.position), rotation: null }
    const agrees = (rate, prior) => rate && prior && equal(rate, prior)
    const velocity = agrees(pose.velocity, before?.velocity) && equal(pose.position, before.position)
    const spin = agrees(pose.angularVelocity, before?.angularVelocity) && SO3.eq(pose.rotation, before.rotation)
    return Object.freeze({
        time, side, ...state,
        velocity: velocity ? cloneVec3(pose.velocity) : null,
        angularVelocity: spin ? cloneVec3(pose.angularVelocity) : null,
    })
}

export function presentMotion(being, tMs, positions, trace) {
    const domain = placementDomain(being)
    trace?.support(being, domain.heads)
    const supported = tMs > domain.floor
    const chain = supported && placementMotion(being, frame => {
        if (tMs <= Math.max(frame.lastEventAt ?? 0, frame._poseCuts?.cuts.at(-1)?.tMs ?? 0, frame._facingSince ?? 0)) return null
        const flight = frame.inFlight
        if (flight) return flight.t0 < tMs && tMs < flight.t1 ? flight : null
        return committedLocal(frame)
    })
    const motion = chain && motionAt(chain, tMs, true)
    if (motion && !facingLinkOf(being)) return SE3.isValid(motion) ? witness(motion, tMs / 1000, 'at') : null
    const pose = worldStateAt(being, tMs, positions)
    if (!pose || (pose.rotation ? !SE3.isValid(pose) : !pose.position.every(Number.isFinite))) return null
    return witness({ ...pose, velocity: motion?.velocity }, tMs / 1000, 'at')
}
