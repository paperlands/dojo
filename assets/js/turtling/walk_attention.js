import { sameVec3 } from './vec3.js'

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
    const actions = form ? { segments: walk.segments }
        : held ? { segments: changed.segments, glides: changed.glides }
        : { ...changed, anchors }
    return {
        walk, anchors, segmentsOverflow, coverage, pose: delta?.pose ?? null,
        actions, removed: ink?.removed ?? empty, measure: held,
        continuous: !!(held || form),
        canLand: !!(held || (form && ink)),
    }
}

export function changeAttention(coverage, pose, passage) {
    const ink = coverage?.status === 'ready' ? coverage : null
    const added = ink?.added ?? []
    if (passage) return { added, removed: [], measure: passage.measure, head: passage.measure?.head }

    const removed = ink?.removed ?? []
    if (pose?.status !== 'ready' || !pose.changed) return { added, removed }
    const glide = pose.moved && !added.length && !removed.length
        ? { from: pose.before.position, to: pose.after.position } : null
    if (pose.turned) return { added, removed, glide, turn: poseToTurn(pose) }
    return { added, removed, glide, head: pose.after }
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
