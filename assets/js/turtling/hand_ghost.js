import { flowPolyline, flowPositionAt, screwPosition, screwRotation } from './flow.js'
import { SE3 } from './se3.js'
import { Versor } from './mafs/versors.js'
import { ancestorMovedDuring, basisAt, localPoseAt, worldTransform } from './frame_tree.js'
import { componentOf } from './laws/component.js'
import { preparePointRead } from './laws/point_state.js'
import { hasBody } from './laws/constraints.js'
import { exposed } from './laws/batch.js'
import { programFollowing } from './laws/program_following.js'
import { cloneVec3, sameVec3 } from './vec3.js'
import { bakeFlowSamples, flowEpoch, flowHistoryEpoch, isQuat, polylineEpoch, staticPointEpoch } from './epoch.js'

const cloneQuat = (q) => Versor.raw(q.w, q.x, q.y, q.z)
const clonePose = (pose) => Object.freeze({
    position: cloneVec3(pose.position),
    rotation: cloneQuat(pose.rotation),
})

function spanKey(a, b) {
    const ka = `${Math.round(a[0] * 100)},${Math.round(a[1] * 100)},${Math.round(a[2] * 100)}`
    const kb = `${Math.round(b[0] * 100)},${Math.round(b[1] * 100)},${Math.round(b[2] * 100)}`
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}


function collectSpanSegments(scheduler, frames, tMs) {
    const read = preparePointRead(scheduler, tMs)
    const seen = new Set()
    const out = []
    const pushPair = (a, b) => {
        if (!a || !b || sameVec3(a, b)) return
        const key = spanKey(a, b)
        if (seen.has(key)) return
        seen.add(key)
        out.push([cloneVec3(a), cloneVec3(b)])
    }
    for (const f of frames) {
        if (!f || !exposed(f)) continue
        const state = read(f)
        if (!state?.truth) continue
        if (state.at) {
            for (const d of state.truth.distances ?? []) {
                pushPair(state.at, d.other)
            }
        }
        for (const [a, b] of state.truth.lengthSpans ?? []) {
            pushPair(a, b)
        }
    }
    return out
}

function collectWalkRuns(scheduler, tMs) {
    const out = []
    for (const frame of scheduler.registry.values()) {
        const state = frame.batch ?? frame.actorState
        if (!state?.traceBuilder) continue
        const runs = state.traceBuilder.materializeRuns().map((r) => r.slice())
        const flow = frame.awaitingFlow ?? frame.inFlight
        if (flow?.trace && Number.isFinite(tMs) && tMs > flow.t0) {
            const wt = worldTransform(flow.target ?? frame, tMs)
            const cur = []
            if (flow.trace.continuous && (state.rebased === true || state.traceBuilder.pointCount === 0)) {
                cur.push(flow.trace.fromWorld ?? SE3.apply(wt, flow.q0))
            }
            if (flow.kind === 'linear') {
                cur.push(SE3.apply(wt, flowPositionAt(flow, tMs)))
            } else {
                const pts = flowPolyline(flow, tMs)
                for (let i = 1; i < pts.length; i++) cur.push(SE3.apply(wt, pts[i]))
            }
            if (flow.trace.continuous && runs.length && cur.length) {
                runs[runs.length - 1].push(...cur)
            } else if (cur.length >= 2) {
                runs.push(cur)
            }
        }
        for (const run of runs) {
            if (run.length >= 2) out.push(run)
        }
    }
    return out
}

function collectInFlightMembers(scheduler, frame, compIds) {
    const byTargetId = new Map()
    const admitFlow = (flow) => {
        if (!flow) return
        if (flow.group?.members?.length) {
            for (const m of flow.group.members) {
                if (m?.target && !byTargetId.has(m.target.id)) byTargetId.set(m.target.id, m)
            }
            return
        }
        if (flow.target && !byTargetId.has(flow.target.id)) byTargetId.set(flow.target.id, flow)
    }
    for (let node = frame; node; node = node.parent) admitFlow(node.inFlight)
    for (const id of compIds) {
        const member = scheduler.registry.get(id)
        if (member?.inFlight) admitFlow(member.inFlight)
    }
    return [...byTargetId.values()]
}


const MOVE_EPS = 1e-3
const QUAT_SAME_EPS = 1e-5
const MANIFOLD_MIN_STEPS = 6
const MANIFOLD_MAX_STEPS = 18

const distance3 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

const quatDot = (a, b) => a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z

function alongHeading(from, to, rotation) {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
    const length = Math.hypot(d[0], d[1], d[2])
    if (!(length > 0)) return false
    const h = rotation.rotateVec(1, 0, 0)
    return Math.abs((d[0] * h[0] + d[1] * h[1] + d[2] * h[2]) / length) >= 1 - 1e-6
}

function continuationTrajectory(remainder, curPose) {
    if (remainder.kind === 'screw') {
        const durationSec = (remainder.durationMs ?? 0) / 1000
        const omega = remainder.omegaBody
        const velocity = remainder.vBody
        if (!(durationSec > 1e-5) || !Array.isArray(omega) || !Array.isArray(velocity)) return null
        return {
            steps: Math.max(8, Math.min(256, remainder.segments ?? 24)),
            at: (u) => ({
                position: screwPosition(curPose.position, curPose.rotation, omega, velocity, durationSec * u),
                rotation: screwRotation(curPose.rotation, omega, durationSec * u),
            }),
        }
    }
    const remaining = distance3(remainder.from, remainder.to)
    if (!(remaining > 1e-5)) return null
    const originFrom = remainder.originFrom ?? remainder.from
    const covered = distance3(originFrom, remainder.from)
    const displaced = covered > 1e-9 &&
        distance3(curPose.position, remainder.from) > 1e-9 &&
        distance3(curPose.position, originFrom) > 1e-9
    let nextTo = remainder.to
    if (displaced && alongHeading(originFrom, remainder.to, curPose.rotation)) {
        const h = curPose.rotation.rotateVec(1, 0, 0)
        nextTo = [
            curPose.position[0] + h[0] * remaining,
            curPose.position[1] + h[1] * remaining,
            curPose.position[2] + h[2] * remaining,
        ]
    }
    const rotation = remainder.rotation ?? curPose.rotation
    return {
        steps: 1,
        at: (u) => ({
            position: [
                curPose.position[0] + (nextTo[0] - curPose.position[0]) * u,
                curPose.position[1] + (nextTo[1] - curPose.position[1]) * u,
                curPose.position[2] + (nextTo[2] - curPose.position[2]) * u,
            ],
            rotation,
        }),
    }
}

function emitContinuationTrack(frame, poses, basis, color) {
    if (!poses || poses.length < 2) return null
    const segments = []
    let from = SE3.apply(basis, poses[0].position)
    for (let i = 1; i < poses.length; i++) {
        const to = SE3.apply(basis, poses[i].position)
        segments.push(Object.freeze({ from, to }))
        from = to
    }
    const last = poses[poses.length - 1]
    const local = isQuat(last.rotation) ? last.rotation : null
    const rotation = local ? basis.rotation.multiply(local) : basis.rotation
    return Object.freeze({
        frameId: frame.id,
        color: color ?? null,
        segments: Object.freeze(segments),
        endHead: hasBody(frame) ? Object.freeze({
            position: from,
            forward: rotation.rotateVec(1, 0, 0),
            up: rotation.rotateVec(0, 0, 1),
        }) : null,
    })
}

function coupledCohort(scheduler, remainder, nowMs) {
    const cut = remainder.cohortCut
    if (!cut) return null
    const members = []
    let diverged = false
    for (const key of Object.keys(cut)) {
        const member = scheduler.registry.get(Number(key))
        if (!member) continue
        const pose = localPoseAt(member, nowMs)
        if (pose?.position && distance3(pose.position, cut[key]) > MOVE_EPS) diverged = true
        members.push(member)
    }
    return members.length > 0 ? { members, diverged } : null
}

function coupledManifold(scheduler, remainder, driver, trajectory, cohort, nowMs, focusId = null) {
    const laws = scheduler.laws
    if (!laws || typeof laws.active !== 'function') return null
    const activeLaws = laws.active()
    if (!Array.isArray(activeLaws) || activeLaws.length === 0) return null
    const startPoses = new Map()
    const bases = new Map()
    for (const frame of scheduler.registry.values()) {
        const pose = localPoseAt(frame, nowMs)
        if (pose) startPoses.set(frame, pose)
        bases.set(frame, worldTransform(frame, nowMs))
    }
    const frozenLaws = { active: () => activeLaws }
    const frozenWorld = {
        transform: (frame) => bases.get(frame) ?? SE3.identity(),
        read: (frame, overrides) => SE3.compose(
            bases.get(frame) ?? SE3.identity(),
            overrides?.get(frame) ?? startPoses.get(frame) ?? localPoseAt(frame, nowMs),
        ),
    }

    const followers = cohort.members.filter((member) => member !== driver)
    let wanted
    if (followers.length <= 1) {
        wanted = new Set(followers)
    } else {
        const preferred = focusId ?? remainder.focusId
        const focus = preferred != null ? followers.find((member) => member.id === preferred) : null
        if (focus) {
            wanted = new Set([focus])
        } else {
            let best = null
            let bestDistance = -1
            for (const member of followers) {
                const pose = startPoses.get(member)
                const cut = remainder.cohortCut?.[member.id]
                if (!pose || !cut) continue
                const moved = distance3(pose.position, cut)
                if (moved > bestDistance) {
                    bestDistance = moved
                    best = member
                }
            }
            wanted = new Set(best ? [best] : [])
        }
    }

    const steps = Math.max(MANIFOLD_MIN_STEPS, Math.min(MANIFOLD_MAX_STEPS, remainder.segments ?? 12))
    const tracks = new Map()
    const track = (frame) => {
        if (!tracks.has(frame)) tracks.set(frame, [])
        return tracks.get(frame)
    }
    for (let i = 0; i <= steps; i++) {
        const driverPose = trajectory.at(i / steps)
        track(driver).push(driverPose)
        let produced = null
        try {
            produced = programFollowing(
                { kind: 'accept', pose: driverPose, component: [] },
                driver,
                scheduler.registry,
                frozenLaws,
                frozenWorld,
            )
        } catch {
            produced = null
        }
        if (!produced) return null
        for (const entry of produced.component) {
            if (wanted.has(entry.frame)) track(entry.frame).push(entry.pose)
        }
    }

    const out = []
    for (const frame of [driver, ...wanted]) {
        const emitted = emitContinuationTrack(
            frame,
            tracks.get(frame),
            bases.get(frame) ?? SE3.identity(),
            remainder.color,
        )
        if (emitted) out.push(emitted)
    }
    return out.length > 0 ? out : null
}

export function collectFlowContinuations(scheduler, tMs, { focusId = null } = {}) {
    if (!scheduler?.registry) return Object.freeze([])
    const nowMs = Number.isFinite(tMs) ? tMs : (Number.isFinite(scheduler.lastTickTime) ? scheduler.lastTickTime : 0)
    const out = []
    const seen = new Set()
    for (const owner of scheduler.registry.values()) {
        const remainder = owner?._flowOutcome?.split === true ? owner._flowOutcome.remainder : null
        if (!remainder || remainder.kind === 'curve') continue
        const target = remainder.targetId != null ? scheduler.registry.get(remainder.targetId) : owner
        if (!target || seen.has(target.id)) continue
        const curPose = localPoseAt(target, nowMs)
        if (!curPose?.position || !curPose?.rotation) continue
        const trajectory = continuationTrajectory(remainder, curPose)
        if (!trajectory) continue
        const posMoved = distance3(curPose.position, remainder.from) > MOVE_EPS
        const rotMoved = isQuat(remainder.cutRotation) &&
            Math.abs(quatDot(curPose.rotation, remainder.cutRotation)) < 1 - QUAT_SAME_EPS

        if (remainder.coupled) {
            const cohort = coupledCohort(scheduler, remainder, nowMs)
            if (!cohort) continue
            if (!cohort.diverged && !posMoved && !rotMoved) continue
            const manifold = coupledManifold(scheduler, remainder, target, trajectory, cohort, nowMs, focusId)
            if (manifold) {
                for (const item of manifold) {
                    if (seen.has(item.frameId)) continue
                    seen.add(item.frameId)
                    out.push(item)
                }
                continue
            }
        }

        if (!posMoved && !rotMoved) continue
        const poses = []
        for (let i = 0; i <= trajectory.steps; i++) poses.push(trajectory.at(i / trajectory.steps))
        const emitted = emitContinuationTrack(target, poses, worldTransform(target, nowMs), remainder.color)
        if (!emitted) continue
        seen.add(target.id)
        out.push(emitted)
    }
    return Object.freeze(out)
}

export function findStandingOrigin(scheduler, frameId, tMs) {
    if (!scheduler?.ghosts || scheduler.ghosts.ungroupedSize === 0 || frameId == null) return null
    const nowMs = Number.isFinite(tMs) ? tMs : (Number.isFinite(scheduler.lastTickTime) ? scheduler.lastTickTime : 0)
    const spans = scheduler.ghosts.sampleSpan(0, Math.max(60_000, nowMs + 60_000), { steps: 1, stillSteps: 1 })
    for (let i = 0; i < spans.length; i++) {
        const s = spans[i]
        if (s.group != null) continue
        if (s.subjectFrameId !== frameId) continue
        if (s.mode !== 'counterfactual' && s.mode !== 'hand-hold') continue
        if (s.anchor !== 'from-here' && s.anchor != null) continue
        const pos = s.samples?.[0]?.reading?.position
        if (pos) return cloneVec3(pos)
    }
    return null
}

export function captureHandHoldGhosts(scheduler, frame, tMs, { fallbackSpecs = null } = {}) {
    const nowMs = Number.isFinite(tMs) ? tMs : (Number.isFinite(scheduler.lastTickTime) ? scheduler.lastTickTime : 0)
    const prePose = clonePose(localPoseAt(frame, nowMs))
    const compIds = componentOf(scheduler.laws.active(), [frame.id]).frames

    if (scheduler.ghosts.ungroupedSize > 0) {
        const existing = scheduler.ghosts.sampleSpan(0, Math.max(60_000, nowMs + 60_000), { steps: 1, stillSteps: 1 })
        const standingIds = []
        for (let i = 0; i < existing.length; i++) {
            const s = existing[i]
            if (s.group != null) continue
            if (s.mode === 'counterfactual' && s.subjectFrameId != null && compIds.has(s.subjectFrameId)) {
                standingIds.push(s.id)
            }
        }
        if (standingIds.length > 0) {
            return Object.freeze({
                frame,
                prePose,
                holdIds: Object.freeze([]),
                promoteSpecs: Object.freeze([]),
                standingIds: Object.freeze(standingIds),
                preserving: true,
            })
        }
    }

    const holdIds = []
    const promoteSpecs = []

    const allMembers = collectInFlightMembers(scheduler, frame, compIds)
    const selected = allMembers.length <= 2
        ? allMembers
        : allMembers.filter((m) => m.target === frame || hasBody(m.target))
    for (const member of selected) {
        const epoch = flowEpoch(member, nowMs)
        if (!epoch) continue
        const primary = member.target === frame
        const headed = hasBody(member.target)
        const origin = headed ? 'hand' : 'point'
        holdIds.push(scheduler.ghosts.add({
            mode: 'hand-hold',
            origin,
            anchor: primary ? 'from-here' : null,
            subjectFrameId: member.target.id,
            epoch,
        }))
        promoteSpecs.push(Object.freeze({
            mode: 'counterfactual',
            origin,
            anchor: primary ? 'from-here' : null,
            subjectFrameId: member.target.id,
            epoch,
        }))
    }

    if (holdIds.length === 0 && Array.isArray(fallbackSpecs) && fallbackSpecs.length > 0) {
        for (const spec of fallbackSpecs) {
            if (!spec?.epoch) continue
            if (spec.subjectFrameId != null && !scheduler.registry.get(spec.subjectFrameId)) continue
            const anchor = spec.subjectFrameId === frame.id ? 'from-here' : null
            holdIds.push(scheduler.ghosts.add({
                mode: 'hand-hold',
                origin: spec.origin,
                anchor,
                subjectFrameId: spec.subjectFrameId,
                epoch: spec.epoch,
            }))
            promoteSpecs.push(Object.freeze({
                mode: 'counterfactual',
                origin: spec.origin,
                anchor,
                subjectFrameId: spec.subjectFrameId,
                epoch: spec.epoch,
            }))
        }
    }

    if (holdIds.length === 0) {
        const tSec = nowMs / 1000
        const cohortFrames = []
        for (const id of compIds) {
            const f = scheduler.registry.get(id)
            if (f) cohortFrames.push(f)
        }
        const grabPos = scheduler.poseAt(frame, nowMs)?.position
        if (grabPos) {
            holdIds.push(scheduler.ghosts.add({
                mode: 'hand-hold',
                origin: 'point',
                anchor: 'from-here',
                subjectFrameId: frame.id,
                epoch: staticPointEpoch(grabPos, tSec),
            }))
        }
        for (const f of cohortFrames) {
            if (f === frame || !exposed(f)) continue
            const pos = scheduler.poseAt(f, nowMs)?.position
            if (!pos) continue
            holdIds.push(scheduler.ghosts.add({
                mode: 'hand-hold',
                origin: 'point',
                anchor: 'from-birth',
                subjectFrameId: f.id,
                epoch: staticPointEpoch(pos, tSec),
            }))
        }
        for (const [a, b] of collectSpanSegments(scheduler, cohortFrames, nowMs)) {
            const epoch = polylineEpoch([a, b], { t0Sec: tSec, durationSec: 0.5 })
            if (!epoch) continue
            holdIds.push(scheduler.ghosts.add({
                mode: 'hand-hold',
                origin: 'trace',
                anchor: null,
                epoch,
            }))
        }
        for (const run of collectWalkRuns(scheduler, nowMs)) {
            const epoch = polylineEpoch(run, { t0Sec: tSec, durationSec: 0.5 })
            if (!epoch) continue
            holdIds.push(scheduler.ghosts.add({
                mode: 'hand-hold',
                origin: 'trace',
                anchor: null,
                epoch,
            }))
        }
    }

    return Object.freeze({
        frame,
        prePose,
        holdIds: Object.freeze(holdIds),
        promoteSpecs: Object.freeze(promoteSpecs),
        standingIds: Object.freeze([]),
        preserving: false,
    })
}

export function endHandHoldGhosts(scheduler, capture, { cancelled = false, armed = false, docked = false } = {}) {
    if (!capture || !scheduler?.ghosts) return []
    for (const id of capture.holdIds) scheduler.ghosts.dismiss(id)
    if (capture.preserving) {
        if (!cancelled && docked) {
            for (const id of capture.standingIds) scheduler.ghosts.dismiss(id)
        }
        return []
    }
    if (cancelled || docked || !armed || !capture.promoteSpecs.length) return []
    const promoted = []
    for (const spec of capture.promoteSpecs) {
        promoted.push(scheduler.ghosts.add(spec))
    }
    return promoted
}

export function freezeMoonlightForReplay(scheduler, { tMs = null, durationSec = 2 } = {}) {
    if (!scheduler?.ghosts) return 0
    const nowMs = Number.isFinite(tMs) ? tMs : (Number.isFinite(scheduler.lastTickTime) ? scheduler.lastTickTime : 0)
    if (scheduler.ghosts.ungroupedSize === 0) {
        const specs = capturePreviousWalkSpecs(scheduler, { tMs: nowMs, durationSec })
        for (const spec of specs) scheduler.ghosts.add(spec)
        return scheduler.ghosts.ungroupedSize
    }
    const spans = scheduler.ghosts.sampleSpan(0, Math.max(120_000, nowMs + 60_000), { steps: 28, stillSteps: 2 })
    for (let i = 0; i < spans.length; i++) {
        const s = spans[i]
        if (s.group != null || s.mode === 'previous-walk') continue
        if (s.timed === true) {
            scheduler.ghosts.freeze(s.id, { mode: 'previous-walk' })
            continue
        }
        const pts = []
        for (let j = 0; j < s.samples.length; j++) {
            const p = s.samples[j]?.reading?.position
            if (p) pts.push(p)
        }
        const spanDur = Math.max(0.25, (s.t1Ms - s.t0Ms) / 1000)
        const epoch = pts.length >= 2
            ? polylineEpoch(pts, { t0Sec: s.t0Ms / 1000, durationSec: spanDur })
            : (pts.length === 1 ? staticPointEpoch(pts[0], s.t0Ms / 1000) : null)
        if (epoch) {
            scheduler.ghosts.freeze(s.id, { mode: 'previous-walk', pick: null, epoch })
        } else {
            scheduler.ghosts.dismiss(s.id)
        }
    }
    return scheduler.ghosts.ungroupedSize
}

export function capturePreviousWalkSpecs(scheduler, { tMs = null, durationSec = 2, targetBirthMs = 0 } = {}) {
    if (!scheduler?.registry) return Object.freeze([])
    const nowMs = Number.isFinite(tMs) ? tMs : (Number.isFinite(scheduler.lastTickTime) ? scheduler.lastTickTime : 0)
    const specs = []
    for (const f of scheduler.registry.values()) {
        if (!f) continue
        const entries = f._flowHistory?.length ? [...f._flowHistory] : []
        const flow = f.inFlight
        const tEnd = flow ? Math.min(flow.t1, nowMs) : 0
        if (flow && Number.isFinite(nowMs) && tEnd > flow.t0 && (!flow.group || flow === flow.group.members[0])) {
            const moving = ancestorMovedDuring(f, flow.t0, tEnd)
            entries.push(moving
                ? {
                    t0: flow.t0,
                    t1: tEnd,
                    flow: null,
                    samples: bakeFlowSamples(flow, flow.t0, tEnd, (tMs) => basisAt(f, tMs)),
                    parentWt: SE3.identity(),
                }
                : {
                    t0: flow.t0,
                    t1: tEnd,
                    flow,
                    parentWt: worldTransform(f, flow.t0),
                })
        }
        if (entries.length === 0) continue
        const epoch = flowHistoryEpoch(entries, { shiftMs: targetBirthMs - (f.logicalBirth ?? 0) })
        if (!epoch) continue
        specs.push(Object.freeze({
            mode: 'previous-walk',
            origin: 'hand',
            anchor: f._flowHistoryTruncated === true ? null : 'from-birth',
            epoch,
        }))
    }
    if (specs.length > 0) return Object.freeze(specs)

    const runs = collectWalkRuns(scheduler, nowMs)
    const dur = Number.isFinite(durationSec) && durationSec > 0.05 ? durationSec : 2

    if (runs.length > 0) {
        for (let i = 0; i < runs.length; i++) {
            const epoch = polylineEpoch(runs[i], { t0Sec: nowMs / 1000, durationSec: dur })
            if (!epoch) continue
            specs.push(Object.freeze({
                mode: 'previous-walk',
                origin: 'trace',
                pick: null,
                anchor: i === 0 ? 'from-birth' : null,
                epoch,
            }))
        }
        return Object.freeze(specs)
    }

    const exposedFrames = []
    for (const f of scheduler.registry.values()) {
        if (exposed(f)) exposedFrames.push(f)
    }
    for (const [a, b] of collectSpanSegments(scheduler, exposedFrames, nowMs)) {
        const epoch = polylineEpoch([a, b], { t0Sec: nowMs / 1000, durationSec: dur })
        if (!epoch) continue
        specs.push(Object.freeze({
            mode: 'previous-walk',
            origin: 'trace',
            pick: null,
            anchor: null,
            epoch,
        }))
    }
    for (const f of exposedFrames) {
        const pos = scheduler.poseAt(f, nowMs)?.position
        if (!pos) continue
        specs.push(Object.freeze({
            mode: 'previous-walk',
            origin: 'point',
            pick: null,
            anchor: 'from-birth',
            epoch: staticPointEpoch(pos, nowMs / 1000),
        }))
    }
    return Object.freeze(specs)
}

