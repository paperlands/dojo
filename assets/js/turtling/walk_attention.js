import { distSq3, sameVec3 } from './vec3.js'

function sameInkPoint(a, b) {
    return sameVec3(a, b) || (
        Math.fround(a[0]) === Math.fround(b[0]) &&
        Math.fround(a[1]) === Math.fround(b[1]) &&
        Math.fround(a[2]) === Math.fround(b[2])
    )
}
function vacatedLeg(measure, removed, changed, pose) {
    if (!removed.length) return null
    const pair = measure?.meeting
    if (pair?.prior && pair.answer.length === 2) {
        const [from, to] = pair.answer
        return vacatedLeg({ kind: 'distance', from, to, prior: pair.prior }, removed)
    }
    const departure = measure?.kind === 'pace' ? measure.points.at(-1) : measure?.kind === 'wait' ? measure.center : null
    const timed = departure && pose?.moved && changed.segments?.length === 1
    if (!timed && (measure?.kind !== 'distance' || measure.glide || !measure.prior)) return null
    const { from, to } = timed ? changed.segments[0] : measure
    const prior = timed ? pose.before.position : measure.prior
    if (timed && (!sameInkPoint(from, departure) || !sameInkPoint(to, pose.after.position))) return null
    if (distSq3(from, to) >= distSq3(from, prior)) return null
    const segment = removed.find(s =>
        (sameInkPoint(s.from, to) && sameInkPoint(s.to, prior)) ||
        (sameInkPoint(s.to, to) && sameInkPoint(s.from, prior))) ?? null
    return segment && Object.freeze({ segment, to, prior })
}
export function movementHeads(heads, turns) {
    if (!heads?.length || !turns?.length) return { freeHeads: heads ?? [], arrivals: [] }
    const freeHeads = [], arrivals = []
    for (const head of heads) {
        const atTurn = turns.some(turn => sameVec3(turn.position, head.position, 1e-8))
        if (atTurn) arrivals.push(head)
        else freeHeads.push(head)
    }
    return { freeHeads, arrivals }
}

const empty = Object.freeze([])
function snapshot(items) {
    if (!items?.length) return empty
    return Object.isFrozen(items) ? items : Object.freeze([...items])
}
const onSegment = (point, seg) => {
    const dx = seg.to[0] - seg.from[0], dy = seg.to[1] - seg.from[1], dz = seg.to[2] - seg.from[2]
    const len2 = dx * dx + dy * dy + dz * dz
    if (!(len2 > 1e-12)) return false
    const px = point[0] - seg.from[0], py = point[1] - seg.from[1], pz = point[2] - seg.from[2]
    const t = (px * dx + py * dy + pz * dz) / len2
    if (t < -1e-4 || t > 1 + 1e-4) return false
    const cx = seg.from[0] + dx * t - point[0], cy = seg.from[1] + dy * t - point[1], cz = seg.from[2] + dz * t - point[2]
    return cx * cx + cy * cy + cz * cz <= 1e-6
}
const styled = (added, source) => {
    if (!added?.length || !source?.length) return added
    let copied = false
    const out = added.map(piece => {
        const owner = source.find(seg => onSegment(piece.from, seg) && onSegment(piece.to, seg) &&
            Object.keys(seg).some(key => key !== 'from' && key !== 'to'))
        if (!owner) return piece
        copied = true
        const style = {}
        for (const key of Object.keys(owner)) if (key !== 'from' && key !== 'to') style[key] = owner[key]
        return Object.freeze({ ...piece, ...style })
    })
    return copied ? Object.freeze(out) : added
}

export function previewAttention({ cue, diff, measure, pivotPose, stale, partial, scrubbing }) {
    const delta = !stale && !partial && diff?.status === 'ready' ? diff : null
    const coverage = delta?.ink ?? null
    const segmentsOverflow = cue?.segmentsOverflow === true
    const walk = {
        segments: segmentsOverflow ? empty : snapshot(cue?.segments),
        turns: snapshot(cue?.turns),
        glides: snapshot(cue?.glides),
        heads: snapshot(cue?.heads),
    }
    const anchors = pivotPose?.position
        ? Object.freeze([Object.freeze({ position: pivotPose.position, kind: 'from-here' })])
        : snapshot(cue?.anchors)
    const held = delta && measure
    const ink = coverage?.status === 'ready' ? coverage : null
    const form = scrubbing && !stale && !held && (ink ? ink.changed : walk.segments.length > 0)
    const changed = delta?.previewTails ?? walk
    const removed = ink?.removed ?? empty
    const actions = form ? { segments: ink ? styled(ink.added, walk.segments) : walk.segments }
        : held ? { segments: changed.segments, glides: changed.glides }
        : { ...changed, anchors }
    const answer = held?.meeting?.answer
    if (answer?.length === 2 && actions.segments?.length === 1) {
        const [leg] = actions.segments
        if (sameInkPoint(leg.from, answer[0]) && sameInkPoint(leg.to, answer[1])) actions.segments = empty
    }
    return {
        walk, anchors, segmentsOverflow, coverage, pose: delta?.pose ?? null,
        actions, removed, measure: held, retreat: vacatedLeg(held, removed, changed, delta?.pose),
        continuous: !!(held || form),
        canLand: !!(held || (form && ink)),
    }
}

export function changeAttention(coverage, poses, passage) {
    const ink = coverage?.status === 'ready' ? coverage : null
    const added = ink?.added ?? []
    const removed = passage ? [] : ink?.removed ?? []
    const glides = [], turns = [], heads = [], arrivals = []
    const measure = passage?.measure
    if (measure?.head) heads.push(measure.head)
    for (const pose of passage ? [] : poses) {
        if (pose.status !== 'ready' || !pose.changed) continue
        if (pose.moved && !added.length && !removed.length) {
            glides.push({ from: pose.before.position, to: pose.after.position })
        }
        if (pose.turned) {
            turns.push(poseToTurn(pose))
            if (pose.moved) arrivals.push(pose.after)
        } else heads.push(pose.after)
    }
    return { added, removed, glides, turns, heads, arrivals, measure }
}

function poseToTurn(pose) {
    const start = pose.rollOnly ? pose.before.up : pose.before.forward
    const end = pose.rollOnly ? pose.after.up : pose.after.forward
    const dot = Math.max(-1, Math.min(1, start[0] * end[0] + start[1] * end[1] + start[2] * end[2]))
    const angleRad = Math.acos(dot)
    const tx = end[0] - dot * start[0], ty = end[1] - dot * start[1], tz = end[2] - dot * start[2]
    const tLen = Math.hypot(tx, ty, tz)
    let tangent
    if (tLen > 1e-6) {
        tangent = [tx / tLen, ty / tLen, tz / tLen]
    } else {
        const ref = pose.rollOnly ? pose.before.forward : pose.before.up
        const cx = ref[1] * start[2] - ref[2] * start[1]
        const cy = ref[2] * start[0] - ref[0] * start[2]
        const cz = ref[0] * start[1] - ref[1] * start[0]
        const cLen = Math.hypot(cx, cy, cz)
        tangent = cLen > 1e-6 ? [cx / cLen, cy / cLen, cz / cLen] : [0, 1, 0]
    }
    return Object.freeze({
        position: pose.after.position,
        start,
        tangent,
        end,
        forward: pose.after.forward,
        up: pose.after.up,
        angleRad,
        rollOnly: Boolean(pose.rollOnly),
    })
}
