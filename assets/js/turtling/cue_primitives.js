import { MIN_ARTIFACT_PX, admitPoints, admitStrokes, createSolve } from './cue_surface.js'
import { FALLBACK_DARK_RGB, FALLBACK_LIGHT_RGB, parseHexRgb, resolveColorRgb, readCuePalette, rgbStr, rgbaStr } from './palette.js'
import { cross3, normalize3 as normalizeVec3, sameVec3, sweep3 } from './vec3.js'
export { readCuePalette }
const GHOST_DASH = [4, 5]
const GHOST_HAIRLINE_PX = 1.0
const GHOST_HAZE_PX = 3.5
const GHOST_HAZE_ALPHA = 0.05
const GHOST_CHUNK_PX = 26
const GHOST_TAPER_STEPS = 8
const TETHER_DASH = [0.35, 5.2]
const CONTINUATION_DASH = [6, 4.5]
const SIGHTLINE_DASH = [3.5, 4]
const SIGHTLINE_SCALE = 1.68
const ROLL_SIGHTLINE_SCALE = 1.42
const BEAM_SCALE = 1.68
const GHOST_BEAM_SCALE = 2.4
const GHOST_TURN_RADIUS = 32
const HEAD_MIN_GAP_PX = 7
const HEAD_PX_PER_UNIT_FALLBACK = 2.15
const HEAD_HEIGHT_RATIO = 0.0031177
const HEAD_BLOOM = 0.6
const SAME_POS_EPS_SQ = 1e-8
const PIVOT_VERTEX_EPS = 1e-6
const TURN_RING_PITCH = 0.25

const HEAD_CONTOUR = Object.freeze([
    Object.freeze([6, 0, 0.5]),
    Object.freeze([2, -2, -0.2]),
    Object.freeze([-1, -4, -0.1]),
    Object.freeze([-2, -2, 0]),
    Object.freeze([0, 0, 0]),
    Object.freeze([-2, 2, 0]),
    Object.freeze([-1, 4, -0.1]),
    Object.freeze([2, 2, -0.2]),
])
const HEAD_KEEL = Object.freeze([2, 0, -0.8])

function paletteRgb(palette, key) {
    const rgb = palette[`${key}Rgb`]
    if (rgb) return rgb
    const fallback = palette.light ? FALLBACK_LIGHT_RGB : FALLBACK_DARK_RGB
    return parseHexRgb(palette[key]) ?? fallback[key]
}


const normalize3 = (v) => normalizeVec3(v, 1e-6)
const samePos = (a, b) => sameVec3(a, b, SAME_POS_EPS_SQ)

function headBasis(pose) {
    if (!pose?.position || !pose?.forward) return null
    const forward = normalize3(pose.forward)
    if (!forward) return null
    let up = pose.up ? normalize3(pose.up) : null
    let left = up ? normalize3(cross3(up, forward)) : null
    if (!left) {
        const ref = Math.abs(forward[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]
        left = normalize3(cross3(ref, forward))
    }
    if (!left) return null
    up = normalize3(cross3(forward, left))
    return { forward, left, up }
}

function headPoseFromTurn(turn) {
    if (turn.forward && turn.up) {
        return { position: turn.position, forward: turn.forward, up: turn.up }
    }
    const axis = turnAxis(turn)
    if (turn.rollOnly) {
        return { position: turn.position, forward: turn.forward ?? axis ?? [1, 0, 0], up: turn.end }
    }
    return { position: turn.position, forward: turn.end, up: turn.up ?? axis ?? [0, 0, 1] }
}

function projectSegments(segments, project) {
    const out = []
    if (!segments?.length) return out
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]
        const line = project(seg.from, seg.to)
        if (line) out.push(line)
    }
    return out
}

function resolveHalo(palette, frameId, inkOf) {
    const strokeInk = frameId != null ? inkOf?.(frameId) : null
    return strokeInk && strokeInk !== 'silver' ? strokeInk : palette.sun
}

const PEER_LILAC = Object.freeze([222, 201, 236])
const PEER_PLUM = Object.freeze([114, 85, 138])
export const peerCueRgb = palette => palette.light ? PEER_PLUM : PEER_LILAC

function resolvePeerTint(palette, tint) {
    const fallbackRgb = peerCueRgb(palette)
    const fallbackColor = rgbStr(fallbackRgb)
    if (!tint) return { rgb: fallbackRgb, color: fallbackColor }
    return { rgb: resolveColorRgb(tint, fallbackRgb), color: tint }
}

function solidPaint(rgb, color, alpha) {
    return { kind: 'solid', rgb, color, alpha }
}

function paintTint(stops, alpha, fallback) {
    const list = stops.length >= 3 ? stops : [stops[0], [0, stops[0][1], stops[0][2]], stops[stops.length - 1]]
    const [s0, s1, s2] = list
    return {
        rgb: s0[1],
        color: fallback?.color,
        stops: {
            rgb0: s0[1], rgb1: s2[1],
            a0: s0[2], stop1: s1[0], a1: s1[2], a2: s2[2],
            fallbackAlpha: fallback && alpha > 0 ? fallback.alpha / alpha : 0,
        },
    }
}

function linearPaint(from, to, stops, alpha, fallback) {
    const dist = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (!(dist > 2)) return fallback
    const tint = paintTint(stops, alpha, fallback)
    return { rgb: tint.rgb, color: tint.color, alpha, linear: { from, to, ...tint.stops } }
}

export function radialPaint(center, r1, stops, alpha, fallback = null) {
    if (!(r1 > 2)) return fallback
    const tint = paintTint(stops, alpha, fallback)
    return { rgb: tint.rgb, color: tint.color, alpha, radial: { center, r0: 0, r1, ...tint.stops } }
}

function haloRgbOf(halo, palette) {
    if (halo === palette.sun) return paletteRgb(palette, 'sun')
    return resolveColorRgb(halo, paletteRgb(palette, 'sun'))
}

export function canvas2dSink(drawCtx) {
    let drew = false
    let lastDash = '[]'
    const setDash = (ctx, dash) => {
        const key = dash?.length ? dash.join(',') : '[]'
        if (key === lastDash) return
        lastDash = key
        ctx.setLineDash(dash ?? [])
    }
    const ctxOf = () => { drew = true; return drawCtx() }
    const addStops = (grad, g) => {
        grad.addColorStop(0, rgbaStr(g.rgb0, g.a0))
        if (g.stop1 > 0 && g.stop1 < 1) {
            grad.addColorStop(g.stop1, rgbaStr([
                g.rgb0[0] + (g.rgb1[0] - g.rgb0[0]) * g.stop1,
                g.rgb0[1] + (g.rgb1[1] - g.rgb0[1]) * g.stop1,
                g.rgb0[2] + (g.rgb1[2] - g.rgb0[2]) * g.stop1,
            ], g.a1))
        }
        grad.addColorStop(1, rgbaStr(g.rgb1, g.a2))
    }
    const paintStyle = (ctx, spec, slot) => {
        if (!spec) return false
        const g = spec.linear ?? spec.radial
        if (spec.linear && typeof ctx.createLinearGradient === 'function') {
            const grad = ctx.createLinearGradient(g.from[0], g.from[1], g.to[0], g.to[1])
            addStops(grad, g)
            ctx[slot] = grad
            ctx.globalAlpha = spec.alpha
            return true
        }
        if (spec.radial && typeof ctx.createRadialGradient === 'function') {
            const grad = ctx.createRadialGradient(g.center[0], g.center[1], 0, g.center[0], g.center[1], g.r1)
            addStops(grad, g)
            ctx[slot] = grad
            ctx.globalAlpha = spec.alpha
            return true
        }
        const alpha = spec.alpha * (g ? g.fallbackAlpha : 1)
        if (!(alpha > 1e-6) || !spec.rgb) return false
        ctx[slot] = spec.color ?? rgbStr(spec.rgb)
        ctx.globalAlpha = alpha
        return true
    }
    const strokeBands = (ctx, list) => {
        for (let i = 0; i < list.length; i++) {
            ctx.lineWidth = list[i].width
            if (paintStyle(ctx, list[i].paint ?? list[i], 'strokeStyle')) ctx.stroke()
        }
    }
    return {
        get drew() { return drew },
        strokePolyline(runs, list = [], { dash = null, closed = false } = {}) {
            const ctx = ctxOf()
            ctx.lineCap = 'round'
            ctx.lineJoin = 'round'
            setDash(ctx, dash)
            ctx.beginPath()
            for (let r = 0; r < runs.length; r++) {
                const pts = runs[r]
                if (!pts.length) continue
                ctx.moveTo(pts[0][0], pts[0][1])
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
            }
            if (closed) ctx.closePath()
            strokeBands(ctx, list)
        },
        fillPoly(pts, { beforeStrokes = [], afterStrokes = [], fill = null, closed = true } = {}) {
            const ctx = ctxOf()
            ctx.lineCap = 'round'
            ctx.lineJoin = 'round'
            ctx.beginPath()
            if (pts.length) ctx.moveTo(pts[0][0], pts[0][1])
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
            if (closed) ctx.closePath()
            strokeBands(ctx, beforeStrokes)
            if (paintStyle(ctx, fill, 'fillStyle')) ctx.fill()
            strokeBands(ctx, afterStrokes)
        },
        fillDisc(center, radius, { paint = null } = {}) {
            const ctx = ctxOf()
            if (!paintStyle(ctx, paint, 'fillStyle')) return
            ctx.beginPath()
            ctx.arc(center[0], center[1], radius, 0, Math.PI * 2)
            ctx.fill()
        },
    }
}

function bucketRun(buckets, points, length, fadeFrom) {
    if (length < MIN_ARTIFACT_PX) return
    if (fadeFrom === 'end') points.reverse()
    const pitch = Math.max(GHOST_CHUNK_PX, length / GHOST_TAPER_STEPS)
    let band = 0
    let part = [points[0]]
    let distance = 0
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i]
        const dx = b[0] - a[0], dy = b[1] - a[1]
        const span = Math.sqrt(dx * dx + dy * dy)
        if (span === 0) continue
        const end = distance + span
        while (band + 1 < GHOST_TAPER_STEPS && (band + 1) * pitch < end) {
            const t = ((band + 1) * pitch - distance) / span
            const cut = t === 0 ? a : [a[0] + t * dx, a[1] + t * dy]
            if (cut !== a) part.push(cut)
            buckets[band] ??= []
            buckets[band++].push(part)
            part = [cut]
        }
        part.push(b)
        distance = end
    }
    buckets[band] ??= []
    buckets[band].push(part)
}

function prepareGhostRibbon(segments, project) {
    const buckets = []
    let points = null, length = 0, fadeFrom
    const flush = () => {
        if (points) bucketRun(buckets, points, length, fadeFrom)
        points = null
        length = 0
    }
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]
        const line = project(seg.from, seg.to)
        if (!line) {
            flush()
            continue
        }
        const [a, b] = line
        const tail = points?.[points.length - 1]
        if (tail && (seg.breakBefore || tail[0] !== a[0] || tail[1] !== a[1] ||
            !sameVec3(segments[i - 1].to, seg.from, 0))) flush()
        if (!points) {
            points = [a]
            fadeFrom = seg.fadeFrom
        }
        points.push(b)
        const dx = b[0] - a[0], dy = b[1] - a[1]
        length += Math.sqrt(dx * dx + dy * dy)
    }
    flush()
    return buckets
}

function paintGhostRibbon(sink, buckets, palette, intensity) {
    const moonRgb = paletteRgb(palette, 'moon')
    const core = palette.light ? 0.55 : 0.50
    const floor = palette.light ? 0.24 : 0.10
    for (let i = 0; i < buckets.length; i++) {
        const runs = buckets[i]
        const u = (i + 0.5) / GHOST_TAPER_STEPS
        const taper = floor + (1 - floor) * Math.pow(1 - u, 1.35)
        const bands = [{
            width: GHOST_HAIRLINE_PX,
            paint: solidPaint(moonRgb, palette.moon, core * taper * intensity),
        }]
        if (!palette.light) {
            bands.unshift({
                width: GHOST_HAZE_PX,
                paint: solidPaint(moonRgb, palette.moon, GHOST_HAZE_ALPHA * taper * intensity),
            })
        }
        sink.strokePolyline(runs, bands)
    }
}

function wetStrokes(segments, project) {
    const strokes = []
    let group
    for (const { from, to, color, thickness } of segments) {
        if (color === 'transparent' || color === '#00000000') continue
        const line = project(from, to)
        if (!line) continue
        const [[x, y], [u, v]] = line
        if (x === u && y === v) continue
        if (!group || group.color !== color || group.thickness !== thickness) {
            group = { color, thickness, runs: [], left: x, right: x, top: y, bottom: y }
            strokes.push(group)
        }
        group.left = Math.min(group.left, x, u)
        group.right = Math.max(group.right, x, u)
        group.top = Math.min(group.top, y, v)
        group.bottom = Math.max(group.bottom, y, v)
        const tail = group.runs.at(-1)
        const tip = tail?.at(-1)
        if (tip && tip[0] === x && tip[1] === y) tail.push(line[1])
        else group.runs.push([line[0], line[1]])
    }
    return strokes
}

function paintWet(strokes, { sink, palette, intensity }, fallback) {
    for (const { runs, color, thickness, left, right, top, bottom } of strokes) {
        const pigment = color ?? fallback ?? palette.ink
        const rgb = resolveColorRgb(pigment, paletteRgb(palette, 'ink'))
        const gleam = rgb.map(c => Math.round(c + (255 - c) * .78))
        const space = Math.min(1, Math.sqrt(12 / runs.length))
        const width = Math.min(48, Math.max(1.2, thickness ?? 2)) * (.65 + .35 * space)
        const shine = linearPaint([left, top], [right, bottom], [
            [0, gleam, .08], [.64, gleam, .64], [1, gleam, .12],
        ], intensity * space, solidPaint(gleam, rgbStr(gleam), .22 * intensity * space))
        sink.strokePolyline(runs, [
            { width: width + .85, paint: solidPaint(rgb, pigment, .15 * intensity * space) },
            { width, paint: solidPaint(rgb, pigment, (.49 + .25 * space) * intensity) },
            { width: Math.min(.92, width * .35), paint: shine },
        ])
    }
}

function spreadGlow(bands, spread, count = bands.length - 1) {
    if (spread === 1) return
    for (let i = 0; i < count; i++) {
        bands[i].width *= spread
        bands[i].paint.alpha *= spread
    }
}

function paintRadiantSegments(sink, projected, palette, { intensity, halo, tone = 'hearth', progress = 0, spread = 1, continuous = false }) {
    if (!projected.length || intensity <= 1e-3) return
    const isKindle = tone === 'kindle'
    const sunRgb = paletteRgb(palette, 'sun')
    const moonRgb = paletteRgb(palette, 'moon')
    const inkRgb = paletteRgb(palette, 'ink')
    const ackRgb = paletteRgb(palette, 'ack')
    const haloRgb = haloRgbOf(halo, palette)

    if (tone === 'receding') {
        sink.strokePolyline(projected, [{
            width: 3.2, paint: solidPaint(paletteRgb(palette, 'base'), palette.base, .56 * intensity),
        }])
        return
    }

    if (tone === 'ash') {
        const bands = []
        if (!palette.light) {
            bands.push({ width: 4.2 * spread, paint: solidPaint(sunRgb, palette.sun, 0.12 * intensity * (1 - 0.45 * progress)) })
        }
        bands.push({
            width: 1.35,
            paint: solidPaint(palette.light ? inkRgb : moonRgb, palette.light ? palette.ink : palette.moon,
                (palette.light ? 0.52 : 0.58) * intensity),
        })
        sink.strokePolyline(projected, bands, { dash: GHOST_DASH })
        return
    }


    if (tone === 'ghost-tether' || tone === 'ghost-tether-soft') {
        const core = tone === 'ghost-tether-soft' ? (palette.light ? 0.36 : 0.38) : 0.48
        const glow = core * 0.25
        const bands = palette.light
            ? [{ width: 1.3, paint: solidPaint(moonRgb, palette.moon, core * intensity) }]
            : [
                { width: 2.6, paint: solidPaint(moonRgb, palette.moon, glow * intensity) },
                { width: 1.3, paint: solidPaint(moonRgb, palette.moon, core * intensity) },
            ]
        sink.strokePolyline(projected, bands, { dash: TETHER_DASH })
        return
    }

    if (tone === 'continuation') {
        const filament = haloRgb.map((c, i) => Math.round(.64 * c + .36 * inkRgb[i]))
        const bands = [
            { width: palette.light ? 3 : 5, paint: solidPaint(haloRgb, halo, .08 * intensity) },
            { width: 1, paint: solidPaint(filament, rgbStr(filament), .74 * intensity) },
        ]
        sink.strokePolyline(projected, bands, continuous ? undefined : { dash: CONTINUATION_DASH })
        return
    }

    if (tone === 'peer') {
        const { rgb: peerRgb, color: peerColor } = resolvePeerTint(palette, halo)
        const bands = palette.light
            ? [{ width: 1.35, paint: solidPaint(peerRgb, peerColor, 0.54 * intensity) }]
            : [
                { width: 5.0, paint: solidPaint(peerRgb, peerColor, 0.085 * intensity) },
                { width: 1.35, paint: solidPaint(peerRgb, peerColor, 0.58 * intensity) },
            ]
        sink.strokePolyline(projected, bands)
        return
    }

    const bands = []
    if (palette.light) {
        bands.push({ width: isKindle ? 8 + 3.5 * progress : 7.5, paint: solidPaint(haloRgb, halo, (isKindle ? 0.21 : 0.14) * intensity) })
        bands.push({ width: isKindle ? 3.9 : 3.3, paint: solidPaint(sunRgb, palette.sun, (isKindle ? 0.42 : 0.32) * intensity) })
        bands.push({
            width: isKindle ? 2.3 : 1.9,
            paint: solidPaint(isKindle ? ackRgb : sunRgb, isKindle ? palette.ack : palette.sun, (isKindle ? 0.90 : 0.84) * intensity),
        })
    } else {
        bands.push({ width: isKindle ? 17 + 6 * progress : 16, paint: solidPaint(sunRgb, palette.sun, (isKindle ? 0.085 : 0.052) * intensity) })
        bands.push({ width: isKindle ? 9.8 + 3 * progress : 9.4, paint: solidPaint(sunRgb, palette.sun, (isKindle ? 0.17 : 0.115) * intensity) })
        bands.push({
            width: isKindle ? 4.8 : 4.5,
            paint: solidPaint(isKindle ? ackRgb : haloRgb, isKindle ? palette.ack : halo, (isKindle ? 0.46 : 0.32) * intensity),
        })
        bands.push({ width: isKindle ? 1.95 : 1.75, paint: solidPaint(moonRgb, palette.moon, (isKindle ? 0.96 : 0.91) * intensity) })
    }
    spreadGlow(bands, spread)
    sink.strokePolyline(projected, bands)
}

function sampleAxisScale(position, axes, origin, projectPoint) {
    let best = 0
    for (const step of [1, 10, 0.1, 50]) {
        for (let i = 0; i < axes.length; i++) {
            const dir = axes[i]
            if (!dir) continue
            const tip = projectPoint([
                position[0] + dir[0] * step,
                position[1] + dir[1] * step,
                position[2] + dir[2] * step,
            ])
            if (!tip) continue
            const px = Math.hypot(tip[0] - origin[0], tip[1] - origin[1])
            if (px > 1e-3) {
                const rate = px / step
                if (rate > best) best = rate
            }
        }
        if (best > 1e-4) return best
    }
    return best
}

function projectRayTip(position, dir, worldDist, projectPoint) {
    return projectPoint([
        position[0] + dir[0] * worldDist,
        position[1] + dir[1] * worldDist,
        position[2] + dir[2] * worldDist,
    ])
}

export function linearFadePaint(from, to, rgb, color, s0, o1, s1, s2, fallbackAlpha, intensity) {
    return linearPaint(from, to, [[0, rgb, s0], [o1, rgb, s1], [1, rgb, s2]], intensity,
        solidPaint(rgb, color, fallbackAlpha * intensity))
}

export function projectHeadPose(pose, projectPoint, {
    scaleFactor = 1,
    view = null,
    frameId = null,
    headScaleOf = null,
    knownPxPerWorld = 0,
} = {}) {
    const basis = headBasis(pose)
    if (!basis) return null
    const origin = projectPoint(pose.position)
    if (!origin) return null
    const { forward, left, up } = basis
    let worldUnit = scaleFactor === 1 ? (headScaleOf?.(frameId, pose.position) ?? 0) : 0
    if (!(worldUnit > 1e-6)) {
        const pxPerWorld = knownPxPerWorld > 1e-6
            ? knownPxPerWorld
            : sampleAxisScale(pose.position, [forward, left, up], origin, projectPoint)
        if (!(pxPerWorld > 1e-6)) return null
        const basePx = view?.height > 0
            ? Math.max(1.5, Math.min(3.4, view.height * HEAD_HEIGHT_RATIO))
            : HEAD_PX_PER_UNIT_FALLBACK
        worldUnit = (basePx * scaleFactor) / pxPerWorld
    }
    const [px, py, pz] = pose.position
    const mapLocal = (lx, ly, lz) => {
        const x = lx * worldUnit, y = ly * worldUnit, z = lz * worldUnit
        return projectPoint([
            px + x * forward[0] + y * left[0] + z * up[0],
            py + x * forward[1] + y * left[1] + z * up[1],
            pz + x * forward[2] + y * left[2] + z * up[2],
        ])
    }
    const contour = []
    for (let i = 0; i < HEAD_CONTOUR.length; i++) {
        const v = HEAD_CONTOUR[i]
        const pt = mapLocal(v[0], v[1], v[2])
        if (!pt) return null
        contour.push(pt)
    }
    const keelPt = mapLocal(HEAD_KEEL[0], HEAD_KEEL[1], HEAD_KEEL[2])
    const nose = contour[0]
    const notch = contour[4]
    const center = [
        notch[0] + (nose[0] - notch[0]) * 0.34,
        notch[1] + (nose[1] - notch[1]) * 0.34,
    ]
    const tailMid = [
        (contour[3][0] + contour[5][0]) * 0.5,
        (contour[3][1] + contour[5][1]) * 0.5,
    ]
    let span = 0
    for (let i = 0; i < contour.length; i++) {
        const d = Math.hypot(contour[i][0] - center[0], contour[i][1] - center[1])
        if (d > span) span = d
    }
    let keel = null
    if (keelPt) {
        const ax = nose[0] - notch[0], ay = nose[1] - notch[1]
        const aLen = Math.hypot(ax, ay)
        if (aLen > 1e-2) {
            const perp = Math.abs((keelPt[0] - notch[0]) * ay - (keelPt[1] - notch[1]) * ax) / aLen
            if (perp > 0.85) keel = keelPt
        }
    }
    return { origin, contour, keel, center, tailMid, span }
}

function paintProjectedHead(sink, geom, { palette, intensity, progress = 0, spread = 1, tone = 'hearth', compact = false, pool = true, halo = null }) {
    if (!geom || intensity <= 1e-3) return
    const { contour, keel, center, tailMid, span } = geom
    const nose = contour[0]
    const notch = contour[4]
    const isKindle = tone === 'kindle'
    const isGhost = tone === 'ghost'
    const sunRgb = paletteRgb(palette, 'sun')
    const ackRgb = paletteRgb(palette, 'ack')
    const moonRgb = paletteRgb(palette, 'moon')
    const ghostRgb = moonRgb
    const ghostColor = palette.moon
    const calm = isGhost ? (compact ? 0.56 : 0.78) : (compact ? 0.72 : 1)

    if (tone === 'wet') {
        const tint = halo ?? palette.sun
        const rgb = haloRgbOf(tint, palette)
        sink.fillPoly(contour, {
            closed: true,
            fill: linearPaint(tailMid, nose, [[0, rgb, .08], [.72, rgb, .36], [1, rgb, .82]],
                intensity, solidPaint(rgb, tint, .34 * intensity)),
            afterStrokes: [{ width: 1, paint: solidPaint(rgb, tint, .76 * intensity) }],
        })
        return
    }
    if (tone === 'continuation') {
        const tint = halo ?? palette.sun
        const rgb = haloRgbOf(tint, palette)
        sink.fillPoly(contour, {
            closed: true,
            fill: null,
            afterStrokes: [
                { width: 1.15, paint: solidPaint(rgb, tint, 0.82 * intensity) },
            ],
        })
        sink.fillDisc(center, 1.7, { paint: solidPaint(rgb, tint, 0.88 * intensity) })
        return
    }

    if (tone === 'peer') {
        const { rgb: peerRgb, color: peerColor } = resolvePeerTint(palette, halo)
        const peerCalm = compact ? 0.64 : 0.84
        if (pool && !palette.light) {
            const peerPoolR = Math.max(8, span * 1.45 * (compact ? 0.78 : 1))
            sink.fillDisc(center, peerPoolR, {
                paint: radialPaint(center, peerPoolR, [
                    [0, peerRgb, 0.16 * peerCalm],
                    [0.48, peerRgb, 0.06 * peerCalm],
                    [1, peerRgb, 0],
                ], intensity),
            })
        }
        const beforeStrokes = palette.light
            ? []
            : [{ width: compact ? 2.6 : 3.4, paint: solidPaint(peerRgb, peerColor, 0.12 * intensity * peerCalm) }]
        const bodyStops = [
            [0, peerRgb, (palette.light ? 0.05 : 0.08) * peerCalm],
            [1, peerRgb, (palette.light ? 0.14 : 0.20) * peerCalm],
        ]
        const bodyFallback = solidPaint(peerRgb, peerColor, (palette.light ? 0.09 : 0.14) * intensity * peerCalm)
        sink.fillPoly(contour, {
            fanOrigin: notch,
            beforeStrokes,
            fill: linearPaint(tailMid, nose, bodyStops, intensity, bodyFallback),
            afterStrokes: [{
                width: compact ? 1.0 : 1.2,
                paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.78 : 0.82) * intensity * peerCalm),
            }],
        })
        if (keel) {
            sink.fillPoly([nose, keel, notch], {
                fill: null,
                afterStrokes: [{
                    width: 0.9,
                    paint: solidPaint(peerRgb, peerColor, 0.45 * intensity * peerCalm),
                }],
            })
        }
        sink.strokePolyline([[notch, nose]], [{
            width: 0.85,
            paint: solidPaint(peerRgb, peerColor, 0.36 * intensity * peerCalm),
        }])
        return
    }

    const poolRgb = sunRgb
    const bloom = isGhost ? 1 : HEAD_BLOOM
    const poolR = spread * Math.max(9, span * (isKindle ? 2.15 + 0.55 * progress : (isGhost ? 1.55 : 1.85)) * (compact ? 0.78 : 1))
    if (pool) sink.fillDisc(center, poolR, {
        paint: radialPaint(center, poolR, [
            [0, poolRgb, (isKindle ? (palette.light ? 0.19 : 0.34) : (isGhost ? (palette.light ? 0.10 : 0.22) : (palette.light ? 0.13 : 0.24))) * calm * bloom],
            [palette.light ? 0.5 : 0.45, isGhost ? moonRgb : poolRgb, (isKindle ? (palette.light ? 0.07 : 0.14) : (isGhost ? (palette.light ? 0.03 : 0.09) : (palette.light ? 0.045 : 0.095))) * calm * bloom],
            [1, isGhost ? moonRgb : poolRgb, 0],
        ], intensity),
    })

    const hollowGhost = isGhost && !pool
    const outer = hollowGhost && palette.light ? null : {
        width: hollowGhost
            ? (compact ? 2.4 : 3.2)
            : palette.light
                ? (compact ? 3.2 : (isKindle ? 5.0 + 1.4 * progress : 4.0))
                : (compact ? 4.4 : (isKindle ? 7.4 + 2.0 * progress : 6.0)),
        paint: isGhost
            ? solidPaint(ghostRgb, ghostColor, (hollowGhost ? 0.11 : (palette.light ? 0.14 : 0.16)) * intensity * calm)
            : solidPaint(sunRgb, palette.sun, (isKindle ? (palette.light ? 0.28 : 0.22) : (palette.light ? 0.20 : 0.16)) * intensity * calm * bloom),
    }
    const mid = (palette.light || isGhost) ? null : {
        width: compact ? 2.4 : (isKindle ? 3.6 : 3.0),
        paint: solidPaint(isKindle ? ackRgb : sunRgb, isKindle ? palette.ack : palette.sun, (isKindle ? 0.54 : 0.42) * intensity * calm * bloom),
    }
    const core = {
        width: hollowGhost
            ? (compact ? 0.95 : 1.1)
            : isGhost
                ? (compact ? 1.0 : 1.1)
                : (compact ? 1.25 : (isKindle ? 1.75 : 1.45)),
        paint: isGhost
            ? solidPaint(ghostRgb, ghostColor, (hollowGhost ? (palette.light ? 0.72 : 0.78) : (palette.light ? 0.84 : 0.90)) * intensity * calm)
            : solidPaint(
                palette.light ? (isKindle ? ackRgb : sunRgb) : moonRgb,
                palette.light ? (isKindle ? palette.ack : palette.sun) : palette.moon,
                (palette.light ? (isKindle ? 0.94 : 0.88) : (isKindle ? 0.96 : 0.92)) * intensity),
    }
    const bodyStops = hollowGhost
        ? [[0, ghostRgb, (palette.light ? 0.015 : 0.025) * calm], [1, ghostRgb, (palette.light ? 0.04 : 0.065) * calm]]
        : isGhost
            ? [[0, ghostRgb, (palette.light ? 0.06 : 0.10) * calm], [1, ghostRgb, (palette.light ? 0.18 : 0.28) * calm]]
            : (palette.light
                ? [[0, sunRgb, (isKindle ? 0.12 : 0.08) * calm], [1, ackRgb, (isKindle ? 0.34 : 0.24) * calm]]
                : [[0, sunRgb, (isKindle ? 0.18 : 0.13) * calm], [1, moonRgb, (isKindle ? 0.50 : 0.35) * calm]])
    const bodyFallback = hollowGhost
        ? solidPaint(ghostRgb, ghostColor, (palette.light ? 0.03 : 0.045) * intensity * calm)
        : isGhost
            ? solidPaint(ghostRgb, ghostColor, (palette.light ? 0.13 : 0.20) * intensity * calm)
            : solidPaint(
                palette.light ? ackRgb : moonRgb,
                palette.light ? palette.ack : palette.moon,
                (palette.light ? 0.20 : 0.28) * intensity * calm)

    const beforeStrokes = []
    if (outer) beforeStrokes.push(outer)
    if (mid) beforeStrokes.push(mid)
    spreadGlow(beforeStrokes, spread, beforeStrokes.length)

    sink.fillPoly(contour, {
        fanOrigin: notch,
        beforeStrokes,
        fill: linearPaint(tailMid, nose, bodyStops, intensity, bodyFallback),
        afterStrokes: [core],
    })

    if (!hollowGhost) {
        sink.fillPoly([nose, contour[1], contour[7]], {
            fill: isGhost
                ? solidPaint(ghostRgb, ghostColor, (palette.light ? 0.14 : 0.22) * intensity * calm)
                : solidPaint(
                    palette.light ? ackRgb : moonRgb,
                    palette.light ? palette.ack : palette.moon,
                    (palette.light ? (isKindle ? 0.22 : 0.16) : (isKindle ? 0.32 : 0.22)) * intensity * calm),
        })
    }

    if (keel) {
        sink.fillPoly([nose, keel, notch], {
            fill: hollowGhost
                ? null
                : isGhost
                    ? solidPaint(ghostRgb, ghostColor, 0.12 * intensity * calm)
                    : solidPaint(sunRgb, palette.sun, (palette.light ? 0.18 : 0.22) * intensity * calm),
            afterStrokes: [{
                width: hollowGhost ? 0.85 : 1.15,
                paint: isGhost
                    ? solidPaint(ghostRgb, ghostColor, (hollowGhost ? 0.44 : 0.60) * intensity * calm)
                    : solidPaint(palette.light ? sunRgb : ackRgb, palette.light ? palette.sun : palette.ack, 0.72 * intensity * calm),
            }],
        })
    }

    sink.strokePolyline([[notch, nose]], [{
        width: hollowGhost ? 0.8 : 0.95,
        paint: isGhost
            ? solidPaint(ghostRgb, ghostColor, (hollowGhost ? 0.34 : 0.48) * intensity * calm)
            : solidPaint(
                palette.light ? ackRgb : moonRgb,
                palette.light ? palette.ack : palette.moon,
                (isKindle ? 0.62 : 0.46) * intensity * calm),
    }])
}

export function projectTurnArc(turn, origin, radiusPx, projectPoint, scaleFactor = 1, knownPxPerWorld = 0) {
    const pxPerWorld = knownPxPerWorld > 1e-6
        ? knownPxPerWorld
        : sampleAxisScale(turn.position, [turn.start, turn.tangent], origin, projectPoint)
    if (!(pxPerWorld > 1e-6)) return null
    const worldR = (radiusPx * scaleFactor) / pxPerWorld
    const absAngle = Math.abs(turn.angleRad)
    const fullTurn = absAngle >= Math.PI * 2 - 1e-3
    const sweep = fullTurn
        ? Math.sign(turn.angleRad || 1) * Math.min(absAngle, Math.PI * 4)
        : turn.angleRad
    const steps = Math.max(10, Math.min(48, Math.ceil(Math.abs(sweep) / (Math.PI / 16))))
    const pts = []
    const axis = turnAxis(turn)
    if (!axis) return null

    for (let i = 0; i <= steps; i++) {
        const u = i / steps
        const r = fullTurn ? worldR * (0.80 + 0.20 * u) : worldR
        const pt = projectRayTip(turn.position, sweep3(turn.start, axis, u * sweep), r, projectPoint)
        if (pt) pts.push(pt)
    }
    return pts.length >= 2 ? { pts, worldR, pxPerWorld } : null
}

function projectBeamCone(origin, beamEnd, rollOnly) {
    if (rollOnly || !beamEnd) return { coneL: null, coneR: null }
    const bdx = beamEnd[0] - origin[0], bdy = beamEnd[1] - origin[1]
    const bLen = Math.hypot(bdx, bdy)
    if (!(bLen > 4)) return { coneL: null, coneR: null }
    const spread = Math.min(13, Math.max(4.5, bLen * 0.21))
    const px = (-bdy / bLen) * spread, py = (bdx / bLen) * spread
    return {
        coneL: [beamEnd[0] + px, beamEnd[1] + py],
        coneR: [beamEnd[0] - px, beamEnd[1] - py],
    }
}

function projectTurnGuide(turn, origin, radius, headScale, projectPoint, {
    view = null,
    frameId = null,
    headScaleOf = null,
    arrival = false,
    pose,
    beamScale = BEAM_SCALE,
    showZeroBeam = false,
} = {}) {
    const absAngle = Math.abs(turn.angleRad)
    const arc = absAngle >= 1e-4 ? projectTurnArc(turn, origin, radius, projectPoint, 1) : null
    const head = pose === null ? null : projectHeadPose(pose ?? headPoseFromTurn(turn), projectPoint, {
        scaleFactor: headScale,
        view,
        frameId,
        headScaleOf,
        knownPxPerWorld: arc?.pxPerWorld ?? 0,
    })
    if (!arc) {
        let beamEnd = null
        let coneL = null
        let coneR = null
        if (showZeroBeam && !turn.rollOnly) {
            const pxPerWorld = sampleAxisScale(turn.position, [turn.end, turn.tangent, turn.up], origin, projectPoint)
            if (pxPerWorld > 1e-6) {
                const worldR = radius / pxPerWorld
                beamEnd = projectRayTip(turn.position, turn.end, worldR * beamScale, projectPoint)
                const cone = projectBeamCone(origin, beamEnd, false)
                coneL = cone.coneL
                coneR = cone.coneR
            }
        }
        return {
            turn,
            origin,
            arcPts: null,
            beamEnd,
            beamScale,
            coneL,
            coneR,
            head,
            arrival,
            fullTurn: absAngle >= Math.PI * 2 - 1e-3,
        }
    }

    const { pts: arcPts, worldR, pxPerWorld } = arc
    const first = arcPts[0]
    const last = arcPts[arcPts.length - 1]
    const prev = arcPts[arcPts.length - 2]
    const sightScale = turn.rollOnly ? ROLL_SIGHTLINE_SCALE : SIGHTLINE_SCALE
    const sightEnd = projectRayTip(turn.position, turn.start, worldR * sightScale, projectPoint) ?? first
    const beamEnd = turn.rollOnly
        ? last
        : (projectRayTip(turn.position, turn.end, worldR * beamScale, projectPoint) ?? last)
    const innerPts = turn.rollOnly
        ? (projectTurnArc(turn, origin, radius, projectPoint, 0.68, pxPerWorld)?.pts ?? null)
        : null

    let maxR = 0
    for (let i = 0; i < arcPts.length; i++) {
        const d = Math.hypot(arcPts[i][0] - origin[0], arcPts[i][1] - origin[1])
        if (d > maxR) maxR = d
    }

    let chev = null
    const tdx = last[0] - prev[0], tdy = last[1] - prev[1]
    const tLen = Math.hypot(tdx, tdy)
    if (tLen > 1e-2) {
        const ux = tdx / tLen, uy = tdy / tLen
        const nx = -uy, ny = ux
        const c = Math.max(3.8, Math.min(6.0, radius * 0.22))
        chev = [
            [last[0] - ux * c + nx * c * 0.65, last[1] - uy * c + ny * c * 0.65],
            last,
            [last[0] - ux * c - nx * c * 0.65, last[1] - uy * c - ny * c * 0.65],
        ]
    }

    const { coneL, coneR } = projectBeamCone(origin, beamEnd, turn.rollOnly)

    return {
        turn,
        origin,
        arcPts,
        innerPts,
        sightScale,
        sightEnd,
        beamEnd,
        beamScale,
        maxR,
        chev,
        coneL,
        coneR,
        head,
        arrival,
        fullTurn: absAngle >= Math.PI * 2 - 1e-3,
    }
}

function paintTurnBeam(sink, { origin, head, beamEnd, beamScale, coneL, coneR }, { palette, intensity, accentRgb, accentColor, coreRgb, coreColor }) {
    if (!beamEnd) return
    let beamFrom = origin
    if (head) {
        const nose = head.contour[0]
        const bdx = beamEnd[0] - origin[0], bdy = beamEnd[1] - origin[1]
        const ndx = nose[0] - origin[0], ndy = nose[1] - origin[1]
        const bSq = bdx * bdx + bdy * bdy
        const proj = ndx * bdx + ndy * bdy
        if (bSq > 16 && proj > 0 && proj < bSq * 0.85) beamFrom = nose
    }
    const scale = beamScale > 1 ? beamScale : BEAM_SCALE
    const beamArcStop = Math.min(0.75, Math.max(0.25, (1 / scale - 0.18) / 0.82))
    if (coneL && coneR) {
        sink.fillPoly([beamFrom, coneL, coneR], {
            fill: linearFadePaint(beamFrom, beamEnd, accentRgb, accentColor,
                palette.light ? 0.12 : 0.17, beamArcStop, palette.light ? 0.15 : 0.20, 0,
                palette.light ? 0.11 : 0.15, intensity),
        })
    }
    if (!palette.light) {
        sink.strokePolyline([[beamFrom, beamEnd]], [{
            width: 8.8,
            paint: linearFadePaint(beamFrom, beamEnd, accentRgb, accentColor, 0.14, beamArcStop, 0.18, 0, 0.14, intensity),
        }])
    }
    sink.strokePolyline([[beamFrom, beamEnd]], [{
        width: palette.light ? 4.2 : 4.0,
        paint: linearFadePaint(beamFrom, beamEnd, accentRgb, accentColor,
            palette.light ? 0.28 : 0.40, beamArcStop, palette.light ? 0.34 : 0.50, 0,
            palette.light ? 0.28 : 0.40, intensity),
    }])
    sink.strokePolyline([[beamFrom, beamEnd]], [{
        width: 1.65,
        paint: linearFadePaint(beamFrom, beamEnd, coreRgb, coreColor,
            palette.light ? 0.88 : 0.90, beamArcStop, palette.light ? 0.94 : 0.96,
            palette.light ? 0.10 : 0.06, 0.92, intensity),
    }])
}

function paintProjectedTurnGuide(sink, geom, { palette, intensity, progress = 0, spread = 1, isFlash = false, compact = false, tone = null, color = null }) {
    const { turn, origin, arcPts, head } = geom
    const sunRgb = paletteRgb(palette, 'sun')
    const moonRgb = paletteRgb(palette, 'moon')
    const ackRgb = paletteRgb(palette, 'ack')
    const inkRgb = paletteRgb(palette, 'ink')

    let accentRgb = sunRgb
    let accentColor = palette.sun
    let coreRgb = palette.light ? ackRgb : moonRgb
    let coreColor = palette.light ? palette.ack : palette.moon
    let arcAccentRgb = turn.rollOnly ? sunRgb : ackRgb
    let arcAccentColor = turn.rollOnly ? palette.sun : palette.ack
    if (tone === 'continuation' || tone === 'wet') {
        accentColor = color ?? palette.sun
        accentRgb = haloRgbOf(accentColor, palette)
        arcAccentRgb = accentRgb
        arcAccentColor = accentColor
    } else if (tone === 'ghost') {
        accentRgb = moonRgb
        accentColor = palette.moon
        coreRgb = moonRgb
        coreColor = palette.moon
        arcAccentRgb = moonRgb
        arcAccentColor = palette.moon
    } else if (tone === 'peer') {
        const peer = resolvePeerTint(palette, color)
        accentRgb = peer.rgb
        accentColor = peer.color
        coreRgb = peer.rgb
        coreColor = peer.color
        arcAccentRgb = peer.rgb
        arcAccentColor = peer.color
    }

    if (arcPts) {
        const { innerPts, sightScale, sightEnd, beamEnd, maxR, chev } = geom

        const sectorRgb = turn.rollOnly ? (palette.light ? accentRgb : moonRgb) : accentRgb
        const sectorColor = turn.rollOnly ? (palette.light ? accentColor : palette.moon) : accentColor
        sink.fillPoly([origin, ...arcPts], {
            fanOrigin: origin,
            fullTurn: geom.fullTurn === true,
            fill: radialPaint(origin, maxR, [
                [0, sectorRgb, palette.light ? 0.14 : 0.22],
                [0.55, sectorRgb, palette.light ? 0.06 : 0.09],
                [1, sectorRgb, palette.light ? 0.17 : 0.28],
            ], intensity, solidPaint(sectorRgb, sectorColor, (palette.light ? 0.12 : 0.16) * intensity)),
        })

        if (innerPts) {
            sink.strokePolyline([innerPts], [{ width: 1.05, paint: solidPaint(accentRgb, accentColor, 0.56 * intensity) }])
        }

        const arcStop = Math.min(0.85, 1 / sightScale)
        if (!palette.light) {
            sink.strokePolyline([[origin, sightEnd]], [{
                width: 3.8,
                paint: linearFadePaint(origin, sightEnd, accentRgb, accentColor, 0.22, arcStop, 0.24, 0, 0.2, intensity),
            }], { dash: SIGHTLINE_DASH })
        }
        const rayColor = palette.light ? palette.ink : palette.moon
        const rayRgb = palette.light ? inkRgb : moonRgb
        sink.strokePolyline([[origin, sightEnd]], [{
            width: 1.35,
            paint: linearFadePaint(origin, sightEnd, rayRgb, rayColor,
                palette.light ? 0.64 : 0.74, arcStop, palette.light ? 0.68 : 0.78, palette.light ? 0.10 : 0.08,
                palette.light ? 0.58 : 0.66, intensity),
        }], { dash: SIGHTLINE_DASH })

        const arcBands = palette.light
            ? [
                { width: 5.0, paint: solidPaint(accentRgb, accentColor, 0.24 * intensity) },
                { width: 1.8, paint: solidPaint(arcAccentRgb, arcAccentColor, 0.88 * intensity) },
            ]
            : [
                { width: 12.5, paint: solidPaint(accentRgb, accentColor, 0.075 * intensity) },
                { width: 7.2, paint: solidPaint(accentRgb, accentColor, 0.17 * intensity) },
                { width: 3.4, paint: solidPaint(arcAccentRgb, arcAccentColor, 0.48 * intensity) },
                { width: 1.55, paint: solidPaint(coreRgb, coreColor, 0.92 * intensity) },
            ]
        spreadGlow(arcBands, spread)
        sink.strokePolyline([arcPts], arcBands, { dash: [] })

        if (turn.rollOnly) {
            const bands = []
            if (!palette.light) {
                bands.push({ width: 4.4, paint: solidPaint(accentRgb, accentColor, 0.28 * intensity) })
            }
            bands.push({
                width: 1.55,
                paint: solidPaint(coreRgb, coreColor, 0.90 * intensity),
            })
            sink.strokePolyline([[origin, beamEnd]], bands)
        } else {
            paintTurnBeam(sink, geom, { palette, intensity, accentRgb, accentColor, coreRgb, coreColor })
        }

        if (chev) {
            sink.strokePolyline([chev], [{
                width: 1.5,
                paint: solidPaint(coreRgb, coreColor, 0.95 * intensity),
            }])
        }
    } else if (!turn.rollOnly && geom.beamEnd) {
        paintTurnBeam(sink, geom, { palette, intensity, accentRgb, accentColor, coreRgb, coreColor })
    }

    if (head) {
        paintProjectedHead(sink, head, {
            palette,
            intensity,
            progress,
            spread,
            tone: tone ?? (isFlash ? 'kindle' : 'hearth'),
            compact,
            pool: tone ? false : geom.arrival === true,
            halo: color,
        })
    }
}

function paintCueLayer(env, { envelope, count, solve, unstable = null, build, draw }) {
    if (!count) return
    const intensity = envelope.intensity(env.now)
    if (intensity <= 1e-3) return
    const items = solve(env, { unstable }, build)
    if (!items.length) return
    draw(items, {
        env,
        intensity,
        palette: env.palette ?? readCuePalette(),
        sink: env.sink ?? canvas2dSink(env.drawCtx),
        progress: envelope.progress(env.now),
        spread: envelope.spread?.(env.now) ?? 1,
    })
}

export function radiusForTurnCount(count) {
    if (count <= 4) return 28
    if (count <= 12) return 22
    if (count <= 24) return 17
    return 15
}

function headScaleForCount(count) {
    if (count <= 4) return 1
    if (count <= 12) return 0.78
    return 0.62
}

export function makeStrokeLayer({ segments, tone = 'hearth', envelope, frameId = null, color = null, halo = null, continuous = false }) {
    const list = segments ?? []
    const solve = createSolve()
    const explicitTint = color ?? halo
    return Object.freeze({
        kind: 'stroke-layer',
        tone,
        segments: list,
        envelope,
        active: (now) => list.length > 0 && envelope.active(now),
        animating: (now) => list.length > 0 && envelope.animating(now),
        paint(env) {
            paintCueLayer(env, {
                envelope,
                count: list.length,
                solve,
                build: (e) => {
                    if (tone === 'wet') return wetStrokes(list, e.project)
                    if (tone === 'ghost') return prepareGhostRibbon(list, e.project)
                    const projected = projectSegments(list, e.project)
                    return continuous ? projected : admitStrokes(projected)
                },
                draw: (items, parts) => {
                    if (tone === 'ghost') return paintGhostRibbon(parts.sink, items, parts.palette, parts.intensity)
                    const resolvedHalo = explicitTint ?? (tone === 'peer' ? null : resolveHalo(parts.palette, frameId, parts.env.inkOf))
                    if (tone === 'wet') return paintWet(items, parts, explicitTint ?? (parts.palette.light ? parts.palette.ink : 'silver'))
                    paintRadiantSegments(parts.sink, items, parts.palette, {
                        intensity: parts.intensity,
                        halo: resolvedHalo,
                        tone, continuous,
                        progress: parts.progress,
                        spread: parts.spread,
                    })
                },
            })
        },
    })
}

function relationSpans(spans, project) {
    const entries = []
    for (const { from, to, directed } of spans) {
        const line = project(from, to)
        if (!line) continue
        if (Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]) < MIN_ARTIFACT_PX) continue
        entries.push({ line, directed: directed === true })
    }
    return entries
}

const trimAt = (point, clearance) => {
    const pin = clearance?.nearest(point, ['pin'])
    return pin && pin.distance <= 1 && pin.r > 0 ? pin.r + 1 : 0
}

function relationLines(entries, clearance = null) {
    const lines = []
    for (const { line, directed } of entries) {
        const [[x, y], [u, v]] = line
        const length = Math.hypot(u - x, v - y)
        const start = clearance ? trimAt([x, y], clearance) : 0
        const end = clearance ? trimAt([u, v], clearance) : 0
        let path = line, span = length
        if (start || end) {
            span = length - start - end
            if (!(span >= MIN_ARTIFACT_PX)) continue
            const ux = (u - x) / length, uy = (v - y) / length
            path = [[x + ux * start, y + uy * start], [u - ux * end, v - uy * end]]
        }
        lines.push(path)
        if (!directed || span < 12) continue
        const [[ax, ay], [bx, by]] = path
        const scale = Math.min(0.2, 6 / span)
        const dx = (bx - ax) * scale, dy = (by - ay) * scale
        const mx = (ax + bx) / 2, my = (ay + by) / 2
        lines.push([[mx - dx - dy * 0.6, my - dy + dx * 0.6], [mx, my], [mx - dx + dy * 0.6, my - dy - dx * 0.6]])
    }
    return lines
}
export function makeRelationLayer({ spans, envelope, tone, trimPins = false }) {
    const solve = createSolve()
    return {
        kind: 'relation-layer',
        active: envelope.active,
        animating: envelope.animating,
        paint(env) {
            paintCueLayer(env, {
                envelope, count: spans.length, solve,
                build: e => {
                    const entries = relationSpans(spans, e.project)
                    return trimPins ? entries : relationLines(entries)
                },
                draw(items, { sink, palette, intensity, env }) {
                    const lines = trimPins ? relationLines(items, env.clearance) : items
                    paintRadiantSegments(sink, lines, palette, {
                        tone, intensity, halo: tone === 'peer' ? null : palette.sun,
                    })
                },
            })
        },
    }
}

export function makeGlideLayer({ glides, envelope, frameId = null }) {
    return makeStrokeLayer({ segments: glides, tone: 'ash', envelope, frameId })
}

export function makeHeadLayer({
    heads,
    tone = 'hearth',
    envelope,
    frameId = null,
    pool = tone !== 'ghost' && tone !== 'peer',
    scale = null,
    gapPx = HEAD_MIN_GAP_PX,
    guard = null,
    halo = null,
    color = null,
}) {
    const list = heads ?? []
    const solve = createSolve()
    const scaleFactor = Number.isFinite(scale) && scale > 0 ? scale : headScaleForCount(list.length)
    const compact = list.length > 8
    const explicitTint = color ?? halo
    return Object.freeze({
        kind: 'head-layer',
        tone,
        heads: list,
        envelope,
        frameId,
        active: (now) => list.length > 0 && envelope.active(now),
        animating: (now) => list.length > 0 && envelope.animating(now),
        paint(env) {
            paintCueLayer(env, {
                envelope,
                count: list.length,
                solve,
                unstable: (_, e) => scaleFactor === 1 && e.headScaleOf != null,
                build: (e) => admitPoints(projectHeads(list, e, { scaleFactor, frameId }), {
                    at: (geom) => geom.center,
                    gapPx,
                }),
                draw: (items, parts) => {
                    for (let i = 0; i < items.length; i++) {
                        if (guard && !guard(items[i], parts.env)) continue
                        paintProjectedHead(parts.sink, items[i], {
                            palette: parts.palette,
                            intensity: parts.intensity,
                            progress: parts.progress,
                            spread: parts.spread,
                            tone,
                            compact,
                            pool,
                            halo: explicitTint,
                        })
                    }
                },
            })
        },
    })
}

function ringRun(center, radius, sides = 16) {
    const pts = []
    for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2
        pts.push([center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius])
    }
    return pts
}

function arcRun(center, radius, from, to, sides = 16) {
    const pts = []
    for (let i = 0; i <= sides; i++) {
        const a = from + ((to - from) * i) / sides
        pts.push([center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius])
    }
    return pts
}

function paintProjectedAnchor(sink, item, { palette, intensity, tone = 'ghost', halo = null }) {
    if (!item || intensity <= 1e-3) return
    const { center, kind } = item

    if (tone === 'peer') {
        const { rgb: peerRgb, color: peerColor } = resolvePeerTint(palette, halo)

        if (kind === 'bead') {
            if (palette.light) {
                sink.strokePolyline([ringRun(center, 6.2, 16)], [{
                    width: 1.1,
                    paint: solidPaint(peerRgb, peerColor, 0.42 * intensity),
                }], { closed: true })
            } else {
                sink.fillDisc(center, 10.0, {
                    paint: radialPaint(center, 10.0, [
                        [0, peerRgb, 0.22],
                        [0.48, peerRgb, 0.08],
                        [1, peerRgb, 0],
                    ], intensity),
                })
            }
            sink.fillDisc(center, palette.light ? 3.2 : 3.4, {
                paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.82 : 0.86) * intensity),
            })
            return
        }

        if (kind === 'magnet-docked') {
            sink.strokePolyline([ringRun(center, 10.2, 20)], [{
                width: 1.15,
                paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.56 : 0.64) * intensity),
            }], { closed: true, dash: [2.5, 3.2] })
            sink.strokePolyline([ringRun(center, 5.8, 16)], palette.light
                ? [{ width: 1.35, paint: solidPaint(peerRgb, peerColor, 0.78 * intensity) }]
                : [
                    { width: 3.6, paint: solidPaint(peerRgb, peerColor, 0.18 * intensity) },
                    { width: 1.35, paint: solidPaint(peerRgb, peerColor, 0.84 * intensity) },
                ], { closed: true })
            sink.fillDisc(center, 2.5, {
                paint: solidPaint(peerRgb, peerColor, 0.86 * intensity),
            })
            return
        }

        if (kind === 'from-birth') {
            sink.strokePolyline([ringRun(center, 7.4, 18)], [{
                width: 1.2,
                paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.54 : 0.62) * intensity),
            }], { closed: true, dash: [3, 3] })
            sink.strokePolyline([ringRun(center, 3.4, 12)], [{
                width: 1.1,
                paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.70 : 0.76) * intensity),
            }], { closed: true })
            return
        }

        const peerCutBands = palette.light
            ? [{ width: 1.3, paint: solidPaint(peerRgb, peerColor, 0.72 * intensity) }]
            : [
                { width: 3.6, paint: solidPaint(peerRgb, peerColor, 0.16 * intensity) },
                { width: 1.3, paint: solidPaint(peerRgb, peerColor, 0.78 * intensity) },
            ]
        sink.strokePolyline([ringRun(center, 6.4, 16)], peerCutBands, { closed: true })
        sink.fillDisc(center, 2.1, {
            paint: solidPaint(peerRgb, peerColor, (palette.light ? 0.74 : 0.80) * intensity),
        })
        return
    }

    const isGhost = tone === 'ghost'
    const moonRgb = paletteRgb(palette, 'moon')
    const sunRgb = paletteRgb(palette, 'sun')
    const rgb = isGhost ? moonRgb : sunRgb
    const color = isGhost ? palette.moon : palette.sun

    if (isGhost && (kind === 'bead' || kind === 'from-here')) {
        const bead = kind === 'bead'
        const radius = bead ? 4.6 : 6.8
        if (!palette.light) {
            const glow = bead ? moonRgb : sunRgb
            const haloRadius = bead ? 14 : 16
            sink.fillDisc(center, haloRadius, {
                paint: radialPaint(center, haloRadius, [
                    [0, glow, 0.24],
                    [0.4, glow, 0.08],
                    [1, glow, 0],
                ], intensity),
            })
        }
        sink.fillDisc(center, radius, {
            paint: solidPaint(paletteRgb(palette, 'base'), palette.base, 0.92 * intensity),
        })
        sink.strokePolyline([ringRun(center, radius, bead ? 14 : 20)], [{
            width: bead ? 0.95 : 1.1,
            paint: solidPaint(moonRgb, palette.moon, (palette.light ? 0.80 : 0.72) * intensity),
        }], { closed: true })
        const limb = bead
            ? arcRun(center, radius, -Math.PI * 0.85, Math.PI * 0.05, 12)
            : arcRun(center, radius, -Math.PI * 0.78, -Math.PI * 0.08, 12)
        sink.strokePolyline([limb], [{
            width: bead ? 1.5 : 1.9,
            paint: solidPaint(sunRgb, palette.sun, (palette.light ? 0.92 : 0.96) * intensity),
        }])
        return
    }

    if (kind === 'bead') {
        sink.fillDisc(center, 10.5, {
            paint: radialPaint(center, 10.5, [
                [0, sunRgb, (palette.light ? 0.18 : 0.34)],
                [0.48, rgb, (palette.light ? 0.06 : 0.14)],
                [1, rgb, 0],
            ], intensity),
        })
        sink.fillDisc(center, 3.8, {
            paint: solidPaint(rgb, color, (palette.light ? 0.90 : 0.96) * intensity),
        })
        return
    }

    if (kind === 'magnet-docked') {
        sink.strokePolyline([ringRun(center, 10.2, 20)], [{
            width: 1.2,
            paint: solidPaint(sunRgb, palette.sun, (palette.light ? 0.62 : 0.72) * intensity),
        }], { closed: true, dash: [2.5, 3.2] })
        sink.strokePolyline([ringRun(center, 5.8, 16)], palette.light
            ? [{ width: 1.5, paint: solidPaint(sunRgb, palette.sun, 0.88 * intensity) }]
            : [
                { width: 4.6, paint: solidPaint(sunRgb, palette.sun, 0.30 * intensity) },
                { width: 1.5, paint: solidPaint(rgb, color, 0.94 * intensity) },
            ], { closed: true })
        sink.fillDisc(center, 2.7, {
            paint: solidPaint(palette.light ? sunRgb : rgb, palette.light ? palette.sun : color, 0.95 * intensity),
        })
        return
    }

    if (kind === 'from-birth') {
        sink.strokePolyline([ringRun(center, 7.4, 18)], [{
            width: 1.25,
            paint: solidPaint(rgb, color, (palette.light ? 0.58 : 0.66) * intensity),
        }], { closed: true, dash: [3, 3] })
        sink.strokePolyline([ringRun(center, 3.4, 12)], [{
            width: 1.15,
            paint: solidPaint(rgb, color, (palette.light ? 0.74 : 0.82) * intensity),
        }], { closed: true })
        return
    }


    const cutBands = palette.light
        ? [
            { width: 3.0, paint: solidPaint(sunRgb, palette.sun, 0.18 * intensity) },
            { width: 1.35, paint: solidPaint(rgb, color, 0.76 * intensity) },
        ]
        : [
            { width: 4.0, paint: solidPaint(sunRgb, palette.sun, 0.24 * intensity) },
            { width: 1.35, paint: solidPaint(rgb, color, 0.86 * intensity) },
        ]
    sink.strokePolyline([ringRun(center, 6.4, 16)], cutBands, { closed: true })
    sink.fillDisc(center, 2.3, {
        paint: solidPaint(sunRgb, palette.sun, (palette.light ? 0.84 : 0.92) * intensity),
    })
}

export function makeAnchorLayer({ anchors, tone = 'ghost', envelope, gapPx = 10, guard = null, color = null, halo = null, overInk = false }) {
    const list = anchors ?? []
    const solve = createSolve()
    const explicitTint = color ?? halo
    return Object.freeze({
        kind: 'anchor-layer',
        tone,
        anchors: list,
        envelope,
        active: (now) => list.length > 0 && envelope.active(now),
        animating: (now) => list.length > 0 && envelope.animating(now),
        paint(env) {
            paintCueLayer(env, {
                envelope,
                count: list.length,
                solve,
                build: (e) => {
                    const projected = []
                    for (let i = 0; i < list.length; i++) {
                        const a = list[i]
                        if (!a?.position) continue
                        const center = e.projectPoint(a.position)
                        if (center) projected.push({ center, kind: a.kind ?? 'from-here' })
                    }
                    return admitPoints(projected, { at: (item) => item.center, gapPx })
                },
                draw: (items, parts) => {
                    for (let i = 0; i < items.length; i++) {
                        if (guard && !guard(items[i], parts.env)) continue
                        if (overInk && items[i].kind === 'bead') {
                            const { sink, palette, intensity } = parts
                            sink.strokePolyline([ringRun(items[i].center, 5, 18)], [{
                                width: 2.5, paint: solidPaint(paletteRgb(palette, 'base'), palette.base, 0.96 * intensity),
                            }], { closed: true })
                        }
                        paintProjectedAnchor(parts.sink, items[i], {
                            palette: parts.palette,
                            intensity: parts.intensity,
                            tone,
                            halo: explicitTint,
                        })
                    }
                },
            })
        },
    })
}

function projectHeads(heads, env, { scaleFactor, frameId }) {
    const projected = []
    for (let i = 0; i < heads.length; i++) {
        const geom = projectHeadPose(heads[i], env.projectPoint, {
            scaleFactor,
            view: env.view,
            frameId,
            headScaleOf: env.headScaleOf,
        })
        if (geom) projected.push(geom)
    }
    return projected
}

function stopSpokes(visible, stops) {
    const spokes = new Map()
    for (let a = 0; a < stops.length; a++) {
        const stop = stops[a]
        let owner = null
        for (let i = 0; i < visible.length; i++) {
            const turn = visible[i].turn
            if (!samePos(turn.position, stop.position)) continue
            if (!owner || turn.seq > owner.turn.seq) owner = visible[i]
        }
        if (owner) spokes.set(owner, stop)
    }
    return spokes
}

const dot3 = (a, b) => a && b ? a[0] * b[0] + a[1] * b[1] + a[2] * b[2] : 0

// Position is where an accumulation lives: contiguity merges it, coincidence never does. (id:play-cues-turn-pivots)
const turnAxis = t => t.axis ?? normalizeVec3(cross3(t.start, t.tangent))

const continues = (a, b) => {
    if (a.rollOnly !== b.rollOnly) return false
    if (!(dot3(a.end, b.start) > 1 - 1e-9)) return false
    if (!(Math.abs(a.angleRad + b.angleRad) <= Math.PI * 2 + 1e-9)) return false
    const axisA = turnAxis(a)
    const axisB = turnAxis(b)
    return axisA !== null && axisB !== null && dot3(axisA, axisB) > 1 - 1e-6
}

const composedTurn = (a, b) => ({ ...a, end: b.end, angleRad: a.angleRad + b.angleRad, forward: b.forward, up: b.up, seq: b.seq })

const vertexKey = (p) => `${Math.round(p[0] / PIVOT_VERTEX_EPS)},${Math.round(p[1] / PIVOT_VERTEX_EPS)},${Math.round(p[2] / PIVOT_VERTEX_EPS)}`

function composePivots(turns) {
    const pivots = []
    for (const turn of turns.slice().sort((a, b) => a.seq - b.seq)) {
        const last = pivots.at(-1)
        if (last && continues(last.turn, turn)) last.turn = composedTurn(last.turn, turn)
        else pivots.push({ turn })
    }
    return pivots
}

function pivotStacks(turns) {
    const byVertex = new Map()
    for (let i = 0; i < turns.length; i++) {
        const turn = turns[i], key = vertexKey(turn.position)
        let group = byVertex.get(key)
        if (!group) {
            group = { position: turn.position, turns: [], indices: [], exact: true }
            byVertex.set(key, group)
        }
        group.turns.push(turn)
        group.indices.push(i)
        if (group.exact && turn.position.some((n, j) => n !== group.position[j])) group.exact = false
    }
    return Array.from(byVertex.values(), group => ({ ...group, pivots: composePivots(group.turns) }))
}

function pivotFans(stacks) {
    const fans = []
    for (let i = 0; i < stacks.length; i++) for (let k = 0; k < stacks[i].pivots.length; k++) fans.push(stacks[i].pivots[k])
    return fans
}

function solveTurnGuides(groups, env, { frameId, arrivals: stops, tone }) {
    const stacks = []
    let count = 0, reordered = false
    for (const { position, turns, pivots, indices, exact } of groups) {
        if (exact) {
            const origin = env.projectPoint(position)
            if (!origin) continue
            count += turns.length
            stacks.push({ origin, pivots, index: indices[0] })
            continue
        }
        const visible = []
        let origin, index
        for (let i = 0; i < turns.length; i++) {
            const point = env.projectPoint(turns[i].position)
            if (!point) continue
            if (!origin) { origin = point; index = indices[i] }
            visible.push(turns[i])
        }
        if (!origin) continue
        count += visible.length
        reordered ||= index !== indices[0]
        stacks.push({ origin, pivots: visible.length === turns.length ? pivots : composePivots(visible), index })
    }
    if (!count) return []
    if (reordered) stacks.sort((a, b) => a.index - b.index)
    const isGhostTone = tone != null
    const radius = isGhostTone && count <= 4 ? GHOST_TURN_RADIUS : radiusForTurnCount(count)
    const headScale = headScaleForCount(count)
    const beamScale = isGhostTone ? GHOST_BEAM_SCALE : BEAM_SCALE
    // one head per stop: turns stack on a vertex, and each one blooming its own wears the wrong heading
    const spokes = stops.length ? stopSpokes(pivotFans(stacks), stops) : null
    const admitted = admitPoints(stacks, { at: (s) => s.origin, gapPx: radius * 2 })
    if (spokes?.size) {
        const kept = new Set(admitted)
        for (const stack of stacks)
            if (!kept.has(stack) && stack.pivots.some(pivot => spokes.has(pivot))) admitted.push(stack)
    }
    const items = []
    for (let i = 0; i < admitted.length; i++) {
        const { origin, pivots } = admitted[i]
        const step = pivots.length > 1 ? Math.min(TURN_RING_PITCH, 1 / (pivots.length - 1)) : 0
        for (let k = 0; k < pivots.length; k++) {
            const { turn } = pivots[k]
            const stop = spokes?.get(pivots[k])
            const arrival = stop !== undefined
            const crowded = stops.some(s => samePos(s.position, turn.position))
            items.push(projectTurnGuide(turn, origin, radius * (1 + k * step), arrival ? 1 : headScale, env.projectPoint, {
                view: env.view ?? null,
                frameId,
                headScaleOf: env.headScaleOf,
                arrival,
                pose: arrival ? stop : (crowded || k < pivots.length - 1 ? null : undefined),
                beamScale,
                showZeroBeam: isGhostTone,
            }))
        }
    }
    return items
}

export function makeTurnLayer({ turns, envelope, frameId = null, isFlash = false, arrivals = null, tone = null, color = null }) {
    const list = turns ?? []
    const stops = arrivals ?? []
    let groups
    const solve = createSolve()
    return Object.freeze({
        kind: 'turn-layer',
        turns: list,
        envelope,
        frameId,
        active: (now) => list.length > 0 && envelope.active(now),
        animating: (now) => list.length > 0 && envelope.animating(now),
        paint(env) {
            paintCueLayer(env, {
                envelope,
                count: list.length,
                solve,
                unstable: (items, e) => items.length <= 4 && e.headScaleOf != null,
                build: (e) => solveTurnGuides(groups ??= pivotStacks(list), e, { frameId, arrivals: stops, tone }),
                draw: (items, parts) => {
                    for (let i = 0; i < items.length; i++) {
                        const item = items[i]
                        const target = item.fullTurn && parts.sink.fallback ? parts.sink.fallback : parts.sink
                        paintProjectedTurnGuide(target, item, {
                            palette: parts.palette,
                            intensity: parts.intensity,
                            progress: parts.progress,
                            spread: parts.spread,
                            isFlash,
                            compact: items.length > 12 && item.arrival !== true,
                            tone,
                            color,
                        })
                    }
                },
            })
        },
    })
}

function cueAccent(env, accent) {
    const palette = env.palette ?? readCuePalette()
    const { moon } = palette
    const rgb = paletteRgb(palette, 'moon')
    return {
        ...env,
        valueInk: accent === 'watch' ? palette.sun : moon,
        palette: { ...palette, sun: moon, sunRgb: rgb, ack: moon, ackRgb: rgb },
    }
}
export function composeCue(layers, meta = {}) {
    const activeLayers = layers.filter(Boolean)
    const callout = meta.accent === 'watch' && activeLayers.find(layer => layer.kind === 'branch-measure')
    return Object.freeze({
        ...meta,
        layers: Object.freeze(activeLayers),
        paintCallout: callout ? env => callout.paint(cueAccent(env, meta.accent)) : null,
        active: (now) => !!meta.labelTarget || activeLayers.some(l => l.active(now)),
        animating: (now) => activeLayers.some(l => l.animating(now)),
        paint(env) {
            const frame = meta.accent ? cueAccent(env, meta.accent) : env
            for (let i = 0; i < activeLayers.length; i++) {
                const layer = activeLayers[i]
                if (layer.active(env.now)) layer.paint(frame)
            }
        },
    })
}
