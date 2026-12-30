import { sightGeometry } from './optics.js'

const strokeSeg = (ctx, seg) => {
    if (!seg) return
    ctx.beginPath()
    ctx.moveTo(seg[0][0], seg[0][1])
    ctx.lineTo(seg[1][0], seg[1][1])
    ctx.stroke()
}

export function createSightCue(readView, opts = {}) {
    const color = opts.color ?? '#38bdf8'
    const depth = opts.depth ?? 120
    const label = opts.label ?? null
    return {
        persistent: true,
        paint(env) {
            const view = typeof readView === 'function' ? readView() : readView
            const geom = sightGeometry(view, { depth })
            if (!geom) return
            const ctx = env.drawCtx()
            const [tl, tr, br, bl] = geom.corners
            ctx.save()
            ctx.strokeStyle = color
            ctx.fillStyle = color
            ctx.lineWidth = 1.25
            ctx.globalAlpha = 0.55
            if (geom.parallel && geom.origins) {
                for (let i = 0; i < 4; i++) strokeSeg(ctx, env.project(geom.origins[i], geom.corners[i]))
            } else if (geom.pinhole) {
                for (const corner of geom.corners) strokeSeg(ctx, env.project(geom.pinhole, corner))
                ctx.setLineDash([4, 4])
                strokeSeg(ctx, env.project(geom.pinhole, geom.center))
                ctx.setLineDash([])
            }
            ctx.globalAlpha = 0.9
            ctx.lineWidth = 1.6
            strokeSeg(ctx, env.project(tl, tr))
            strokeSeg(ctx, env.project(tr, br))
            strokeSeg(ctx, env.project(br, bl))
            strokeSeg(ctx, env.project(bl, tl))
            const topMid = [(tl[0] + tr[0]) / 2, (tl[1] + tr[1]) / 2, (tl[2] + tr[2]) / 2]
            const botMid = [(bl[0] + br[0]) / 2, (bl[1] + br[1]) / 2, (bl[2] + br[2]) / 2]
            const upTick = [
                topMid[0] + (topMid[0] - botMid[0]) * 0.14,
                topMid[1] + (topMid[1] - botMid[1]) * 0.14,
                topMid[2] + (topMid[2] - botMid[2]) * 0.14,
            ]
            strokeSeg(ctx, env.project(topMid, upTick))
            if (geom.pinhole) {
                const p = env.projectPoint(geom.pinhole)
                if (p) {
                    ctx.beginPath()
                    ctx.arc(p[0], p[1], 3.5, 0, Math.PI * 2)
                    ctx.fill()
                    if (label) {
                        ctx.font = '11px ui-monospace, monospace'
                        ctx.fillText(label, p[0] + 7, p[1] - 6)
                    }
                }
            } else if (label) {
                const p = env.projectPoint(tl)
                if (p) {
                    ctx.font = '11px ui-monospace, monospace'
                    ctx.fillText(label, p[0] + 6, p[1] - 6)
                }
            }
            ctx.restore()
        },
    }
}
