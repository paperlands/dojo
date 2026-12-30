import { flowKnots, flowPoseAt, fullSweep, sweepGrid } from './flow.js'
import { historyLocalPoseAt, localPoseFromSamples, movingBases, placementDomain } from './frame_tree.js'
import { cloneQuat } from './se3.js'
import { cloneVec3 } from './vec3.js'
import { unavailable } from './trace_passage.js'
import { prefixLength } from './timeline.js'

export const HISTORY_LIMIT = 512


export function rememberPlacement(frame, t, before) {
    const prior = frame._poseCuts
    const last = prior?.cuts.at(-1)?.tMs
    const through = Math.max(last ?? 0, frame._flowHistory?.at(-1)?.t1 ?? 0)
    if (t < through) {
        frame._poseCuts = { floor: Math.max(prior?.floor ?? 0, through), cuts: [] }
        return
    }
    if (t === last || t <= (prior?.floor ?? 0) || !(t > frame.logicalBirth)) return
    const history = frame._poseCuts ??= { floor: 0, cuts: [] }
    const { cuts } = history
    cuts.push(Object.freeze({ tMs: t, position: before.position, rotation: before.rotation }))
    if (cuts.length > HISTORY_LIMIT) history.floor = cuts.shift().tMs
}

export function localSample(tMs, pose, copyRotation = true) {
    const rotation = copyRotation ? Object.freeze(cloneQuat(pose.rotation)) : pose.rotation
    return Object.freeze({ tMs, position: cloneVec3(pose.position), rotation })
}

function addKnots(times, flow, from, to) {
    const grid = flow.kind === 'screw' ? sweepGrid([fullSweep(flow)], flow.segments) : flow
    if (grid.undersampled) return false
    for (const t of flowKnots(flow, from, to, grid.segments)) times.add(t)
    return true
}

export function clockKnots(flow, spans, t1 = flow.t1, t0 = flow.t0, parameters = null) {
    const times = new Set()
    const rates = new Map()
    const seen = new Set()
    const admit = (part, from, to) => {
        if (seen.has(part)) return true
        seen.add(part)
        if (part.kind === 'screw') {
            const rate = Math.hypot(...part.omegaRad) / (part.t1 - part.t0)
            rates.set(from, (rates.get(from) ?? 0) + rate)
            rates.set(to, (rates.get(to) ?? 0) - rate)
        }
        return addKnots(times, part, from, to)
    }
    for (const span of spans) {
        const { head } = span
        if (head._flowHistoryTruncated && head._flowHistory[0].t0 > t0) return unavailable
        const from = Math.max(t0, span.t0), to = Math.min(t1, span.t1)
        if (span.flow) {
            if (!admit(span.flow, from, to)) return unavailable
        } else {
            times.add(from)
            times.add(to)
            for (const { tMs } of span.samples) if (from < tMs && tMs < to) times.add(tMs)
        }
    }
    if (flow && !admit(flow, t0, t1)) return unavailable
    if (parameters) {
        const step = (flow.t1 - flow.t0) / (flow.u1 - flow.u0)
        for (const u of parameters) {
            const t = flow.t0 + (u - flow.u0) * step
            if (t > t0 && t < t1) times.add(t)
        }
    }
    const knots = [...times].sort((a, b) => a - b)
    if (seen.size > 1 && rates.size) {
        let rate = 0, last = t0
        for (const t of knots) {
            if (rate * (t - last) >= Math.PI) return unavailable
            rate += rates.get(t) ?? 0
            last = t
        }
    }
    return knots
}

export function* placementIntervals(target, from, to, { also = [], idle = false, boundaries } = {}) {
    const { heads, birth, floor } = placementDomain(target, also)
    from = Math.max(from, birth)
    if (!(to > from)) return
    let changed = floor > from
    let terminal = changed && floor === to

    const times = new Set([from, to]), starts = new Map()
    if (changed && floor < to) times.add(floor)
    const schedule = (head, span) => {
        if (span.t1 <= from || span.t0 >= to) return
        const start = Math.max(from, span.t0)
        times.add(start)
        times.add(Math.min(to, span.t1))
        if (!starts.has(start)) starts.set(start, new Map())
        starts.get(start).set(head, span)
    }
    for (const span of movingBases(heads, Math.max(from, floor), to)) schedule(span.head, span)
    const chain = new Set([target, ...heads])
    for (const frame of chain) {
        const cuts = frame._poseCuts?.cuts
        if (!cuts?.length) continue
        const end = cuts.at(-1).tMs <= to ? cuts.length : prefixLength(cuts, cut => cut.tMs <= to)
        for (let i = end - 1; i >= 0; i--) {
            const { tMs } = cuts[i]
            if (tMs <= from || tMs < floor) break
            if (idle || heads.has(frame)) changed = true
            if (tMs === to) terminal = true
            times.add(tMs)
        }
    }
    for (const t of boundaries ?? []) if (from <= t && t <= to) {
        changed = true
        times.add(t)
    }
    if (!starts.size && !changed) return
    if (idle) {
        for (const entry of target._flowHistory ?? []) schedule(target, entry)
        if (target.inFlight) schedule(target, target.inFlight)
    }

    const knots = [...times].sort((a, b) => a - b)
    const active = new Map()
    for (let i = 1; i < knots.length; i++) {
        const t0 = knots[i - 1], t1 = knots[i]
        for (const [head, span] of active) if (span.t1 <= t0) active.delete(head)
        for (const [head, span] of starts.get(t0) ?? []) active.set(head, span)
        if (idle && active.has(target)) continue
        if (t0 < floor) {
            yield { t0, t1, missing: true }
            continue
        }
        if (idle && !active.size) {
            yield { t0, t1, resting: true }
            continue
        }
        const poses = new Map()
        for (const f of chain) {
            if (active.has(f) || (f === target && !idle && !heads.has(f))) continue
            poses.set(f, historyLocalPoseAt(f, t0))
        }
        yield { t0, t1, poses, spans: [...active.values()] }
    }
    if (idle && terminal && floor <= to) yield { t0: to, t1: to, resting: true }
}

export function placementAt(poses, spans, t) {
    for (const { head, flow, samples } of spans) {
        poses.set(head, flow ? flowPoseAt(flow, t) : localPoseFromSamples(samples, t))
    }
    return head => poses.get(head)
}
