import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const trip = rung('one-walk-two-grounds')
const latitude = rung('the-latitude')
const heading = f => frameWorldTransform(f).rotation.rotateVec(1,0,0)
const journeys = w => w.s.readScalar('journey').value.runs
const watched = page => page.replace('as A do', 'let journey = trace A\nas A do')
const length = 20 * Math.PI
const at = t => [40*Math.sin(t),40*Math.cos(t),30]
const sphere = latitude.replace('let A.z = 30','')
const plane = latitude.replace('let distance(A,origin) = 50','')

test('one drawing closes after three steps on the sphere and four on the plane', () => {
    const r = 180 / Math.PI
    for (const n of [3,4]) {
        const w = walk(trip.replace('loop 3', 'loop ' + n).replace('turnSpeed 120', 'turnSpeed 30'))
        const A = w.point('A'), B = w.point('B')
        w.advance(1500)
        near(worldOf(A), [r,0,0], 'pitch did not spend steering time')
        near(worldOf(B), [90,0,r])
        w.advance(n*4500)
        assert.ok(w.s.done)
        near(worldOf(A), n === 3 ? [0,0,r] : [r,0,0])
        near(worldOf(B), n === 4 ? [0,0,r] : [0,-90,r])
        near(heading(n === 3 ? A : B), [1,0,0])
    }
})

test('turnSpeed charges an authored arc, not the identical rotation induced by fw', () => {
    const page = move => `jmpto 0 0 (180/pi)
let A
home
let A.distance = 180/pi
as A do
  speed 90
  turnSpeed 30
  ${move}
end`
    const grounded = walk(page('fw 90'))
    const steered = walk(page('arc (180/pi) 0 90'))
    grounded.advance(1000)
    steered.advance(1000)
    assert.ok(grounded.s.done)
    assert.ok(steered.point('A').inFlight)
    steered.advance(3000)
    near(worldOf(grounded.point('A')), [180/Math.PI,0,0])
    near(worldOf(steered.point('A')), worldOf(grounded.point('A')))
    near(heading(steered.point('A')), heading(grounded.point('A')))
})
test('delete either relationship and the same fw follows a different ground', () => {
    for (const [page, end] of [
        [latitude, [40,0,30]],
        [sphere, [50*Math.sin(length/50),40*Math.cos(length/50),30*Math.cos(length/50)]],
        [plane, [length,40,30]],
        [plane.replace('let A.z = 30','let A.z = 30\nlet A.y = 40'), [length,40,30]],
        [plane.replace('let A.z = 30',''), [length,40,30]],
    ]) {
        const w = walk(watched(page))
        w.advance(1600)
        near(worldOf(w.point('A')), end)
        assert.equal(journeys(w).length, 1)
        near(journeys(w)[0].at(-1), end)
    }
})

test('a second sphere can cut the very same circle, even in a rolled frame', () => {
    const two = latitude.replace('let A.z = 30','let O=(0,0,60)\nlet distance(O,A)=50')
    for (const page of [latitude,two]) {
        const w = walk(watched(page).replace('speed 40','roll 37').replace('fw (20*pi)','fw (-20*pi)'))
        near(worldOf(w.point('A')), [-40,0,30])
        near(heading(w.point('A')), [0,1,0])
        const [run] = journeys(w)
        assert.ok(run.length > 2)
        run.forEach((p,i) => near(p, at(-Math.PI*i/(2*(run.length-1)))))
    }
})

test('two laps leave a winding even though the pose returns, with or without a walking clock', () => {
    for (const pace of ['turnSpeed 1', 'speed (200*pi)']) {
        const w = walk(`let A
let A.distance = 50
let journey = trace A
as A do
  lt 90
  ${pace}
  fw (200*pi)
end`)
        if (pace.startsWith('speed')) w.advance(1000)
        assert.ok(w.s.done)
        assert.equal(journeys(w).length, 1)
        const [run] = journeys(w)
        let sweep = 0
        for (let i = 1; i < run.length; i++) {
            const [a,b] = run[i-1], [x,y] = run[i]
            sweep += Math.atan2(a*y-b*x, a*x+b*y)
        }
        assert.ok(Math.abs(sweep - 4*Math.PI) < 1e-9)
        near(run.at(-1), [50,0,0])
        near(heading(w.point('A')), [0,1,0])
    }
})
test('forward and goto agree on a latitude, including after a roll', () => {
    for (const move of ['fw (20*pi)', 'fd (20*pi)', 'forward (20*pi)', 'goto 40 0 30']) {
        const page = watched(latitude).replace('speed 40', 'roll 37\n  speed 40\n  turnSpeed 1')
        const w = walk(page.replace('fw (20*pi)', move))
        w.advance(500)
        near(frameWorldTransform(w.point('A'),500).position, at(0.5))
        w.advance(1571)
        assert.ok(w.s.done)
        near(worldOf(w.point('A')), [40,0,30])
        near(heading(w.point('A')), [0,-1,0])
    }
})

test('a world destination in a turned room does not turn the walker to face its travel', () => {
    const w = walk(`hide
jmpto 30 20 10
lt 90
let room
home
as room do
  jmpto 30 20 60
  let P
  let distance(P,(30,20,10))=50
  as P do
    speed (25*pi)
    goto 80 20 10
  end
end`)
    const p = w.point('room').children.get('P')
    w.advance(500)
    const d = 50 / Math.sqrt(2)
    near(frameWorldTransform(p,500).position, [30+d,20,10+d])
    w.advance(1000)
    near(worldOf(p), [80,20,10])
    near(heading(p), [0,1,0])
})
test('a cut keeps the destination of goto, not the length still owed on a vanished circle', () => {
    const w = walk(watched(latitude).replace('fw (20*pi)', 'goto 40 0 30'))
    w.advance(500)
    const release = w.cut('A',500)
    const knot = at(0.5)
    near(worldOf(w.point('A')), knot)
    const laws = w.s.laws
    laws.retract(laws.active().find(l => l.feature === 'distance').owner)
    release({ armed: false })
    w.advance(501)
    w.advance(1530)
    assert.ok(w.s.done)
    near(worldOf(w.point('A')), [40,0,30])
    near(journeys(w)[0].at(-2), knot)
    near(heading(w.point('A')), [Math.cos(0.5),-Math.sin(0.5),0])
})

test('goto cannot choose between antipodal routes or silently project an off-ground target', () => {
    for (const speed of ['', 'speed 40']) {
        const page = watched(latitude).replace('speed 40', speed)
        for (const goal of ['0 -40 30', '39 0 30']) {
            const w = walk(page.replace('fw (20*pi)', 'goto ' + goal))
            assert.match(w.point('A').unresolved.reason, /goto/)
            near(worldOf(w.point('A')), [0,40,30])
            assert.deepEqual(journeys(w), [])
        }
        const via = walk(page.replace('fw (20*pi)', 'goto 40 0 30\n  goto 0 -40 30'))
        via.advance(3200)
        near(worldOf(via.point('A')), [0,-40,30])
    }
})
test('a cut keeps signed distance, not the pitch of a ground that has gone away', () => {
    for (const sign of [1,-1]) {
        const w = walk(watched(latitude).replace('20*pi', sign*20 + '*pi'))
        w.advance(500)
        const release = w.cut('A',500)
        const knot = at(sign*0.5)
        near(worldOf(w.point('A')), knot)
        const laws = w.s.laws
        laws.retract(laws.active().find(l => l.feature === 'distance').owner)
        release({ armed: false })
        w.advance(501)
        w.advance(1600)
        const left = sign*(length-20)
        const end = [knot[0]+left*Math.cos(0.5),knot[1]-left*Math.sin(sign*0.5),30]
        near(worldOf(w.point('A')), end)
        assert.equal(journeys(w).length, 1)
        near(journeys(w)[0].at(-2), knot)
        near(journeys(w)[0].at(-1), end)
    }
})

test('a forward step can be split without changing its clock, heading or destination', () => {
    const w = walk(watched(latitude))
    for (const t of [311,877]) {
        w.advance(t)
        const release = w.cut('A',t)
        near(worldOf(w.point('A')), at(t/1000))
        release({ armed: false })
        w.advance(t+1)
    }
    w.advance(1571)
    assert.ok(w.s.done)
    near(worldOf(w.point('A')), [40,0,30])
    near(heading(w.point('A')), [0,-1,0])
    assert.equal(journeys(w).length, 1)
})

test('a height limit permits the interior but refuses a lap that exits and returns', () => {
    const cap = latitude.replace('let A.z = 30','let A.z >= 0')
    for (const speed of ['speed 40', '']) {
        const start = watched(cap.replace('speed 40', speed))
        const inside = walk(start)
        inside.advance(1600)
        near(worldOf(inside.point('A')), [50*Math.sin(length/50),40*Math.cos(length/50),30*Math.cos(length/50)])
        const crossing = walk(start.replace('20*pi','100*pi'))
        crossing.advance(8000)
        near(worldOf(crossing.point('A')), [0,40,30])
        assert.deepEqual(journeys(crossing), [])
    }
})
test('a transverse heading, pin or unresolved ground never invents an advance', () => {
    for (const page of [latitude.replace('speed 40','rt 10'), latitude.replace('speed 40','dive 10'),
        latitude.replace('let A.z = 30','let A.z = 30\nlet A.x = 0'),
        latitude.replace('let A.z = 30','let A.position = (0,40,30)')]) {
        const w = walk(watched(page))
        assert.match(w.point('A').unresolved.reason,/ground|tangent/)
        assert.deepEqual(journeys(w), [])
        near(worldOf(w.point('A')), [0,40,30])
    }
})

test('the law snapshot cannot change under an outstanding forward step', () => {
    const w = walk(watched(latitude).replace('speed 40', 'wait 0.1'), {
        admit: ({ command, requested }) => {
            if (command === 'fw') w.s.laws.clear()
            return { accepted: true, transform: requested }
        },
    })
    w.advance(200)
    assert.match(w.point('A').unresolved.reason, /ground changed/)
    assert.deepEqual(journeys(w), [])
    near(worldOf(w.point('A')), [0,40,30])
})
test('a responder cannot substitute a different lawful endpoint for the walk', () => {
    const w = walk(watched(latitude), { admit: ({ command, from, requested }) =>
        ({ accepted: true, transform: command === 'fw' ? from : requested }) })
    assert.match(w.point('A').unresolved.reason, /substitute/)
    assert.deepEqual(journeys(w), [])
})
