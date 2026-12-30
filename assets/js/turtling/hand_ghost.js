import { linearContinuation, screwSegments } from './flow.js'
import { walkRunsAt } from './trace_evidence.js'
import { frameExtent } from './frame.js'
import { servicedAt } from './play_time.js'
import { cloneQuat, SE3 } from './se3.js'
import { localPoseAt, placementHeads, worldTransform } from './frame_tree.js'
import { motionScope } from './laws/component.js'
import { preparePointRead } from './laws/point_state.js'
import { hasBody } from './laws/batch.js'
import { exposed } from './laws/batch.js'
import { programFollowing } from './laws/program_following.js'
import { coupledPath, screwDriver } from './laws/coupled_path.js'
import { walkOnGround } from './laws/stride.js'
import { sameInterval } from './motion_interval.js'
import { lawViolation } from './laws/verdict.js'
import { cloneVec3, sameVec3 } from './vec3.js'
import { captureFlowSegment, carriedIntervals, carriedSamples, flowEpoch, flowHistoryEpoch, isQuat, polylineEpoch, staticPointEpoch } from './epoch.js'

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

function* collectWalkRuns(scheduler, tMs) {
    for (const frame of scheduler.registry.values()) {
        const state = frame.batch ?? frame.actorState
        if (!state?.traceBuilder || state.traceBuilder.truncatedAtTail) continue
        yield* walkRunsAt(frame, state, tMs)
    }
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
    admitFlow(frame.inFlight)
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

function previewWorld(nowMs, poses) {
    const bases = new Map()
    const local = frame => {
        if (!poses.has(frame)) poses.set(frame, localPoseAt(frame, nowMs))
        return poses.get(frame)
    }
    const transform = frame => {
        if (!bases.has(frame)) bases.set(frame, worldTransform(frame, nowMs))
        return bases.get(frame)
    }
    return { local, transform, read: (frame, overrides) =>
        SE3.compose(transform(frame), overrides?.get(frame) ?? local(frame)) }
}

function walkTrajectory(scheduler, target, from, remainder, nowMs) {
    const { registry } = scheduler
    const laws = scheduler.laws.active()
    const start = new Map([[target, from]])
    const world = previewWorld(nowMs, start)
    const valid = poses => lawViolation(laws, poses, registry, world).status === 'valid'
    if (!valid(start)) return null
    const goal = remainder.walk
    const screw = walkOnGround(target, from, goal, laws, registry, world)
    if (screw?.reason) return null
    const pose = screw ? screwDriver(from, screw)(1)
        : Array.isArray(goal) ? { rotation: from.rotation, position: SE3.unapply(world.transform(target), goal) }
            : SE3.translateLocal(from, goal, 0, 0)
    if (!screw && distance3(from.position, pose.position) <= 1e-5) return null
    if (!valid(new Map([[target, pose]]))) return null
    const path = coupledPath(target, from, { pose, component: [] }, screw, registry, laws, world)
    if (path.status !== 'valid') return null
    const steps = screw ? screwSegments(screw.omegaRad, screw.vDisp) : 1
    return steps && { steps, at: u => path.sampleAtU(u).get(target.id) }
}
function continuationTrajectory(remainder, curPose) {
    if (remainder.kind === 'screw') {
        const { omegaRad, vDisp } = remainder
        if (!Array.isArray(omegaRad) || !Array.isArray(vDisp)) return null
        const screw = { omegaRad, vDisp }
        const steps = remainder.segments ?? screwSegments(screw.omegaRad, screw.vDisp)
        return steps && { steps, screw, at: screwDriver(curPose, screw) }
    }
    const { position: nextTo, rotation } = linearContinuation(remainder, curPose)
    if (!(distance3(curPose.position, nextTo) > 1e-5)) return null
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
        if (pose?.position && distance3(pose.position, cut[key].position) > MOVE_EPS) diverged = true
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
    const frozenLaws = { active: () => activeLaws }
    const frozenWorld = previewWorld(nowMs, startPoses)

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
                const pose = frozenWorld.local(member)
                const cut = remainder.cohortCut?.[member.id]?.position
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

    const steps = trajectory.screw ? trajectory.steps
        : Math.max(MANIFOLD_MIN_STEPS, Math.min(MANIFOLD_MAX_STEPS, remainder.segments ?? 12))
    const propose = u => programFollowing({ kind: 'accept', pose: trajectory.at(u) },
        driver, scheduler.registry, frozenLaws, frozenWorld, true)
    const valid = poses => lawViolation(activeLaws, poses, scheduler.registry, frozenWorld).status === 'valid'
    if (!valid(startPoses)) {
        const initial = propose(0)
        if (!initial) return null
        for (const { frame, pose } of initial.component) startPoses.set(frame, pose)
        if (!valid(startPoses)) return null
    }
    const response = propose(1)
    if (!response) return null
    const end = new Map([[driver, response.pose], ...response.component.map(({ frame, pose }) => [frame, pose])])
    if (!valid(end)) return null
    const path = coupledPath(driver, frozenWorld.local(driver), response, trajectory.screw, scheduler.registry, activeLaws, frozenWorld)
    if (path.status !== 'valid') return null
    const tracks = new Map([[driver, []]])
    for (const frame of wanted) if (end.has(frame)) tracks.set(frame, [])
    for (let i = 0; i <= steps; i++) {
        const poses = path.sampleAtU(i / steps)
        for (const [frame, track] of tracks) track.push(poses.get(frame.id))
    }
    const out = []
    for (const [frame, poses] of tracks) {
        const emitted = emitContinuationTrack(frame, poses, frozenWorld.transform(frame), remainder.color)
        if (emitted) out.push(emitted)
    }
    return out.length > 0 ? out : null
}

function carriedContinuation(scheduler, id, remainders, t0) {
    const focus = scheduler.registry.get(id)
    if (!focus || focus.inFlight || !scheduler.ghosts) return null
    const origin = findStandingOrigin(scheduler, id)
    if (!origin || distance3(origin, scheduler.poseAt(focus, t0).position) <= MOVE_EPS) return null
    const chain = [focus, ...placementHeads(focus)]
    const poses = new Map(chain.map(f => [f, localPoseAt(f, t0)]))
    const spans = []
    let t1 = Infinity
    for (const remainder of remainders) {
        for (const { id, flow } of remainder.projection) {
            const head = scheduler.registry.get(id)
            if (head === focus) return null
            if (!poses.has(head)) continue
            spans.push({ head, flow, t0, t1: flow.t1 })
            t1 = Math.min(t1, flow.t1)
        }
    }
    if (!spans.length || !(t1 > t0)) return null
    const samples = carriedSamples(focus, poses, spans, t0, t1)
    return samples && emitContinuationTrack(focus, samples, SE3.identity(), remainders[0].color)
}

export function collectFlowContinuations(scheduler, tMs, { focusId = null } = {}) {
    if (!scheduler?.registry) return Object.freeze([])
    const nowMs = Number.isFinite(tMs) ? tMs : servicedAt(scheduler) ?? 0
    const out = []
    const seen = new Set()
    const projections = new Map()
    for (const owner of scheduler.registry.values()) {
        const remainder = owner?._flowOutcome?.split === true ? owner._flowOutcome.remainder : null
        if (!remainder || remainder.kind === 'curve') continue
        const target = remainder.targetId != null ? scheduler.registry.get(remainder.targetId) : owner
        if (!target || seen.has(target.id)) continue
        const curPose = localPoseAt(target, nowMs)
        if (!curPose?.position || !curPose?.rotation) continue
        const posMoved = distance3(curPose.position, remainder.from) > MOVE_EPS
        const rotMoved = isQuat(remainder.cutRotation) &&
            Math.abs(quatDot(curPose.rotation, remainder.cutRotation)) < 1 - QUAT_SAME_EPS
        if (remainder.projection && (focusId == null || remainder.focusId === focusId)) {
            const id = remainder.focusId
            if (!projections.has(id)) projections.set(id, [])
            const valid = !posMoved && !rotMoved && (!remainder.interval || sameInterval(remainder, scheduler))
            if (!valid) projections.set(id, null)
            else projections.get(id)?.push(remainder)
        }
        if (!remainder.coupled && !posMoved && !rotMoved &&
            (remainder.walk == null || sameInterval(remainder, scheduler))) continue
        const trajectory = remainder.walk != null
            ? walkTrajectory(scheduler, target, curPose, remainder, nowMs)
            : continuationTrajectory(remainder, curPose)
        if (!trajectory) continue
        if (remainder.coupled) {
            const cohort = coupledCohort(scheduler, remainder, nowMs)
            if (!cohort) continue
            if (!cohort.diverged && !posMoved && !rotMoved) continue
            const manifold = coupledManifold(scheduler, remainder, target, trajectory, cohort, nowMs, focusId)
            for (const item of manifold ?? []) {
                if (seen.has(item.frameId)) continue
                seen.add(item.frameId)
                out.push(item)
            }
            continue
        }

        const poses = []
        for (let i = 0; i <= trajectory.steps; i++) poses.push(trajectory.at(i / trajectory.steps))
        const emitted = emitContinuationTrack(target, poses, worldTransform(target, nowMs), remainder.color)
        if (!emitted) continue
        seen.add(target.id)
        out.push(emitted)
    }
    for (const [id, remainders] of projections) {
        if (!remainders || seen.has(id)) continue
        const track = carriedContinuation(scheduler, id, remainders, nowMs)
        if (track) out.push(track)
    }
    return Object.freeze(out)
}

export function findStandingOrigin(scheduler, frameId) {
    const ghosts = scheduler?.ghosts
    if (!ghosts || frameId == null) return null
    for (const g of ghosts.ungrouped()) {
        if (g.subjectFrameId !== frameId || g.subjectRetired) continue
        if (g.mode !== 'counterfactual' && g.mode !== 'hand-hold') continue
        if (g.anchor !== 'from-here' && g.anchor != null) continue
        const position = ghosts.sample(g.t0Ms, g.id)[0]?.reading?.position
        if (position) return cloneVec3(position)
    }
    return null
}

function* stillPicture(scheduler, frames, nowMs, durationSec, primary = null) {
    const t0Sec = nowMs / 1000
    for (const frame of frames) {
        if (frame !== primary && !exposed(frame)) continue
        const position = scheduler.poseAt(frame, nowMs)?.position
        if (!position) continue
        yield {
            origin: 'point', anchor: frame === primary ? 'from-here' : 'from-birth',
            subjectFrameId: primary ? frame.id : null, epoch: staticPointEpoch(position, t0Sec),
        }
    }
    for (const pair of collectSpanSegments(scheduler, frames, nowMs)) {
        const epoch = polylineEpoch(pair, { t0Sec, durationSec })
        if (epoch) yield { origin: 'trace', anchor: null, epoch }
    }
}

export function captureHandHoldGhosts(scheduler, frame, tMs, { fallbackSpecs = null } = {}) {
    const nowMs = Number.isFinite(tMs) ? tMs : servicedAt(scheduler) ?? 0
    const prePose = clonePose(localPoseAt(frame, nowMs))
    const origin = Object.freeze([...scheduler.poseAt(frame, nowMs).position])
    const compIds = motionScope(scheduler.laws.active(), [frame.id]).frames
    const standingIds = scheduler.ghosts.ungrouped()
        .filter(g => g.mode === 'counterfactual' && !g.subjectRetired && compIds.has(g.subjectFrameId))
        .map(g => g.id)
    const holdIds = [], promoteSpecs = []
    const capture = () => Object.freeze({
        frame, run: frame.runIncarnation, prePose, origin, holdIds: Object.freeze(holdIds), promoteSpecs: Object.freeze(promoteSpecs),
        standingIds: Object.freeze(standingIds), preserving: standingIds.length > 0,
    })
    if (standingIds.length) return capture()

    const hold = spec => holdIds.push(scheduler.ghosts.add({ ...spec, mode: 'hand-hold' }))
    const retain = ({ epoch, origin, subjectFrameId }) => {
        if (!epoch || (subjectFrameId != null && !scheduler.registry.has(subjectFrameId))) return
        const anchor = subjectFrameId === frame.id ? 'from-here' : null
        const spec = Object.freeze({ mode: 'counterfactual', origin, anchor, subjectFrameId, epoch })
        hold(spec)
        promoteSpecs.push(spec)
    }
    let horizon = Infinity
    for (const head of placementHeads(frame)) {
        if (head.inFlight) horizon = Math.min(horizon, head.inFlight.t1)
    }
    if (!frame.inFlight && Number.isFinite(horizon)) {
        const epoch = flowHistoryEpoch(carriedIntervals(frame, nowMs, horizon))
        retain({ epoch, origin: hasBody(frame) ? 'hand' : 'point', subjectFrameId: frame.id })
    }
    const members = collectInFlightMembers(scheduler, frame, compIds)
    for (const member of members) {
        const target = member.target
        const headed = hasBody(target)
        if (members.length > 2 && target !== frame && !headed) continue
        const end = target === frame ? horizon : member.t1
        retain({ epoch: flowEpoch(member, nowMs, end), origin: headed ? 'hand' : 'point', subjectFrameId: target.id })
    }
    if (!holdIds.length) for (const spec of fallbackSpecs ?? []) if (spec) retain(spec)
    if (holdIds.length) return capture()

    const cohort = [...compIds].map(id => scheduler.registry.get(id)).filter(Boolean)
    for (const spec of stillPicture(scheduler, cohort, nowMs, 0.5, frame)) hold(spec)
    for (const run of collectWalkRuns(scheduler, nowMs)) {
        const epoch = polylineEpoch(run, { t0Sec: nowMs / 1000, durationSec: 0.5 })
        if (epoch) hold({ origin: 'trace', epoch })
    }
    return capture()
}

export function endHandHoldGhosts(scheduler, capture, { cancelled = false, armed = false, docked = false } = {}) {
    if (!capture || !scheduler?.ghosts) return []
    const { ghosts } = scheduler
    if (capture.preserving) {
        if (!cancelled && docked) for (const id of capture.standingIds) ghosts.dismiss(id, 'counterfactual')
        return []
    }
    const promote = armed && !cancelled && !docked && capture.promoteSpecs.length
    const held = new Set(capture.holdIds)
    const promoted = []
    for (const g of ghosts.ungrouped()) {
        if (g.mode !== 'hand-hold' || !held.has(g.id)) continue
        if (!promote || g.subjectRetired) ghosts.dismiss(g.id, 'hand-hold')
        else if (ghosts.freeze(g.id, { mode: 'counterfactual', voice: 'past' }, 'hand-hold')) promoted.push(g.id)
    }
    return promoted
}

export function freezeMoonlightForReplay(scheduler, options = {}) {
    const ghosts = scheduler?.ghosts
    if (!ghosts) return 0
    const local = ghosts.ungrouped()
    if (!local.length) {
        for (const spec of capturePreviousWalkSpecs(scheduler, options)) ghosts.add(spec)
    }
    for (const g of local) {
        if (g.mode === 'previous-walk') continue
        ghosts.freeze(g.id, { mode: 'previous-walk', voice: 'past', pick: g.timed ? undefined : null }, g.mode)
    }
    return ghosts.ungroupedSize
}

function captureWalk(target, now, shiftMs) {
    const entries = target._flowHistory?.slice() ?? []
    const live = captureFlowSegment(target, target.inFlight, now)
    if (live) {
        const owner = target.inFlight.owner ?? target
        const coverage = (owner.batch ?? owner.actorState)?.traceBuilder?.coverage()
        entries.push({ ...live, coverage })
    }
    if (exposed(target) || target.plots?.size || entries.some(entry => !entry.basisOnly)) {
        entries.push(...carriedIntervals(target, 0, now))
        entries.sort((a, b) => a.t0 - b.t0)
    }
    const epoch = flowHistoryEpoch(entries, { shiftMs })
    if (!epoch) return null
    const missingPrefix = target._flowHistoryTruncated === true || epoch.missingPrefix
    const first = entries.find(entry => !entry.rest)
    const fromBirth = !missingPrefix && !(first.coverage?.start > 0)
    const covered = []
    for (const { basisOnly, coverage } of entries) {
        if (!basisOnly && coverage && coverage.start < coverage.end) covered.push(coverage)
    }
    return { epoch, covered, missingPrefix, fromBirth }
}

export function capturePreviousWalkSpecs(scheduler, { tMs = null, durationSec = 2, targetBirthMs = null } = {}) {
    if (!scheduler?.registry) return Object.freeze([])
    const nowMs = Number.isFinite(tMs) ? tMs : servicedAt(scheduler) ?? 0
    const specs = []
    const covered = new Map()
    let shiftMs = 0
    if (Number.isFinite(targetBirthMs)) {
        let birth = Infinity
        for (const frame of scheduler.registry.values()) {
            if (Number.isFinite(frame?.logicalBirth)) birth = Math.min(birth, frame.logicalBirth)
        }
        shiftMs = targetBirthMs - (Number.isFinite(birth) ? birth : 0)
    }
    for (const f of scheduler.registry.values()) {
        if (!f) continue
        const walk = captureWalk(f, nowMs, shiftMs)
        if (!walk) continue
        const { epoch, missingPrefix, fromBirth } = walk
        for (const coverage of walk.covered) {
            if (!covered.has(coverage.source)) covered.set(coverage.source, [])
            covered.get(coverage.source).push(coverage)
        }
        specs.push(Object.freeze({
            mode: 'previous-walk', origin: exposed(f) && !hasBody(f) ? 'point' : 'hand', epoch,
            anchor: fromBirth ? 'from-birth' : null,
            meta: Object.freeze({ frameId: f.id, missingPrefix, extent: frameExtent(f) }),
        }))
    }
    const dur = Number.isFinite(durationSec) && durationSec > 0.05 ? durationSec : 2
    for (const f of scheduler.registry.values()) {
        const state = f?.batch ?? f?.actorState
        const builder = state?.traceBuilder
        if (!builder || builder.pointCount < 2) continue
        const meta = Object.freeze({
            frameId: f.id, extent: frameExtent(f), truncatedAtTail: builder.truncatedAtTail,
            executionTruncated: !!(state.truncated || f.executionTruncated),
        })
        for (const { points, birth } of builder.uncoveredRuns(covered)) {
            const epoch = polylineEpoch(points, { t0Sec: nowMs / 1000, durationSec: dur })
            if (!epoch) continue
            specs.push(Object.freeze({
                mode: 'previous-walk', origin: 'trace', pick: null, meta, epoch,
                anchor: birth && !meta.truncatedAtTail && !meta.executionTruncated ? 'from-birth' : null,
            }))
        }
    }
    if (specs.length) return Object.freeze(specs)

    const frames = [...scheduler.registry.values()].filter(exposed)
    for (const spec of stillPicture(scheduler, frames, nowMs, dur)) {
        specs.push(Object.freeze({ ...spec, mode: 'previous-walk', pick: null }))
    }
    return Object.freeze(specs)
}

