import { flowStateAt } from './flow.js'
import { SE3 } from './se3.js'
import { Versor } from './mafs/versors.js'
import { ancestorMovedDuring, basisAt, localPoseFromSamples, worldTransform } from './frame_tree.js'
import { cloneVec3, sameVec3, unitDir3 as unitDir } from './vec3.js'

const MOVE_EPS = 1e-3
const distance3 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

const cloneQuat = (q) => Versor.raw(q.w, q.x, q.y, q.z)
export const isQuat = (q) => q != null && [q.w, q.x, q.y, q.z].every(Number.isFinite)
export function staticPointEpoch(position, tSec = 0) {
    const pos = cloneVec3(position)
    const reading = Object.freeze({ position: pos })
    return Object.freeze({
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
    const rollOnly = rawTurn.rollOnly === true
    const forward = unitVec3(rawTurn.forward) ?? (rollOnly ? null : end)
    const up = unitVec3(rawTurn.up) ?? (rollOnly ? end : Object.freeze([0, 0, 1]))
    if (!forward || !up) return null

    const position = cloneVec3(rawTurn.position)
    const angleRad = rawTurn.angleRad
    const turn = Object.freeze({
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
        const theta = u * angleRad
        const c = Math.cos(theta)
        const s = Math.sin(theta)
        const swept = Object.freeze([
            c * start[0] + s * tangent[0],
            c * start[1] + s * tangent[1],
            c * start[2] + s * tangent[2],
        ])
        return Object.freeze(rollOnly
            ? { position, forward, up: swept }
            : { position, forward: swept, up })
    }

    return Object.freeze({
        t0: t0Sec,
        t1: t1Sec,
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
        const joins = points !== null && sameVec3(points[points.length - 1], piece.from)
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
        let idx = 0
        while (idx + 1 < cum.length - 1 && cum[idx + 1] < targetS) idx += 1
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
        knots: Object.freeze(knots),
        sample,
    })
}

export function flowEpoch(member, tCutMs) {
    if (!member || !Number.isFinite(member.t0) || !Number.isFinite(member.t1)) return null
    const loMs = Math.max(member.t0, Number.isFinite(tCutMs) ? tCutMs : member.t0)
    if (!(member.t1 > loMs + 1e-3)) return null
    const wt = member.target ? worldTransform(member.target, loMs) : SE3.identity()
    const parentWt = Object.freeze({
        position: cloneVec3(wt.position),
        rotation: cloneQuat(wt.rotation),
    })
    const moving = Boolean(member.target && ancestorMovedDuring(member.target, loMs, member.t1))
    if (moving) {
        return sampledPoseEpoch(bakeFlowSamples(member, loMs, member.t1, (tMs) => basisAt(member.target, tMs)))
    }
    if (member.kind === 'curve' && member.pureSampler !== true) {
        return sampledPoseEpoch(bakeFlowSamples(member, loMs, member.t1, () => parentWt))
    }
    const t0 = loMs / 1000
    const t1 = member.t1 / 1000
    return Object.freeze({
        timed: true,
        t0,
        t1,
        sample(tSec) {
            const tMs = Math.min(member.t1, Math.max(member.t0, tSec * 1000))
            const world = SE3.compose(parentWt, flowStateAt(member, tMs))
            return Object.freeze({ position: Object.freeze(world.position), rotation: world.rotation })
        },
    })
}

const FLOW_KNOT_FALLBACK = 24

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

export function bakeFlowSamples(flow, loMs, hiMs, basisOf = null) {
    const steps = Math.max(2, Math.min(256, flow.segments ?? FLOW_KNOT_FALLBACK))
    const samples = []
    for (let i = 0; i <= steps; i++) {
        const tMs = loMs + ((hiMs - loMs) * i) / steps
        const state = flowStateAt(flow, tMs)
        const place = basisOf === null ? state : SE3.compose(basisOf(tMs), state)
        samples.push(Object.freeze({
            tMs,
            position: Object.freeze(basisOf === null ? [...place.position] : place.position),
            rotation: place.rotation,
        }))
    }
    return Object.freeze(samples)
}

function spanWorldPose(span, tMs) {
    const localMs = Math.min(span.to, Math.max(span.from, tMs - span.shift))
    if (span.samples) {
        const at = localPoseFromSamples(span.samples, localMs)
        return { position: at.position, rotation: at.rotation }
    }
    const world = SE3.compose(span.parentWt, flowStateAt(span.flow, localMs))
    return { position: world.position, rotation: world.rotation }
}

function sampleSpans(spans, tSec) {
    const tMs = tSec * 1000
    let pick = spans[0]
    for (let i = 0; i < spans.length; i++) {
        if (spans[i].t0 > tMs) break
        pick = spans[i]
    }
    const at = spanWorldPose(pick, tMs)
    return Object.freeze({
        position: cloneVec3(at.position),
        rotation: isQuat(at.rotation) ? cloneQuat(at.rotation) : null,
    })
}

function spanKnots(span, shiftMs) {
    if (span.samples) {
        return span.samples.map((sample) => (sample.tMs + shiftMs) / 1000)
    }
    const steps = span.flow.kind === 'linear' ? 1 : Math.max(2, span.flow.segments ?? FLOW_KNOT_FALLBACK)
    const out = []
    for (let s = 0; s <= steps; s++) out.push((span.t0 + ((span.t1 - span.t0) * s) / steps) / 1000)
    return out
}

export function flowHistoryEpoch(entries, { shiftMs = 0 } = {}) {
    if (!Array.isArray(entries) || entries.length === 0) return null
    const spans = []
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (!entry || !Number.isFinite(entry.t0) || !Number.isFinite(entry.t1)) continue
        if (!(entry.t1 > entry.t0)) continue
        const parentWt = entry.parentWt ?? SE3.identity()
        let samples = entry.samples ?? null
        if (!samples && entry.flow) {
            if (entry.flow.kind === 'curve' && entry.flow.pureSampler !== true) {
                samples = bakeFlowSamples(entry.flow, entry.t0, entry.t1, () => parentWt)
            }
        }
        if (!samples && !entry.flow) continue
        spans.push({
            flow: entry.flow ?? null,
            samples,
            parentWt,
            from: entry.t0,
            to: entry.t1,
            shift: shiftMs,
            t0: entry.t0 + shiftMs,
            t1: entry.t1 + shiftMs,
        })
    }
    if (spans.length === 0) return null
    spans.sort((a, b) => a.t0 - b.t0)

    const runs = []
    let current = [spans[0]]
    for (let i = 1; i < spans.length; i++) {
        const prev = current[current.length - 1]
        const next = spans[i]
        const before = spanWorldPose(prev, prev.t1)
        const after = spanWorldPose(next, next.t0)
        if (distance3(before.position, after.position) > MOVE_EPS) {
            runs.push(current)
            current = [next]
        } else {
            current.push(next)
        }
    }
    runs.push(current)

    const knots = []
    const pushKnot = (sec) => {
        if (!Number.isFinite(sec)) return
        if (knots.length > 0 && sec <= knots[knots.length - 1]) return
        knots.push(sec)
    }

    const built = runs.map((runSpans) => {
        const runKnots = []
        const pushRunKnot = (sec) => {
            if (!Number.isFinite(sec)) return
            if (runKnots.length > 0 && sec <= runKnots[runKnots.length - 1]) return
            runKnots.push(sec)
        }
        for (let i = 0; i < runSpans.length; i++) {
            for (const sec of spanKnots(runSpans[i], shiftMs)) pushRunKnot(sec)
        }
        for (const sec of runKnots) pushKnot(sec)
        return Object.freeze({
            t0: runSpans[0].t0 / 1000,
            t1: runSpans[runSpans.length - 1].t1 / 1000,
            knots: Object.freeze(runKnots),
            sample: (tSec) => sampleSpans(runSpans, tSec),
        })
    })

    return Object.freeze({
        timed: true,
        t0: spans[0].t0 / 1000,
        t1: spans[spans.length - 1].t1 / 1000,
        knots: Object.freeze(knots),
        runs: Object.freeze(built),
        sample: (tSec) => sampleSpans(spans, tSec),
    })
}
