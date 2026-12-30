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
    projectTurnArc,
    radiusForTurnCount,
    composeCue,
} from './cue_primitives.js'
import { changeAttention, movementHeads, previewAttention } from './walk_attention.js'
import { makeMeasureLayer, makeRetreatLayer } from './measure_cue.js'

function clearOfPin({ center, kind }, { clearance }) {
    const pin = kind === 'bead' && clearance?.nearest(center, ['pin'])
    return !pin || pin.distance >= pin.r + 4
}

function relationLayers({ spans, guides, pins }, envelope, tone) {
    const layers = []
    if (guides?.length) layers.push(makeStrokeLayer({ segments: guides, tone: 'ghost-tether-soft', envelope }))
    if (spans?.length) layers.push(makeRelationLayer({ spans, envelope, tone, trimPins: !!pins?.size }))
    return layers
}

function actionLayers({ segments, turns, glides, spans, guides, pins, heads, anchors }, {
    envelope, frameId, tone = 'hearth', proposal = false, continuous = false,
}) {
    const layers = []
    if (spans?.length || guides?.length) layers.push(...relationLayers({ spans, guides, pins }, envelope, tone))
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
    if (anchors?.length) layers.push(makeAnchorLayer({
        anchors, tone: tone === 'hearth' || tone === 'peer' ? tone : 'ghost', envelope,
        guard: pins?.size ? clearOfPin : null,
        overInk: Boolean(pins?.size && spans?.length),
    }))
    return layers
}

function exhale(snapshot, startedAt, reducedMotion, { frameId, tone, proposal } = {}) {
    if (!snapshot) return { envelope: null, layers: [] }
    const fade = exhaleEnvelope(startedAt, { from: snapshot.fromIntensity, yieldTo: snapshot.yieldTo, reducedMotion })
    const envelope = snapshot.spread != null && snapshot.spread !== 1
        ? { ...fade, spread: () => snapshot.spread } : fade
    const layers = actionLayers(snapshot, {
        envelope, frameId: snapshot.frameId ?? frameId, tone: snapshot.tone ?? tone, proposal,
    })
    return { envelope, layers }
}

function beforeImage(removed, envelope, frameId) {
    return removed.length ? [makeStrokeLayer({ segments: removed, tone: 'ash', envelope, frameId })] : []
}

function playbackLight({ startMs, duration }, clock, meeting) {
    const elapsed = () => {
        const time = clock()
        return time == null ? Infinity : time - startMs
    }
    let ending = null
    const remaining = now => {
        const t = elapsed()
        if (t < duration) return 1
        if (!meeting || t >= duration + 460) return 0
        ending ??= exhaleEnvelope(now, { fadeMs: 460 })
        return ending.intensity(now)
    }
    return {
        elapsed,
        active: now => remaining(now) > .001,
        animating: now => !!ending?.active(now),
        intensity(now) {
            const t = elapsed()
            if (t < 0) return 0
            return .84 * (meeting ? remaining(now) : Math.max(0, Math.min(1, (duration - t) / 160)))
        },
    }
}
function releaseTimed({ measure, retreat, light }, actions, now, clock) {
    const fade = exhaleEnvelope(now, { from: light.intensity(now) })
    const layers = actionLayers(actions, { envelope: fade, tone: 'wet', continuous: true })
    if (retreat) layers.unshift(makeRetreatLayer(retreat, fade, { landed: true }))
    const interval = measure.meeting ?? measure
    if (clock && interval.duration > 0) {
        const envelope = playbackLight(interval, clock, !!measure.meeting)
        layers.push(makeMeasureLayer(measure, envelope, false, null, now))
    }
    return layers.length ? composeCue(layers, { kind: `${measure.kind}-landing` }) : null
}
export function makeProposalCue(options = {}) {
    const {
        cue, pivotPose = null, stale = false, partial = false, kind = 'proposal',
        startedAt = 0, reducedMotion = false, immediate, exhaling, aim = null, light,
    } = options
    const { walk, actions, anchors, segmentsOverflow, coverage, pose, removed, measure,
        continuous, canLand, retreat } = previewAttention(options)
    const tone = 'wet'
    const { layers } = exhale(exhaling, startedAt, reducedMotion, { tone, proposal: true })
    const frameId = cue?.frameId ?? null

    const hasTarget = measure || removed.length || actions.anchors?.length || hasActionTarget(actions)
    const baseLight = hasTarget
        ? (!reducedMotion && light) || kindleEnvelope(startedAt, { riseMs: immediate ? 0 : undefined, reducedMotion })
        : null

    const envelope = baseLight && (stale || (partial && !options.underlay))
        ? { ...baseLight, intensity: now => baseLight.intensity(now) * (stale ? .35 : .68) }
        : baseLight
    if (envelope) {
        if (partial && options.underlay?.length) layers.push(makeStrokeLayer({
            segments: options.underlay, tone: 'receding', continuous: true, envelope,
        }))
        const rest = retreat ? removed.filter(segment => segment !== retreat.segment) : removed
        if (retreat) layers.push(makeRetreatLayer(retreat, envelope, { frameId: options.priorFrameId }))
        if (rest.length) layers.push(makeStrokeLayer({
            segments: rest, tone: continuous ? 'receding' : 'ash', envelope, continuous,
        }))
        layers.push(...actionLayers(actions, { envelope, frameId, tone, proposal: true, continuous }))
        if (measure) layers.push(makeMeasureLayer(measure, envelope, reducedMotion, aim, startedAt))
        if (measure?.head) layers.push(makeHeadLayer({ heads: [measure.head], envelope, pool: false }))
    }
    const coversVisits = options.scrubbing === true
    const passage = canLand && envelope
        ? Object.freeze({ measure, retreat, beatAt: startedAt, light: envelope, coversVisits, wet: actions.segments }) : null
    return composeCue(layers, {
        passage, coversVisits,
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
        yieldLight(now, clock = null) {
            if (!passage || reducedMotion) return null
            if (measure?.kind === 'wait' || measure?.kind === 'pace') return releaseTimed(passage, actions, now, clock)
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
function measureRay({ turn, from, to }, env) {
    if (turn) {
        const origin = env.projectPoint(turn.position)
        if (!origin) return null
        const arc = projectTurnArc(turn, origin, radiusForTurnCount(1), env.projectPoint)
        return arc && [origin, arc.pts[Math.floor(arc.pts.length / 2)]]
    }
    return env.project(from, to)
}

function branchMeasure(measure, envelope, watching) {
    const { back, turn, name } = measure
    const value = measure.value ?? measure.lastValue
    const quantity = String(typeof value === 'number' ? Number(value.toPrecision(6)) : value).replace(/^-/, '−')
    const prefix = measure.input ? measure.input + ' → ' : ''
    const text = value == null ? '…' : name ? name + ' = ' + quantity : prefix + quantity + (turn ? '°' : '')
    let half
    return {
        kind: 'branch-measure', active: envelope.active, animating: envelope.animating,
        paint(env) {
            if (!env.drawCtx) return
            const segment = measureRay(measure, env)
            if (!segment) return
            const [[x, y], [u, v]] = segment
            const length = Math.hypot(u - x, v - y)
            if (length < .5 && !watching) return
            const palette = env.palette ?? readCuePalette()
            const ctx = env.drawCtx()
            const color = env.valueInk ?? (back ? palette.moon : palette.sun)
            const mx = turn || name ? u : (x + u) / 2, my = turn || name ? v : (y + v) / 2
            const side = u < x ? -1 : 1
            const dx = length < .5 ? 0 : (turn ? u - x : side * (v - y)) / length
            const dy = length < .5 ? -1 : (turn ? v - y : side * (x - u)) / length
            ctx.save()
            try {
                ctx.font = '600 15px ui-monospace, monospace'
                half ??= ctx.measureText(watching ? text.padEnd(3) : text).width / 2 + 7
                const gap = (length < 40 ? 38 : 24) + Math.abs(dx) * half
                const left = env.overlay.left + half + 4, right = env.overlay.right - half - 4
                const top = env.overlay.top + 16, bottom = env.overlay.top + env.view.height - 16
                const offset = my + gap * dy < top ? -gap : gap
                const cx = Math.max(left, Math.min(right, mx + dx * offset))
                const cy = Math.max(top, Math.min(bottom, my + dy * offset))
                const box = { x0: cx - half, x1: cx + half, y0: cy - 12, y1: cy + 12 }
                const shift = env.clearance?.freeSlot(box, { step: 15, tries: 2 }) ?? 0
                const ty = Math.max(top, Math.min(bottom, cy + shift))
                env.clearance?.reserveBox({ ...box, y0: ty - 12, y1: ty + 12 }, 'branch-label')
                ctx.globalAlpha = envelope.intensity(env.now)
                ctx.strokeStyle = color
                ctx.lineWidth = 1.2
                ctx.beginPath()
                ctx.moveTo(mx, my)
                ctx.lineTo(cx, ty)
                if (back) ctx.setLineDash([3, 3])
                ctx.stroke()
                ctx.beginPath()
                ctx.arc(mx, my, 2, 0, 2 * Math.PI)
                ctx.fillStyle = color
                ctx.fill()
                ctx.beginPath()
                ctx.roundRect(cx - half, ty - 11, half * 2, 22, 7)
                ctx.fillStyle = palette.base
                ctx.fill()
                ctx.globalAlpha *= .55
                ctx.stroke()
                ctx.globalAlpha = envelope.intensity(env.now)
                ctx.fillStyle = palette.light && !env.valueInk ? palette.ink : color
                ctx.textAlign = 'center'
                ctx.textBaseline = 'middle'
                ctx.fillText(text, cx, ty + .5)
            } finally {
                ctx.restore()
            }
        },
    }
}

export function makeWalkHighlightCue({
    accent = null,
    segments = [],
    memory = [],
    turns = [],
    glides = [],
    heads = [],
    anchors = [],
    trail = [],
    compass = null,
    measure = null,
    guideLight = null,
    measureLight = null,
    labelTarget = null,
    spark = null, sparks = null, figure = null,
    receiver = null,
    frameId = null,
    startedAt = 0,
    reducedMotion = false,
    exhaling = null,
}) {
    const { layers } = exhale(exhaling, startedAt, reducedMotion, { frameId })
    const actions = { segments, turns, glides, heads, anchors }
    const sources = figure?.sources ?? (sparks?.length ? sparks : spark ? [spark] : [])
    const hasTarget = measure || sources.length > 0 || figure || memory.length || anchors.length || hasActionTarget(actions)
    const envelope = hasTarget ? guideLight ?? kindleEnvelope(startedAt, { reducedMotion }) : null
    if (envelope) {
        if (memory.length) layers.push(makeStrokeLayer({ segments: memory, tone: 'ghost', envelope }))
        if (trail.length) layers.push(makeStrokeLayer({ segments: trail, tone: 'continuation', continuous: true, envelope }))
        if (compass?.changed)
            layers.push(makeHeadLayer({ heads: [compass.incoming], tone: 'continuation', scale: .75, pool: false, envelope }))
        if (figure) layers.push(...relationLayers(figure, envelope))
        const response = sources.length > 0 || figure ? { ...envelope, intensity: now => .56 * envelope.intensity(now) } : envelope
        layers.push(...actionLayers(actions, { envelope: response, frameId }))
        if (measure) layers.push(branchMeasure(measure, measureLight ?? envelope, accent === 'watch'))
        for (const source of sources)
            layers.push(makeMeasureLayer({ kind: 'spark', ...source, receiver }, envelope, true))
    }

    return composeCue(layers, {
        kind: 'walk-lamp', accent,
        segments: Object.freeze(segments),
        turns: Object.freeze(turns),
        glides: Object.freeze(glides),
        heads: Object.freeze(heads),
        anchors: Object.freeze(anchors),
        measure,
        labelTarget,
        spark: spark ?? sparks?.[0] ?? null,
        sparks: sparks ? Object.freeze([...sparks]) : null,
        figure,
        compass,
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

const sameAdmission = (snapshot, admission) =>
    snapshot?.sourceAdmission != null && snapshot.sourceAdmission === admission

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

    function writeSelected(levels, data, now) {
        if (!data?.pins?.size || !envelope) return
        const admission = data.sourceAdmission ?? sourceAdmission ?? null
        const previous = sameAdmission(exhaling, admission) ? exhaling.pinLevels : null
        for (const id of data.pins) {
            const level = envelope.intensity(now, previous?.get(id))
            if (level > (levels.get(id) ?? 0)) levels.set(id, level)
        }
    }

    sync(startedAt)

    return Object.freeze({
        kind: 'walk-lamp',
        get frameId() { return sync().frameId ?? frameId },
        get sourceAdmission() { return sync().sourceAdmission ?? sourceAdmission },
        labelTarget: read ? sync : null,
        startedAt,
        reducedMotion,
        get envelope() { return hasActionTarget(sync()) ? envelope : null },
        get hasStrokes() { return sync().hasStrokes },
        get segments() { return sync().segments ?? EMPTY_SEGS },
        get turns() { return sync().turns },
        get glides() { return sync().glides },
        get spans() { return sync().spans ?? EMPTY_SEGS },
        get heads() { return sync().heads },
        lightPins(levels, now) {
            const data = sync(now)
            const pins = data?.pins
            writeSelected(levels, data, now)
            if (!exhaling?.pinLevels?.size || !exhaleEnv) return
            const live = data != null && data !== EMPTY_LIVE
            const admission = live ? (data.sourceAdmission ?? sourceAdmission ?? null) : null
            if (read && !(live && admission != null && sameAdmission(exhaling, admission))) return
            const remaining = exhaling.fromIntensity > 0
                ? exhaleEnv.intensity(now) / exhaling.fromIntensity : 0
            if (!(remaining > 0)) return
            for (const [id, level] of exhaling.pinLevels) {
                if (pins?.has(id)) continue
                const amount = level * remaining
                if (amount > (levels.get(id) ?? 0)) levels.set(id, amount)
            }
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
            const pinLevels = data.pins?.size ? new Map() : null
            if (pinLevels) writeSelected(pinLevels, data, now)
            return {
                sourceAdmission: data.sourceAdmission ?? sourceAdmission,
                tone,
                provenance: data.provenance,
                pinLevels,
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
    poses = pose ? [pose] : [],
    frameId = null,
    startedAt,
    durationMs = null,
    reducedMotion = false,
    passage = null,
}) {
    const drying = passage?.wet?.length && !passage.measure
    const envelope = drying
        ? exhaleEnvelope(startedAt, { from: passage.light.intensity(startedAt), reducedMotion })
        : pulseEnvelope(startedAt, { durationMs, reducedMotion, held: passage?.light })
    const { added, removed, glides, turns, heads, arrivals, measure } = changeAttention(coverage, poses, passage)

    const layers = beforeImage(removed, envelope, frameId)
    if (passage?.retreat && !reducedMotion) {
        const fade = exhaleEnvelope(startedAt, { from: envelope.intensity(startedAt) })
        layers.push(makeRetreatLayer(passage.retreat, fade, { landed: true }))
    }
    if (added.length) layers.push(makeStrokeLayer({
        segments: passage?.wet?.length ? passage.wet : added, tone: passage ? 'wet' : 'kindle', envelope, frameId, continuous: !!passage,
    }))
    if (glides.length) layers.push(makeGlideLayer({ glides, envelope, frameId }))
    if (measure) layers.push(makeMeasureLayer(measure, envelope, reducedMotion, null, passage.beatAt))
    if (turns.length) layers.push(makeTurnLayer({ turns, arrivals, envelope, frameId, isFlash: true }))
    if (heads.length) layers.push(makeHeadLayer({ heads, tone: 'kindle', envelope, frameId }))
    return composeCue(layers, {
        kind: 'change-flash',
        coversVisits: passage?.coversVisits,
        coverage,
        poses,
        pose: poses.length === 1 ? poses[0] : null,
        frameId,
        startedAt,
        durationMs: envelope.durationMs,
        reducedMotion,
    })
}
