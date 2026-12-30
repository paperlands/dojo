import { readCuePalette, resolveColorRgb, rgbStr, rgbaStr } from '../palette.js'

const TAU = Math.PI * 2

const DOT_REST = 2.5
const DOT_HELD = 3.5
const FACING_MIN = 4
const ARM_MIN = 4
const LAMP_ALPHA = 0.68
const LAMP_WEIGHT = 0.55
const liftAlpha = (alpha, lit) => alpha + (1 - alpha) * LAMP_ALPHA * lit
const liftWidth = (width, lit) => width + LAMP_WEIGHT * lit
let tripleCache = null
let tripleKey = null

const paper = () => readCuePalette().ink
const wait = () => readCuePalette().ack
const paperTriple = () => {
    const palette = readCuePalette()
    if (palette !== tripleCache) {
        tripleCache = palette
        tripleKey = palette.inkRgb.join(',')
    }
    return tripleKey
}

const inkAt = (ctx, ink, alpha) => { ctx.globalAlpha = alpha; return ink || paper() }

export function coordinate(position) {
    const [x, y, z] = position
    const plane = `${x.toFixed(2)}, ${y.toFixed(2)}`
    if (!Number.isFinite(z)) return plane
    const depth = z.toFixed(2)

    return depth === '0.00' || depth === '-0.00' ? plane : `${plane}, ${depth}`
}

export function pinOf(frame, { world, head, withHead = false }) {
    const derived = frame?.profile === 'derived'
    return {
        kind: derived ? 'origin' : withHead ? 'head' : 'point',
        pose: derived && frame.birthPose ? world : head,
    }
}

export function pinLabelGeometry({ cx, cy, name = '', kind = 'point', active = false, withHead = false,
    touchable = false, held = false, accepted = null, cue = null, ghost = null }) {
    if (kind === 'origin') {
        const arm = active ? 7 : 5
        return Object.freeze({
            headed: true,
            radius: 0,
            gap: arm + 7,
            cy: cy - arm - 3,
            lines: Object.freeze([{ text: name, alpha: active ? 0.55 : 0.44 }]),
        })
    }
    const headed = withHead || kind === 'head'
    const radius = touchable || headed ? 18 : 9
    const lines = [name]
    if (held && accepted) lines.push(coordinate(accepted))
    if (held && cue) lines.push(cue.text)
    else if (!held && (touchable || ghost?.uncertain) && ghost?.fade > 0) lines.push(ghost.text)
    const uncertain = (held ? cue : ghost)?.uncertain
    return Object.freeze({
        headed,
        radius,
        gap: radius + 12,
        cy: cy - radius + 2,
        lines: Object.freeze(lines.map((text, index) => ({
            text,
            ink: uncertain && index === lines.length - 1 && index > 0 ? wait() : null,
            alpha: (index === 0 ? 0.52 : 0.34) * (!held && index > 0 ? ghost?.fade ?? 1 : 1),
        }))),
    })
}

export function nameBox(ctx, { cx, cy, right = 0, lines = [], gap = 0, dy = 0 }) {
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'
    let width = 0
    for (const line of lines) {
        if (!line?.text) continue
        width = Math.max(width, ctx.measureText(line.text).width)
    }
    const flip = cx + gap + width > right
    const x = cx + (flip ? -gap : gap)
    const top = cy + dy - 11
    const bottom = cy + dy + Math.max(0, lines.length - 1) * 13 + 2
    return flip
        ? Object.freeze({ x0: x - width, y0: top, x1: x, y1: bottom, flip })
        : Object.freeze({ x0: x, y0: top, x1: x + width, y1: bottom, flip })
}

export function drawPin(ctx, options, label = pinLabelGeometry(options), box) {
    const { cx, cy, right = 0, kind = 'point', active = false,
        touchable = false, held = false, facing = null, ink = null,
        lampIntensity = 0, lampColor = null, palette = null, labelDy = 0 } = options
    const lit = lampIntensity > 0 ? Math.min(1, lampIntensity) : 0
    const baseInk = ink || palette?.ink || paper()
    let markInk = baseInk, nameInk = baseInk, rimLight = null
    if (lit > 0) {
        const cues = palette ?? readCuePalette()
        const baseRgb = resolveColorRgb(baseInk, cues.inkRgb)
        const lampRgb = resolveColorRgb(lampColor ?? cues.sun, cues.sunRgb)
        if (!cues.light) rimLight = rgbaStr(lampRgb, lit)
        markInk = rgbStr(baseRgb.map((c, i) => Math.round(c + (lampRgb[i] - c) * .3 * lit)))
        nameInk = rgbStr(baseRgb.map((c, i) => Math.round(c + (lampRgb[i] - c) * .72 * lit)))
    }
    let lines = label.lines
    if (lit > 0 && lines.length && !lines[0].ink) {
        const [first, ...rest] = lines
        const alpha = first.alpha ?? 0.52
        lines = [{ ...first, ink: nameInk, alpha: alpha + (.96 - alpha) * lit }, ...rest]
    }
    ctx.save()
    if (kind === 'origin') {
        const arm = active ? 7 : 5
        ctx.beginPath()
        ctx.moveTo(cx - arm, cy)
        ctx.lineTo(cx + arm, cy)
        ctx.moveTo(cx, cy - arm)
        ctx.lineTo(cx, cy + arm)
        ctx.strokeStyle = inkAt(ctx, markInk, liftAlpha(active ? 0.5 : 0.22, lit))
        ctx.lineWidth = liftWidth(1, lit)
        ctx.stroke()
        drawName(ctx, { cx, cy: label.cy, right, ink: baseInk, gap: label.gap, dy: labelDy, lines, box })
        ctx.restore()
        return label
    }
    const headed = label.headed
    const radius = label.radius
    const dot = held ? DOT_HELD : DOT_REST

    const reach = radius - 5
    const base = dot + 0.5
    const span = facing ? Math.hypot(facing.x, facing.y) : 0
    if (!headed && span >= FACING_MIN && reach - base >= ARM_MIN) {
        const ux = facing.x / span, uy = facing.y / span
        const half = held ? 2.2 : 1.6
        ctx.beginPath()
        ctx.moveTo(cx + ux * base - uy * half, cy + uy * base + ux * half)
        ctx.lineTo(cx + ux * reach, cy + uy * reach)
        ctx.lineTo(cx + ux * base + uy * half, cy + uy * base - ux * half)
        ctx.closePath()
        ctx.fillStyle = inkAt(ctx, markInk, liftAlpha(held ? 0.75 : 0.62, lit))
        ctx.fill()
    }

    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, TAU)
    ctx.strokeStyle = inkAt(ctx, markInk, liftAlpha(touchable ? (held ? 0.85 : 0.5) : 0.28, lit))
    ctx.lineWidth = liftWidth(touchable && held ? 1.6 : 1, lit)
    if (rimLight) {
        ctx.shadowColor = rimLight
        ctx.shadowBlur = 6
    }
    ctx.stroke()
    if (rimLight) ctx.shadowBlur = 0

    if (!headed) {
        ctx.beginPath()
        ctx.arc(cx, cy, dot, 0, TAU)
        const dotAlpha = liftAlpha(held ? 0.95 : 0.82, lit)
        if (facing && span < FACING_MIN) {

            ctx.strokeStyle = inkAt(ctx, markInk, dotAlpha)
            ctx.lineWidth = liftWidth(1, lit)
            ctx.stroke()
        } else {
            ctx.fillStyle = inkAt(ctx, markInk, dotAlpha)
            ctx.fill()
        }
    }

    drawName(ctx, {
        cx, cy: label.cy, right, ink: baseInk, gap: label.gap, dy: labelDy,
        lines, box,
    })
    ctx.restore()
    return label
}

export function nameAnchor(from, to, pad = 12) {
    if (!to) return null
    if (!from) return { x: to.x + pad, y: to.y }
    const dx = to.x - from.x, dy = to.y - from.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return { x: to.x + pad, y: to.y }
    return { x: to.x + dx / len * pad, y: to.y + dy / len * pad }
}

export function drawName(ctx, { cx, cy, right = 0, lines = [], ink = null, gap = 0, dy = 0, box }) {
    if (!lines.some((line) => line?.text)) return null
    ctx.save()
    box ??= nameBox(ctx, { cx, cy, right, lines, gap, dy })
    ctx.textAlign = box.flip ? 'right' : 'left'
    ctx.textBaseline = 'alphabetic'
    lines.forEach(({ text, alpha = 0.52, ink: lineInk }, index) => {
        if (!text) return
        ctx.fillStyle = inkAt(ctx, lineInk ?? ink, alpha)
        ctx.fillText(text, cx + (box.flip ? -gap : gap), cy + dy + index * 13)
    })
    ctx.restore()
    return box
}

const GHOST_DASH = [4, 5]
function strokeDashed(ctx, screenPoints, alpha) {
    if (!screenPoints || screenPoints.length < 2) return
    ctx.save()
    ctx.beginPath()
    let pen = false
    for (const p of screenPoints) {
        if (!p) { pen = false; continue }
        if (pen) ctx.lineTo(p.x, p.y)
        else ctx.moveTo(p.x, p.y)
        pen = true
    }
    ctx.setLineDash(GHOST_DASH)
    ctx.strokeStyle = `rgba(${paperTriple()},${alpha})`
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
}

export function drawTrace(ctx, screenPoints) {
    strokeDashed(ctx, screenPoints, 0.26)
}

const RIM_ALPHA = 0.18
export function drawRim(ctx, screenPoints) {
    if (!screenPoints || screenPoints.length < 2) return
    ctx.save()
    ctx.beginPath()
    let pen = false
    for (const p of screenPoints) {
        if (!p) { pen = false; continue }
        if (pen) ctx.lineTo(p.x, p.y)
        else ctx.moveTo(p.x, p.y)
        pen = true
    }
    ctx.strokeStyle = `rgba(${paperTriple()},${RIM_ALPHA})`
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
}

export function drawGhostMark(ctx, x, y, r = 3.5, alpha = 0.4) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.setLineDash(GHOST_DASH)
    ctx.strokeStyle = `rgba(${paperTriple()},${alpha})`
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
}

const SPAN_DASH = [1, 3]
export function drawSpan(ctx, from, to, { alpha, mark = false, ink = null } = {}) {
    if (!from || !to) return
    if (!Number.isFinite(alpha)) return
    if (Math.hypot(from.x - to.x, from.y - to.y) < 1) return
    const tint = ink ?? paperTriple()
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.setLineDash(SPAN_DASH)
    ctx.strokeStyle = `rgba(${tint},${alpha})`
    ctx.lineWidth = 1
    ctx.stroke()

    if (mark) {
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.arc(to.x, to.y, 3, 0, TAU)
        ctx.strokeStyle = `rgba(${tint},0.5)`
        ctx.stroke()
    }
    ctx.restore()
    return true
}

export function drawHeldSpokes(ctx, project, truthSpokes, scopePosition, pinPosition) {
    const spokes = truthSpokes?.length ? truthSpokes : [[scopePosition, pinPosition]]
    for (const [from, to] of spokes) drawSpan(ctx, project(from), project(to), { alpha: 0.45 })
}

export function drawAxis(ctx, a, b, { strong = false } = {}) {
    if (!a || !b) return
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = `rgba(${paperTriple()},${strong ? 0.5 : 0.26})`
    ctx.lineWidth = strong ? 1.4 : 1
    if (!strong) ctx.setLineDash([2, 3])
    ctx.stroke()
    ctx.restore()
}

export function drawCurve(ctx, points, { near = 0.5, far = 0.14 } = {}) {
    if (!points) return
    ctx.save()
    ctx.lineWidth = 1
    const tint = paperTriple()
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i]
        if (!a || !b) continue
        const t = ((a.t ?? 0) + (b.t ?? 0)) / 2
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.strokeStyle = `rgba(${tint},${(near + (far - near) * t).toFixed(3)})`
        ctx.stroke()
    }
    ctx.restore()
}
