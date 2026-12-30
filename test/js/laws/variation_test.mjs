import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lawWorld } from '../../../assets/js/turtling/scheduler.js'
import { lawContext } from '../../../assets/js/turtling/laws/candidate.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { normalAcceleration } from '../../../assets/js/turtling/laws/stride.js'
import { near, walk } from './walk.mjs'
import { worldOf } from './harness.mjs'

const thread = readFileSync(new URL('../../../scripts/play/rungs/the-thread.plang', import.meta.url), 'utf8')
const equator = `let F = (0,0,-30)
let G = (0,0,30)
jmpto 0 40 0
let A
home`

function reading(page) {
    const w = walk(page)
    const frame = w.point('A')
    const at = worldOf(frame)
    const ctx = lawContext(w.s.registry, null, lawWorld, { writerId: frame.id })
    const laws = w.s.laws.active()
    const ask = velocity => normalAcceleration(laws, ctx, at, velocity)
    return { w, frame, at, ctx, laws, ask }
}

test('a thread admits exchanged length that two fixed distances forbid', () => {
    const { w, frame, at, ctx, laws, ask } = reading(equator + '\nlet length(F,A,G) = 100')
    const revision = w.s.motionRevision
    const law = laws.find(l => l.feature === 'length')
    const velocity = [0,0,1]
    const { gradient, second } = AUTHORED.length.variation(law, ctx, at, velocity)
    near(gradient, [0,1.6,0])
    const total = z => Math.hypot(40, z+30) + Math.hypot(40, z-30)
    const h = 0.01
    assert.ok(Math.abs(second - (total(h)-2*total(0)+total(-h))/(h*h)) < 1e-8)
    near(ask(velocity).acceleration, [0,-40/2500,0], 'along the long meridian')
    near(ask([1,0,0]).acceleration, [0,-1/40,0], 'around the equator')
    near(ask([0,0,-3]).acceleration, [0,-9*40/2500,0], 'quadratic under rescaling')
    assert.deepEqual(worldOf(frame), at)
    assert.equal(w.s.motionRevision, revision)
    const bars = reading(equator + '\nlet distance(F,A)=50\nlet distance(G,A)=50')
    assert.match(bars.ask(velocity).reason, /tangent/)
    near(bars.ask([1,0,0]).acceleration, [0,-1/40,0])
})

test('a tangent plane and a sphere agree to first order but have no common nonzero walk', () => {
    for (const pair of [['let A.z = 50','let distance(A,origin) = 50'], ['let A.z = 50','let A.distance = 50']]) {
        for (const order of [pair, [...pair].reverse()]) {
            const { w, frame, ask } = reading('jmpto 0 0 50\nlet A\nhome\n' + order.join('\n') +
                '\nlet ink = trace A\nas A do\n  fw 1\nend')
            assert.match(ask([1,0,0]).reason, /disagree/)
            assert.match(frame.unresolved.reason, /disagree/)
            assert.deepEqual(w.s.readScalar('ink').value.runs, [])
        }
    }
})

test('a thread has no regular differential at a focus or where its arms cancel', () => {
    for (const z of [0,30]) {
        const { ask } = reading(equator.replace('0 40 0','0 0 ' + z) + '\nlet length(F,A,G)=60')
        assert.ok(ask([1,0,0]).reason)
    }
})

test('a sum, a route, a doubled route and an extra fixed span give the same latitude', () => {
    for (const spelling of ['length(F,A,G) = 100', 'distance(A,G)+distance(F,A) = 100',
        'length(F,A,G,A,F) = 200', 'length(F,A,G,F) = 160']) {
        const w = walk(thread.replace('length(F,A,G) = 100',spelling).replace('as A do','let ink = trace A\nas A do'))
        const A = w.point('A')
        assert.equal(A.unresolved, null)
        assert.equal(A.inFlight.kind, 'screw')
        w.advance(6300)
        const { runs } = w.s.readScalar('ink').value
        assert.equal(runs.length, 1)
        const [run] = runs
        assert.ok(run.length > 10)
        for (const [x,y,z] of run) {
            assert.ok(Math.abs(z-30) < 1e-9)
            assert.ok(Math.abs(Math.hypot(x,y,z-30)+Math.hypot(x,y,z+30)-100) < 1e-9)
        }
        assert.ok(run.some(([x]) => x < -31))
        near(worldOf(A), [0,32,30])
    }
})

test('the thread and its osculating sphere agree on the bend but share only the starting point', () => {
    const { ask, w, frame } = reading(equator + `
let C=(0,-22.5,0)
let length(F,A,G)=100
let distance(A,C)=62.5
let ink=trace A
as A do
  dive -90
  fw 1
end`)
    near(ask([0,0,1]).acceleration, [0,-0.016,0])
    assert.match(frame.unresolved.reason, /continuous path/)
    near(worldOf(frame), [0,40,0])
    assert.deepEqual(w.s.readScalar('ink').value.runs, [])
})

test('a full lap of the local osculating circle is not evidence for an ellipsoid meridian', () => {
    const w = walk(equator + `
let length(F,A,G) = 100
let ink = trace A
as A do
  dive -90
  fw (125*pi)
end`)
    assert.match(w.point('A').unresolved.reason, /continuous path/)
    assert.deepEqual(w.s.readScalar('ink').value.runs, [])
    near(worldOf(w.point('A')), [0,40,0])
})
