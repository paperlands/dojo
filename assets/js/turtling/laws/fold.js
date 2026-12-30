import { add, sub, scale, dot, len, cross, unit, finite3 } from './vec3.js'
import { nearest } from './meet.js'
import { ACCEPT_TOL } from './realize.js'
import { scaleOf } from './equality.js'

const close = (a, b) => finite3(a) && finite3(b) && len(sub(a, b)) <= ACCEPT_TOL
const roundoff = 128 * Number.EPSILON

export function circleFold(term, ring, rail, circle, line) {
    if (circle.kind !== 'circle' || circle.parts || circle.keep || line.kind !== 'line') return null
    const { references, value } = term
    const i = references.indexOf(ring), j = references.indexOf(rail)
    if (i < 0 || j < 0 || references.length !== 2) return null
    const { row } = scaleOf(value.blocks.flat())
    if (!row) return null
    const block = slot => row.slice(3 * slot, 3 * slot + 3)
    const positive = d => d.find(x => x !== 0) < 0 ? scale(d, -1) : d
    const direction = positive(line.dir)
    const slope = dot(block(j), direction)
    if (Math.abs(slope) <= roundoff) return null
    const { center, radius, normal } = circle
    const gain = scale(block(i), -1 / slope)
    const axis = sub(gain, scale(normal, dot(gain, normal)))
    const u = unit(axis, roundoff * len(gain))
    if (!u) return null
    const v = cross(positive(normal), u)
    const offset = value.residual(references.map(id => id === ring ? center : line.point))
    const middle = add(line.point, scale(direction, -offset * Math.hypot(...row) / slope))
    const width = radius * len(axis)
    const position = x => add(middle, scale(direction, x * width))
    const from = position(-1), to = position(1)
    if (!finite3(from) || !finite3(to) || width <= ACCEPT_TOL) return null
    const segment = { kind: 'segment', from, to }
    const coordinate = at => dot(sub(at, center), u) / radius
    const side = at => dot(sub(at, center), v) / radius
    const atPhase = (x, y) => add(center, scale(add(scale(u, x), scale(v, y)), radius))
    const phase = at => Math.atan2(side(at), coordinate(at))
    const point = phi => atPhase(Math.cos(phi), Math.sin(phi))
    const pair = at => new Map([[ring, at], [rail, position(coordinate(at))]])
    const locus = id => id === ring ? circle : segment

    const sheet = at => side(at) < -roundoff ? -1 : 1
    const atPole = at => Math.abs(side(at)) <= roundoff

    function project(id, wish, prior, opposite = false) {
        const hand = nearest(locus(id), wish, { keep: id === ring ? prior : position(coordinate(prior)) })
        if (!hand.ok) return null
        if (id === ring) return pair(hand.at)
        const value = dot(sub(hand.at, middle), direction) / width
        const x = Math.abs(value) >= 1 - roundoff ? Math.sign(value) : value
        const y = Math.sqrt((1-x) * (1+x)) * sheet(prior) * (opposite ? -1 : 1)
        return pair(atPhase(x, y))
    }

    function travel(driver, start, end, resolution) {
        const a = start.get(ring), b = end.get(ring)
        const x = coordinate(a), y = side(a), s = coordinate(b), t = side(b)
        const sweep = Math.atan2(x*t - y*s, x*s + y*t)
        if (Math.abs(sweep) < roundoff || Math.PI - Math.abs(sweep) < 1e-12) return null
        if (driver === rail && y*t < -roundoff) return null
        const first = Math.atan2(y, x), last = first + sweep
        const pole = Math.ceil(Math.min(first,last) / Math.PI) * Math.PI
        const split = (pole - first) / sweep
        const turns = split > roundoff && split < 1-roundoff
        const spans = turns ? 2 : 1
        const segments = spans * Math.ceil(Math.abs(sweep) * resolution / (2*Math.PI))
        const sample = angle => pair(point(angle))
        for (const [phase, ends] of [[first,start],[last,end]]) {
            for (const [id, p] of sample(phase)) if (!close(p, ends.get(id))) return null
        }
        return {
            kind: 'path', space: 'world', segments,
            sampleAtU(q) {
                const phase = !turns ? first + q*sweep
                    : q < 0.5 ? first + 2*q*(pole-first) : pole + (2*q-1)*(last-pole)
                const row = q === 0 ? start : q === 1 ? end : sample(phase)
                return new Map([...row].map(([id, position]) => [id, { position }]))
            },
        }
    }

    function baseline(frame) {
        const saved = frame.handBase?.fold
        return saved?.ring === ring && saved.rail === rail ? saved : null
    }

    return { ring, rail, locus, project, travel, pair, phase, point, baseline, sheet, atPole }
}
