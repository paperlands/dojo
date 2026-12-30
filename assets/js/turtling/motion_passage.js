import { checkProgram, readyForPacing } from './configuration.js'
import { sweepGrid, turnPassage } from './flow.js'
import { metaRootFrame, worldTransform } from './frame_tree.js'
import { boundReferences } from './laws/authored.js'
import { coupledPath } from './laws/coupled_path.js'
import { verdictEntries } from './motion_cert.js'
import { captureInterval } from './motion_interval.js'
import { SE3 } from './se3.js'
import { passageReadings } from './standing_trace.js'

export function readsAxis(frame) {
    return frame._root?._laws?.active().some(law =>
        boundReferences(law).some(r => r.id === frame.id && r.aspect === 'orientation'))
}

export const rollOnly = turn => turn && !turn[1] && !turn[2]

const valid = Object.freeze({ status: 'valid' })
const unavailable = reason => ({ status: 'cannot-measure', reason })

function pathOf({ destination, request }, verdict, screw, { registry, laws }, world) {
    return coupledPath(destination, request.from, verdict, screw, registry, laws.active(), world)
}

export function preparePassage(attempt, verdict, context, world) {
    const { writer, destination, request, turn, yaw, groundVersion } = attempt
    const { component, journey: { flight, substituted } } = verdict
    const overrides = new Map([[destination, verdict.pose], ...component.map(m => [m.frame, m.pose])])
    const gate = checkProgram(attempt, verdict, overrides, context.registry, context.laws, world)
    if (gate.status !== 'valid') return gate
    if (groundVersion !== undefined && (component.length || substituted))
        return unavailable('cannot substitute a different journey on this ground')

    const axis = turn && ((flight && verdict.links) || (!rollOnly(turn) && readsAxis(destination)))
    const twist = substituted ? null : request.screw ?? (axis ? { omegaRad: turn, vDisp: [0,0,0] } : null)
    const continuous = flight && (yaw || twist || flight.kind === 'segment')
    if (!twist && !continuous) return valid
    const road = twist && attempt.points
    const coupled = continuous && component.length > 0
    if (!coupled && !context.laws.count() && !(road && destination.carriedPlots?.size)) return { status: 'valid', road }

    const path = yaw ? valid : pathOf(attempt, verdict, twist, context, world)
    if (path.status !== 'valid' || !continuous || (!coupled && groundVersion === undefined)) return { ...path, road }
    const entries = verdictEntries(attempt, verdict)
    if (coupled && !readyForPacing(writer, destination, entries, context.registry))
        return unavailable('the mechanism is not ready for continuous movement')
    const turns = yaw ? component : null
    const interval = captureInterval(entries, context, turns)
    if (!coupled) return { ...path, interval }
    const coupledFlow = turns ? { turns } : {
        component, sampleAtU: path.sampleAtU, plotPath: Boolean(verdict.links || twist),
    }
    return { status: 'valid', interval, coupledFlow }
}

export function observedVisits({ destination, request }, verdict) {
    const members = [{ frame: destination, pose: verdict.pose }, ...verdict.component]
    const project = (frame, pose) => SE3.apply(worldTransform(frame), pose.position)
    return {
        kind: 'visits',
        before: members.map(({ frame }) => project(frame, frame === destination ? request.from : frame.transform.deref())),
        after: members.map(({ frame, pose }) => project(frame, pose)),
    }
}

export function observedStep(attempt, verdict, context, world) {
    const path = pathOf(attempt, verdict, null, context, world)
    return path.status === 'valid'
        ? { kind: 'path', space: 'local', sampleAtU: path.sampleAtU, basis: verdict.stated ? path.basis : undefined }
        : observedVisits(attempt, verdict)
}

export function instantTravel(attempt, verdict, gate, context, world) {
    const { destination, request, turn, jump, segment } = attempt
    const { component, journey: { substituted } } = verdict
    if (!gate.road && !turn && !jump && !segment && !substituted) return attempt
    const frames = [destination, ...component.map(m => m.frame)]
    const readings = passageReadings(frames, context, metaRootFrame(attempt.writer)._time?.frontier)
    const observed = readings.length || frames.some(f => f.carriedPlots?.size || (f !== destination && f.plots?.size))
    if (gate.road) {
        const passage = { kind: 'path', space: 'local', sampleAtU: gate.sampleAtU, segments: gate.road.length }
        return { ...attempt, road: gate.road, passage, readings }
    }
    if (!observed && (jump || !frames.some(f => f.plots?.size))) return attempt

    let passage
    if (turn && observed && gate.sampleAtU)
        passage = { kind: 'path', space: 'local', sampleAtU: gate.sampleAtU, plotPath: true, ...sweepGrid([turn]) }
    else if (turn && observed && !substituted && (!component.length || attempt.yaw))
        passage = turnPassage(destination, request.from, turn, component, attempt.axial)
    else if (segment && !substituted) passage = observedStep(attempt, verdict, context, world)
    else passage = observedVisits(attempt, verdict)
    return { ...attempt, readings, passage }
}
