import { exhaleEnvelope, kindleEnvelope } from './cue_light.js'
import {
    makeAnchorLayer,
    makeHeadLayer,
    makeStrokeLayer,
    makeTurnLayer,
    readCuePalette,
} from './cue_primitives.js'
import { isVec3, normalize3, rotateVec3ByQuat as rotateByQuat, sameVec3 as samePoint, unitDir3 } from './vec3.js'
import { createSolve } from './cue_surface.js'
import { spanProjector } from './view_snapshot.js'
import { createInkCoverage } from './ink_subtract.js'
import { isStillGhost } from './ghost_ledger.js'
import { prefixLength } from './timeline.js'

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

const lerp3 = (a, b, u) => [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
]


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

function trackDirection(samples, i) {
    const here = samples[i], next = samples[i + 1], prev = samples[i - 1]
    return (next && !next.breakBefore && unitDir3(here.position, next.position)) ||
        (prev && !here.breakBefore && unitDir3(prev.position, here.position)) || [1, 0, 0]
}

function trackPose(ghosts, id, samples, tMs, opts) {
    const lo = prefixLength(samples, sample => sample.tMs <= tMs)
    const i = lo - 1
    if (i < 0 || (samples[i].tMs < tMs && (lo === samples.length || samples[lo].hiddenBefore))) return null
    const [hit] = ghosts.sample(tMs, id)
    if (samples[i].tMs < tMs && samples[lo].breakBefore && !hit?.reading.resting) return null
    const pose = hit && projectGhostPose(hit.reading, hit, opts)
    if (pose) pose.forward ??= trackDirection(samples, i)
    return pose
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
function buildBeadGeometry({ ghosts, tracks, hoverMs, held, poseOpts, anchors }) {
    const beadHeads = [], beadAnchors = []
    if (held && Number.isFinite(hoverMs)) {
        for (const track of tracks) {
            if (track.pick !== 'scrub') continue
            const pose = trackPose(ghosts, track.ghostId, track.samples, hoverMs, poseOpts)
            if (!pose) continue
            if (track.origin !== 'point') beadHeads.push(pose)
            const anchor = { position: pose.position, kind: 'bead' }
            beadAnchors.push(anchor)
            anchors?.push(anchor)
        }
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
    liveInk = null,
} = {}) {
    const warm = Array.isArray(continuations) ? continuations : []
    const emptyGroups = new Set()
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
        presentGroups: emptyGroups,
    })
    if (!Number.isFinite(nowMs)) return empty
    if (!ghosts || ghosts.size === 0) return empty
    const poseOpts = { tipAxis, tipRadius, projectPose }
    const coverage = liveInk ? (typeof liveInk.subtractSegment === 'function' ? liveInk : createInkCoverage(liveInk)) : null
    const presentGroups = new Set()
    const segments = []
    const tetherSegments = []
    const neighborTetherSegments = []
    const strobeHeads = []
    const liveHeads = []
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

    for (let s = 0; s < spans.length; s++) {
        const span = spans[s]
        if (span.turn) {
            const voice = span.voice ?? (span.mode === 'hand-hold' ? 'hold' : 'past')
            const tint = span.tint ?? null
            const groupKey = span.group ?? `__voice:${voice}:${tint ?? ''}`
            presentGroups.add(groupKey)
            const bucket = bucketFor(groupKey, voice, tint)
            turns.push(span.turn)
            bucket.turns.push(span.turn)
            continue
        }
        const samples = span.samples
        if (!samples?.length) continue

        const poses = []
        const trackSamples = []
        let missingPose = false
        for (let i = 0; i < samples.length; i++) {
            const pose = projectGhostPose(samples[i].reading, span, poseOpts)
            if (!pose) {
                missingPose = true
                continue
            }
            pose.breakBefore = missingPose || samples[i].breakBefore === true
            poses.push(pose)
            trackSamples.push({ tMs: samples[i].tMs, position: pose.position, breakBefore: pose.breakBefore, hiddenBefore: missingPose })
            missingPose = false
        }
        if (!poses.length) continue
        for (let i = 0; i < poses.length; i++) poses[i].forward ??= trackDirection(poses, i)

        const voice = span.voice ?? (span.mode === 'hand-hold' ? 'hold' : 'past')
        const tint = span.tint ?? null
        const groupKey = span.group ?? `__voice:${voice}:${tint ?? ''}`
        presentGroups.add(groupKey)
        const bucket = bucketFor(groupKey, voice, tint)

        const clipPrevious = coverage != null && span.mode === 'previous-walk'
        let rawSegmentCount = 0
        let firstRunResolved = false
        let firstStartCovered = false
        let lastEndCovered = false
        let racerTouchCovered = false
        const clippedSamples = clipPrevious ? [] : null
        const pendingDwells = clipPrevious ? [] : null
        let runFresh = true
        let pendingBreak = null

        const appendClipped = (p0, t0, p1, t1) => {
            const prev = clippedSamples.length > 0 ? clippedSamples[clippedSamples.length - 1] : null
            const contiguous = !pendingBreak && prev != null && prev.tMs === t0 && samePoint(prev.position, p0)
            if (!contiguous) {
                clippedSamples.push({ tMs: t0, position: p0, breakBefore: prev != null, hiddenBefore: pendingBreak === 'hidden' })
            }
            pendingBreak = null
            clippedSamples.push({ tMs: t1, position: p1, breakBefore: false })
        }

        const flushStandaloneDwells = () => {
            if (!clipPrevious || !runFresh || pendingDwells.length === 0) return
            if (!firstRunResolved) {
                firstStartCovered = false
                firstRunResolved = true
            }
            lastEndCovered = false
            for (let d = 0; d < pendingDwells.length; d++) {
                const [da, dta, db, dtb] = pendingDwells[d]
                appendClipped(da, dta, db, dtb)
            }
            pendingDwells.length = 0
        }

        for (let i = 0; clipPrevious && i + 1 < poses.length; i++) {
            if (poses[i + 1].breakBefore) {
                flushStandaloneDwells()
                runFresh = true
                if (trackSamples[i + 1].hiddenBefore) pendingBreak = 'hidden'
                else pendingBreak ??= 'lift'
                pendingDwells.length = 0
                continue
            }
            const a = poses[i].position
            const b = poses[i + 1].position
            const ta = trackSamples[i].tMs
            const tb = trackSamples[i + 1].tMs
            if (samePoint(a, b)) {
                if (runFresh) {
                    pendingDwells.push([a, ta, b, tb])
                } else if (lastEndCovered) {
                    if (span.timed === true && nowMs >= Math.min(ta, tb) && nowMs <= Math.max(ta, tb)) {
                        racerTouchCovered = true
                    }
                } else {
                    appendClipped(a, ta, b, tb)
                }
                continue
            }
            rawSegmentCount += 1
            const pieces = coverage.subtractSegment(a, b)
            const startCov = pieces.length === 0 || pieces[0][0] > 0
            const endCov = pieces.length === 0 || pieces[pieces.length - 1][1] < 1
            if (!firstRunResolved) {
                firstStartCovered = startCov
                firstRunResolved = true
            }
            if (runFresh) {
                runFresh = false
                for (let d = 0; d < pendingDwells.length; d++) {
                    const [da, dta, db, dtb] = pendingDwells[d]
                    if (startCov) {
                        if (span.timed === true && nowMs >= Math.min(dta, dtb) && nowMs <= Math.max(dta, dtb)) {
                            racerTouchCovered = true
                        }
                    } else {
                        appendClipped(da, dta, db, dtb)
                    }
                }
                pendingDwells.length = 0
            }
            lastEndCovered = endCov
            if (span.timed === true && nowMs >= Math.min(ta, tb) && nowMs <= Math.max(ta, tb)) {
                const uNow = tb !== ta ? (nowMs - ta) / (tb - ta) : 0
                let uncoveredOnly = false
                for (let p = 0; p < pieces.length; p++) {
                    const [p0, p1] = pieces[p]
                    if ((p0 < uNow || (p0 === 0 && uNow === 0)) && (uNow < p1 || (p1 === 1 && uNow === 1))) {
                        uncoveredOnly = true
                        break
                    }
                }
                if (!uncoveredOnly) racerTouchCovered = true
            }
            for (let p = 0; p < pieces.length; p++) {
                const [u0, u1] = pieces[p]
                const p0 = u0 === 0 ? a : lerp3(a, b, u0)
                const p1 = u1 === 1 ? b : lerp3(a, b, u1)
                const t0 = u0 === 0 ? ta : ta + (tb - ta) * u0
                const t1 = u1 === 1 ? tb : ta + (tb - ta) * u1
                if (u0 > 0) pendingBreak = 'hidden'
                appendClipped(p0, t0, p1, t1)
            }
            if (endCov) pendingBreak = 'hidden'
        }
        flushStandaloneDwells()

        const clipped = clipPrevious && rawSegmentCount > 0
        const effectiveTrackSamples = clipped ? clippedSamples : trackSamples
        const allCovered = clipped && clippedSamples.length === 0

        const isVoiceStill = voice === 'potential' || voice === 'peer'
        const isStill = isStillGhost(span)
        const fadeFrom = held || isStill ? 'start' : 'end'
        let breakBefore = true
        for (let i = 1; i < effectiveTrackSamples.length; i++) {
            const sample = effectiveTrackSamples[i]
            if (sample.breakBefore) {
                breakBefore = true
                continue
            }
            const from = effectiveTrackSamples[i - 1].position
            const to = sample.position
            if (samePoint(from, to)) continue
            const segment = { from, to, breakBefore, fadeFrom }
            segments.push(segment)
            bucket.segments.push(segment)
            breakBefore = false
        }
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
        const birthCovered = clipped && (allCovered || firstStartCovered)

        if (held || isStill) {
            if (effectiveTrackSamples.length > 0) {
                tracks.push(Object.freeze({
                    ghostId: span.id,
                    origin: span.origin,
                    voice,
                    group: span.group ?? null,
                    pick: span.pick ?? null,
                    meta: span.meta ?? null,
                    samples: Object.freeze(effectiveTrackSamples),
                }))
            }
            if (!isTrace && !isPoint && !allCovered) {
                const racing = span.timed === true && span.mode === 'previous-walk' &&
                    nowMs >= span.t0Ms && nowMs <= span.t1Ms
                if (racing) {
                    const head = !racerTouchCovered && trackPose(ghosts, span.id, effectiveTrackSamples, nowMs, poseOpts)
                    if (head) pushLive(head)
                } else if (span.timed && span.mode === 'previous-walk' && nowMs < span.t0Ms) {
                    if (!firstStartCovered) pushLive(poses[0])
                } else if (poses.length > 1) {
                    if (span.mode === 'previous-walk' || isVoiceStill) {
                        if (!(clipPrevious && lastEndCovered)) pushStrobe(poses[poses.length - 1])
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
                if (span.anchor && !birthCovered) {
                    pushAnchor({ position: poses[0].position, kind: span.anchor })
                }
            } else if (span.anchor === 'from-birth' && !isStill && nowMs > span.t0Ms) {
                const [birth] = ghosts.sample(span.t0Ms, span.id)
                const birthPose = birth && projectGhostPose(birth.reading, span, poseOpts)
                pushAnchor({
                    position: birthPose ? birthPose.position : poses[0].position,
                    kind: 'from-birth',
                })
            } else if (span.anchor != null || !isStill) {
                const baseKind = span.anchor ?? 'from-here'
                const isDocked = baseKind === 'from-here' && dockedFrameId != null && span.subjectFrameId === dockedFrameId
                if (!birthCovered) {
                    pushAnchor({
                        position: poses[0].position,
                        kind: isDocked ? 'magnet-docked' : baseKind,
                    })
                }
                if (!isDocked) whisper(poses[0].position)
            } else {
                whisper(poses[0].position)
            }
        } else if (!isTrace && !isPoint) {
            pushLive(poses[poses.length - 1])
        }
    }

    const bead = buildBeadGeometry({ ghosts, tracks, hoverMs, held, poseOpts, anchors })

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
        ...bead,
        anchors: Object.freeze(anchors),
        turns: Object.freeze(turns),
        tracks: Object.freeze(tracks),
        continuations: Object.freeze(warm),
        groups: Object.freeze(groups),
        presentGroups,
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

function ribbonTime(a, b, u) {
    const t = a.w === b.w ? u : u * a.w / ((1 - u) * b.w + u * a.w)
    return a.tMs + (b.tMs - a.tMs) * t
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
                    tMs: ribbonTime(a, b, u),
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
    const span = env.view ? spanProjector(env.view, env.overlay) : null
    for (const track of tracks) {
        const { samples, ghostId, voice, group, pick, meta } = track
        let points = []
        const flush = () => {
            if (!points.length) return
            if (points.length >= 2 || samples.length === 1) {
                projected.push({ ghostId, voice, group, pick, meta, points })
            }
            points = []
        }
        if (!span || samples.length === 1) {
            for (const sample of samples) {
                const pt = env.projectPoint(sample.position)
                if (sample.breakBefore || !pt) flush()
                if (pt) points.push({ tMs: sample.tMs, pt })
            }
        } else {
            for (let i = 1; i < samples.length; i++) {
                const a = samples[i - 1], b = samples[i]
                const edge = b.breakBefore ? null : span(a.position, b.position)
                if (!edge) {
                    flush()
                    continue
                }
                const { start, end, lo, hi, w0, w1 } = edge
                const dt = b.tMs - a.tMs
                if (lo > 0) flush()
                if (!points.length) points.push({ tMs: a.tMs + lo * dt, pt: start, w: w0 })
                points.push({ tMs: hi === 1 ? b.tMs : a.tMs + hi * dt, pt: end, w: w1 })
                if (hi < 1) flush()
            }
        }
        flush()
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
    readLiveInk = null,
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
    let cachedInkSig = null
    let cachedCoverage = null

    function pruneExhaling(now) {
        if (!exhaling.length) return
        let write = 0
        for (let i = 0; i < exhaling.length; i++) {
            if (exhaling[i].envelope.active(now)) exhaling[write++] = exhaling[i]
        }
        exhaling.length = write
    }

    function readCoverage(hasPreviousWalk) {
        if (!hasPreviousWalk || !readLiveInk) {
            cachedInkSig = null
            cachedCoverage = null
            return { sig: '0', coverage: null }
        }
        if (typeof readLiveInk === 'function') {
            return { sig: null, coverage: createInkCoverage(readLiveInk()) }
        }
        const sig = typeof readLiveInk.signature === 'function' ? String(readLiveInk.signature()) : null
        if (sig !== null && sig === cachedInkSig) return { sig, coverage: cachedCoverage }
        const coverage = createInkCoverage(readLiveInk.segments?.())
        cachedInkSig = sig
        cachedCoverage = coverage
        return { sig, coverage }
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
        const hasPreviousWalk = typeof ghosts.range === 'function'
            ? ghosts.range('previous-walk') != null
            : ghosts.size > 0
        const inkSig = hasPreviousWalk && readLiveInk && typeof readLiveInk.signature === 'function'
            ? String(readLiveInk.signature())
            : (hasPreviousWalk && readLiveInk ? null : '0')
        const base = `${rev}|${motionRev}|${continuationRev}|${clock.lawRevision ?? 0}|${dockedFrameId ?? 'n'}|${heldFrameId ?? 'n'}|${clock.focusFrameId ?? 'n'}|${held ? 1 : 0}`
        const groupSig = inkSig === null
            ? null
            : `${base}|${Number.isFinite(nowMs) ? String(nowMs) : 'x'}|${inkSig}`
        const beadSig = `${base}|${effectiveHover != null ? String(effectiveHover) : 'n'}|${inkSig ?? ''}`

        pruneExhaling(now)

        if (groupSig === null || groupSig !== cachedGroupSig || !cachedGeom) {
            if (base !== continuationStamp) {
                continuationStamp = base
                cachedContinuations = readContinuations && (held || heldFrameId != null)
                    ? readContinuations(clock.focusFrameId ?? null).filter((item) => item.frameId !== dockedFrameId)
                    : []
            }
            const continuations = cachedContinuations
            const { coverage } = readCoverage(hasPreviousWalk)
            cachedGroupSig = groupSig
            cachedBeadSig = null
            trackSolve = createSolve()
            lastProjectedTracks = []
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
                liveInk: coverage,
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
                if (prevLevel > 1e-3 && !reducedMotion && !cachedGeom.presentGroups.has(key)) {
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
        }

        if (beadSig !== cachedBeadSig) {
            cachedBeadSig = beadSig
            const bead = buildBeadGeometry({
                ghosts, hoverMs: effectiveHover, held,
                poseOpts: { tipAxis, tipRadius, projectPose },
                tracks: cachedGeom.tracks,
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
