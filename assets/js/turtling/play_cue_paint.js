import {
    readCuePalette,
    peerCueRgb,
    kindleEnvelope,
    exhaleEnvelope,
    pulseEnvelope,
    makeAnchorLayer,
    makeStrokeLayer,
    makeGlideLayer,
    makeHeadLayer,
    makeTurnLayer,
    composeCue,
} from './cue_primitives.js'
import { sameVec3 } from './vec3.js'

const SAME_POS_EPS_SQ = 1e-8
const samePos = (a, b) => sameVec3(a, b, SAME_POS_EPS_SQ)

function filterMovementHeads(heads, turns) {
    if (!heads?.length) return { freeHeads: [], arrivals: [] }
    if (!turns?.length) return { freeHeads: heads, arrivals: [] }
    const freeHeads = []
    const arrivals = []
    for (let i = 0; i < heads.length; i++) {
        const h = heads[i]
        let stop = false
        for (let j = 0; j < turns.length && !stop; j++) stop = samePos(turns[j].position, h.position)
        if (!stop) freeHeads.push(h)
        else arrivals.push(h)
    }
    return { freeHeads, arrivals }
}

function buildActionLayers({
    segments,
    turns,
    glides,
    heads,
    anchors = null,
    envelope,
    frameId,
    tone = 'hearth',
    turnTone = null,
    headPool = undefined,
    headScale = null,
}) {
    const layers = []
    if (glides?.length) layers.push(makeStrokeLayer({ segments: glides, envelope, frameId, tone: tone === 'peer' ? 'peer' : 'ash' }))
    if (segments?.length) layers.push(makeStrokeLayer({ segments, tone, envelope, frameId }))
    const { freeHeads, arrivals } = filterMovementHeads(heads, turns)
    if (freeHeads.length) {
        layers.push(makeHeadLayer({
            heads: freeHeads,
            tone,
            envelope,
            frameId,
            ...(headPool !== undefined ? { pool: headPool } : {}),
            ...(headScale != null ? { scale: headScale } : {}),
        }))
    }
    if (turns?.length) {
        layers.push(makeTurnLayer({
            turns,
            envelope,
            frameId,
            isFlash: false,
            arrivals,
            ...(turnTone != null ? { tone: turnTone } : {}),
        }))
    }
    if (anchors?.length) {
        layers.push(makeAnchorLayer({ anchors, tone: tone === 'hearth' ? 'hearth' : 'ghost', envelope }))
    }
    return layers
}

export function makeProposalCue({
    cue = null,
    stale = false,
    startedAt = 0,
    reducedMotion = false,
    immediate = false,
    exhaling = null,
} = {}) {
    const tone = stale ? 'ghost' : 'continuation'
    const layers = []
    if (exhaling) {
        const fadeEnv = exhaleEnvelope(startedAt, {
            from: exhaling.fromIntensity ?? 1,
            reducedMotion,
        })
        const exTone = exhaling.tone ?? tone
        layers.push(...buildActionLayers({
            segments: exhaling.segments,
            turns: exhaling.turns,
            glides: exhaling.glides,
            heads: exhaling.heads,
            anchors: exhaling.anchors,
            envelope: fadeEnv,
            frameId: exhaling.frameId ?? null,
            tone: exTone,
            turnTone: exTone,
            headPool: false,
            headScale: 0.92,
        }))
    }

    const segments = cue?.segments ?? EMPTY_SEGS
    const turns = cue?.turns ?? EMPTY_SEGS
    const glides = cue?.glides ?? EMPTY_SEGS
    const heads = cue?.heads ?? EMPTY_SEGS
    const anchors = cue?.anchors ?? EMPTY_SEGS
    const hasTarget = segments.length > 0 || turns.length > 0 || glides.length > 0 || heads.length > 0 || anchors.length > 0
    const envelope = hasTarget
        ? kindleEnvelope(startedAt, { ...(immediate ? { riseMs: 0 } : {}), reducedMotion })
        : null
    if (envelope) {
        layers.push(...buildActionLayers({
            segments,
            turns,
            glides,
            heads,
            anchors,
            envelope,
            frameId: cue?.frameId ?? null,
            tone,
            turnTone: tone,
            headPool: false,
            headScale: 0.92,
        }))
    }

    const composed = composeCue(layers, {
        kind: 'proposal',
        tone,
        stale: Boolean(stale),
        segments: Object.freeze([...segments]),
        turns: Object.freeze([...turns]),
        glides: Object.freeze([...glides]),
        heads: Object.freeze([...heads]),
        anchors: Object.freeze([...anchors]),
        startedAt,
        envelope,
        reducedMotion,
    })

    return Object.freeze({
        ...composed,
        snapshotForExhale(now = startedAt) {
            const fromIntensity = envelope?.intensity(now) ?? 0
            if (fromIntensity <= 1e-3 || !hasTarget) return null
            return Object.freeze({
                segments: composed.segments,
                turns: composed.turns,
                glides: composed.glides,
                heads: composed.heads,
                anchors: composed.anchors,
                tone,
                fromIntensity,
            })
        },
    })
}

export function makeAuditionCue({
    candidate = null,
    diff = null,
    pivotPose = null,
    startedAt = 0,
    reducedMotion = false,
    immediate = false,
} = {}) {
    const segmentsOverflow = candidate?.segmentsOverflow === true
    const segments = !segmentsOverflow && Array.isArray(candidate?.segments) ? candidate.segments : EMPTY_SEGS
    const removed = diff?.status === 'ready' && diff.ink?.status === 'ready' && Array.isArray(diff.ink.removed)
        ? diff.ink.removed
        : EMPTY_SEGS
    const turns = Array.isArray(candidate?.turns) ? candidate.turns : EMPTY_SEGS
    const glides = Array.isArray(candidate?.glides) ? candidate.glides : EMPTY_SEGS
    const heads = Array.isArray(candidate?.heads) ? candidate.heads : EMPTY_SEGS
    const anchors = Array.isArray(pivotPose?.position)
        ? Object.freeze([Object.freeze({ position: pivotPose.position, kind: 'from-here' })])
        : EMPTY_SEGS
    const hasTarget = segments.length > 0 || removed.length > 0 || turns.length > 0 || glides.length > 0 || heads.length > 0 || anchors.length > 0
    const envelope = hasTarget
        ? kindleEnvelope(startedAt, { ...(immediate ? { riseMs: 0 } : {}), reducedMotion })
        : null
    const layers = []
    if (envelope) {
        if (removed.length) {
            layers.push(makeStrokeLayer({ segments: removed, tone: 'ash', envelope, frameId: null }))
        }
        layers.push(...buildActionLayers({
            segments,
            turns,
            glides,
            heads,
            anchors,
            envelope,
            frameId: null,
            tone: 'continuation',
            turnTone: 'continuation',
            headPool: false,
            headScale: 0.92,
        }))
    }
    return composeCue(layers, {
        kind: 'slot-audition',
        tone: 'continuation',
        segments: Object.freeze([...segments]),
        removed: Object.freeze([...removed]),
        segmentsOverflow,
        turns: Object.freeze([...turns]),
        glides: Object.freeze([...glides]),
        heads: Object.freeze([...heads]),
        anchors,
        pivotPose: pivotPose ?? null,
        startedAt,
        envelope,
        reducedMotion,
    })
}

export function makeWalkHighlightCue({
    segments = [],
    memory = [],
    turns = [],
    glides = [],
    heads = [],
    frameId = null,
    startedAt = 0,
    reducedMotion = false,
    exhaling = null,
}) {
    const layers = []
    if (exhaling) {
        const fadeEnv = exhaleEnvelope(startedAt, {
            from: exhaling.fromIntensity ?? 1,
            reducedMotion,
        })
        layers.push(...buildActionLayers({
            segments: exhaling.segments,
            turns: exhaling.turns,
            glides: exhaling.glides,
            heads: exhaling.heads,
            envelope: fadeEnv,
            frameId: exhaling.frameId ?? frameId,
        }))
    }

    const hasTarget = memory.length > 0 || segments.length > 0 || turns.length > 0 || glides.length > 0 || heads.length > 0
    const envelope = hasTarget ? kindleEnvelope(startedAt, { reducedMotion }) : null
    if (envelope) {
        if (memory.length) layers.push(makeStrokeLayer({ segments: memory, tone: 'ghost', envelope }))
        layers.push(...buildActionLayers({ segments, turns, glides, heads, envelope, frameId }))
    }

    return composeCue(layers, {
        kind: 'walk-lamp',
        segments: Object.freeze(segments),
        turns: Object.freeze(turns),
        glides: Object.freeze(glides),
        heads: Object.freeze(heads),
        frameId,
        startedAt,
        envelope,
        reducedMotion,
    })
}

const EMPTY_SEGS = Object.freeze([])


const EMPTY_LIVE = Object.freeze({
    provenance: null,
    matchMask: null,
    hasStrokes: false,
    segments: EMPTY_SEGS,
    segmentsOverflow: false,
    turns: Object.freeze([]),
    glides: Object.freeze([]),
    heads: Object.freeze([]),
    version: -1,
})

function hasActionTarget(data) {
    return Boolean(data && (data.pins?.size || data.hasStrokes || data.segments?.length || data.turns?.length || data.glides?.length || data.heads?.length))
}

function paintLayers(layers, env, skipStrokes) {
    for (let i = 0; i < layers.length; i++) {
        const layer = layers[i]
        if (skipStrokes && layer.kind === 'stroke-layer') continue
        if (!layer.active(env.now)) continue
        layer.paint(env)
    }
}

export function makeLiveWalkLampCue({
    read = null,
    frameId = null,
    tone = 'hearth',
    sourceAdmission = null,
    startedAt = 0,
    reducedMotion = false,
    exhaling = null,
}) {
    const exhaleEnv = exhaling
        ? exhaleEnvelope(startedAt, { from: exhaling.fromIntensity ?? 1, reducedMotion })
        : null
    const exhaleLayers = exhaleEnv
        ? buildActionLayers({
            segments: exhaling.segments ?? EMPTY_SEGS,
            turns: exhaling.turns,
            glides: exhaling.glides,
            heads: exhaling.heads,
            envelope: exhaleEnv,
            frameId: exhaling.frameId ?? frameId,
            tone: exhaling.tone ?? tone,
        })
        : []

    let cachedVersion = null
    let cachedData = EMPTY_LIVE
    let activeLayers = []
    let strokeFallback = null
    let exhaleStroke = null
    let envelope = null

    function sync(at = startedAt) {
        if (!read) return cachedData
        const next = read() ?? EMPTY_LIVE
        if (next.version === cachedVersion && cachedVersion !== null) return cachedData
        cachedVersion = next.version
        cachedData = next
        if (!envelope && hasActionTarget(next)) {
            envelope = kindleEnvelope(at, { reducedMotion })
        }
        activeLayers = hasActionTarget(next)
            ? buildActionLayers({
                segments: next.segments ?? EMPTY_SEGS,
                turns: next.turns,
                glides: next.glides,
                heads: next.heads,
                envelope,
                frameId: next.frameId ?? frameId,
                tone,
            })
            : []
        return cachedData
    }

    sync(startedAt)

    return Object.freeze({
        kind: 'walk-lamp',
        get frameId() { return sync().frameId ?? frameId },
        get sourceAdmission() { return sync().sourceAdmission ?? sourceAdmission },
        startedAt,
        reducedMotion,
        get envelope() { return hasActionTarget(sync()) ? envelope : null },
        get hasStrokes() { return sync().hasStrokes },
        get segments() { return sync().segments ?? EMPTY_SEGS },
        get turns() { return sync().turns },
        get glides() { return sync().glides },
        get heads() { return sync().heads },
        pinState(now) {
            const { pins } = sync(now)
            const fading = exhaleEnv?.active(now) ? exhaling.pins : null
            if (!pins?.size && !fading?.size) return null
            return { pins, intensity: envelope?.intensity(now) ?? 0, fading, fade: exhaleEnv?.intensity(now) ?? 0 }
        },
        active(now) {
            const data = sync(now)
            if (exhaleEnv?.active(now)) return true
            if (read) return true
            return Boolean(envelope && hasActionTarget(data))
        },
        animating(now) {
            return (hasActionTarget(sync(now)) && envelope?.animating(now) === true) || exhaleEnv?.animating(now) === true
        },
        gpuState(now) {
            const data = sync(now)
            const activeIntensity = envelope && data.hasStrokes ? envelope.intensity(now) : 0
            const targetAdmission = data.sourceAdmission ?? sourceAdmission ?? exhaling?.sourceAdmission ?? null
            const sameExhale = Boolean(exhaling && exhaling.sourceAdmission === targetAdmission)
            const exhaleIntensity = sameExhale && exhaleEnv && exhaling.hasStrokes ? exhaleEnv.intensity(now) : 0
            if (activeIntensity <= 1e-3 && exhaleIntensity <= 1e-3) return null
            return {
                sourceAdmission: targetAdmission,
                provenance: data.provenance ?? exhaling?.provenance ?? null,
                activeMask: activeIntensity > 1e-3 ? data.matchMask : null,
                activeIntensity,
                exhaleMask: exhaleIntensity > 1e-3 ? exhaling.matchMask : null,
                exhaleIntensity,
                frameId: data.frameId ?? frameId,
                sunRgb: tone === 'peer' ? peerCueRgb(readCuePalette()) : null,
            }
        },
        snapshotForExhale(now, { includeSegments = true } = {}) {
            if (reducedMotion) return null
            const data = sync(now)
            if (!envelope || !hasActionTarget(data)) return null
            const level = envelope.intensity(now)
            if (level <= 1e-3) return null
            const readSegments = () => read?.(true)?.segments ?? EMPTY_SEGS
            return {
                sourceAdmission: data.sourceAdmission ?? sourceAdmission,
                tone,
                provenance: data.provenance,
                pins: data.pins,
                matchMask: data.matchMask,
                hasStrokes: data.hasStrokes,
                segments: data.hasStrokes && !data.segments?.length
                    ? (includeSegments ? readSegments() : null) : data.segments ?? EMPTY_SEGS,
                readSegments,
                turns: data.turns,
                glides: data.glides,
                heads: data.heads,
                frameId: data.frameId ?? frameId,
                fromIntensity: level,
            }
        },
        paint(env) {
            const data = sync(env.now)
            const palette = env.palette ?? readCuePalette()
            const frameEnv = palette === env.palette ? env : { ...env, palette }
            const targetAdmission = data.sourceAdmission ?? sourceAdmission ?? exhaling?.sourceAdmission ?? null
            const sameExhale = Boolean(exhaling && exhaling.sourceAdmission === targetAdmission)
            const skipExhale = env.gpuExhaleStrokes ?? (env.gpuStrokesActive === true && sameExhale)
            const skipActive = env.gpuActiveStrokes ?? (env.gpuStrokesActive === true)
            if (exhaleLayers.length && exhaleEnv.active(env.now)) {
                paintLayers(exhaleLayers, frameEnv, skipExhale)
            }
            if (!skipExhale && sameExhale && exhaling?.hasStrokes && !exhaling.segments?.length && exhaleEnv?.active(env.now)) {
                if (exhaleStroke?.from !== exhaling) {
                    const segments = exhaling.readSegments?.() ?? EMPTY_SEGS
                    exhaleStroke = {
                        from: exhaling,
                        layer: segments.length ? makeStrokeLayer({ segments, envelope: exhaleEnv, frameId: exhaling.frameId ?? frameId, tone: exhaling.tone ?? tone }) : null,
                    }
                }
                exhaleStroke.layer?.paint(frameEnv)
            }
            if (!skipActive && envelope && data.hasStrokes && !data.segments?.length && !data.segmentsOverflow) {
                const full = read?.(true)
                if (full?.segments?.length) {
                    if (!strokeFallback || strokeFallback.version !== full.version) strokeFallback = {
                        version: full.version,
                        layer: makeStrokeLayer({ segments: full.segments, envelope, frameId: full.frameId ?? frameId, tone }),
                    }
                    strokeFallback.layer.paint(frameEnv)
                }
            }
            if (activeLayers.length && envelope?.active(env.now)) {
                paintLayers(activeLayers, frameEnv, skipActive)
            }
        },
    })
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

export function makeChangeFlashCue({
    coverage = null,
    pose = null,
    frameId = null,
    startedAt,
    durationMs = null,
    reducedMotion = false,
}) {
    const envelope = pulseEnvelope(startedAt, { durationMs, reducedMotion })
    const added = coverage?.status === 'ready' ? coverage.added : []
    const removed = coverage?.status === 'ready' ? coverage.removed : []
    const poseReady = pose?.status === 'ready' && pose.changed

    const layers = []
    if (removed.length) {
        layers.push(makeStrokeLayer({ segments: removed, tone: 'ash', envelope, frameId }))
    }
    if (added.length) {
        layers.push(makeStrokeLayer({ segments: added, tone: 'kindle', envelope, frameId }))
    }
    if (poseReady && pose.moved && !added.length && !removed.length) {
        layers.push(makeGlideLayer({
            glides: [Object.freeze({ from: pose.before.position, to: pose.after.position })],
            envelope,
            frameId,
        }))
    }
    if (poseReady && pose.turned) {
        layers.push(makeTurnLayer({
            turns: [poseToTurn(pose)],
            envelope,
            frameId,
            isFlash: true,
        }))
    } else if (poseReady && pose.after) {
        layers.push(makeHeadLayer({
            heads: [pose.after],
            tone: 'kindle',
            envelope,
            frameId,
        }))
    }

    return composeCue(layers, {
        kind: 'change-flash',
        coverage,
        pose,
        frameId,
        startedAt,
        durationMs: envelope.durationMs,
        reducedMotion,
    })
}
