import test from 'node:test'
import assert from 'node:assert/strict'
import { rings, study } from './two_gates.mjs'
import { readFileSync } from 'node:fs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { overTime, position, signedHeight } from '../../../assets/js/turtling/quantity.js'
import { field } from './field.mjs'
import { walk } from './walk.mjs'

const paper = readFileSync(new URL('../../../scripts/play/rungs/two-gates.plang',import.meta.url),'utf8')
const near = (x,y) => assert.ok(Math.abs(x-y)<1e-9, `${x} vs ${y}`)

function visit(height, looks = 80) {
    const { point, advance, s } = walk(paper.replace('height 50','height '+height).replace('looks 80','looks '+looks))
    const bead = point('bead'), gate = point('wheel').children.get('gate')
    const ink = []
    for (let i = 1; i <= looks; i++) {
        const ms = i*4000/looks
        advance(ms)
        const [p,g] = createObservation(s,ms).motions([bead,gate])
        const distance = signedHeight(position(p),g).value
        near(Number(s.readScalar('carried').value),distance)
        const [,y] = point('pencil').transform.deref().position
        near(y,-120+2*distance)
        ink.push((y+120)/2)
    }
    const [body,turning,still] = createObservation(s,4000).histories([bead,gate,point('fixed')])
    const path = overTime(position,body)
    const separation = overTime(signedHeight,path,turning)
    const rail = overTime(signedHeight,path,still)
    near(rail.observe(2).rate,30)
    near(rail.observe(2).value,0)
    near(separation.observe(2).value,0)
    near(separation.observe(2).rate,30-height/2)
    return { ink, separation }
}

function crossings(values) {
    let last = 0, count = 0
    for (const v of values) {
        if (Math.abs(v) < 1e-10) continue
        if (last*v < 0) count++
        last = v
    }
    return count
}

test('one straight walk meets a rotating gate three times, once with zero rate, or once in reverse', () => {
    for (const height of [50,60,70]) {
        const { ink, separation } = visit(height)
        assert.equal(crossings(ink),height === 50 ? 3 : 1)
        const { value, rate } = separation.observe(2)
        near(value,0)
        assert.equal(Math.sign(rate),Math.sign(60-height))
        if (height === 60) {
            assert.ok(separation.observe(1.99).value > 0)
            assert.ok(separation.observe(2.01).value < 0)
        }
    }
})

test('three crossings within one pair of neighbouring pencil marks; the gate remembers more than the ink', () => {
    const coarse = visit(59.998)
    const fine = visit(59.998,400)
    assert.equal(crossings(coarse.ink),1)
    assert.equal(crossings(fine.ink),3)
    for (const t of [1.95,1.99,2,2.01,2.05]) {
        assert.deepEqual(coarse.separation.observe(t),fine.separation.observe(t))
    }
})

test('field samples cannot take deferred draws', () => {
    assert.throws(() => field('[x,y,random]'),/randomness/)
})

test('one contact, opposite crossings; more looks change neither clock, cloud nor rate', () => {
    const { maxDefect, ...seen } = study()
    const { maxDefect: none, ...unseen } = study(1/512,0)
    assert.equal(none,0)
    assert.deepEqual(seen,unseen)
    assert.deepEqual(seen.epochs,[20,4])
    assert.ok(seen.gates.carried > 9 && seen.gates.fixed < -14)
    assert.ok(seen.cloud.stretch > 3 && seen.cloud.fraction < 0.2)
    assert.ok(maxDefect > 0 && maxDefect < 1e-5)
    assert.deepEqual(seen.spaces.map(s => [s.stable.length,s.unstable.length]), [[2,1],[1,2],[1,2]])
})

test('smaller integration steps reduce the arrow/passage discrepancy, not by redrawing', () => {
    const a = study(1/256), b = study(1/1024)
    assert.ok(b.maxDefect < a.maxDefect/50)
    assert.ok(Math.abs(a.gates.seconds-b.gates.seconds) < 1e-8)
    assert.ok(Math.abs(b.cloud.fraction-b.cloud.expected) < 2e-9)
})

test('uniform direction arrows can hide different circulation', () => {
    const [inner,outer] = rings()
    assert.ok(Math.abs(outer.solid/inner.solid-4) < 1e-10)
    assert.ok(Math.abs(outer.hollow-inner.hollow) < 1e-10)
})
