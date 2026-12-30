import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { querySubtreeCues } from '../../../assets/js/turtling/cue_ledger.js'
import { worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'
import { makeTurnLayer } from '../../../assets/js/turtling/cue_primitives.js'

const seat = 'study'
const projectPoint = ([x, y]) => [400 + x * 2, 400 - y * 2]
const origin = [400, 400]

const lines = (...xs) => xs.join('\n')

function cuesOf(src) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const spec = fork(seat, src)
    const root = s.hotSwapChild(seat, { ...spec, source: { docId: 'turn-pivot', sourceRev: 1 } }, { deferStart: true })
    drive(s)
    const frames = []
    const walk = (frame) => {
        const ledger = (frame.batch ?? frame.actorState)?.cueLedger
        if (ledger) frames.push({ frame, ledger })
        for (const child of frame.children.values()) walk(child)
    }
    walk(root)
    return querySubtreeCues(frames, { whole: true }, worldTransform)
}

// A sector fill is [apex, ...arcPts]: the sweep is read back off the drawn arc, so a
// guide that lies about its rotation fails here rather than looking plausible.
function arcSpanDeg(pts) {
    const [ax, ay] = pts[0]
    let prev = null
    let total = 0
    for (let i = 1; i < pts.length; i++) {
        const a = Math.atan2(pts[i][1] - ay, pts[i][0] - ax)
        if (prev !== null) {
            let d = a - prev
            while (d > Math.PI) d -= Math.PI * 2
            while (d < -Math.PI) d += Math.PI * 2
            total += Math.abs(d)
        }
        prev = a
    }
    return total * 180 / Math.PI
}

function guidesOf(turns, arrivals = null, project = projectPoint, layer = makeTurnLayer({ turns, envelope: kindleEnvelope(0), arrivals })) {
    const guides = []
    let blooms = 0
    layer.paint({
        projectPoint: project,
        now: 300,
        sink: {
            strokePolyline() {},
            fillDisc() { blooms++ },
            fillPoly(pts, opts) {
                if (opts?.fullTurn === undefined) return
                const radius = pts.reduce((m, p) => Math.max(m, Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])), 0)
                guides.push({
                    apex: [Math.round(pts[0][0]), Math.round(pts[0][1])],
                    radius,
                    spanDeg: arcSpanDeg(pts),
                    arc: pts.slice(1),
                    fullTurn: opts.fullTurn === true,
                })
            },
        },
    })
    return { guides, blooms }
}

const atOrigin = (guides) => guides.filter(g => g.apex[0] === origin[0] && g.apex[1] === origin[1])

test('an oblique guide follows the small circle of the heading, not a great circle through the ends', () => {
    const { turns } = cuesOf('arc 0 60 0 80')
    const [{ arc }] = guidesOf(turns).guides
    const r = arc[0][0] - origin[0]
    assert.ok(r > 0)
    arc.forEach(([x, y], i) => {
        const theta = (100 * Math.PI / 180) * i / (arc.length - 1)
        assert.ok(Math.abs((x - origin[0]) / r - (.64 + .36 * Math.cos(theta))) < 1e-8)
        assert.ok(Math.abs((origin[1] - y) / r - .6 * Math.sin(theta)) < 1e-8)
    })
})
test('turns the turtle composed at one vertex are one pivot carrying the sum, not the last increment', () => {
    const { turns } = cuesOf(lines('loop 2 do', ' rt 90', 'end'))
    assert.equal(turns.length, 2, 'the ledger keeps both events as evidence')
    const { guides } = guidesOf(turns)
    assert.equal(guides.length, 1, 'two composed quarter-turns are one guide')
    assert.ok(Math.abs(guides[0].spanDeg - 180) < 1, `guide spans the composition (180°), got ${guides[0].spanDeg}`)
    assert.equal(atOrigin(guides).length, 1)

    const spaced = cuesOf(lines('fw 100', 'rt 90', 'fw 100', 'rt 90')).turns
    assert.equal(spaced.length, 2)
    assert.equal(guidesOf(spaced).guides.length, 2, 'contiguous directions at different vertices never merge')
})

test('one projection per exact vertex, but nearby pivots clip independently across views', () => {
    const { turns } = cuesOf('rt 90\nrt 90')
    let origins = 0
    guidesOf(turns, null, () => { origins++; return null })
    assert.equal(origins, 1)
    const pair = [turns[0], { ...turns[1], position: [1e-8, 0, 0] }]
    const layer = makeTurnLayer({ turns: pair, envelope: kindleEnvelope(0) })
    for (const hidden of [null, pair[0].position, pair[1].position, null]) {
        const { guides } = guidesOf(pair, null, p => p === hidden ? null : projectPoint(p), layer)
        assert.equal(guides.length, 1)
        assert.ok(Math.abs(guides[0].spanDeg - (hidden ? 90 : 180)) < 1)
    }
})
test('a full turn composed at one vertex is one full-turn guide', () => {
    const { turns } = cuesOf(lines('loop 4 do', ' rt 90', 'end'))
    assert.equal(turns.length, 4)
    const { guides } = guidesOf(turns)
    assert.equal(guides.length, 1)
    assert.equal(guides[0].fullTurn, true)
    assert.ok(Math.abs(guides[0].spanDeg - 360) < 2, `spans the whole turn, got ${guides[0].spanDeg}`)

    const laps = cuesOf(lines('loop 8 do', ' rt 90', 'end')).turns
    assert.equal(laps.length, 8)
    const two = guidesOf(laps).guides
    assert.equal(two.length, 2, '720° at one vertex reads as two laps, not one truncated arc')
    assert.ok(two.every(g => g.fullTurn === true))
    assert.ok(two[1].radius > two[0].radius)
})

test('repeats that return to a vertex keep every pivot, nested outward in time', () => {
    const { turns } = cuesOf(lines('loop 2 do', ' loop 4 do', '  fw 100', '  rt 90', ' end', 'end'))
    assert.equal(turns.length, 8)
    const { guides } = guidesOf(turns)
    const rings = atOrigin(guides)
    assert.equal(rings.length, 2, 'both returns to the origin are drawn, not culled to the newest')
    assert.ok(rings[1].radius > rings[0].radius, 'the later pivot owns the outer ring')
    for (const ring of rings) assert.ok(Math.abs(ring.spanDeg - 90) < 1, `each ring keeps its own sweep, got ${ring.spanDeg}`)
})

test('loop 5 do loop 4 do fw 100 rt 90 end rt 90 end reads as 900° of turning at the origin', () => {
    const src = lines('loop 5 do', ' loop 4 do', '  fw 100', '  rt 90', ' end', ' rt 90', 'end')
    const { turns } = cuesOf(src)
    assert.equal(turns.length, 25, 'the ledger retains every turn')
    const { guides } = guidesOf(turns)
    assert.equal(guides.length, 18, 'contiguous pairs fold: ten quarter-turns become five half-turns')

    const rings = atOrigin(guides)
    assert.equal(rings.length, 5, 'five half-turns at one vertex, five rings')
    const total = rings.reduce((sum, r) => sum + r.spanDeg, 0)
    assert.ok(Math.abs(total - 900) < 5, `the origin reports 2.5 laps, got ${total}°`)
    for (let i = 1; i < rings.length; i++) assert.ok(rings[i].radius > rings[i - 1].radius, 'rings grow outward in time')
    assert.equal(new Set(rings.map(r => Math.round(r.radius))).size, 5, 'no two rings share a radius')
})

test('a stack carries one pose: the newest pivot blooms, the rest annotate', () => {
    const { turns } = cuesOf(lines('loop 5 do', ' loop 4 do', '  fw 100', '  rt 90', ' end', ' rt 90', 'end'))
    const head = [{ position: [0, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }]
    const { guides, blooms } = guidesOf(turns, head)
    assert.equal(atOrigin(guides).length, 5, 'the whole stack still draws')
    assert.equal(blooms, 1, 'five rings at one vertex still bloom once')
})

test('an unstacked vertex is untouched by any of this', () => {
    const { turns } = cuesOf(lines('fw 100', 'rt 90', 'fw 100'))
    const { guides } = guidesOf(turns)
    assert.equal(guides.length, 1)
    assert.ok(Math.abs(guides[0].spanDeg - 90) < 1)
    assert.equal(Math.round(guides[0].radius), 28, 'the base radius of a lone guide is still radiusForTurnCount')
})
