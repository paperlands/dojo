import { facingPlane, touchPlane } from "./handle.js"
import { coneFrame, isOpenCone } from "./cone.js"
import { add, dot, len, scale, sub, unit, finite3 } from "./vec3.js"
import { admitsSegment, circleDomain, line, meet, memberOfArc, sphere } from "./meet.js"
import { meetPlaneSphere } from "./relationships.js"
import { affineImage } from "./affine.js"
import { CONE_RATE, CONE_EASE, DETENT_BAND, DETENT_HOLD } from "./feel.js"

const wrapPi = (t) => Math.atan2(Math.sin(t), Math.cos(t))

const ROUND_OFF = 64 * Number.EPSILON

export function coneRig(cone, anchor, x, y, project) {
    const frame = cone && typeof project === 'function' && Array.isArray(cone.apex) && Array.isArray(cone.axis)
        ? coneFrame(cone.apex, cone.axis, cone.halfAngle)
        : null
    if (!frame || !anchor) return null
    const { apex: A, axis: a, u, v, open, point } = frame
    const hub = project(A)
    if (!hub) return null
    const d = [anchor[0] - A[0], anchor[1] - A[1], anchor[2] - A[2]]
    const h0 = dot(d, a)
    const phi0 = Math.atan2(dot(d, v), dot(d, u))
    const r0 = Math.hypot(x - hub.x, y - hub.y)
    const psi0 = Math.atan2(y - hub.y, x - hub.x)

    const here = project(point(h0, phi0))
    const probe = project(point(h0, phi0 + 1e-3))
    let handed = 1
    if (here && probe) {
        const t0 = Math.atan2(here.y - hub.y, here.x - hub.x)
        const t1 = Math.atan2(probe.y - hub.y, probe.x - hub.x)
        if (Math.sin(t1 - t0) < 0) handed = -1
    }

    const up = project(point(h0 + 1, phi0))
    const scale = here && up ? Math.hypot(up.x - here.x, up.y - here.y) : 1
    return {
        apex: A, axis: a, u, v, open, h0, phi: phi0, h: h0, point,
        r0, psi0, psi: psi0, handed, hub: { x: hub.x, y: hub.y }, scale: scale > 1e-9 ? scale : 1,
    }
}

export function coneTurn(rig, x, y) {
    const dx = x - rig.hub.x, dy = y - rig.hub.y
    const r = Math.hypot(dx, dy)
    const psi = Math.atan2(dy, dx)
    rig.phi += rig.handed * wrapPi(psi - rig.psi)
    rig.psi = psi
    const want = rig.h0 + ((r - rig.r0) / rig.scale) * CONE_RATE
    rig.h += CONE_EASE * (want - rig.h)
    return rig.point(rig.h, rig.phi)
}

const diskStep = Symbol('sphere drag')

function onBall({ center, radius, plane, far, anchor }, v, detents) {
    const r = len(v)
    const point = r >= radius * (1 - 8 * Number.EPSILON)
        ? add(center, scale(v, radius / r))
        : add(add(center, v), scale(plane.normal, (far ? 1 : -1) * Math.sqrt(radius * radius - r * r)))
    return detents ? magnet(center, radius, point, detents, anchor) : point
}

export const sphereHand = {
    rejects: true,
    freeze({ anchor, ray, facing, locus, detents }) {
        const { center: origin, radius } = locus.support ?? locus
        const center = [...origin]
        const normal = unit(facing, 0)
        if (!normal) return null
        const faceOn = Math.hypot(normal[0], normal[1]) <= ROUND_OFF
        const section = detents?.paper && faceOn && Math.abs(anchor[2]) <= ROUND_OFF * radius
            ? meetPlaneSphere({ point: [0, 0, 0], normal: [0, 0, 1] }, center, radius) : null
        const paper = section?.kind === 'circle' ? section : null
        const plane = facingPlane(paper?.center ?? center, normal)
        const hit = touchPlane(ray, plane)
        if (!hit) return null
        const offset = sub(anchor, plane.origin)
        const along = dot(offset, normal)
        const start = sub(offset, scale(normal, along))
        return { center, radius, plane, far: along > 0, start, anchor: [...anchor],
            disk: sub(start, sub(hit, plane.origin)), paper }
    },
    drag(state, previous, detents) {
        const start = previous?.[diskStep]?.end ?? state.start
        return { drag: true, [diskStep]: { state, detents, start, end: state.start } }
    },
    place(state, { ray, detents, intent, anchor }) {
        const hit = touchPlane(ray, state.plane)
        if (!hit) return null
        const end = add(sub(hit, state.plane.origin), state.disk)
        if (intent?.[diskStep]) intent[diskStep].end = end
        if (state.paper) {
            const r = Math.hypot(end[0], end[1])
            if (r <= ROUND_OFF * state.radius) return [...(anchor ?? state.anchor)]
            const k = state.paper.radius / r
            return [state.center[0] + k * end[0], state.center[1] + k * end[1], 0]
        }
        return onBall(state, end, detents)
    },
}

const RING = 96
const GRAZE_PX = 2

function sampleArc({ point, phaseOf, start, end, bounded }, project) {
    const step = (end - start) / RING
    const index = bounded ? i => Math.max(0, Math.min(i, RING)) : i => ((i % RING) + RING) % RING
    const samples = []
    for (let i = 0; i < (bounded ? RING + 1 : RING); i++) {
        const phi = start + i * step
        const screen = project(point(phi))
        samples.push({ phi, screen: Number.isFinite(screen?.x) && Number.isFinite(screen.y) ? screen : null })
    }
    return { point, phaseOf, samples, index, start, end, step, bounded }
}

function ringObservable(samples) {
    const seen = samples.filter(s => s.screen)
    if (seen.length < 3) return false

    let mx = 0, my = 0
    for (const s of seen) { mx += s.screen.x; my += s.screen.y }
    mx /= seen.length; my /= seen.length
    let sxx = 0, sxy = 0, syy = 0
    for (const s of seen) {
        const dx = s.screen.x - mx, dy = s.screen.y - my
        sxx += dx * dx; sxy += dx * dy; syy += dy * dy
    }
    sxx /= seen.length; sxy /= seen.length; syy /= seen.length
    const half = Math.sqrt(Math.max(0, ((sxx - syy) / 2) ** 2 + sxy * sxy))
    const minorEig = Math.max(0, (sxx + syy) / 2 - half)
    return Math.sqrt(2 * minorEig) >= GRAZE_PX
}

export function circleRig(locus, anchor, project) {
    if (!locus || !finite3(anchor) || typeof project !== 'function') return null
    const { center, normal, radius, parts } = locus
    const support = circleDomain({ center, normal, radius })
    if (!support) return null
    const ring = sampleArc(support, project)
    const observable = ringObservable(ring.samples)
    if (parts) return { observable, parts: parts.map(part => ({
        part, track: part.kind === 'point' ? null : sampleArc(circleDomain(part), project),
    })) }
    if (!locus.keep) return { ...ring, observable }
    const arc = circleDomain(locus)
    return arc && { ...sampleArc(arc, project), observable }
}

const screenRoundoff = (p, distance) => 32 * Number.EPSILON * Math.max(1, Math.abs(p.x), Math.abs(p.y), distance)
const screenGap = (p, q) => Number.isFinite(q?.x) && Number.isFinite(q.y) ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity

function closestSample(rig, pointer, seed) {
    const dist = i => screenGap(pointer, rig.samples[i].screen)
    if (seed == null) {
        let best = null, gap = Infinity
        for (let i = 0; i < rig.samples.length; i++) {
            const d = dist(i)
            if (d < gap) { best = i; gap = d }
        }
        return best
    }
    const offset = (seed - rig.start) / rig.step
    const nearest = Math.round(offset)
    let start = rig.index(nearest)
    if (!rig.samples[start].screen) start = rig.index(nearest + Math.sign(offset - nearest))
    if (!rig.samples[start].screen) return null
    const descend = dir => {
        let at = start, gap = dist(start)
        for (let n = 1; n <= RING; n++) {
            const next = rig.index(at + dir)
            const d = dist(next)
            if (d >= gap) break
            at = next
            gap = d
        }
        return at
    }
    const left = descend(-1), right = descend(1)
    if (left === right) return left
    const a = dist(left), b = dist(right)
    if (Math.abs(a - b) <= screenRoundoff(pointer, a)) return null
    return a < b ? left : right
}

function circleTurn(rig, pointer, anchor, project) {
    const seed = anchor && rig.phaseOf(anchor)
    const best = closestSample(rig, pointer, seed)
    if (best == null) return anchor && [...anchor]
    const live = phi => screenGap(pointer, project(rig.point(phi)))
    let lo = rig.samples[best].phi - rig.step
    let hi = rig.samples[best].phi + rig.step
    if (rig.bounded) {
        lo = Math.max(lo, rig.start)
        hi = Math.min(hi, rig.end)
    }
    for (let n = 0; n < 14; n++) {
        const m1 = lo + (hi - lo) / 3
        const m2 = hi - (hi - lo) / 3
        if (live(m1) < live(m2)) hi = m2
        else lo = m1
    }
    const mid = (lo + hi) / 2
    const sample = rig.samples[best].phi
    const interior = !rig.bounded || (best > 0 && best < RING)
    const gap = live(mid), sampleGap = interior ? live(sample) : Infinity
    const phi = sampleGap < gap ? sample : mid
    if (!anchor) return rig.point(phi)
    const prior = live(seed)
    if (prior - Math.min(gap, sampleGap) <= screenRoundoff(pointer, prior)) return [...anchor]
    const distance = Math.abs(wrapPi(phi - seed))
    if (distance <= (hi - lo) / 2 || (!rig.bounded && Math.PI - distance <= (hi - lo) / 2)) return [...anchor]
    return rig.point(phi)
}

function circleTravel(locus, from, to) {
    if (locus.parts) {
        const part = locus.parts.find(part => memberOfArc(part, from) && memberOfArc(part, to))
        return part?.kind === 'circle' ? circleTravel(part, from, to) : null
    }
    const arc = circleDomain(locus)
    if (!arc) return null
    const start = arc.phaseOf(from)
    const delta = arc.phaseOf(to) - start
    const sweep = arc.bounded ? delta : wrapPi(delta)
    if (!arc.bounded && Math.abs(Math.abs(sweep) - Math.PI) < 1e-12) return null
    return {
        segments: Math.ceil(Math.abs(sweep) * RING / (2 * Math.PI)),
        point: u => arc.point(start + u * sweep),
    }
}

function sphereTravel(locus, from, to, { state, detents, start, end }) {
    const { center, radius } = locus
    const near = (a, b) => len(sub(a, b)) <= 1e-9 * radius
    if (state.radius !== radius || !near(state.center, center)) return null
    if (state.paper) {
        if (Math.max(Math.abs(from[2]), Math.abs(to[2])) > ROUND_OFF * radius) return null
        return circleTravel(state.paper, from, to)
    }
    if (!near(onBall(state, start, detents), from) || !near(onBall(state, end, detents), to)) return null
    const delta = sub(end, start)
    const length = len(delta)
    const ticks = [0, 1]
    if (length > 0 && Math.max(len(start), len(end)) > radius) {
        const rim = meet(line(start, delta), sphere([0,0,0], radius))
        if (rim.kind === 'points') {
            for (const p of rim.at) {
                const t = dot(sub(p, start), delta) / dot(delta, delta)
                if (t > 0 && t < 1) ticks.push(t)
            }
            ticks.sort((a, b) => a - b)
        }
    }
    const spans = ticks.length - 1
    const steps = Math.ceil(length * RING / (2 * Math.PI * radius))
    return {
        segments: spans * Math.min(RING / 2, Math.max(1, steps)),
        adaptive: true,
        point(u) {
            const i = Math.min(Math.floor(u * spans), spans - 1)
            const t = ticks[i] + (ticks[i + 1] - ticks[i]) * smoothstep(u * spans - i)
            return onBall(state, add(start, scale(delta, t)), detents)
        },
    }
}

export function handPassage({ locus, affine, joint, fold }, members, before, to, intent, after) {
    if (fold && members.length === 2 && after) {
        const positions = points => new Map(members.map(({ frame }, i) => [frame.id, points[i]]))
        const travel = fold.travel(members[0].frame.id, positions(before), positions(after), RING)
        return travel ?? { kind: 'visits', before }
    }
    if (joint === 'curved') return { kind: 'visits', before }
    if (members.length > 1 && !affine) return null
    const [from] = before
    const visits = () => ({ kind: 'visits', before })
    if (locus?.kind === 'points') return visits()
    let travel
    if (locus?.kind === 'intersection') {
        if (!intent?.drag || !admitsSegment(locus, from, to)) return visits()
        const delta = sub(to, from)
        travel = { segments: 1, adaptive: true, point: u => add(from, scale(delta, u)) }
    } else if (locus?.kind === 'circle') travel = circleTravel(locus, from, to)
    else if (locus?.kind === 'sphere' && intent?.[diskStep]) travel = sphereTravel(locus, from, to, intent[diskStep])
    else return null
    if (!travel) return visits()
    const source = members[0].frame.id
    const images = new Map()
    if (affine && members.length > 1) {
        const image = affineImage(affine, source, from)
        for (let i = 1; i < members.length; i++) {
            const id = members[i].frame.id
            images.set(id, image(id, before[i]).at)
        }
    }
    return {
        kind: 'path', space: 'world', segments: travel.segments, adaptive: travel.adaptive,
        sampleAtU(u) {
            const at = u === 0 ? from : u === 1 ? to : travel.point(u)
            const poses = new Map([[source, { position: at }]])
            for (const [id, project] of images) poses.set(id, { position: at.map(project) })
            return poses
        },
    }
}

export const circleHand = {
    rejects: false,
    freeze({ anchor, project, locus }) {
        const rig = circleRig(locus, anchor, project)
        return rig ? { rig } : null
    },
    place({ rig }, { pointer, anchor, project }) {
        if (!rig.observable) return [...anchor]
        if (!rig.parts) return circleTurn(rig, pointer, anchor, project)
        let best = anchor, distance = Infinity
        for (const { part, track } of rig.parts) {
            const held = memberOfArc(part, anchor)
            const at = track ? circleTurn(track, pointer, held ? anchor : null, project) : part.at
            const gap = at ? screenGap(pointer, project(at)) : Infinity
            if (!Number.isFinite(gap)) continue
            const tolerance = screenRoundoff(pointer, gap)
            if (gap < distance - tolerance || (held && gap <= distance + tolerance)) {
                best = at
                distance = gap
            }
        }
        return [...best]
    },
}

const coneHand = {
    rejects: false,
    freeze({ anchor, project, pointer, locus }) {
        const rig = coneRig(locus, anchor, pointer.x, pointer.y, project)
        return rig ? { rig } : null
    },
    place(state, { pointer }) {
        return coneTurn(state.rig, pointer.x, pointer.y)
    },
}

export function handFor(locus) {
    if (locus?.kind === 'intersection' && locus.support.kind === 'sphere') return sphereHand
    if (locus?.kind === 'sphere' && locus.radius > 0 && Array.isArray(locus.center)) return sphereHand
    if (locus?.kind === 'cone' && Array.isArray(locus.apex) && isOpenCone(locus.halfAngle)) return coneHand
    if (locus?.kind === 'circle' && locus.radius > 0 && Array.isArray(locus.center) && Array.isArray(locus.normal)) return circleHand
    return null
}

const smoothstep = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

const slerp = (a, b, t) => {
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
    const th = Math.acos(dot)
    if (th < 1e-9) return [...a]
    const s = Math.sin(th)
    const ka = Math.sin((1 - t) * th) / s
    const kb = Math.sin(t * th) / s
    return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb]
}

export function magnet(center, radius, point, opts = {}, anchor = null) {
    const { paper = false, poles = false, band = DETENT_BAND, hold = DETENT_HOLD } = opts ?? {}
    if (!point || !(radius > 0) || !(band > 0) || (!paper && !poles)) return point
    const d = [point[0] - center[0], point[1] - center[1], point[2] - center[2]]
    const u = unit(d)
    if (!u) return point
    let best = null
    let bestAng = band
    const arming = (target) => {
        const t = [target[0] - center[0], target[1] - center[1], target[2] - center[2]]
        const tm = Math.hypot(t[0], t[1], t[2])
        if (!(tm > 1e-12)) return
        const ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * t[0] + u[1] * t[1] + u[2] * t[2]) / tm)))
        if (ang < bestAng) { bestAng = ang; best = [t[0] / tm, t[1] / tm, t[2] / tm] }
    }
    if (paper && center[2] * center[2] <= radius * radius) {
        const rho = Math.sqrt(radius * radius - center[2] * center[2])
        const a = Math.atan2(point[1] - center[1], point[0] - center[0])
        arming([center[0] + rho * Math.cos(a), center[1] + rho * Math.sin(a), 0])
    }
    if (poles) {
        arming([center[0], center[1], center[2] + radius])
        arming([center[0], center[1], center[2] - radius])
    }
    if (!best) return point
    const inner = Math.min(Math.max(hold, 0), band * 0.999)
    const w = bestAng <= inner ? 1 : smoothstep((band - bestAng) / (band - inner))
    const distance = len(sub(u, best)) * radius
    const pull = anchor && distance ? Math.min(w, len(sub(point, anchor)) / distance) : w
    const bent = slerp(u, best, pull)
    return [center[0] + radius * bent[0], center[1] + radius * bent[1], center[2] + radius * bent[2]]
}
