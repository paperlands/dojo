import { identicalPose } from './se3.js'

export const stepDistance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

export function offerTiming(result, pace, draw) {
    if (result.travel === 'segment' && Number.isFinite(pace.speed)) return { kind: 'segment' }
    const sweep = result.turn ?? result.screw
    if (!sweep) return null
    const { omegaRad, steeringDeg = sweep.angleDeg, distance = 0, vDisp = [0,0,0], segments = 1 } = sweep
    const linear = distance > 0 && Number.isFinite(pace.speed) ? distance / pace.speed : 0
    const angular = steeringDeg > 0 && Number.isFinite(pace.turnSpeed) ? steeringDeg / pace.turnSpeed : 0
    const durationMs = Math.max(linear, angular) * 1000
    return durationMs > 0
        ? { kind: 'sweep', omegaRad, vDisp, durationMs, draw, segments, isPureTurn: !!result.turn, axial: sweep.axial }
        : null
}

export function grantJourney(timing, from, requested, pose = requested) {
    const substituted = pose !== requested && !identicalPose(pose, requested)
    if (timing?.kind === 'segment') {
        const distance = stepDistance(from.position, pose.position)
        return { substituted, flight: distance > 0 ? { kind: 'segment', distance } : null }
    }
    return { substituted, flight: substituted ? null : timing }
}

export function grantPassage({ timing, request, yaw }, { component, links, pose }) {
    const endpointsOnly = timing?.isPureTurn && component.length && !yaw && !links
    return grantJourney(endpointsOnly ? null : timing, request.from, request.requested, pose)
}

export const publishesTogether = (writer, verdict) =>
    !verdict.journey.flight && (writer.installation || verdict.component.length > 0)
