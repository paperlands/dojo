import {
    exhaleEnvelope,
    kindleEnvelope,
    makeAnchorLayer,
    makeHeadLayer,
    makeStrokeLayer,
    makeTurnLayer,
    readCuePalette,
} from './cue_primitives.js'
import { isVec3, normalize3, rotateVec3ByQuat as rotateByQuat, sameVec3 as samePoint } from './vec3.js'
import { createSolve } from './cue_surface.js'

const DEFAULT_RIBBON_STEPS = 32
const DEFAULT_WAKE_STEPS = 12
const DEFAULT_WAKE_MS = 450
const DEFAULT_HORIZON_MS = 60_000
const DEFAULT_STROBE_COUNT = 4
const DEFAULT_TIP_AXIS = Object.freeze([0, 1, 0])
const DEFAULT_TIP_RADIUS = 24
const DEFAULT_PICK_RADIUS_PX = 18
const ZERO_VEC = Object.freeze([0, 0, 0])
const CONTINUATIONS_GROUP = '__continuations__'

export function projectGhostPose(reading, meta = null, opts = null) {
    if (!reading || typeof reading !== 'object') return null
    if (opts?.projectPose) return opts.projectPose(reading, meta)

    const pivot = isVec3(meta?.pivot) ? meta.pivot : ZERO_VEC
    const rot = reading.rotation ?? reading.R ?? null

    if (isVec3(reading.position)) {
        const position = [reading.position[0], reading.position[1], reading.position[2]]
        if (isVec3(reading.forward)) {
            return {
                position,
                forward: normalize3(reading.forward) ?? [1, 0, 0],
                up: normalize3(reading.up) ?? [0, 0, 1],
            }
        }
        if (rot) {
            return {
                position,
                forward: normalize3(rotateByQuat(rot, 1, 0, 0)) ?? [1, 0, 0],
                up: normalize3(rotateByQuat(rot, 0, 0, 1)) ?? [0, 0, 1],
            }
        }
        return { position, forward: null, up: [0, 0, 1] }
    }

    if (Number.isFinite(reading.x)) {
        const position = [
            pivot[0] + reading.x,
            pivot[1] + (Number.isFinite(reading.y) ? reading.y : 0),
            pivot[2] + (Number.isFinite(reading.z) ? reading.z : 0),
        ]
        const dir = Number.isFinite(reading.v) && reading.v < 0 ? [-1, 0, 0] : [1, 0, 0]
        return { position, forward: dir, up: [0, 0, 1] }
    }

    if (rot) {
        const axis = isVec3(opts?.tipAxis) ? opts.tipAxis : DEFAULT_TIP_AXIS
        const radius = Number.isFinite(opts?.tipRadius) && opts.tipRadius > 0 ? opts.tipRadius : DEFAULT_TIP_RADIUS
        const tipDir = normalize3(rotateByQuat(rot, axis[0], axis[1], axis[2]))
        if (!tipDir) return null
        const position = [
            pivot[0] + tipDir[0] * radius,
            pivot[1] + tipDir[1] * radius,
            pivot[2] + tipDir[2] * radius,
        ]
        const up = normalize3(rotateByQuat(rot, 0, 0, 1)) ?? [0, 0, 1]
        return { position, forward: tipDir, up }
    }

    return null
}

function resolveMissingForwards(poses) {
    for (let i = 0; i < poses.length; i++) {
        if (poses[i].forward) continue
        let tangent = null
        if (i + 1 < poses.length && !poses[i + 1].breakBefore) {
            const a = poses[i].position, b = poses[i + 1].position
            tangent = normalize3([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
        }
        if (!tangent && i > 0 && !poses[i].breakBefore) {
            const a = poses[i - 1].position, b = poses[i].position
            tangent = normalize3([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
        }
        poses[i].forward = tangent ?? [1, 0, 0]
    }
}

function pickStrobeIndices(length, count) {
    if (length <= 1 || count <= 0) return []
    const k = Math.min(count, length - 1)
    const out = []
    for (let i = 1; i <= k; i++) {
        const idx = Math.min(length - 1, Math.round((i / k) * (length - 1)))
        if (idx > 0 && out[out.length - 1] !== idx) out.push(idx)
    }
    return out
}

const bucketHasGeometry = (b) =>
    b.segments.length > 0 ||
    b.tetherSegments.length > 0 ||
    b.neighborTetherSegments.length > 0 ||
    b.strobeHeads.length > 0 ||
    b.liveHeads.length > 0 ||
    b.anchors.length > 0 ||
    b.turns.length > 0

// Only the bead reads the hover clock, so it has its own entry point for a hover-only rebuild.
function buildBeadGeometry({ ghosts, hoverMs = null, held = false, poseOpts = null, anchors = null } = {}) {
    const beadHeads = [], beadAnchors = []
    if (!held || !Number.isFinite(hoverMs)) return Object.freeze({ beadHeads: Object.freeze(beadHeads), beadAnchors: Object.freeze(beadAnchors) })
    const hits = ghosts.sample(hoverMs)
    for (let i = 0; i < hits.length; i++) {
        const hit = hits[i]
        if (hit.voice != null && hit.voice !== 'past' && hit.pick !== 'scrub') continue
        const pose = projectGhostPose(hit.reading, hit, poseOpts)
        if (!pose) continue
        if (!pose.forward) {
            const ahead = ghosts.sampleSpan(hoverMs, Math.min(hit.t1Ms, hoverMs + 16), { steps: 1, id: hit.id })
            const next = ahead[0]?.samples?.[ahead[0].samples.length - 1]
            const nextPose = next ? projectGhostPose(next.reading, hit, poseOpts) : null
            if (nextPose && !samePoint(pose.position, nextPose.position)) {
                pose.forward = normalize3([
                    nextPose.position[0] - pose.position[0],
                    nextPose.position[1] - pose.position[1],
                    nextPose.position[2] - pose.position[2],
                ])
            }
            pose.forward ??= [1, 0, 0]
        }
        if (hit.origin !== 'point') beadHeads.push(pose)
        const beadAnchor = { position: pose.position, kind: 'bead' }
        beadAnchors.push(beadAnchor)
        anchors?.push(beadAnchor)
    }
    return Object.freeze({ beadHeads: Object.freeze(beadHeads), beadAnchors: Object.freeze(beadAnchors) })
}

export function buildGhostGeometry({
    ghosts,
    nowMs,
    held = false,
    hoverMs = null,
    ribbonSteps = DEFAULT_RIBBON_STEPS,
    wakeSteps = DEFAULT_WAKE_STEPS,
    wakeMs = DEFAULT_WAKE_MS,
    horizonMs = DEFAULT_HORIZON_MS,
    strobeCount = DEFAULT_STROBE_COUNT,
    tipAxis = DEFAULT_TIP_AXIS,
    tipRadius = DEFAULT_TIP_RADIUS,
    projectPose = null,
    readSubject = null,
    heldFrameId = null,
    dockedFrameId = null,
    continuations = null,
} = {}) {
    const warm = Array.isArray(continuations) ? continuations : []
    const empty = Object.freeze({
        segments: Object.freeze([]),
        tetherSegments: Object.freeze([]),
        neighborTetherSegments: Object.freeze([]),
        strobeHeads: Object.freeze([]),
        liveHeads: Object.freeze([]),
        beadHeads: Object.freeze([]),
        beadAnchors: Object.freeze([]),
        anchors: Object.freeze([]),
        turns: Object.freeze([]),
        tracks: Object.freeze([]),
        continuations: Object.freeze(warm),
        groups: Object.freeze([]),
    })
    if (!Number.isFinite(nowMs)) return empty
    if (!ghosts || ghosts.size === 0) return empty
    const poseOpts = { tipAxis, tipRadius, projectPose }
    const segments = []
    const tetherSegments = []
    const neighborTetherSegments = []
    const strobeHeads = []
    const liveHeads = []
    const beadHeads = []
    const beadAnchors = []
    const anchors = []
    const turns = []
    const tracks = []
    const groupMap = new Map()

    const bucketFor = (groupKey, voice, tint) => {
        let group = groupMap.get(groupKey)
        if (!group) {
            group = new Map()
            groupMap.set(groupKey, group)
        }
        const bucketKey = `${voice}|${tint ?? ''}`
        let bucket = group.get(bucketKey)
        if (!bucket) {
            bucket = {
                voice,
                tint: tint ?? null,
                segments: [],
                tetherSegments: [],
                neighborTetherSegments: [],
                strobeHeads: [],
                liveHeads: [],
                anchors: [],
                turns: [],
            }
            group.set(bucketKey, bucket)
        }
        return bucket
    }

    const loMs = held ? nowMs : Math.max(0, nowMs - wakeMs)
    const hiMs = held ? nowMs + horizonMs : nowMs
    const steps = held ? ribbonSteps : wakeSteps
    const spans = ghosts.sampleSpan(loMs, hiMs, { steps, stillSteps: ribbonSteps })
    const nowById = new Map()
    const live = ghosts.sample(nowMs)
    for (let i = 0; i < live.length; i++) nowById.set(live[i].id, live[i])
    const racerForward = (trackSamples, atMs, from) => {
        for (let i = 0; i < trackSamples.length; i++) {
            const sample = trackSamples[i]
            if (sample.tMs <= atMs) continue
            const dir = normalize3([
                sample.position[0] - from[0],
                sample.position[1] - from[1],
                sample.position[2] - from[2],
            ])
            if (dir) return dir
        }
        return null
    }

    for (let s = 0; s < spans.length; s++) {
        const span = spans[s]
        if (span.turn) {
            const voice = span.voice ?? (span.mode === 'hand-hold' ? 'hold' : 'past')
            const tint = span.tint ?? null
            const groupKey = span.group ?? `__voice:${voice}:${tint ?? ''}`
            const bucket = bucketFor(groupKey, voice, tint)
            turns.push(span.turn)
            bucket.turns.push(span.turn)
            continue
        }
        const samples = span.samples
        if (!samples?.length) continue

        const poses = []
        const trackSamples = []
        for (let i = 0; i < samples.length; i++) {
            const pose = projectGhostPose(samples[i].reading, span, poseOpts)
            if (!pose) continue
            pose.breakBefore = samples[i].breakBefore === true
            poses.push(pose)
            trackSamples.push({ tMs: samples[i].tMs, position: pose.position, breakBefore: pose.breakBefore })
        }
        if (!poses.length) continue
        resolveMissingForwards(poses)

        const voice = span.voice ?? (span.mode === 'hand-hold' ? 'hold' : 'past')
        const tint = span.tint ?? null
        const groupKey = span.group ?? `__voice:${voice}:${tint ?? ''}`
        const bucket = bucketFor(groupKey, voice, tint)

        for (let i = 0; i + 1 < poses.length; i++) {
            if (!poses[i + 1].breakBefore && !samePoint(poses[i].position, poses[i + 1].position)) {
                const seg = { from: poses[i].position, to: poses[i + 1].position }
                segments.push(seg)
                bucket.segments.push(seg)
            }
        }

        const isVoiceStill = voice === 'potential' || voice === 'peer'
        const isStill = span.mode === 'hand-hold' || span.mode === 'previous-walk' || isVoiceStill
        const isTrace = span.origin === 'trace'
        const isPoint = span.origin === 'point'
        const subjectId = span.subjectFrameId
        const primarySubject = heldFrameId != null ? subjectId === heldFrameId : span.anchor === 'from-here'
        const whisperable = subjectId != null && !span.subjectRetired && span.mode !== 'previous-walk' && !isVoiceStill && readSubject != null
        const whisper = (from) => {
            if (!whisperable) return
            const livePos = readSubject(subjectId)
            if (!isVec3(livePos) || samePoint(from, livePos)) return
            const seg = { from, to: livePos }
            if (primarySubject) {
                tetherSegments.push(seg)
                bucket.tetherSegments.push(seg)
            } else {
                neighborTetherSegments.push(seg)
                bucket.neighborTetherSegments.push(seg)
            }
        }

        const pushStrobe = (pose) => {
            strobeHeads.push(pose)
            bucket.strobeHeads.push(pose)
        }
        const pushLive = (pose) => {
            liveHeads.push(pose)
            bucket.liveHeads.push(pose)
        }
        const pushAnchor = (anchor) => {
            anchors.push(anchor)
            bucket.anchors.push(anchor)
        }

        if (held || isStill) {
            tracks.push(Object.freeze({
                ghostId: span.id,
                voice,
                group: span.group ?? null,
                pick: span.pick ?? null,
                meta: span.meta ?? null,
                samples: Object.freeze(trackSamples),
            }))
            if (!isTrace && !isPoint) {
                const racing = span.timed === true && span.mode === 'previous-walk' &&
                    nowMs >= span.t0Ms && nowMs <= span.t1Ms
                const racer = racing ? nowById.get(span.id) : null
                const racerPose = racer ? projectGhostPose(racer.reading, span, poseOpts) : null
                const waiting = span.timed === true && span.mode === 'previous-walk' && nowMs < span.t0Ms
                if (racerPose) {
                    racerPose.forward ??= racerForward(trackSamples, nowMs, racerPose.position)
                    racerPose.forward ??= [1, 0, 0]
                    pushLive(racerPose)
                } else if (waiting) {
                    pushLive(poses[0])
                } else if (poses.length > 1) {
                    if (span.mode === 'previous-walk' || isVoiceStill) {
                        pushStrobe(poses[poses.length - 1])
                    } else {
                        const indices = pickStrobeIndices(poses.length, strobeCount)
                        for (let i = 0; i < indices.length; i++) {
                            pushStrobe(poses[indices[i]])
                        }
                    }
                } else {
                    pushLive(poses[0])
                }
            }
            if (isTrace) {
                if (span.anchor) {
                    pushAnchor({ position: poses[0].position, kind: span.anchor })
                }
            } else if (span.anchor === 'from-birth' && !isStill && nowMs > span.t0Ms) {
                const birth = ghosts.sampleSpan(span.t0Ms, span.t0Ms, { steps: 1, id: span.id })
                const birthPose = birth[0]?.samples?.[0]
                    ? projectGhostPose(birth[0].samples[0].reading, span, poseOpts)
                    : null
                pushAnchor({
                    position: birthPose ? birthPose.position : poses[0].position,
                    kind: 'from-birth',
                })
            } else if (span.anchor != null || !isStill) {
                const baseKind = span.anchor ?? 'from-here'
                const isDocked = baseKind === 'from-here' && dockedFrameId != null && span.subjectFrameId === dockedFrameId
                pushAnchor({
                    position: poses[0].position,
                    kind: isDocked ? 'magnet-docked' : baseKind,
                })
                if (!isDocked) whisper(poses[0].position)
            } else {
                whisper(poses[0].position)
            }
        } else if (!isTrace && !isPoint) {
            pushLive(poses[poses.length - 1])
        }
    }

    const bead = buildBeadGeometry({ ghosts, hoverMs, held, poseOpts, anchors })
    beadHeads.push(...bead.beadHeads)
    beadAnchors.push(...bead.beadAnchors)

    const groups = []
    for (const [key, bucketsMap] of groupMap) {
        const buckets = []
        for (const bucket of bucketsMap.values()) {
            if (!bucketHasGeometry(bucket)) continue
            buckets.push(Object.freeze({
                voice: bucket.voice,
                tint: bucket.tint,
                segments: Object.freeze(bucket.segments),
                tetherSegments: Object.freeze(bucket.tetherSegments),
                neighborTetherSegments: Object.freeze(bucket.neighborTetherSegments),
                strobeHeads: Object.freeze(bucket.strobeHeads),
                liveHeads: Object.freeze(bucket.liveHeads),
                anchors: Object.freeze(bucket.anchors),
                turns: Object.freeze(bucket.turns),
            }))
        }
        if (buckets.length) {
            groups.push(Object.freeze({ key, buckets: Object.freeze(buckets) }))
        }
    }

    return Object.freeze({
        segments: Object.freeze(segments),
        tetherSegments: Object.freeze(tetherSegments),
        neighborTetherSegments: Object.freeze(neighborTetherSegments),
        strobeHeads: Object.freeze(strobeHeads),
        liveHeads: Object.freeze(liveHeads),
        beadHeads: Object.freeze(beadHeads),
        beadAnchors: Object.freeze(beadAnchors),
        anchors: Object.freeze(anchors),
        turns: Object.freeze(turns),
        tracks: Object.freeze(tracks),
        continuations: Object.freeze(warm),
        groups: Object.freeze(groups),
    })
}

const matchesSpec = (value, spec) => {
    if (spec == null) return true
    if (spec instanceof Set) return spec.has(value)
    if (Array.isArray(spec)) return spec.includes(value)
    return value === spec
}

const matchesTrackFilter = (track, filter) => {
    if (filter == null) return true
    if (typeof filter === 'function') return Boolean(filter(track))
    if (filter.voice != null && !matchesSpec(track.voice, filter.voice)) return false
    if (filter.pick != null && !matchesSpec(track.pick, filter.pick)) return false
    if (filter.group != null && !matchesSpec(track.group, filter.group)) return false
    return true
}

export function pickRibbonTime(screenPt, projectedTracks, maxDistPx = DEFAULT_PICK_RADIUS_PX, filter = null) {
    if (!Array.isArray(screenPt) || screenPt.length < 2 || !projectedTracks?.length) return null
    const px = screenPt[0], py = screenPt[1]
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null
    let bestDistSq = maxDistPx * maxDistPx
    let best = null

    for (let t = 0; t < projectedTracks.length; t++) {
        const track = projectedTracks[t]
        if (!matchesTrackFilter(track, filter)) continue
        const pts = track.points
        if (!pts?.length) continue
        if (pts.length === 1) {
            const dx = px - pts[0].pt[0], dy = py - pts[0].pt[1]
            const d2 = dx * dx + dy * dy
            if (d2 <= bestDistSq) {
                bestDistSq = d2
                best = {
                    ghostId: track.ghostId,
                    tMs: pts[0].tMs,
                    point: pts[0].pt,
                    distancePx: Math.sqrt(d2),
                    voice: track.voice ?? null,
                    group: track.group ?? null,
                    pick: track.pick ?? null,
                    meta: track.meta ?? null,
                }
            }
            continue
        }
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i], b = pts[i + 1]
            const ax = a.pt[0], ay = a.pt[1]
            const vx = b.pt[0] - ax, vy = b.pt[1] - ay
            const lenSq = vx * vx + vy * vy
            const u = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq)) : 0
            const qx = ax + vx * u, qy = ay + vy * u
            const dx = px - qx, dy = py - qy
            const d2 = dx * dx + dy * dy
            if (d2 <= bestDistSq) {
                bestDistSq = d2
                best = {
                    ghostId: track.ghostId,
                    tMs: a.tMs + (b.tMs - a.tMs) * u,
                    point: [qx, qy],
                    distancePx: Math.sqrt(d2),
                    voice: track.voice ?? null,
                    group: track.group ?? null,
                    pick: track.pick ?? null,
                    meta: track.meta ?? null,
                }
            }
        }
    }

    return best ? Object.freeze({ ...best, point: Object.freeze(best.point) }) : null
}

const PIN_COINCIDENT_PX = 5
const ANCHOR_CLEAR_PX = 7.4
const HEAD_CLEAR_PX = 9

const boxAround = (pt, r) => ({ x0: pt[0] - r, y0: pt[1] - r, x1: pt[0] + r, y1: pt[1] + r })

function pinCrowded(clearance, pt, radius) {
    if (!clearance) return false
    const pin = clearance.nearest(pt, ['pin'])
    if (pin && pin.distance < pin.r + radius) return true
    return clearance.overlaps(boxAround(pt, radius), ['pin-label'])
}

function ghostHeadClear(item, env) {
    const pt = item?.center
    if (!Array.isArray(pt)) return true
    return !pinCrowded(env.clearance, pt, HEAD_CLEAR_PX)
}

function ghostAnchorClear(item, env) {
    const pt = item?.center
    if (!Array.isArray(pt)) return true
    if (item.kind === 'magnet-docked' || item.kind === 'bead') return true
    const clearance = env.clearance
    if (!clearance) return true
    const pin = clearance.nearest(pt, ['pin'])
    if (pin && pin.distance < PIN_COINCIDENT_PX) return false
    return !clearance.overlaps(boxAround(pt, ANCHOR_CLEAR_PX), ['pin-label'])
}

function buildBucketLayers(bucket, envelope) {
    const layers = []
    if (bucket.tetherSegments.length) {
        layers.push(makeStrokeLayer({ segments: bucket.tetherSegments, tone: 'ghost-tether', envelope }))
    }
    if (bucket.neighborTetherSegments.length) {
        layers.push(makeStrokeLayer({ segments: bucket.neighborTetherSegments, tone: 'ghost-tether-soft', envelope }))
    }

    if (bucket.voice === 'potential') {
        if (bucket.segments.length) {
            layers.push(makeStrokeLayer({ segments: bucket.segments, tone: 'continuation', envelope, color: bucket.tint }))
        }
        if (bucket.turns.length) {
            layers.push(makeTurnLayer({ turns: bucket.turns, envelope, tone: 'continuation', color: bucket.tint }))
        }
        if (bucket.strobeHeads.length) {
            layers.push(makeHeadLayer({ heads: bucket.strobeHeads, tone: 'continuation', envelope, pool: false, halo: bucket.tint, scale: 0.88, gapPx: 14, guard: ghostHeadClear }))
        }
        if (bucket.liveHeads.length) {
            layers.push(makeHeadLayer({ heads: bucket.liveHeads, tone: 'continuation', envelope, pool: false, halo: bucket.tint, scale: 0.94 }))
        }
        if (bucket.anchors.length) {
            layers.push(makeAnchorLayer({ anchors: bucket.anchors, tone: 'ghost', envelope, color: bucket.tint, guard: ghostAnchorClear }))
        }
        return layers
    }

    if (bucket.voice === 'peer') {
        if (bucket.segments.length) {
            layers.push(makeStrokeLayer({ segments: bucket.segments, tone: 'peer', envelope, color: bucket.tint }))
        }
        if (bucket.turns.length) {
            layers.push(makeTurnLayer({ turns: bucket.turns, envelope, tone: 'peer', color: bucket.tint }))
        }
        if (bucket.strobeHeads.length) {
            layers.push(makeHeadLayer({ heads: bucket.strobeHeads, tone: 'peer', envelope, pool: false, halo: bucket.tint, scale: 0.84, gapPx: 14, guard: ghostHeadClear }))
        }
        if (bucket.liveHeads.length) {
            layers.push(makeHeadLayer({ heads: bucket.liveHeads, tone: 'peer', envelope, pool: false, halo: bucket.tint, scale: 0.92 }))
        }
        if (bucket.anchors.length) {
            layers.push(makeAnchorLayer({ anchors: bucket.anchors, tone: 'peer', envelope, color: bucket.tint, guard: ghostAnchorClear }))
        }
        return layers
    }

    if (bucket.segments.length) {
        layers.push(makeStrokeLayer({ segments: bucket.segments, tone: 'ghost', envelope }))
    }
    if (bucket.turns.length) {
        layers.push(makeTurnLayer({ turns: bucket.turns, envelope, tone: 'ghost', color: bucket.tint }))
    }
    if (bucket.strobeHeads.length) {
        layers.push(makeHeadLayer({ heads: bucket.strobeHeads, tone: 'ghost', envelope, pool: false, scale: 0.78, gapPx: 14, guard: ghostHeadClear }))
    }
    if (bucket.liveHeads.length) {
        layers.push(makeHeadLayer({ heads: bucket.liveHeads, tone: 'ghost', envelope, pool: false, scale: 0.92 }))
    }
    if (bucket.anchors.length) {
        layers.push(makeAnchorLayer({ anchors: bucket.anchors, tone: 'ghost', envelope, guard: ghostAnchorClear }))
    }
    return layers
}

function buildGroupLayers(group, envelope) {
    const layers = []
    for (let i = 0; i < group.buckets.length; i++) {
        const part = buildBucketLayers(group.buckets[i], envelope)
        for (let j = 0; j < part.length; j++) layers.push(part[j])
    }
    return layers
}

function buildContinuationLayers(continuations, envelope) {
    const layers = []
    for (let i = 0; i < continuations.length; i++) {
        const continuation = continuations[i]
        if (continuation.segments?.length) {
            layers.push(makeStrokeLayer({
                segments: continuation.segments,
                tone: 'continuation',
                envelope,
                color: continuation.color,
            }))
        }
        if (continuation.endHead) {
            layers.push(makeHeadLayer({
                heads: [continuation.endHead],
                tone: 'continuation',
                envelope,
                pool: false,
                halo: continuation.color,
                guard: ghostHeadClear,
            }))
        }
    }
    return layers
}

function buildBeadLayers(geom, envelope) {
    const layers = []
    if (geom.beadAnchors.length) {
        layers.push(makeAnchorLayer({ anchors: geom.beadAnchors, tone: 'ghost', envelope, guard: ghostAnchorClear }))
    }
    if (geom.beadHeads.length) {
        layers.push(makeHeadLayer({ heads: geom.beadHeads, tone: 'ghost', envelope, pool: true, scale: 1 }))
    }
    return layers
}

function projectTracks(tracks, env) {
    const projected = []
    for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i]
        const runs = []
        let pts = []
        const flush = () => {
            if (pts.length) runs.push(pts)
            pts = []
        }
        for (let j = 0; j < track.samples.length; j++) {
            const sample = track.samples[j]
            const pt = env.projectPoint(sample.position)
            if (sample.breakBefore || !pt) flush()
            if (pt) pts.push({ tMs: sample.tMs, pt })
        }
        flush()
        for (let r = 0; r < runs.length; r++) {
            if (runs[r].length >= 2 || track.samples.length === 1) {
                projected.push({
                    ghostId: track.ghostId,
                    voice: track.voice,
                    group: track.group,
                    pick: track.pick,
                    meta: track.meta,
                    points: runs[r],
                })
            }
        }
    }
    return projected
}

export function makeGhostCue({
    ghosts,
    readClock,
    readSubject = null,
    reducedMotion = false,
    ribbonSteps = DEFAULT_RIBBON_STEPS,
    wakeSteps = DEFAULT_WAKE_STEPS,
    wakeMs = DEFAULT_WAKE_MS,
    horizonMs = DEFAULT_HORIZON_MS,
    strobeCount = DEFAULT_STROBE_COUNT,
    tipAxis = DEFAULT_TIP_AXIS,
    tipRadius = DEFAULT_TIP_RADIUS,
    projectPose = null,
    readContinuations = null,
} = {}) {
    if (!ghosts) throw new TypeError('makeGhostCue requires a ghosts ledger')
    if (typeof readClock !== 'function') throw new TypeError('makeGhostCue requires readClock()')

    let hoverMs = null
    let cachedGroupSig = null
    let cachedBeadSig = null
    let cachedGeom = null
    let trackSolve = createSolve()
    const activeGroups = new Map()
    let exhaling = []
    let beadLayers = []
    let beadEnvelope = null
    let lastProjectedTracks = []
    let cachedContinuations = []
    let continuationStamp = null

    function pruneExhaling(now) {
        if (!exhaling.length) return
        let write = 0
        for (let i = 0; i < exhaling.length; i++) {
            if (exhaling[i].envelope.active(now)) exhaling[write++] = exhaling[i]
        }
        exhaling.length = write
    }

    function sync(now) {
        const clock = readClock() ?? {}
        const nowMs = clock.nowMs
        const held = clock.held === true
        const motionRev = clock.motionRevision ?? 0
        const dockedFrameId = clock.dockedFrameId ?? null
        const heldFrameId = clock.heldFrameId ?? null
        const continuationRev = clock.continuationRevision ?? 0
        if (!held && hoverMs !== null) hoverMs = null
        const effectiveHover = held && Number.isFinite(hoverMs) ? hoverMs : null
        const rev = ghosts.revision ?? ghosts.size
        const base = `${rev}|${motionRev}|${continuationRev}|${dockedFrameId ?? 'n'}|${heldFrameId ?? 'n'}|${clock.focusFrameId ?? 'n'}|${held ? 1 : 0}`
        const groupSig = `${base}|${Number.isFinite(nowMs) ? Math.round(nowMs * 100) : 'x'}`
        const beadSig = `${base}|${effectiveHover != null ? Math.round(effectiveHover * 100) : 'n'}`

        pruneExhaling(now)

        if (groupSig !== cachedGroupSig || !cachedGeom) {
            if (base !== continuationStamp) {
                continuationStamp = base
                cachedContinuations = readContinuations && (held || heldFrameId != null)
                    ? readContinuations(clock.focusFrameId ?? null).filter((item) => item.frameId !== dockedFrameId)
                    : []
            }
            const continuations = cachedContinuations
            cachedGroupSig = groupSig
            cachedBeadSig = null
            trackSolve = createSolve()
            const geom = buildGhostGeometry({
                ghosts,
                nowMs,
                held,
                hoverMs: null,
                ribbonSteps,
                wakeSteps,
                wakeMs,
                horizonMs,
                strobeCount,
                tipAxis,
                tipRadius,
                projectPose,
                readSubject,
                heldFrameId,
                dockedFrameId,
                continuations,
            })
            cachedGeom = geom

            const nextSpecs = new Map()
            for (let i = 0; i < cachedGeom.groups.length; i++) {
                const group = cachedGeom.groups[i]
                nextSpecs.set(group.key, (env) => buildGroupLayers(group, env))
            }
            if (cachedGeom.continuations.length > 0) {
                nextSpecs.set(CONTINUATIONS_GROUP, (env) => buildContinuationLayers(cachedGeom.continuations, env))
            }

            for (const [key, entry] of [...activeGroups]) {
                if (nextSpecs.has(key)) continue
                const prevLevel = entry.envelope.intensity(now)
                if (prevLevel > 1e-3 && !reducedMotion) {
                    const exEnv = exhaleEnvelope(now, { from: prevLevel, reducedMotion })
                    exhaling.push({ envelope: exEnv, layers: entry.buildLayers(exEnv) })
                }
                activeGroups.delete(key)
            }

            for (const [key, buildLayers] of nextSpecs) {
                const existing = activeGroups.get(key)
                const env = existing ? existing.envelope : kindleEnvelope(now, { reducedMotion })
                activeGroups.set(key, { envelope: env, buildLayers, layers: buildLayers(env) })
            }

            if (activeGroups.size === 0) lastProjectedTracks = []
        }

        if (beadSig !== cachedBeadSig) {
            cachedBeadSig = beadSig
            const bead = buildBeadGeometry({
                ghosts, hoverMs: effectiveHover, held,
                poseOpts: { tipAxis, tipRadius, projectPose },
            })
            cachedGeom = Object.freeze({ ...cachedGeom, beadHeads: bead.beadHeads, beadAnchors: bead.beadAnchors })
            if (bead.beadHeads.length || bead.beadAnchors.length) {
                beadEnvelope ??= kindleEnvelope(now, { reducedMotion: true })
                beadLayers = buildBeadLayers(cachedGeom, beadEnvelope)
            } else {
                beadLayers = []
                beadEnvelope = null
            }
        }
        return cachedGeom
    }

    return Object.freeze({
        kind: 'ghost-cue',
        persistent: true,
        get hoverMs() { return hoverMs },
        setHoverMs(tMs) {
            const next = Number.isFinite(tMs) ? tMs : null
            if (next === hoverMs) return false
            hoverMs = next
            cachedBeadSig = null
            return true
        },
        pickTime(screenPt, maxDistPx = DEFAULT_PICK_RADIUS_PX, filter = null) {
            return pickRibbonTime(screenPt, lastProjectedTracks, maxDistPx, filter)
        },
        active(now) {
            sync(now)
            if (exhaling.length > 0) return true
            return activeGroups.size > 0
        },
        animating(now) {
            sync(now)
            for (const entry of activeGroups.values()) {
                if (entry.envelope.animating(now)) return true
            }
            for (let i = 0; i < exhaling.length; i++) {
                if (exhaling[i].envelope.animating(now)) return true
            }
            return false
        },
        paint(env) {
            const geom = sync(env.now)
            const palette = env.palette ?? readCuePalette()
            const frameEnv = palette === env.palette ? env : { ...env, palette }

            for (let i = 0; i < exhaling.length; i++) {
                const { envelope, layers } = exhaling[i]
                if (!envelope.active(env.now)) continue
                for (let j = 0; j < layers.length; j++) {
                    if (layers[j].active(env.now)) layers[j].paint(frameEnv)
                }
            }

            for (const { envelope, layers } of activeGroups.values()) {
                if (!envelope.active(env.now)) continue
                for (let i = 0; i < layers.length; i++) {
                    if (layers[i].active(env.now)) layers[i].paint(frameEnv)
                }
            }

            if (beadLayers.length && beadEnvelope?.active(env.now)) {
                for (let i = 0; i < beadLayers.length; i++) {
                    if (beadLayers[i].active(env.now)) beadLayers[i].paint(frameEnv)
                }
            }

            lastProjectedTracks = geom.tracks.length && typeof frameEnv.projectPoint === 'function'
                ? trackSolve(frameEnv, {}, () => projectTracks(geom.tracks, frameEnv))
                : []
        },
    })
}
