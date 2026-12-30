import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { pointStateOf, preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'

const source = readFileSync(new URL('../../../scripts/play/rungs/moving-shores.plang', import.meta.url), 'utf8')

function play(text = source) {
    const s = buildWorld({ clock: () => 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', text))
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.equal(host.unresolved, null)
    const points = Object.fromEntries(host.children)
    const move = (p, x, y) => s.requestMotion(p, at(x,y), s.motionRevision, 'world', { drag: true })
    const shift = x => {
        assert.equal(move(points.W, x, -140).kind, 'accept')
        drive(s)
        assert.deepEqual(s.errors, [])
        assert.deepEqual(worldOf(points.W), [x,-140,0])
        assert.deepEqual([points.L, points.R].map(p => worldOf(p)[0]), [x-20,x+20])
        return pointStateOf(points.P,s)
    }
    return { s, ...points, move, shift, runs: () => s.readScalar('ink').value.runs }
}

test('moving shores: two arcs merge, touch, disappear and reappear, with no stroke across absence', () => {
    for (const direction of [-1,1]) {
        const { s, P, W, move, shift, runs } = play()
        assert.equal(shift(0).locus.parts.length, 2)
        assert.equal(move(P,0,-100).kind, 'accept')
        assert.equal(shift(60*direction).locus.parts.length, 2)
        assert.ok(worldOf(P)[1] < 0)
        const single = shift(80*direction).locus
        assert.equal(single.kind, 'circle')
        assert.equal(single.parts, undefined)
        assert.equal(shift(120*direction).locus.kind, 'point')
        const tip = [100*direction,0,0]
        assert.deepEqual(worldOf(P),tip)
        const before = structuredClone(runs())
        const gone = shift(140*direction)
        assert.equal(s.inspectPlacement(P).revisions[0].status, 'contradiction')
        assert.equal(gone.status, 'previous')
        assert.equal(gone.interaction.offered, false)
        assert.equal(gone.locus, null)
        assert.equal(preparePointRead(s)(P).status, 'previous')
        assert.equal(pointStateOf(W,s).interaction.offered, true)
        assert.deepEqual(worldOf(P),tip)
        assert.deepEqual(runs(),before)
        const back = shift(60*direction)
        assert.equal(back.status,'accepted')
        assert.equal(back.locus.parts.length,2)
        assert.equal(back.interaction.offered,true)
        assert.equal(runs().length,before.length+1)
        assert.deepEqual(runs().at(-1),[worldOf(P)])
    }
})

test('a rejected point expression is previous without blocking another point or resampling', () => {
    const { s, P, W, move } = play('let W\nlet P=(W.x,0)\nlet P.x>=0\nlet Other')
    const other = P.parent.children.get('Other')
    assert.equal(pointStateOf(P,s).status,'accepted')
    assert.equal(move(W,-10,0).kind,'accept')
    drive(s)
    const last = s.motionRevision
    assert.equal(s.inspectPlacement(P).revisions[0].status,'contradiction')
    assert.equal(pointStateOf(P,s).status,'previous')
    assert.equal(move(P,5,0).kind,'refuse')
    assert.equal(s.motionRevision,last)
    assert.equal(move(other,10,12).kind,'accept')
    drive(s)
    assert.deepEqual(worldOf(other),[10,12,0])
    assert.equal(pointStateOf(P,s).status,'previous')
    assert.equal(move(W,6,0).kind,'accept')
    drive(s)
    assert.equal(pointStateOf(P,s).status,'accepted')
    assert.deepEqual(worldOf(P),[6,0,0])
})
test('a midpoint cannot move a previous point indirectly; repair releases the pair', () => {
    const { s, W, P, Q, move } = play(`let W
let P
let P.x>=0
let P.x<=W.x+10
let O=(0,0)
let Q
let Q.position-O.position=P.position-Q.position`)
    for (const x of [0,-20,0]) {
        assert.equal(move(W,x,0).kind,'accept')
        drive(s)
        assert.equal(move(Q,2,x).kind, x ? 'refuse' : 'accept')
        assert.deepEqual(worldOf(P),[4,0,0])
        assert.deepEqual(worldOf(Q),[2,0,0])
    }
})
test('a refused window adds no visit when the identical placement returns', () => {
    for (const missing of [false,true]) {
        const { P, move, shift, runs } = play()
        assert.equal(move(P,10,100).kind,'accept')
        const before = structuredClone(runs())
        shift(missing ? 140 : 5)
        shift(0)
        assert.deepEqual(runs(),before)
        assert.equal(move(P,-10,100).kind,'accept')
        assert.equal(runs().length,1)
        assert.deepEqual(runs()[0].slice(0,before[0].length),before[0])
    }
})
test('a jump past contact cannot leave the old arcs draggable, even with a live grip', () => {
    for (const text of [source, source.replace('let P.x >= W.x-20\nlet P.x <= W.x+20','let P.x <= W.x+20\nlet P.x >= W.x-20')]) {
        const { s, P, shift, move, runs } = play(text)
        shift(40)
        const last = worldOf(P)
        const before = structuredClone(runs())
        shift(150)
        const revision = s.motionRevision
        assert.equal(move(P,40,-90).kind, 'refuse')
        assert.equal(s.motionRevision, revision)
        assert.deepEqual(worldOf(P),last)
        assert.deepEqual(runs(),before)
        assert.equal(shift(40).status,'accepted')
        assert.equal(move(P,40,-90).kind,'accept')
        assert.ok(worldOf(P)[1]<0)
        assert.deepEqual(runs().at(-1),[worldOf(P)])
    }
})
