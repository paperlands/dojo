import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { choicesKey, copyChoices, validChoices } from '../../../assets/js/turtling/laws/hand_choices.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'

const rung = readFileSync(new URL('../../../scripts/play/rungs/two-ways-round.plang', import.meta.url), 'utf8')
const bare = rung.split('fn rim')[0]

function near(actual, expected) {
    assert.ok(Math.hypot(...expected.map((x, i) => x-actual[i])) < 1e-7, `${actual} != ${expected}`)
}

function drawing(src = bare, offer = null) {
    const s = buildWorld({ clock: () => 0, trace: true })
    let host
    function settle() {
        drive(s)
        assert.deepEqual(s.errors.map(e => e.message), [])
        assert.equal(host.unresolved, null)
        assert.equal(s.laws.active().filter(l => l.feature === 'equation' && l.endpoints.length === 2).length, 1)
    }
    function seat(source = src, choices = null) {
        host = s.hotSwapChild('host', fork('host', source), { choices })
        settle()
    }
    seat(src, offer)
    const f = name => host.children.get(name)
    const pos = name => worldOf(f(name))
    function move(name, pose, ref = 'world') {
        const frame = f(name)
        const reply = s.requestMotion(frame, pose ?? s.handHome(frame), s.motionRevision, pose ? ref : null,
            pose ? { drag:true } : { reset:true })
        assert.equal(reply.kind, 'accept', reply.message)
        settle()
    }
    const turn = (x,y) => move('A', at(x,y-60), null)
    const slide = y => move('B', at(0,y), null)
    const inputs = () => s.handChoices(host).map(({ names, action }) => ({ route:{ root:'document', names }, action }))
    const runs = name => s.readScalar(name).value.runs
    return { seat, move, turn, slide, pos, inputs, runs, state: name => pointStateOf(f(name),s) }
}

test('zero net movement can leave a long trace, even when only the slider owns a pencil', () => {
    for (const source of [rung, rung.replace('let around = trace A world','')]) {
        const d = drawing(source)
        d.turn(36,48)
        const n = d.runs('along')[0].length
        d.turn(36,-48)
        const [rail] = d.runs('along')
        const trip = rail.slice(n-1)
        assert.ok(trip.length > 10)
        near(trip[0], [100,36,0])
        near(trip.at(-1), [100,36,0])
        near(trip[(trip.length-1)/2], [100,60,0])
        assert.deepEqual(d.inputs().map(i => i.route.names), [['A']])
        if (source === rung) {
            const [ring] = d.runs('around')
            assert.equal(ring.length, rail.length)
            for (const [i,[x,y]] of ring.entries()) {
                near([Math.hypot(x,y)], [60])
                near(rail[i], [100,x,0])
            }
        }
    }
})

test('an indirect pencil alone sees the excursion of the unchanged slider', () => {
    const d = drawing(bare+'let Q=(A.x,B.y,0)\nlet image=trace Q world')
    d.turn(36,48)
    d.turn(36,-48)
    const [image] = d.runs('image')
    assert.ok(image.some(([x,y]) => Math.abs(x-60)<1e-7 && Math.abs(y-60)<1e-7))
    near(image.at(-1), [36,36,0])
})

test('a slider drives a monotone half-sheet, never a chord or a fabricated half-turn', () => {
    const d = drawing(rung)
    d.turn(36,-48)
    const n = d.runs('around')[0].length
    d.slide(-70)
    const ring = d.runs('around')[0].slice(n-1)
    assert.ok(ring.length>10)
    for (const [i,[x,y]] of ring.entries()) {
        near([Math.hypot(x,y)], [60])
        assert.ok(y <= 1e-7)
        if (i) assert.ok(x <= ring[i-1][0])
    }
    d.slide(70)
    for (const name of ['around','along']) {
        const runs = d.runs(name)
        assert.equal(runs.length,2)
        assert.equal(runs[1].length,1)
    }
})

test('neither axis, source order, scale nor a zero offset is privileged', () => {
    for (const row of ['A.x-B.y=10','B.y-A.x=-10','1e-12*(A.x-B.y)=1e-11']) {
        const source = bare.replace('B.x = 100','B.x-B.y = 100').replace('A.x - B.y = 0',row)
        const d = drawing(source+'let along = trace B world')
        near(d.pos('B'), [90,-10,0])
        const rail = d.state('B').locus
        near(rail.from, [30,-70,0])
        near(rail.to, [150,50,0])
        d.move('A',at(36,48))
        d.move('A',at(36,-48))
        const [trip] = d.runs('along')
        assert.ok(trip.some(([x]) => Math.abs(x-150) < 1e-7))
        for (const [x,y] of trip) near([x-y],[100])
        d.move('B',at(42,-58))
        near(d.pos('A'), [-48,-36,0])
    }
})

test('a diagonal measurement reaches its true extrema between unequal endpoints', () => {
    const src = bare.replace('A.x - B.y = 0', '3*A.x + 4*A.y - 5*B.y = 0')
    const d = drawing(src+'let along = trace B world\nlet around = trace A world')
    near(d.pos('B'), [100,48,0])
    d.move('A',at(60,0))
    const [ring] = d.runs('around')
    const [rail] = d.runs('along')
    assert.equal(ring.length,rail.length)
    assert.ok(rail.some(([,y]) => Math.abs(y-60)<1e-7))
    for (const [i,[x,y]] of ring.entries()) {
        near([Math.hypot(x,y)], [60])
        near(rail[i], [100,(3*x+4*y)/5,0])
    }
})

test('a half turn without a chosen side is two visits, not a chord', () => {
    const d = drawing(rung)
    d.turn(0,-60)
    for (const name of ['around','along']) {
        const runs = d.runs(name)
        if (name === 'around') assert.equal(runs.length, 2)
        assert.ok(runs.every(run => run.length === 1))
    }
    near(d.pos('A'),[0,-60,0])
})
test('returning the slider cancels only the slide, before and after a fresh seat', () => {
    for (const reopen of [true,false]) {
        const d = drawing()
        d.turn(36,-48)
        d.slide(48)
        if (reopen) d.seat()
        near(d.pos('A'),[48,-36,0])
        d.move('B')
        near(d.pos('A'),[36,-48,0])
        near(d.pos('B'),[100,36,0])
        assert.deepEqual(d.inputs().map(i=>i.route.names),[['A']])
        d.seat()
        d.move('A')
        near(d.pos('A'),[0,60,0])
        assert.equal(d.inputs().length,0)
    }
})

test('two separate prefixes can agree by accident before the shared equation arrives', () => {
    const d = drawing()
    d.turn(12, Math.sqrt(3456))
    d.slide(24)
    d.seat()
    near(d.pos('B'), [100,24,0])
    d.move('B')
    near(d.pos('B'), [100,12,0])
    d.seat()
    near(d.pos('A'), [12,Math.sqrt(3456),0])
})
test('the displacement is twelve, not the final height: double the radius and keep the turn', () => {
    const d = drawing()
    d.turn(36,-48)
    d.slide(48)
    d.seat(bare.replace('r = 60','r = 120'))
    near(d.pos('B'),[100,84,0])
    near(d.pos('A'),[84,-Math.sqrt(120**2-84**2),0])
    d.seat()
    d.move('A')
    near(d.pos('B'),[100,12,0])
    near(d.pos('A'),[12,Math.sqrt(60**2-12**2),0])
})

test('slide then turn survives a portable, reordered offer; removing the turn recovers the slide', () => {
    const d = drawing()
    d.slide(36)
    d.turn(36,-48)
    const offer = { v:1, inputs:d.inputs() }
    const reverse = copyChoices(offer)
    reverse.inputs.reverse()
    assert.equal(choicesKey(offer),choicesKey(reverse))
    const next = drawing(bare,reverse)
    near(next.pos('A'), [36,-48,0])
    next.move('A')
    near(next.pos('A'), [36,48,0])
    const turn = reverse.inputs.find(i=>i.action.kind==='circle').action
    assert.equal(turn.slide,'first')
    delete turn.slide
    assert.notEqual(choicesKey(offer),choicesKey(reverse))
    turn.slide = 'unknown'
    assert.equal(validChoices(reverse),false)
})

test('switching back to the rail keeps the near sheet even when the turn alone would favour the other', () => {
    const d = drawing()
    d.slide(48)
    d.turn(60,-1)
    d.slide(30)
    near(d.pos('A'), [30,-Math.sqrt(2700),0])
    d.seat()
    near(d.pos('A'), [30,-Math.sqrt(2700),0])
    d.slide(60)
    d.seat()
    d.slide(36)
    near(d.pos('A'), [36,-48,0])
})
