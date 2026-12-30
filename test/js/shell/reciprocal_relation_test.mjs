import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { paper, whichTurn } from '../../../scripts/play/challenges/which-turn.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'
import { makeLiveWalkLampCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { near } from '../laws/walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const seam = rung('the-seam')
const pegs = rung('one-peg')
const ids = (...frames) => new Set(frames.map(f => f.id))


function lights(observer) {
    const lamp = makeLiveWalkLampCue({ read: () => observer.read(), reducedMotion: true })
    return () => {
        const levels = new Map()
        lamp.lightPins(levels, 0)
        return new Set(levels.keys())
    }
}

test('the two marks of the seam lead to different sides of one equality, even when both spans vanish', () => {
    const { s, point, mark, select, pull } = paper(seam)
    const opening = mark('opening'), measure = mark('measure')
    const ribbon = point('ribbon'), tip = ribbon.children.get('t')
    const start = point('X'), base = point('O'), grip = point('G')
    assert.deepEqual(opening.inputs, ids(ribbon, tip, start))
    assert.deepEqual(measure.inputs, ids(base, grip))
    const law = 'let tip.position-start.position ='
    const left = select(law, 'tip.position-start.position')
    const right = select(law, 'grip.position-base.position')
    const both = select(law, '=')
    for (const [x,y] of [[0,-110], [9,-107], [0,-110]]) {
        pull('G', x, y)
        const revision = s.motionRevision
        assert.deepEqual(left.read().pins, ids(start, tip))
        assert.deepEqual(right.read().pins, ids(base, grip))
        for (const [name, side] of [[opening,left], [measure,right]]) {
            const [span] = side.read().spans
            const [stroke] = name.observer.read().segments
            near(span.from, stroke.from)
            near(span.to, stroke.to)
        }
        assert.deepEqual(both.read().spans, [...left.read().spans, ...right.read().spans])
        assert.equal(s.motionRevision, revision)
    }
    s.removeChild('host')
    for (const o of [opening.observer, measure.observer, left, right, both]) assert.equal(o.read(), null)
})

test('each bare turn lights its own two halves, not the neighbouring births or readings', () => {
    const { s, point, select, pull } = paper(seam)
    const ribbon = point('ribbon')
    const stops = [point('X'), ...['p','q','r','t'].map(n => ribbon.children.get(n))]
    const calls = ['turn start a p','turn p b q','turn q c r','turn r d t'].map(line => select(line))
    const all = select('let a.position-p.position')
    const hem = select('seam start t o g')
    const whole = select('let ribbon =')
    for (const [x,y] of [[-85,0], [-55,-43]]) {
        pull('X', x, y)
        const halves = calls.flatMap((call,i) => {
            const { pins, spans } = call.read()
            assert.deepEqual(pins, ids(stops[i], point('ABCD'[i]), stops[i+1]))
            assert.equal(spans.length, 2)
            return spans
        })
        assert.deepEqual(all.read().spans, halves)
        assert.deepEqual(hem.read().pins, ids(stops[0], stops[4], point('G'), point('O')))
        assert.deepEqual(whole.read().spans, [...halves, ...hem.read().spans])
        assert.deepEqual(select('let q').read().spans, [])
        assert.deepEqual(select('fn tip() t.position').read().spans, [])
    }
    s.removeChild('host')
    for (const call of [...calls, hem, whole]) assert.equal(call.read(), null)
})

test('a private peg answers a direct reading with one bead, not a new handle or a guessed arrow', () => {
    const { s, select, point, pull } = paper(pegs)
    const turn = 'let a.position-p.position'
    const observer = select(turn, 'a.position')
    const lamp = makeLiveWalkLampCue({ read: () => observer.read({ includeSegments: false }), reducedMotion: true })
    function beads() {
        const centers = []
        lamp.paint({ now: 0, gpuStrokesActive: true, palette: { light: false },
            projectPoint: p => p.slice(0,2), sink: {
                strokePolyline: () => assert.fail('a point is not a displacement'),
                fillDisc(center, radius, {paint}) { if (!paint.radial) centers.push(center) },
            } })
        return centers
    }
    for (const [x,y] of [[-100,40], [-110,30]]) {
        pull('B', x, y)
        const copy = point('copy'), read = preparePointRead(s)
        const pegs = ['P','Q','R'].map(n => copy.children.get(n))
        const revision = s.motionRevision
        assert.deepEqual(observer.read().pins, ids(...pegs))
        assert.deepEqual(beads(), pegs.map(p => read(p).at.slice(0,2)))
        for (const p of pegs) {
            assert.ok(read(p).private)
            assert.equal(read(p).interaction.offered, false)
        }
        assert.equal(lamp.hasStrokes, false)
        assert.equal(s.motionRevision, revision)
        assert.equal(select(turn, '=').read().anchors, undefined)
        assert.equal(select('let copy =').read().anchors, undefined)
        assert.equal(select('let O.position-A.position', 'A.position').read().anchors, undefined)
    }
    s.removeChild('host')
    assert.deepEqual(beads(), [])
})

test('coincident paths keep separate authors; a mark called P does not necessarily read the peg P', () => {
    const { point, pull, mark } = paper(pegs)
    pull('X', 100, 40)
    const copy = point('copy'), closed = copy.children.get('closed'), open = copy.children.get('open')
    const triangle = mark('triangle'), trail = mark('trail')
    assert.deepEqual(triangle.inputs, ids(point('M'), copy, closed, ...closed.children.values()))
    assert.deepEqual(trail.inputs, ids(point('X'), point('W'), copy, open, ...open.children.values()))
    assert.deepEqual(mark('P').inputs, ids(copy))
    const a = triangle.observer.read().segments, b = trail.observer.read().segments
    assert.equal(a.length, 3)
    assert.equal(b.length, 3)
    a.forEach((edge,i) => { near(edge.from, b[i].from); near(edge.to, b[i].to) })
    pull('X', 125, 65)
    assert.deepEqual(triangle.observer.read().segments, a)
    near(trail.observer.read().segments[0].from, [125,65,0])
})

test('each pair passes the same jump on; the first and last jumps make the gold turn', () => {
    const w = paper(pegs), study = whichTurn(w)
    const shortcut = w.mark('shortcut').observer
    for (const move of [['X',134,47], ['W',90,61], ['X',100,40], ['W',75,40], ['B',-110,30]]) {
        w.pull(...move)
        const revision = w.s.motionRevision
        const { walks, jumps, shortcut: { from, peg, to } } = study.compose()
        const [stroke] = shortcut.read().segments
        near(from, stroke.from)
        near(to, stroke.to)
        near(jumps[0].from, from)
        near(jumps[0].to, peg)
        near(jumps.at(-1).from, peg)
        near(jumps.at(-1).to, to)
        const step = peg.map((v,i) => v-from[i])
        for (const {from:a, to:b} of jumps) near(a.map((v,i) => v+step[i]), b)
        for (const row of walks) for (const t of row) {
            near(t.from.map((v,i) => (v+t.to[i])/2), t.peg)
        }
        assert.equal(w.s.motionRevision, revision)
    }
})

test('the two selected walks explain the shortcut, but mixing identical pictures from different builds does not', () => {
    const code = pegs.replace('let ink = path(A.position,B.position,C.position)',
        'let D\nlet ink = path(D.position,A.position,B.position-D.position,C.position)')
    const w = paper(code)
    const { s, point, pull, mark } = w
    const grid = whichTurn(w)
    const rows = () => grid.read().map(row => row.map(t => t.law))
    const litClosed = lights(grid.walks[0]), litOpen = lights(grid.walks[1])
    function checkLight() {
        const copy = point('copy'), closed = copy.children.get('closed'), open = copy.children.get('open')
        const pegs = ['P','Q','R'].map(n => copy.children.get(n))
        assert.deepEqual(litClosed(), ids(closed, ...closed.children.values(), ...pegs, point('M')))
        assert.deepEqual(litOpen(), ids(open, ...open.children.values(), ...pegs, point('X'), point('W')))
        assert.deepEqual(grid.walks.map(o => o.read().spans.length), [6,6])
        assert.deepEqual(grid.steps.map(o => o.read().spans.length), [4,4,4])
        assert.equal(w.select('let copy =').read().spans.length, 12)
        assert.deepEqual(w.select('let trail =').read().spans, [])
    }
    checkLight()
    const goal = bindLaw({ feature: 'affine', endpoints: ['M','X','W'].map(n => point(n).id), predicate: [2,-1,-1] })
    const check = (open, closed) => checkAffineCombination(goal, [...open, ...closed], { weights: [1,-1,1, -1,1,-1] })
    const [closed, open] = rows()
    assert.equal(check(open, closed).status, 'derived')
    assert.equal(closed.filter(l => l.endpoints.includes(point('M').id)).length, 2)
    const triangle = mark('triangle').observer, before = triangle.read().segments
    pull('D', 24, 16)
    assert.deepEqual(triangle.read().segments, before)
    checkLight()
    const [nextClosed, nextOpen] = rows()
    assert.equal(check(nextOpen, nextClosed).status, 'derived')
    assert.equal(check(nextOpen, closed).status, 'not-derived')
    assert.equal(s.laws.active().length, 16)
})

test('redirecting to an equal target retires the earlier source, not just its coordinates', () => {
    const { point, select, settle } = paper(`jmpto 0 8
let A
let B
jmpto 0 0
let eye
let eye.facing = A
wait 1
let eye.facing = B`)
    const first = lights(select('eye.facing = A')), second = lights(select('eye.facing = B'))
    assert.deepEqual(first(), ids(point('eye'), point('A')))
    assert.deepEqual(second(), new Set())
    settle(1000)
    assert.deepEqual(first(), new Set())
    assert.deepEqual(second(), ids(point('eye'), point('B')))
})

test('an unchanged direction can acquire a different source without changing the selected line', () => {
    const { s, point, select, settle } = paper(`let A
let B
let eye
let k = A.x
let m = k+0
let eye.facing = (m,4)
wait 1
let k = B.x`)
    const lit = lights(select('let eye.facing'))
    assert.deepEqual(lit(), ids(point('eye'),point('A')))
    settle(1000)
    assert.deepEqual(lit(), ids(point('eye'),point('B')))
    s.removeChild('host')
    assert.deepEqual(lit(), new Set())
})
