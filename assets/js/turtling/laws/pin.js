const TAU = Math.PI * 2
const PAPER = '243,237,223'
const WAIT = 'rgb(250,204,99)'

const DOT_REST = 2.5
const DOT_HELD = 3.5
const FACING_MIN = 4
const ARM_MIN = 4

const inkAt = (ctx, ink, alpha) => { ctx.globalAlpha = alpha; return ink || `rgb(${PAPER})` }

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

export function drawPin(ctx, { cx, cy, name = '', right = 0, withHead = false, kind = 'point', active = false,
    touchable = false, held = false, accepted = null, cue = null, ghost = null, facing = null, ink = null }) {
    ctx.save()
    if (kind === 'origin') {
        const arm = active ? 7 : 5
        ctx.beginPath()
        ctx.moveTo(cx - arm, cy)
        ctx.lineTo(cx + arm, cy)
        ctx.moveTo(cx, cy - arm)
        ctx.lineTo(cx, cy + arm)
        ctx.strokeStyle = inkAt(ctx, ink, active ? 0.5 : 0.22)
        ctx.lineWidth = 1
        ctx.stroke()
        drawName(ctx, { cx, cy: cy - arm - 3, right, ink, gap: arm + 7,
            lines: [{ text: name, alpha: active ? 0.55 : 0.44 }] })
        ctx.restore()
        return
    }
    const headed = withHead || kind === 'head'
    const radius = touchable || headed ? 18 : 9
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
        ctx.fillStyle = inkAt(ctx, ink, held ? 0.75 : 0.62)
        ctx.fill()
    }

    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, TAU)
    ctx.strokeStyle = inkAt(ctx, ink, touchable ? (held ? 0.85 : 0.5) : 0.28)
    ctx.lineWidth = touchable && held ? 1.6 : 1
    ctx.stroke()

    if (!headed) {
        ctx.beginPath()
        ctx.arc(cx, cy, dot, 0, TAU)
        const dotAlpha = held ? 0.95 : 0.82
        if (facing && span < FACING_MIN) {

            ctx.strokeStyle = inkAt(ctx, ink, dotAlpha)
            ctx.lineWidth = 1
            ctx.stroke()
        } else {
            ctx.fillStyle = inkAt(ctx, ink, dotAlpha)
            ctx.fill()
        }
    }

    const lines = [name]

    if (held && accepted) lines.push(coordinate(accepted))
    if (held && cue) lines.push(cue.text)
    else if (!held && (touchable || ghost?.uncertain) && ghost?.fade > 0) lines.push(ghost.text)
    drawName(ctx, {
        cx, cy: cy - radius + 2, right, ink, gap: radius + 12,
        lines: lines.map((text, index) => ({
            text, ink: (held ? cue : ghost)?.uncertain && index === lines.length - 1 && index > 0 ? WAIT : null,
            alpha: (index === 0 ? 0.52 : 0.34) * (!held && index > 0 ? ghost?.fade ?? 1 : 1),
        })),
    })
    ctx.restore()
}

export function nameAnchor(from, to, pad = 12) {
    if (!to) return null
    if (!from) return { x: to.x + pad, y: to.y }
    const dx = to.x - from.x, dy = to.y - from.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return { x: to.x + pad, y: to.y }
    return { x: to.x + dx / len * pad, y: to.y + dy / len * pad }
}

export function drawName(ctx, { cx, cy, right = 0, lines = [], ink = null, gap = 0 }) {
    if (!lines.some((line) => line?.text)) return
    ctx.save()
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'
    const flip = cx + gap + Math.max(...lines.map((line) => ctx.measureText(line?.text ?? '').width)) > right
    ctx.textAlign = flip ? 'right' : 'left'
    ctx.textBaseline = 'alphabetic'
    lines.forEach(({ text, alpha = 0.52, ink: lineInk }, index) => {
        if (!text) return
        ctx.fillStyle = inkAt(ctx, lineInk ?? ink, alpha)
        ctx.fillText(text, cx + (flip ? -gap : gap), cy + index * 13)
    })
    ctx.restore()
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
    ctx.strokeStyle = `rgba(${PAPER},${alpha})`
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
    ctx.strokeStyle = `rgba(${PAPER},${RIM_ALPHA})`
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
}

export function drawGhostMark(ctx, x, y, r = 3.5, alpha = 0.4) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.setLineDash(GHOST_DASH)
    ctx.strokeStyle = `rgba(${PAPER},${alpha})`
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
}

const SPAN_DASH = [1, 3]
export function drawSpan(ctx, from, to, { alpha, mark = false, ink = PAPER } = {}) {
    if (!from || !to) return
    if (!Number.isFinite(alpha)) return
    if (Math.hypot(from.x - to.x, from.y - to.y) < 1) return
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.setLineDash(SPAN_DASH)
    ctx.strokeStyle = `rgba(${ink},${alpha})`
    ctx.lineWidth = 1
    ctx.stroke()

    if (mark) {
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.arc(to.x, to.y, 3, 0, TAU)
        ctx.strokeStyle = `rgba(${ink},0.5)`
        ctx.stroke()
    }
    ctx.restore()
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
    ctx.strokeStyle = `rgba(${PAPER},${strong ? 0.5 : 0.26})`
    ctx.lineWidth = strong ? 1.4 : 1
    if (!strong) ctx.setLineDash([2, 3])
    ctx.stroke()
    ctx.restore()
}

export function drawCurve(ctx, points, { near = 0.5, far = 0.14 } = {}) {
    if (!points) return
    ctx.save()
    ctx.lineWidth = 1
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i]
        if (!a || !b) continue
        const t = ((a.t ?? 0) + (b.t ?? 0)) / 2
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.strokeStyle = `rgba(${PAPER},${(near + (far - near) * t).toFixed(3)})`
        ctx.stroke()
    }
    ctx.restore()
}
