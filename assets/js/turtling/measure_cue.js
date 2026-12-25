import { canvas2dSink, linearFadePaint, projectHeadPose, projectTurnArc, radialPaint, readCuePalette } from './cue_primitives.js'
import { createSolve } from './cue_surface.js'
import { rgbStr } from './palette.js'
import { prefixLength } from './timeline.js'

const offset = ([x, y], [dx, dy], d) => [x + dx * d, y + dy * d]
const bar = (at, dir, r) => [offset(at, dir, -r), offset(at, dir, r)]
const perpendicular = ([x, y]) => [-y, x]

function direction(a, b, min = 1) {
    if (!a || !b) return null
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy)
    return d >= min && Number.isFinite(d) ? [dx / d, dy / d] : null
}

export function makeRetreatLayer({ to, prior }, envelope, { landed = false, frameId = null } = {}) {
    return Object.freeze({
        kind: 'retreat-layer', active: envelope.active, animating: envelope.animating,
        paint(env) {
            const intensity = envelope.intensity(env.now)
            if (intensity <= .001) return
            const sink = env.sink ?? canvas2dSink(env.drawCtx)
            const palette = env.palette ?? readCuePalette()
            const [r, g, b] = palette.inkRgb
            const grey = Math.round(.2126 * r + .7152 * g + .0722 * b)
            const rgb = [grey, grey, grey]
            const trace = (width, alpha) => ({
                width, paint: { kind: 'solid', color: rgbStr(rgb), rgb, alpha: alpha * intensity },
            })
            const gap = env.project(to, prior)
            if (gap) {
                const bands = [trace(1, palette.light ? .36 : .28)]
                if (!landed) bands.unshift({
                    width: 3.2, paint: { kind: 'solid', color: palette.base, rgb: palette.baseRgb, alpha: 1 },
                })
                sink.strokePolyline([gap], bands)
            }
            if (landed || frameId == null) return
            const live = env.visibleHeadAt?.(frameId, prior)
            if (!live) return
            const ghost = projectHeadPose({
                position: prior, forward: live.rotation.rotateVec(1, 0, 0), up: live.rotation.rotateVec(0, 0, 1),
            }, env.projectPoint, { frameId, headScaleOf: () => live.scale })
            if (!ghost || !direction(env.projectPoint(to), ghost.origin, Math.max(18, ghost.span))) return
            const veil = { kind: 'solid', color: palette.base, rgb: palette.baseRgb, alpha: .96 }
            sink.fillPoly(ghost.contour, {
                beforeStrokes: [{ width: 1.6, paint: veil }],
                fill: veil, afterStrokes: [trace(1, .24)],
            })
        },
    })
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
const meetingRest = 520

export function scrubBeat(previous, measure, now) {
    if (measure?.kind !== 'pace' && measure?.kind !== 'wait') return null
    if (measure.meeting) {
        const duration = measure.meeting.duration + meetingRest
        const t = previous?.kind === 'meeting' ? Math.max(0, now - previous.startedAt) % previous.duration : 0
        return { kind: 'meeting', duration, startedAt: now - Math.min(t, duration - 1) }
    }
    const { kind, duration } = measure
    if (!duration) return null
    if (previous?.kind !== kind) return { kind, startedAt: now, duration }
    if (kind === 'wait') {
        const phase = Math.max(0, now - previous.startedAt) % previous.duration / previous.duration
        return { kind, startedAt: now - phase * duration, duration }
    }
    const t = beatTime(Math.max(0, now - previous.startedAt), previous.duration)
    const elapsed = t < previous.duration ? t / previous.duration * duration : duration + (t - previous.duration)
    return { kind, startedAt: now - elapsed, duration }
}

const waitRadius = ms => 10 + 26 * ms / (ms + 2000)

function wait({ center, reference, duration }, pen, elapsed, light) {
    const { point, stroke, glint, ember, live } = pen
    const { orbit: level = 1, memory = 1 } = light ?? {}
    if (!duration) return
    const pivot = point(center)
    if (!pivot) return
    const radius = waitRadius(duration)
    const at = (r, phase) => {
        const a = phase * 2 * Math.PI
        return [pivot[0] + r * Math.sin(a), pivot[1] - r * Math.cos(a)]
    }
    const arc = (r, start, end, steps) => Array.from({ length: steps + 1 },
        (_, i) => at(r, start + (end - start) * i / steps))
    const once = live || !!light
    const phase = elapsed == null ? 0 : (once ? elapsed : elapsed % duration) / duration
    stroke([arc(radius, once ? phase : 0, 1, 64)], 1, 'sun', (once ? .52 : .34) * level)
    if (!live && reference > 0 && memory > 0) {
        glint(at(waitRadius(reference), 0), 3.5, 'quiet', .55 * memory)
    }
    if (elapsed == null) return
    const swell = Math.sin(Math.PI * (1 - phase) ** 2) ** 2
    const strength = .4 + (swell - .4) * Math.max(0, Math.min(1, (duration - 500) / 500))
    const trail = .08 + .1 * strength
    ember(arc(radius, once ? Math.max(0, phase - trail) : phase - trail, phase, 14), strength, level)
}

function cadence({ path, previousPath, duration, reference, glide }, pen, elapsed, light, star) {
    const { lines, point, stroke, ember, glint, live } = pen
    const { run = 1, memory = 1 } = light ?? {}
    if (!lines.length) return
    if (!live) stroke(lines, 1.3, 'sun', light ? .24 : .42, glide ? [3, 4] : undefined)
    if (elapsed == null) {
        if (live || light || !reference) return
        const step = reference / (6 * duration)
        let last = point(path.sample(0).position)
        for (let k = 1; k <= 24 && k * step < 1; k++) {
            const p = point(path.sample(k * step).position)
            const dir = direction(last, p, 6)
            if (!dir) continue
            stroke([bar(p, perpendicular(dir), 2)], 1.3, 'sun', .8)
            last = p
        }
        return
    }

    const wakeMs = 160
    const t = live || light ? elapsed : beatTime(elapsed, duration)
    const visibility = 1 - Math.max(0, t - duration) / 240
    if (visibility <= 0) return
    const phase = Math.min(1, t / duration)
    const tip = point(path.sample(phase).position)
    if (!tip) return
    if (!live && previousPath && memory > 0) {
        const prior = point(previousPath.sample(Math.min(1, t / reference)).position)
        if (prior) {
            const gap = Math.hypot(tip[0] - prior[0], tip[1] - prior[1])
            const apart = visibility * memory * Math.min(1, Math.max(0, (gap - 5) / 9))
            glint(prior, 5, 'base', .86 * apart)
            glint(prior, 3.6, 'quiet', .92 * apart)
        }
    }
    const trail = [tip]
    if (!glide && t > 0 && t < duration + wakeMs) {
        const start = Math.max(0, (t - wakeMs) / duration)
        const { knots } = path
        for (let i = prefixLength(knots, u => u < phase) - 1; i >= 0; i--) {
            const p = point(path.sample(Math.max(start, knots[i])).position)
            if (!p) break
            trail.push(p)
            if (knots[i] <= start) break
        }
        trail.reverse()
    }
    const apart = star ? rise((Math.hypot(tip[0] - star[0], tip[1] - star[1]) - 2) / 8) : 1
    ember(trail, .55, visibility * run, true, apart)
}

function paintSparkSource(read, strength, heat, { point, view, sink, paint, glint, intensity, momentary = heat }) {
    if (!read?.position || !(strength > 1e-3) || typeof point !== 'function') return
    const pose = read.pose
    if (pose && Array.isArray(pose.forward) && Array.isArray(pose.up)) {
        const hidden = pose.size === false || pose.size === 0
        const scaleFactor = hidden ? .82 : Number.isFinite(pose.size) && pose.size > 0 ? pose.size / 10 : 1
        const geom = projectHeadPose({
            position: read.position, forward: pose.forward, up: pose.up,
        }, point, { view, scaleFactor })
        if (!geom) return
        const warm = Math.max(0, Math.min(1, heat))
        const fade = hidden ? Math.max(0, Math.min(1, momentary)) : 1
        if (hidden && fade <= .02) return
        if (read.facet === 'heading') {
            const nose = geom.contour[0]
            const aim = direction(geom.origin, nose)
            if (aim) sink.strokePolyline([[nose, offset(nose, aim, 32)]], [
                { width: 1.25, paint: paint('sun', (.55 + .35 * warm) * fade) },
            ], { dash: [3.5, 4] })
        }
        const soft = hidden ? 1 : Math.max(0, 1 - warm)
        const sun = paint('sun', 1)
        const body = radialPaint(geom.center, Math.max(8, geom.span * 1.8), [
            [0, sun.rgb, .18 * warm],
            [.55, sun.rgb, .055 * warm],
            [1, sun.rgb, 0],
        ], strength * fade * intensity * (1 - .3 * soft))
        sink.fillPoly(geom.contour, {
            fanOrigin: geom.contour[4],
            beforeStrokes: [{
                width: 4.4 - 1.6 * soft,
                paint: paint('sun', (.16 + .18 * warm) * (1 - .45 * soft) * strength * fade),
            }],
            fill: body,
            afterStrokes: [{
                width: 1.25 + .55 * warm - .35 * soft,
                paint: paint('sun', (.34 + .46 * warm) * (1 - .35 * soft) * strength * fade),
            }],
        })
        return
    }
    const at = point(read.position)
    if (!at) return
    const warm = Math.max(0, Math.min(1, heat))
    glint(at, 4.4 + 2.8 * warm, 'sun', (.26 + .24 * warm) * strength)
}

function spark(read, { source }) {
    const { receiver } = read
    if (!receiver) {
        source(read, 1, .72)
        return
    }
    const age = receiver.age?.()
    if (age === null || age < 0) return
    const pulse = age == null ? .6 : 1 - rise(age / 360)
    source(read, 1, pulse)
}

function rise(t) {
    const u = Math.max(0, Math.min(1, t))
    return u * u * (3 - 2 * u)
}

function meetingLight(focus, travel, duration, rest, age) {
    if (age == null) return { run: .5, orbit: .65, memory: 0, spark: 1, answer: .45 }
    if (age >= 0) {
        const pulse = 1 - rise(age / 460)
        return { run: 1 - .55 * pulse, orbit: 0, memory: 0, spark: .42 + .58 * pulse, answer: .68 * pulse }
    }
    const memory = rise(-age / 200)
    const waiting = focus === 'wait' && rest >= 0
    const arrived = rise((travel - duration) / 240)
    return {
        run: waiting ? .5 : 1,
        orbit: waiting || travel < 0 ? 1 : .55 + .45 * arrived,
        memory: .65 * memory, spark: 0, answer: 0,
    }
}
function meeting({ pace, wait: pause, startMs, duration, spark: read, answer }, pen, elapsed) {
    const still = elapsed == null
    const time = startMs + (still ? 0 : pen.live ? elapsed : elapsed % (duration + meetingRest))
    const travel = time - pace.startMs, rest = time - pause.startMs
    const age = still ? null : time - read.atMs
    const light = meetingLight(pen.focus, travel, pace.duration, rest, age)
    const star = light.spark ? pen.point(read.position) : null
    if (still || (travel >= 0 && travel < pace.duration + 240))
        cadence(pace, pen, still || pace.duration < 200 ? null : travel, light, star)
    if (still || (rest >= 0 && rest < pause.duration))
        wait(pause, pen, still || pause.duration < 200 ? null : rest, light)
    const settle = still || pen.live ? 1 : Math.min(1, (duration + meetingRest - time + startMs) / 240)
    if (answer && (!pen.live || light.answer > 0)) {
        const lines = projectedPath({ points: answer }, pen.project)
        if (!pen.live) {
            pen.stroke(lines, 3, 'base', .86)
            pen.stroke(lines, 1.4, 'sun', .26 + (light.spark ? .28 * settle : 0))
        }
        if (light.answer > 0) {
            pen.stroke(lines, 6, 'sun', .18 * light.answer)
            pen.stroke(lines, 1.9, 'sun', light.answer)
        }
    }
    if (light.spark > 0) {
        const heat = age == null ? 1 : 1 - rise(age / 460)
        const momentary = age == null ? 1 : 1 - rise(age / 360)
        pen.source(read, light.spark * settle, heat, momentary)
    }
}

const guides = { distance, radius: compass, sweep: compass, heading, roll: heading, width: nib, pace: cadence, wait, spark }

export function makeMeasureLayer(measure, envelope, reducedMotion, aim, beatAt = envelope.startedAt) {
    const live = envelope.elapsed != null
    const pair = measure.meeting
    const guide = pair ? meeting : guides[measure.kind]
    const path = pair?.pace ?? measure
    const moving = (measure.kind === 'pace' || measure.kind === 'wait') && !reducedMotion && (pair ?? measure).duration >= 200
    const solve = createSolve()
    return Object.freeze({
        kind: 'measure-layer', measure, aim,
        active: envelope.active,
        animating: now => envelope.animating(now) || (moving && !live && envelope.active(now)),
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
            const glint = (at, radius, tone, alpha) => {
                const tint = paint(tone, alpha)
                const stops = [[0, tint.rgb, 1], [.36, tint.rgb, .42], [1, tint.rgb, 0]]
                sink.fillDisc(at, radius, { paint: radialPaint(at, radius, stops, tint.alpha, tint) })
            }
            const elapsed = live ? envelope.elapsed() : Math.max(0, env.now - beatAt)
            guide(pair ?? measure, {
                live, glint, focus: measure.kind,
                source(read, strength = 1, heat = strength, momentary = heat) {
                    paintSparkSource(read, strength, heat, {
                        point: env.projectPoint, view: env.view, sink, paint, glint, intensity, momentary,
                    })
                },
                ember(trail, strength, visibility = 1, travelling = false, apart = 1) {
                    const tip = trail.at(-1)
                    const flare = strength + .3 * warmth
                    const tint = paint('sun', (.76 + .24 * strength) * visibility)
                    if (trail.length > 1) {
                        const fade = linearFadePaint(trail[0], tip, tint.rgb, tint.color, 0, .6, .38, 1, .5, tint.alpha)
                        const bands = [{ width: 1 + .65 * flare, paint: fade }]
                        if (travelling) bands.unshift({ width: 7, paint: { ...fade, alpha: fade.alpha * .18 } })
                        sink.strokePolyline([trail], bands)
                    }
                    if (!apart) return
                    visibility *= apart
                    tint.alpha *= apart
                    glint(tip, 5 + 5 * flare, 'sun', (.32 + .23 * flare) * visibility)
                    if (live && travelling) return
                    sink.fillDisc(tip, 1.65 + .75 * flare, { paint: tint })
                    sink.fillDisc(tip, .72 + .42 * flare, { paint: paint('quiet', .95 * visibility) })
                },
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
                lines: path.points && solve(env, {}, e => projectedPath(path, e.project)),
                stroke: (lines, width, tone, alpha, dash) => sink.strokePolyline(lines, [{ width, paint: paint(tone, alpha) }], { dash }),
            }, (moving || (pair && live)) ? elapsed : null)
        },
    })
}
