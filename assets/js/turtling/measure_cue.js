import { canvas2dSink, projectTurnArc, readCuePalette } from './cue_primitives.js'
import { createSolve } from './cue_surface.js'

const offset = ([x, y], [dx, dy], d) => [x + dx * d, y + dy * d]
const bar = (at, dir, r) => [offset(at, dir, -r), offset(at, dir, r)]
const perpendicular = ([x, y]) => [-y, x]

function direction(a, b, min = 1) {
    if (!a || !b) return null
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy)
    return d >= min && Number.isFinite(d) ? [dx / d, dy / d] : null
}

function distance({ from, to, glide }, { aim, point, project, stroke, light }) {
    const leg = project(from, to)
    if (leg && direction(...leg, 2)) light([leg], glide)
    if (!aim?.foot) return
    const foot = point(aim.foot), hand = point(aim.hit), b = point(to)
    const normal = direction(foot, hand, 12)
    if (!normal) return
    const apart = !b || direction(foot, b, 4)
    stroke([[apart ? foot : offset(foot, normal, 5), offset(hand, normal, -6)]], 1, 'quiet', .52, [2, 4])
    if (apart) stroke([bar(foot, perpendicular(normal), 3)], 1.2, 'quiet', .78)
}

function compass({ center, from, to, prior, kind }, { lines, point, stroke, light }) {
    light(lines)
    const pivot = point(center)
    if (!pivot) return
    const a = point(from), b = point(to)
    const rays = []
    if (direction(pivot, a, 8)) rays.push([pivot, a])
    if (direction(pivot, b, 8) && (!a || direction(a, b, 3))) rays.push([pivot, b])
    if (!rays.length) return
    const was = prior && point(prior)
    if (was && direction(was, b, 4)) stroke([[pivot, was]], 1, 'quiet', .52, [2, 5])
    stroke(rays, 1, 'sun', .7, [3, 4])
    if (kind === 'radius' && direction(pivot, a, 30)) {
        const mid = [(pivot[0] + a[0]) / 2, (pivot[1] + a[1]) / 2]
        stroke([bar(mid, perpendicular(direction(pivot, a)), 3)], 1.3, 'sun', .9)
    }
    stroke([bar(pivot, [1, 0], 3), bar(pivot, [0, 1], 3)], 1.1, 'sun', .9)
}

function heading({ from, turn, prior }, { aim, point, stroke, light }) {
    const pivot = point(from)
    if (!pivot) return
    const arc = turn && projectTurnArc(turn, pivot, 28, point)
    if (arc) {
        const { pts } = arc
        stroke([[pivot, pts[0]]], 1, 'quiet', .35)
        light([pts])
        const tip = pts.at(-1)
        const dir = direction(pivot, tip)
        if (dir) stroke([[pivot, offset(tip, dir, 6)]], 1.35, 'sun', .95)
    }
    if (aim?.hit && arc) {
        const hand = point(aim.hit)
        const radial = direction(pivot, arc.pts.at(-1))
        const axis = direction(pivot, hand, 50)
        if (axis && radial && axis[0] * radial[0] + axis[1] * radial[1] > .9999) {
            stroke([[offset(pivot, axis, 38), offset(hand, axis, -6)]], 1, 'quiet', .5, [2, 4])
        }
    } else if (prior) {
        const axis = direction(pivot, point(from.map((x, i) => x + prior[i])), 1e-5)
        if (axis) stroke([bar(offset(pivot, axis, 28), perpendicular(axis), 2.5)], 1, 'quiet', .68)
    }
}

function projectedPath({ points }, project) {
    const lines = []
    for (let i = 1; i < points.length; i++) {
        const line = project(points[i - 1], points[i])
        if (line) lines.push(line)
    }
    return lines
}

function nib({ width }, { lines, stroke }) {
    if (!lines.length) return
    stroke(lines, width, 'sun', .55)
    const [a, b] = lines[Math.floor(lines.length / 2)]
    const dir = direction(a, b)
    if (!dir) return
    const at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const span = bar(at, perpendicular(dir), width / 2)
    stroke([span, ...span.map(p => bar(p, dir, 3))], 1.3, 'quiet', .95)
}

const beatTime = (elapsed, duration) => elapsed % (duration + 360)

export function scrubBeat(previous, measure, now) {
    if (measure?.kind !== 'pace') return null
    const { duration } = measure
    if (!previous) return { startedAt: now, duration }
    const t = beatTime(Math.max(0, now - previous.startedAt), previous.duration)
    const elapsed = t < previous.duration ? t / previous.duration * duration : duration + (t - previous.duration)
    return { startedAt: now - elapsed, duration }
}

function cadence({ path, reference, duration }, { lines, point, bead, stroke }, elapsed) {
    if (!lines.length) return
    stroke(lines, 1.3, 'sun', .42)
    const at = u => point(path.sample(u).position)
    const step = reference / (6 * duration)
    let last = at(0)
    for (let k = 1; k <= 24 && k * step < 1; k++) {
        const p = at(k * step)
        const dir = direction(last, p, 6)
        if (dir) {
            stroke([bar(p, perpendicular(dir), 2)], 1.3, 'sun', .8)
            last = p
        }
    }
    const phase = elapsed == null ? Math.min(.95, step * 3) : Math.min(1, beatTime(elapsed, duration) / duration)
    const head = at(phase)
    if (head) bead(head, 3)
}

const guides = { distance, radius: compass, sweep: compass, heading, roll: heading, width: nib, pace: cadence }

export function makeMeasureLayer(measure, envelope, reducedMotion, aim, beatAt = envelope.startedAt) {
    const moving = measure.kind === 'pace' && !reducedMotion && measure.duration >= 200
    const solve = createSolve()
    return Object.freeze({
        kind: 'measure-layer', measure, aim,
        active: envelope.active,
        animating: now => envelope.animating(now) || (moving && envelope.active(now)),
        paint(env) {
            const intensity = envelope.intensity(env.now)
            if (intensity <= .001) return
            const warmth = envelope.warmth?.(env.now) ?? 0
            const palette = env.palette ?? readCuePalette()
            const sink = env.sink ?? canvas2dSink(env.drawCtx)
            const paint = (tone, alpha) => {
                const key = tone === 'quiet' ? (palette.light ? 'ink' : 'moon') : tone
                return { kind: 'solid', color: palette[key], rgb: palette[`${key}Rgb`], alpha: alpha * intensity }
            }
            guides[measure.kind](measure, {
                aim, point: env.projectPoint, project: env.project,
                light(lines, glide = false) {
                    if (!lines.length) return
                    const bands = palette.light
                        ? [{ width: 4 + 4 * warmth, paint: paint('sun', .12 * warmth) },
                            { width: 2.25, paint: paint('sun', 1) }]
                        : [{ width: 6 + 7 * warmth, paint: paint('sun', .13 + .09 * warmth) },
                            { width: 2.5, paint: paint('sun', 1) },
                            { width: 1.1, paint: paint('moon', .93) }]
                    sink.strokePolyline(lines, bands, glide ? { dash: [3, 4] } : undefined)
                },
                lines: measure.points && solve(env, {}, e => projectedPath(measure, e.project)),
                stroke: (lines, width, tone, alpha, dash) => sink.strokePolyline(lines, [{ width, paint: paint(tone, alpha) }], { dash }),
                bead(at, radius) {
                    if (!palette.light) sink.fillDisc(at, radius + 3, { paint: paint('sun', .18) })
                    sink.fillDisc(at, radius, { paint: paint('sun', 1) })
                    sink.fillDisc(at, radius * .46, { paint: paint('quiet', 1) })
                },
            }, moving ? Math.max(0, env.now - beatAt) : null)
        },
    })
}
