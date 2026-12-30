import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, near } from '../laws/walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { cast, irradiance, overTime, position } from '../../../assets/js/turtling/quantity.js'
import { createCurveFlow } from '../../../assets/js/turtling/flow.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'

test('one world check on each side of the readings, and no proof survives the request', () => {
    const w = walk('let paper\njmpto 0 0 60\nlet lamp\njmpto 5 0 30\nlet mark\nwait 1')
    w.advance(500)
    const frames = ['lamp', 'mark', 'paper', 'lamp'].map(w.point)
    let checks = 0, settled = true
    const scheduler = Object.create(w.s, { isSettledThrough: { value(time) {
        checks++
        return settled && w.s.isSettledThrough(time)
    } } })
    const at = createObservation(scheduler, 500)
    const readings = at.motions(frames)
    assert.equal(checks, 2)
    assert.ok(Object.isFrozen(readings))
    const [lamp, mark, paper, again] = readings
    assert.equal(lamp, again)
    assert.deepEqual(readings, frames.map(createObservation(w.s, 500).motion))
    near(cast(position(lamp), position(mark), paper).value, [10, 0, 0])
    settled = false
    assert.equal(at.motions(frames), null)
    settled = true
    assert.equal(at.motions([...frames, null]), null)
    w.s.removeChild('host')
    assert.equal(at.motions(frames), null)
    near(mark.position, [5, 0, 30])
})

test('a stationary subject has a history even without a drawing', () => {
    const w = walk(`let paper
jmpto 0 0 60
let lamp
jmpto 5 0 30
let mark
as lamp do
  wait 0.2
  speed 10
  fw 4
  wait 1
end
wait 2`)
    const frames = ['lamp', 'mark', 'paper'].map(w.point)
    w.advance(300)
    const early = createObservation(w.s, 300)
    const held = early.history(frames[0])
    w.advance(1000)
    assert.equal(early.history(frames[0]), null)
    const display = { scheduler: w.s, observation: { at: 900 } }
    assert.equal(createObservation(w.s, 900, display).histories(frames), null)
    const now = createObservation(w.s, 1000)
    const [lamp, mark, paper] = now.histories(frames)
    w.s.removeChild('host')
    assert.equal(now.histories(frames), null)
    near(held.observe(0.25).velocity, [10, 0, 0])
    assert.equal(held.observe(0.31), null)
    const light = overTime(position, lamp)
    const shadow = overTime(cast, light, overTime(position, mark), paper)
    for (const [time, x, speed] of [[0.1, 10, 0], [0.3, 9, -10], [0.8, 6, 0]]) {
        near(shadow.observe(time).value, [x, 0, 0])
        near(shadow.observe(time).rate, [speed, 0, 0])
    }
    assert.equal(lamp.observe(0.2).velocity, null)
    assert.equal(overTime(irradiance, light, paper).observe(0.2).rate, 0)
    assert.equal(shadow.observe(0.6).rate, null)
    assert.equal(shadow.observe(1.1), null)
})

test('withdraw the entire reading when the closing check refuses the instant', () => {
    const w = walk('let A\nlet B\nwait 2')
    w.advance(500)
    let checks = 0
    const scheduler = Object.create(w.s, { isSettledThrough: { value: () => ++checks === 1 } })
    assert.equal(createObservation(scheduler, 500).motions([w.point('A'), w.point('B')]), null)
    assert.equal(checks, 2)
})

test('a change of placement during sampling invalidates even a previously read point', () => {
    const w = walk('let A\nlet B\nwait 2')
    const a = w.point('A'), b = w.point('B')
    let armed = false
    w.s.launchFlow(createCurveFlow({
        target: b, owner: b, t0: 0, t1: 1000, segments: 2, draw: false,
        sample(t) {
            if (armed) {
                armed = false
                a.origin = { ...SE3.identity(), position: [9, 0, 0] }
            }
            return { position: [t / 100, 0, 0] }
        },
    }))
    w.advance(500)
    const at = createObservation(w.s, 500)
    armed = true
    assert.equal(at.motions([a, b, a]), null)
    near(at.motion(a).position, [9, 0, 0])
})

test('a write in the closing settlement check cannot publish the earlier position', () => {
    const w = walk('let A\nwait 2')
    const a = w.point('A')
    w.advance(500)
    let checks = 0
    const scheduler = Object.create(w.s, { isSettledThrough: { value() {
        if (++checks === 2) a.transform.swap(t => ({ ...t, position: [9, 0, 0] }))
        return true
    } } })
    assert.equal(createObservation(scheduler, 500).motion(a), null)
    near(createObservation(w.s, 500).motion(a).position, [9, 0, 0])
})
