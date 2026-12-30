import { flowKnots, flowPoseAt, poseSource, visitFlowInterior } from './flow.js'
import { prefixLength } from './timeline.js'
import { cloneQuat, SE3 } from './se3.js'
import { historyLocalPoseAt, localPoseFromSamples, placementChain, worldTransform } from './frame_tree.js'
import { facingLinkOf } from './facing.js'
import { hermiteBounds } from './hermite.js'
import { motionAt, motionObserver, hasMotionRates, placementMotion, spanMillis, walkClock } from './motion_reading.js'
import { HISTORY_LIMIT, clockKnots, localSample, placementAt, placementIntervals } from './placement_passage.js'
import { passageSegments, timedSamples } from './pencil.js'
import { samePlace, unavailable } from './trace_passage.js'
import { cloneVec3, cross3, sameVec3, sweep3, unitDir3 as unitDir } from './vec3.js'


export const isQuat = (q) => q != null && [q.w, q.x, q.y, q.z].every(Number.isFinite)
export function staticPointEpoch(position, tSec = 0) {
    const pos = cloneVec3(position)
    const reading = Object.freeze({ position: pos })
    return Object.freeze({
        fidelity: 'direct',
        t0: tSec,
        t1: tSec,
        sample: () => reading,
    })
}

const finiteVec3 = (v) => Array.isArray(v) && v.length >= 3 &&
    Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

const unitVec3 = (v) => {
    if (!finiteVec3(v)) return null
    const len = Math.hypot(v[0], v[1], v[2])
    if (!(len > 1e-9)) return null
    return Object.freeze([v[0] / len, v[1] / len, v[2] / len])
}

export function turnEpoch(rawTurn, { t0Sec = 0, durationSec = 1 } = {}) {
    if (!rawTurn || !finiteVec3(rawTurn.position) || !Number.isFinite(rawTurn.angleRad)) return null
    const start = unitVec3(rawTurn.start)
    const tangent = unitVec3(rawTurn.tangent)
    const end = unitVec3(rawTurn.end)
    if (!start || !tangent || !end) return null
    const axis = unitVec3(rawTurn.axis ?? cross3(start, tangent))
    if (!axis) return null
    const rollOnly = rawTurn.rollOnly === true
    const forward = unitVec3(rawTurn.forward) ?? (rollOnly ? null : end)
    const up = unitVec3(rawTurn.up) ?? (rollOnly ? end : Object.freeze([0, 0, 1]))
    if (!forward || !up) return null

    const position = cloneVec3(rawTurn.position)
    const angleRad = rawTurn.angleRad
    const turn = Object.freeze({
        axis,
        position,
        start,
        tangent,
        end,
        forward,
        up,
        angleRad,
        rollOnly,
    })
    const dur = Number.isFinite(durationSec) && durationSec > 1e-4 ? durationSec : 1
    const t1Sec = t0Sec + dur

    const sample = (tSec) => {
        const u = Math.min(1, Math.max(0, (tSec - t0Sec) / dur))
        if (u >= 1 || Math.abs(angleRad) < 1e-9) {
            return Object.freeze({ position, forward, up })
        }
        const remaining = (u - 1) * angleRad
        return Object.freeze({
            position,
            forward: Object.freeze(sweep3(forward, axis, remaining)),
            up: Object.freeze(sweep3(up, axis, remaining)),
        })
    }

    return Object.freeze({
        t0: t0Sec,
        t1: t1Sec,
        fidelity: 'direct',
        turn,
        sample,
    })
}

export function contiguousRuns(pieces) {
    if (!Array.isArray(pieces) || pieces.length === 0) return []
    const runs = []
    let points = null
    for (const piece of pieces) {
        if (!Array.isArray(piece?.from) || !Array.isArray(piece?.to)) continue
        const joins = points !== null && piece.breakBefore === false && sameVec3(points[points.length - 1], piece.from)
        if (!joins) {
            if (points && points.length > 1) runs.push(points)
            points = [piece.from]
        }
        points.push(piece.to)
    }
    if (points && points.length > 1) runs.push(points)
    return runs
}

export function polylineEpoch(rawPoints, { t0Sec = 0, durationSec = 1 } = {}) {
    if (!Array.isArray(rawPoints) || rawPoints.length < 2) return null
    const pts = []
    for (let i = 0; i < rawPoints.length; i++) {
        const p = rawPoints[i]
        if (!Array.isArray(p) || p.length < 3) continue
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue
        if (!pts.length || !sameVec3(pts[pts.length - 1], p)) {
            pts.push(cloneVec3(p))
        }
    }
    if (pts.length < 2) return null

    const cum = [0]
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i]
        cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    }
    const total = cum[cum.length - 1]
    if (!(total > 1e-7)) return null

    const dur = Number.isFinite(durationSec) && durationSec > 1e-4 ? durationSec : 1
    const t1Sec = t0Sec + dur
    const knots = cum.map((s) => t0Sec + (s / total) * dur)

    const sample = (tSec) => {
        const u = Math.min(1, Math.max(0, (tSec - t0Sec) / dur))
        const targetS = u * total
        const idx = Math.max(0, prefixLength(cum, s => s < targetS) - 1)
        const segLen = cum[idx + 1] - cum[idx]
        const alpha = segLen > 1e-9 ? Math.min(1, Math.max(0, (targetS - cum[idx]) / segLen)) : 0
        const a = pts[idx], b = pts[idx + 1]
        const position = Object.freeze([
            a[0] + (b[0] - a[0]) * alpha,
            a[1] + (b[1] - a[1]) * alpha,
            a[2] + (b[2] - a[2]) * alpha,
        ])
        const forward = unitDir(a, b) ?? Object.freeze([1, 0, 0])
        return Object.freeze({ position, forward })
    }

    return Object.freeze({
        t0: t0Sec,
        t1: t1Sec,
        fidelity: 'polyline',
        knots: Object.freeze(knots),
        sample,
    })
}

const borrowed = flow => flow?.kind === 'curve' && flow.pureSampler !== true



export function archiveFlowSegment(target, flow, tEnd, coverage) {
    const entry = captureFlowSegment(target, flow, tEnd, { archive: true })
    if (!entry) return
    const history = target._flowHistory ??= []
    target._timedRun = flow.timedRun
    history.push(coverage ? Object.freeze({ ...entry, coverage }) : entry)
    if (history.length > HISTORY_LIMIT) {
        history.shift()
        target._flowHistoryTruncated = true
    }
}

export function carriedSamples(target, poses, spans, t0, t1, flow = null) {
    const times = clockKnots(flow, spans, t1, t0)
    return times === unavailable ? null : sampleCarriage(target, poses, spans, flow, times).samples
}

function sampleCarriage(target, poses, spans, flow, times, evidence) {
    const samples = timedSamples(t => {
        const pose = placementAt(poses, spans, t)
        const local = flow ? flowPoseAt(flow, t) : pose(target)
        const basis = placementChain(target, pose, true, t)
        if (!basis) evidence = 'drawing'
        return projectSample(t, local, basis ?? placementChain(target, pose, false, t))
    }, times)
    return samples ? { samples: Object.freeze(samples), evidence } : { samples: null, basisOnly: true }
}

function carriedMotion(target, poses, spans, flow) {
    const moving = new Map(spans.map(span => [span.head, span.flow]))
    if (flow) moving.set(target, flow)
    const chain = placementMotion(target, frame => moving.has(frame) ? moving.get(frame) : poses.get(frame))
    return chain && Object.freeze(chain.map(factor => factor.kind ? poseSource(factor) : SE3.snapshot(factor)))
}
function witnessedInterval(target, t0, t1) {
    const gaze = target && (facingLinkOf(target) || target._facingSince > t0)
    return { t0, t1, evidence: gaze ? 'position' : 'pose' }
}
function carriage(target, flow, { t0, t1, poses, spans, missing, resting }, evidence) {
    if (resting) {
        const local = frame => historyLocalPoseAt(frame, t0)
        const basis = placementChain(target, local, true, t0)
        if (!basis) return { basisOnly: true }
        const pose = SE3.compose(basis, local(target))
        return { rest: Object.freeze({ ...SE3.snapshot(pose), resting: true }) }
    }
    const times = missing ? unavailable : clockKnots(flow, spans, t1, t0)
    if (times === unavailable) return { basisOnly: true }
    const motion = carriedMotion(target, poses, spans, flow)
    return motion ? { motion, times: Object.freeze(times) } : sampleCarriage(target, poses, spans, flow, times, evidence)
}

export function carriedIntervals(target, from, to, flow = null, boundaries) {
    const pieces = placementIntervals(target, from, to, { idle: !flow, boundaries })
    return Array.from(pieces, piece => {
        const interval = witnessedInterval(target, piece.t0, piece.t1)
        return Object.freeze({ ...interval, ...carriage(target, flow, piece, interval.evidence) })
    })
}

function captureInterval(target, flow, t0, t1, archive = false) {
    const parts = target ? carriedIntervals(target, t0, t1, flow) : []
    if (parts.length) {
        const local = archive ? localEvidence(flow, t1) : null
        const world = parts.length === 1 ? parts[0] : { parts: Object.freeze(parts) }
        return Object.freeze({ t0, t1, flow: null, ...world, ...local })
    }
    const interval = witnessedInterval(target, t0, t1)
    const base = target ? worldTransform(target, t0, true) : SE3.identity()
    if (!base) interval.evidence = 'drawing'
    const parentWt = SE3.snapshot(base ?? worldTransform(target, t0))
    if (!borrowed(flow)) return Object.freeze({ ...interval, flow: poseSource(flow), parentWt })
    const localSamples = bakeFlowSamples(flow, t0, t1)
    const samples = Object.freeze(localSamples.map(local => projectSample(local.tMs, local, parentWt)))
    return Object.freeze({ ...interval, flow: null, samples, localSamples: archive ? localSamples : null })
}

function localEvidence(flow, t1) {
    return borrowed(flow) ? { localSamples: bakeFlowSamples(flow, flow.t0, t1) } : { localFlow: poseSource(flow) }
}

function basisOnly(flow, t1) {
    return Object.freeze({ t0: flow.t0, t1, ...localEvidence(flow, t1), basisOnly: true })
}

export function captureFlowSegment(target, flow, tEnd, { archive = false } = {}) {
    if (!flow) return null
    const t1 = Math.min(tEnd, flow.t1)
    if (t1 <= flow.t0) return null
    if (flow.group && flow !== flow.group.members[0]) {
        if (!archive || !target.children?.size || !Array.from(target.children.values()).some(child => !child.origin)) return null
        return basisOnly(flow, t1)
    }
    const entry = captureInterval(target, flow, flow.t0, t1, archive)
    return target?._flowHistory?.length && target._timedRun !== flow.timedRun
        ? Object.freeze({ ...entry, interrupted: true }) : entry
}

export function flowEpoch(member, tCutMs, tEndMs) {
    if (!member || !Number.isFinite(member.t0) || !Number.isFinite(member.t1)) return null
    const lo = Number.isFinite(tCutMs) ? Math.max(member.t0, tCutMs) : member.t0
    const hi = Number.isFinite(tEndMs) ? Math.min(member.t1, tEndMs) : member.t1
    if (!(hi > lo)) return null
    return flowHistoryEpoch([captureInterval(member.target, member, lo, hi)])
}

export function sampledPoseEpoch(rawSamples, { shiftMs = 0 } = {}) {
    if (!Array.isArray(rawSamples)) return null
    const samples = []
    for (let i = 0; i < rawSamples.length; i++) {
        const s = rawSamples[i]
        if (!s || !Number.isFinite(s.tMs)) continue
        if (!Array.isArray(s.position) || !s.position.every(Number.isFinite)) continue
        samples.push({
            tMs: s.tMs + shiftMs,
            position: cloneVec3(s.position),
            rotation: isQuat(s.rotation) ? cloneQuat(s.rotation) : null,
        })
    }
    if (samples.length === 0) return null
    samples.sort((a, b) => a.tMs - b.tMs)
    const knots = []
    for (let i = 0; i < samples.length; i++) {
        const sec = samples[i].tMs / 1000
        if (knots.length === 0 || sec > knots[knots.length - 1]) knots.push(sec)
    }
    return Object.freeze({
        timed: true,
        fidelity: 'sampled',
        t0: samples[0].tMs / 1000,
        t1: samples[samples.length - 1].tMs / 1000,
        knots: Object.freeze(knots),
        sample(tSec) {
            const at = localPoseFromSamples(samples, tSec * 1000)
            return Object.freeze({
                position: cloneVec3(at.position),
                rotation: at.rotation ? cloneQuat(at.rotation) : null,
            })
        },
    })
}

function projectSample(tMs, pose, basis) {
    const world = SE3.compose(basis, pose)
    return Object.freeze({ tMs, position: Object.freeze(world.position), rotation: Object.freeze(world.rotation) })
}

export function bakeFlowSamples(flow, loMs, hiMs, basisOf = null) {
    const samples = []
    for (const tMs of flowKnots(flow, loMs, hiMs)) {
        const pose = flowPoseAt(flow, tMs)
        samples.push(basisOf ? projectSample(tMs, pose, basisOf(tMs)) : localSample(tMs, pose, borrowed(flow)))
    }
    return Object.freeze(samples)
}

function localTime(span, t) {
    if (t <= span.t0) return span.from
    if (t >= span.t1) return span.to
    if (!span.shift || span.times) return t - span.shift
    return span.from + (span.to - span.from) * ((t - span.t0) / (span.t1 - span.t0))
}

function spanWorldPose(span, tMs, rate = false) {
    const localMs = localTime(span, tMs)
    if (span.motion) return motionAt(span.motion, localMs, rate)
    if (span.samples) return localPoseFromSamples(span.samples, localMs)
    if (rate && hasMotionRates(span.flow)) return motionAt([span.flow, span.parentWt], localMs, true)
    return SE3.compose(span.parentWt, flowPoseAt(span.flow, localMs))
}

function sampleSpans(spans, tSec) {
    const i = Math.max(0, prefixLength(spans, span => span.t0 / 1000 <= tSec) - 1)
    const span = spans[i]
    return reading(spanWorldPose(span, spanMillis(span, tSec)))
}

function reading(at) {
    return Object.freeze({
        position: cloneVec3(at.position),
        rotation: isQuat(at.rotation) ? cloneQuat(at.rotation) : null,
    })
}

function drawingSteps(chain, seconds) {
    let radius = 0, speed = 0, acceleration = 0, angularRate = 0
    for (const part of chain) {
        if (!part.kind) {
            radius += Math.hypot(...part.position)
            continue
        }
        const curve = hermiteBounds(part)
        if (curve) {
            radius += curve.radius
            speed += curve.speed * seconds
            acceleration += curve.acceleration * seconds**2
            continue
        }
        const turn = part.omegaBody ? Math.hypot(...part.omegaBody) * seconds : 0
        const travel = Math.hypot(...(part.v ?? part.vBody)) * seconds
        acceleration += turn * (travel + 2 * speed + turn * radius)
        speed += travel + turn * radius
        angularRate += turn
        const start = Math.hypot(...part.q0)
        radius += part.vDisp ? start + Math.hypot(...part.vDisp) : Math.max(start, Math.hypot(...part.q1))
    }
    return angularRate || acceleration ? passageSegments({ angularRate, acceleration }) : 1
}

function visitInterior(spans, start, end, add) {
    let previous = start
    for (const span of spans) {
        if (span.t1 <= start || span.t0 >= end) continue
        if (span.t0 > previous) add(span.t0)
        const lo = Math.max(start, span.t0), hi = Math.min(end, span.t1)
        if (span.motion) {
            const steps = drawingSteps(span.motion, (span.to - span.from) / 1000)
            if (!steps) return false
            for (let i = 1; i < steps; i++) {
                const t = span.t0 + (span.t1 - span.t0) * (i / steps)
                if (t > lo && t < hi) add(t)
            }
        } else if (span.times) {
            for (const time of span.times) {
                const t = time + span.shift
                if (t > lo && t < hi) add(t)
            }
        } else {
            visitFlowInterior(span.flow, localTime(span, lo), localTime(span, hi), (t, pose) => {
                add(t + span.shift, reading(SE3.compose(span.parentWt, pose)))
            })
        }
        if (hi < end) add(hi)
        previous = hi
    }
}


function retainedSource(entry) {
    if (entry.motion) return { motion: entry.motion, times: entry.times }
    if (entry.samples) {
        const samples = entry.samples.map(s => ({ tMs: s.tMs, ...reading(s) }))
        return { samples, times: samples.map(s => s.tMs) }
    }
    if (!entry.flow) return null
    const parentWt = entry.parentWt ? SE3.snapshot(entry.parentWt) : SE3.identity()
    if (!borrowed(entry.flow)) return { flow: poseSource(entry.flow), parentWt }
    const samples = bakeFlowSamples(entry.flow, entry.t0, entry.t1, () => parentWt)
    return { samples, times: samples.map(s => s.tMs) }
}
function* historyPieces(entries) {
    for (const entry of entries) {
        if (!entry?.parts) yield entry
        else {
            let interrupted = entry.interrupted
            for (const part of entry.parts) {
                yield interrupted ? { ...part, interrupted: true } : part
                interrupted = false
            }
        }
    }
}

function timedHistory(entries, shiftMs) {
    const spans = [], rests = []
    let interrupted = false, missingPrefix = false
    for (const entry of historyPieces(entries)) {
        if (entry?.basisOnly) {
            if (!spans.length) missingPrefix = true
            interrupted = true
            continue
        }
        if (!entry || !Number.isFinite(entry.t0) || !Number.isFinite(entry.t1)) continue
        if (entry.rest) {
            rests.push({
                t0: (entry.t0 + shiftMs) / 1000, t1: (entry.t1 + shiftMs) / 1000,
                reading: entry.rest, evidence: entry.evidence,
            })
            continue
        }
        if (!(entry.t1 > entry.t0)) continue
        const source = retainedSource(entry)
        if (!source) continue
        spans.push({
            ...source,
            evidence: entry.evidence,
            interrupted: interrupted || entry.interrupted,
            from: entry.t0,
            to: entry.t1,
            shift: shiftMs,
            t0: entry.t0 + shiftMs,
            t1: entry.t1 + shiftMs,
        })
        interrupted = false
    }
    return { spans, rests, missingPrefix }
}

export function motionHistory(being, throughMs) {
    const birth = being.logicalBirth ?? 0
    if (!Number.isFinite(throughMs) || throughMs <= birth || being._root?._readouts?.isDriven(being)) return null
    const entries = being._flowHistory?.slice() ?? []
    const live = captureFlowSegment(being, being.inFlight, throughMs)
    if (live) entries.push(live)
    entries.push(...carriedIntervals(being, birth, throughMs, null, [throughMs]))
    entries.sort((a, b) => a.t0 - b.t0)
    const { spans, rests } = timedHistory(entries, 0)
    if (!spans.length && !rests.length) return null
    const t0 = birth / 1000, t1 = throughMs / 1000
    return Object.freeze({ t0, t1, observe: motionObserver(spans, rests, spanWorldPose, t0, t1) })
}

function splitRuns(spans) {
    const runs = []
    let current = [spans[0]]
    for (let i = 1; i < spans.length; i++) {
        const prev = current[current.length - 1]
        const next = spans[i]
        const before = spanWorldPose(prev, prev.t1)
        const after = spanWorldPose(next, next.t0)
        if (next.interrupted || !samePlace(before.position, after.position)) {
            runs.push(current)
            current = [next]
        } else {
            current.push(next)
        }
    }
    runs.push(current)
    return runs
}

export function flowHistoryEpoch(entries, { shiftMs = 0 } = {}) {
    if (!Array.isArray(entries) || !entries.length) return null
    const { spans, rests, missingPrefix } = timedHistory(entries, shiftMs)
    if (!spans.length) return null
    spans.sort((a, b) => a.t0 - b.t0)
    rests.sort((a, b) => a.t0 - b.t0)
    const runs = splitRuns(spans)

    const knots = []
    const append = (list, sec) => {
        if (Number.isFinite(sec) && (!list.length || sec > list.at(-1))) list.push(sec)
    }
    const built = runs.map(runSpans => {
        const runKnots = runs.length === 1 ? knots : []
        for (const span of runSpans) {
            if (span.flow?.kind === 'linear') {
                append(runKnots, span.t0 / 1000)
                append(runKnots, span.t1 / 1000)
            } else {
                const times = span.times ?? flowKnots(span.flow, span.from, span.to)
                for (const t of times) append(runKnots, (t + shiftMs) / 1000)
            }
        }
        if (runKnots !== knots) for (const sec of runKnots) append(knots, sec)
        return Object.freeze({
            t0: runSpans[0].t0 / 1000,
            t1: runSpans[runSpans.length - 1].t1 / 1000,
            knots: Object.freeze(runKnots),
            sample: (tSec) => sampleSpans(runSpans, tSec),
            visitInterior: runSpans.some(s => s.motion || s.flow?.kind === 'screw' || s.flow?.atU)
                ? (lo, hi, add) => visitInterior(runSpans, lo, hi, add) : null,
        })
    })
    return Object.freeze({
        timed: true,
        fidelity: spans.some(span => span.times) ? 'sampled' : 'direct',
        missingPrefix,
        t0: spans[0].t0 / 1000,
        t1: spans[spans.length - 1].t1 / 1000,
        knots: Object.freeze(knots),
        runs: Object.freeze(built),
        ...walkClock(built, spans, rests, missingPrefix, spanWorldPose),
    })
}
