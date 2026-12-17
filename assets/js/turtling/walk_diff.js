import { allDone, frameWorldTransform } from './frame_tree.js'
import { subtreeHealthy } from './frame.js'

const MAX_SEGMENTS = 2048
const LENGTH_EPS = 1e-6
const DIFF_EPS = 1e-4
const LINE_GRID = 1e4
const POSE_EPS = 1e-4
const FORWARD_EPS = 1e-6

const unavailable = reason => Object.freeze({ status: 'unavailable', reason })
const finite3 = p => Array.isArray(p) && p.length >= 3 &&
    Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
const snap = v => Math.round(v * LINE_GRID) || 0

function rotateByQuat(q, vx, vy, vz) {
    const tx = 2 * (q.y * vz - q.z * vy)
    const ty = 2 * (q.z * vx - q.x * vz)
    const tz = 2 * (q.x * vy - q.y * vx)
    return Object.freeze([
        vx + q.w * tx + (q.y * tz - q.z * ty),
        vy + q.w * ty + (q.z * tx - q.x * tz),
        vz + q.w * tz + (q.x * ty - q.y * tx),
    ])
}

function unitQuat(r) {
    if (!r || typeof r !== 'object') return null
    const { x, y, z, w } = r
    if (![x, y, z, w].every(Number.isFinite)) return null
    const len = Math.hypot(x, y, z, w)
    if (!(len > LENGTH_EPS)) return null
    return Object.freeze({ x: x / len, y: y / len, z: z / len, w: w / len })
}

function normalizePose(pose) {
    if (!pose || !finite3(pose.position)) return null
    const rotation = unitQuat(pose.rotation)
    if (!rotation) return null
    const position = Object.freeze([pose.position[0], pose.position[1], pose.position[2]])
    return {
        position,
        rotation,
        triad: Object.freeze({
            position,
            forward: rotateByQuat(rotation, 1, 0, 0),
            up: rotateByQuat(rotation, 0, 0, 1),
        }),
    }
}

function canonicalLine(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (!(len > LENGTH_EPS)) return null
    let ux = dx / len, uy = dy / len, uz = dz / len
    if (Math.abs(ux) > LENGTH_EPS ? ux < 0 : Math.abs(uy) > LENGTH_EPS ? uy < 0 : uz < 0) {
        ux = -ux; uy = -uy; uz = -uz
    }
    const ta = a[0] * ux + a[1] * uy + a[2] * uz
    const tb = b[0] * ux + b[1] * uy + b[2] * uz
    const fx = a[0] - ta * ux, fy = a[1] - ta * uy, fz = a[2] - ta * uz
    const key = `${snap(ux)},${snap(uy)},${snap(uz)}|${snap(fx)},${snap(fy)},${snap(fz)}`
    return { key, u: [ux, uy, uz], foot: [fx, fy, fz], lo: Math.min(ta, tb), hi: Math.max(ta, tb) }
}

function sweepLine({ u, foot, events }) {
    events.sort((a, b) => a[0] - b[0])
    const counts = [0, 0]
    const point = t => Object.freeze([foot[0] + u[0] * t, foot[1] + u[1] * t, foot[2] + u[2] * t])
    const added = [], removed = []
    let prev = null
    let i = 0
    while (i < events.length) {
        const t = events[i][0]
        if (prev !== null && t - prev > LENGTH_EPS) {
            const hasBefore = counts[0] > 0, hasAfter = counts[1] > 0
            if (hasBefore !== hasAfter) {
                const target = hasAfter ? added : removed
                const last = target.at(-1)
                if (last && Math.abs(last[1] - prev) <= DIFF_EPS) last[1] = t
                else target.push([prev, t])
            }
        }
        while (i < events.length && events[i][0] - t <= LENGTH_EPS) {
            counts[events[i][1]] += events[i][2]
            i++
        }
        prev = t
    }
    const materialize = spans => spans
        .filter(([a, b]) => b - a > DIFF_EPS)
        .map(([a, b]) => Object.freeze({ from: point(a), to: point(b) }))
    return { added: materialize(added), removed: materialize(removed) }
}

export function diffWalkCoverage(before, after, { maxSegments = MAX_SEGMENTS } = {}) {
    if (!Array.isArray(before) || !Array.isArray(after)) return unavailable('invalid-input')
    if (!Number.isSafeInteger(maxSegments) || maxSegments < 0 ||
        before.length + after.length > Math.min(maxSegments, MAX_SEGMENTS)) {
        return unavailable('segment-limit')
    }
    const lines = new Map()
    for (const [side, list] of [[0, before], [1, after]]) {
        for (const seg of list) {
            if (!seg || !finite3(seg.from) || !finite3(seg.to)) return unavailable('invalid-segment')
            const info = canonicalLine(seg.from, seg.to)
            if (!info) continue
            let group = lines.get(info.key)
            if (!group) {
                group = { u: info.u, foot: info.foot, events: [] }
                lines.set(info.key, group)
            }
            group.events.push([info.lo, side, 1], [info.hi, side, -1])
        }
    }
    const added = [], removed = []
    for (const group of lines.values()) {
        const diff = sweepLine(group)
        added.push(...diff.added)
        removed.push(...diff.removed)
    }
    return Object.freeze({
        status: 'ready',
        changed: added.length > 0 || removed.length > 0,
        added: Object.freeze(added),
        removed: Object.freeze(removed),
    })
}


const samePoint = (a, b) => a === b || (a && b && a.every((x, i) => x === b[i]))
const sameLeg = (a, b) => samePoint(a.from, b.from) && samePoint(a.to, b.to)
const sameHead = (a, b) => samePoint(a.position, b.position) && samePoint(a.forward, b.forward) && samePoint(a.up, b.up)
const sameTurn = (a, b) => a.angleRad === b.angleRad && a.rollOnly === b.rollOnly && samePoint(a.axis, b.axis) &&
    sameHead(a, b) && samePoint(a.start, b.start) && samePoint(a.tangent, b.tangent) && samePoint(a.end, b.end)

function changedTail(before, after, same) {
    let i = 0
    while (i < before.length && i < after.length && same(before[i], after[i])) i++
    return Object.freeze(after.slice(i))
}

export function previewTails(before, after) {
    return Object.freeze({
        segments: after.segmentsOverflow ? Object.freeze([]) :
            changedTail(before.segmentsOverflow ? [] : before.segments, after.segments, sameLeg),
        glides: changedTail(before.glides, after.glides, sameLeg),
        turns: changedTail(before.turns, after.turns, sameTurn),
        heads: changedTail(before.heads, after.heads, sameHead),
    })
}
export function diffWalk(before, after) {
    const ink = before.segmentsOverflow || after.segmentsOverflow || !before.segments || !after.segments
        ? unavailable('segments-overflow')
        : diffWalkCoverage(before.segments, after.segments)
    return { ink, pose: diffTerminalPose(before.terminalPose, after.terminalPose) }
}
export function readTerminalPose(scheduler, path, owner) {
    if (!scheduler?.root || !Array.isArray(path) || !path.length) return null
    if (!Number.isSafeInteger(owner?.frameId) || !Number.isSafeInteger(owner?.runIncarnation)) return null
    let frame = scheduler.root
    for (const name of path) {
        frame = frame?.children?.get(name) ?? null
        if (!frame) return null
    }
    if (frame.id !== owner.frameId || frame.runIncarnation !== owner.runIncarnation) return null
    if (!allDone(frame) || !subtreeHealthy(frame)) return null
    const world = frameWorldTransform(frame)
    const normalized = normalizePose(world)
    if (!normalized) return null
    return Object.freeze({ position: normalized.position, rotation: normalized.rotation })
}

export function diffTerminalPose(beforePose, afterPose) {
    const before = normalizePose(beforePose)
    const after = normalizePose(afterPose)
    if (!before || !after) return unavailable('invalid-pose')
    const dx = after.position[0] - before.position[0]
    const dy = after.position[1] - before.position[1]
    const dz = after.position[2] - before.position[2]
    const displacement = Math.hypot(dx, dy, dz)
    const dot = Math.min(1, Math.abs(
        before.rotation.x * after.rotation.x +
        before.rotation.y * after.rotation.y +
        before.rotation.z * after.rotation.z +
        before.rotation.w * after.rotation.w
    ))
    const angleRad = 2 * Math.acos(dot)
    const moved = displacement > POSE_EPS
    const turned = angleRad > POSE_EPS
    const fwdDot = before.triad.forward[0] * after.triad.forward[0] +
        before.triad.forward[1] * after.triad.forward[1] +
        before.triad.forward[2] * after.triad.forward[2]
    const rollOnly = turned && (1 - fwdDot) <= FORWARD_EPS
    return Object.freeze({
        status: 'ready',
        changed: moved || turned,
        moved,
        turned,
        rollOnly,
        displacement,
        angleRad,
        before: before.triad,
        after: after.triad,
    })
}
