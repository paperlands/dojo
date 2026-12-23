import { liveIn } from './frame.js'
import { hasFlyingAncestor, worldTransform } from './frame_tree.js'
import { identicalPose } from './se3.js'
import { motionScope } from './laws/component.js'
import { turnRatios } from './laws/turns.js'
import { exactEquals } from './laws/exact.js'
import { poseSource } from './flow.js'

export function captureInterval(entries, { registry, laws }, turns = null) {
    const ids = entries.map(({ frame }) => frame.id)
    const moving = new Set(ids)
    const scope = motionScope(laws.active(), ids)
    const obligations = scope.laws.map(law => laws.lawAt(law.address))
    for (const law of scope.laws) for (const id of law.sourceIds ?? []) scope.frames.add(id)
    const inputs = Array.from(scope.frames, id => {
        const frame = registry.get(id)
        if (!frame) return null
        const carried = !frame.origin && moving.has(id) && moving.has(frame.parent?.id)
        return Object.freeze({ frame, run: frame.run, base: carried ? null : worldTransform(frame),
            pose: moving.has(id) ? null : frame.transform.deref() })
    })
    return Object.freeze({
        entries: Object.freeze(entries.map(({ frame, pose }) => Object.freeze({ frame, pose }))),
        ids: Object.freeze(ids), inputs: Object.freeze(inputs), obligations: Object.freeze(obligations),
        turns: turns && Object.freeze(turns.map(({ frame, ratio }) => Object.freeze({ frame, ratio }))),
    })
}

export function sameInterval({ interval, cohortCut }, { registry, laws }) {
    if (!interval || !cohortCut) return false
    const { ids, obligations, inputs, turns } = interval
    const active = motionScope(laws.active(), ids).laws
    if (active.length !== obligations.length ||
        active.some((law, i) => laws.lawAt(law.address) !== obligations[i])) return false
    for (const input of inputs) {
        if (!input) return false
        const { frame, run, base, pose } = input
        if (!liveIn(registry, frame) || frame.run !== run || hasFlyingAncestor(frame) ||
            frame.transform.deref() !== (pose ?? cohortCut[frame.id]) ||
            (base ? !identicalPose(base, worldTransform(frame)) : frame.origin)) return false
    }
    if (!turns) return true
    const driver = registry.get(ids[0])
    const current = turnRatios(driver)
    return !driver.parent?.turnLinks?.has(driver) && current.size === turns.length &&
        turns.every(({ frame, ratio }) => current.get(frame) === ratio || exactEquals(current.get(frame), ratio))
}

export function remainderRecord(remainder, pose, flow, cohortCut = null, focusId = null) {
    if (!remainder) return null
    const targetId = flow.target?.id ?? null
    const members = flow.group?.members ?? [flow]
    const carried = focusId != null && members.every(m => m.target && m.target.id !== focusId && m.kind !== 'curve')
    const { kind, u0, advance, r1, draw, color, t0, t1, omegaBody, vBody, segments, walk, interval } = remainder
    return Object.freeze({
        kind, u0, from: remainder.q0, to: remainder.q1, advance, walk, interval,
        cutRotation: pose.rotation, rotation: r1 ?? pose.rotation,
        draw, color, t1, durationMs: t1 - t0, targetId, focusId: focusId ?? targetId,
        coupled: Boolean(flow.group),
        projection: carried ? Object.freeze(members.map(m => Object.freeze({ id: m.target.id, flow: poseSource(m) }))) : null,
        cohortCut: cohortCut ?? (interval && Object.freeze({ [targetId]: Object.freeze(pose) })),
        ...(kind === 'screw' ? { omegaBody, vBody, segments, axial: remainder.axial } : {}),
    })
}
