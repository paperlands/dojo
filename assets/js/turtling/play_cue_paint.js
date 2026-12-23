import { exhaleEnvelope, kindleEnvelope, pulseEnvelope } from './cue_light.js'
import {
    readCuePalette,
    peerCueRgb,
    makeAnchorLayer,
    makeStrokeLayer,
    makeGlideLayer,
    makeRelationLayer,
    makeHeadLayer,
    makeTurnLayer,
    composeCue,
} from './cue_primitives.js'
import { changeAttention, movementHeads, previewAttention } from './walk_attention.js'
import { makeMeasureLayer } from './measure_cue.js'

function actionLayers({ segments, turns, glides, spans, heads, anchors }, {
    envelope, frameId, tone = 'hearth', proposal = false, continuous = false,
}) {
    const layers = []
    if (spans?.length) layers.push(makeRelationLayer({ spans, envelope, tone }))
    if (glides?.length) layers.push(makeStrokeLayer({ segments: glides, envelope, frameId, tone: tone === 'peer' ? 'peer' : 'ash' }))
    if (segments?.length) layers.push(makeStrokeLayer({ segments, tone, envelope, frameId, continuous }))
    const { freeHeads, arrivals } = movementHeads(heads, turns)
    if (freeHeads.length) layers.push(makeHeadLayer({
        heads: freeHeads, tone, envelope, frameId,
        ...(proposal ? { pool: false, scale: .92 } : {}),
    }))
    if (turns?.length) layers.push(makeTurnLayer({
        turns, arrivals, envelope, frameId, tone: proposal ? tone : null,
    }))
    if (anchors?.length) layers.push(makeAnchorLayer({ anchors, tone: tone === 'hearth' ? 'hearth' : 'ghost', envelope }))
    return layers
}

function exhale(snapshot, startedAt, reducedMotion, { frameId, tone, proposal } = {}) {
    if (!snapshot) return { envelope: null, layers: [] }
    const envelope = exhaleEnvelope(startedAt, { from: snapshot.fromIntensity, reducedMotion })
    const layers = actionLayers(snapshot, {
        envelope, frameId: snapshot.frameId ?? frameId, tone: snapshot.tone ?? tone, proposal,
    })
    return { envelope, layers }
}

function beforeImage(removed, envelope, frameId) {
    return removed.length ? [makeStrokeLayer({ segments: removed, tone: 'ash', envelope, frameId })] : []
}

export function makeProposalCue(options = {}) {
    const {
        cue, pivotPose = null, stale = false, partial = false, kind = 'proposal',
        startedAt = 0, reducedMotion = false, immediate, exhaling, aim = null, light,
    } = options
    const { walk, actions, anchors, segmentsOverflow, coverage, pose, removed, measure,
        continuous, canLand } = previewAttention(options)
    const tone = stale || partial ? 'ghost' : 'continuation'
    const { layers } = exhale(exhaling, startedAt, reducedMotion, { tone, proposal: true })
    const frameId = cue?.frameId ?? null

    const hasTarget = measure || removed.length || actions.anchors?.length || hasActionTarget(actions)
    const envelope = hasTarget
        ? (!reducedMotion && light) || kindleEnvelope(startedAt, { riseMs: immediate ? 0 : undefined, reducedMotion })
        : null

    if (envelope) {
        if (removed.length) layers.push(makeStrokeLayer({
            segments: removed, tone: continuous ? 'receding' : 'ash', envelope, continuous,
        }))
        layers.push(...actionLayers(actions, { envelope, frameId, tone, proposal: true, continuous }))
        if (measure) layers.push(makeMeasureLayer(measure, envelope, reducedMotion, aim, startedAt))
        if (measure?.head) layers.push(makeHeadLayer({ heads: [measure.head], envelope, pool: false }))
    }
    const coversVisits = options.scrubbing === true
    const passage = canLand && envelope
        ? Object.freeze({ measure, beatAt: startedAt, light: envelope, coversVisits }) : null
    return composeCue(layers, {
        passage, coversVisits,
        focusLight: light && envelope ? envelope.intensity : null,
        kind,
        pivotPose,
        segmentsOverflow,
        removed,
        coverage, pose,
        tone,
        stale: Boolean(stale),
        partial,
        ...walk,
        anchors,
        startedAt,
        envelope,
        reducedMotion,
        yieldLight(now) {
            if (!passage || reducedMotion) return null
            return makeChangeFlashCue({ startedAt: now, frameId, coverage, passage })
        },
        snapshotForExhale(now = startedAt) {
            const fromIntensity = envelope?.intensity(now) ?? 0
            if (fromIntensity <= 1e-3) return null
            return Object.freeze({ ...actions, tone, fromIntensity })
        },
    })
}

export function makeAuditionCue({ candidate, ...options } = {}) {
    return makeProposalCue({ ...options, cue: candidate, kind: 'slot-audition' })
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
    const { layers } = exhale(exhaling, startedAt, reducedMotion, { frameId })
    const actions = { segments, turns, glides, heads }
    const hasTarget = memory.length || hasActionTarget(actions)
    const envelope = hasTarget ? kindleEnvelope(startedAt, { reducedMotion }) : null
    if (envelope) {
        if (memory.length) layers.push(makeStrokeLayer({ segments: memory, tone: 'ghost', envelope }))
        layers.push(...actionLayers(actions, { envelope, frameId }))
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
    return Boolean(data && (data.pins?.size || data.spans?.length || data.hasStrokes || data.segments?.length || data.turns?.length || data.glides?.length || data.heads?.length))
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
    const { envelope: exhaleEnv, layers: exhaleLayers } = exhale(exhaling, startedAt, reducedMotion, { frameId, tone })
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
        const hasTarget = hasActionTarget(next)
        if (hasTarget) envelope ??= kindleEnvelope(at, { reducedMotion })
        activeLayers = hasTarget ? actionLayers(next, { envelope, frameId: next.frameId ?? frameId, tone }) : []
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
        get spans() { return sync().spans ?? EMPTY_SEGS },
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

export function makeChangeFlashCue({
    coverage = null,
    pose = null,
    frameId = null,
    startedAt,
    durationMs = null,
    reducedMotion = false,
    passage = null,
}) {
    const envelope = pulseEnvelope(startedAt, { durationMs, reducedMotion, held: passage?.light })
    const { added, removed, glide, turn, head, measure } = changeAttention(coverage, pose, passage)

    const layers = beforeImage(removed, envelope, frameId)
    if (added.length) layers.push(makeStrokeLayer({
        segments: added, tone: 'kindle', envelope, frameId, continuous: !!passage,
    }))
    if (glide) layers.push(makeGlideLayer({ glides: [glide], envelope, frameId }))
    if (measure) layers.push(makeMeasureLayer(measure, envelope, reducedMotion, null, passage.beatAt))
    if (turn) layers.push(makeTurnLayer({ turns: [turn], envelope, frameId, isFlash: true }))
    if (head) layers.push(makeHeadLayer({ heads: [head], tone: 'kindle', envelope, frameId }))
    return composeCue(layers, {
        kind: 'change-flash',
        coversVisits: passage?.coversVisits,
        focusLight: passage ? envelope.intensity : null,
        coverage,
        pose,
        frameId,
        startedAt,
        durationMs: envelope.durationMs,
        reducedMotion,
    })
}
