import test from 'node:test'
import assert from 'node:assert/strict'
import { createHermiteFlow } from '../../../assets/js/turtling/hermite.js'
import { createCurveFlow, flowStateAt, poseSource, splitFlow } from '../../../assets/js/turtling/flow.js'
import { flowEpoch, flowHistoryEpoch } from '../../../assets/js/turtling/epoch.js'
import { hasMotionRates } from '../../../assets/js/turtling/motion_reading.js'
import { overTime, position } from '../../../assets/js/turtling/quantity.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'

const p = t => [t,t*t,t*t*t]
const v = t => [1,2*t,3*t*t]
const inputs = () => ({
    t0: 500, t1: 2500, positions: [0,1,2].map(p), velocities: [0,1,2].map(v),
})

test('a cubic keeps positions and per-second derivatives through a split, a shift and source edits', () => {
    const spec = inputs()
    const flow = createHermiteFlow(spec)
    spec.positions[1].fill(9)
    spec.velocities[0].fill(7)
    const { closed, remainder } = splitFlow(flow, 1125)
    assert.ok([closed,remainder].every(hasMotionRates))
    const story = flowHistoryEpoch([closed,remainder].map(flow =>
        ({ flow, t0: flow.t0, t1: flow.t1, parentWt: SE3.identity() })), { shiftMs: 1500 })
    for (const t of [0, 0.25, 0.625, 1, 1.875, 2]) {
        const sample = story.observe(2+t, t === 0 ? 'right' : t === 2 ? 'left' : 'at')
        assert.deepEqual(sample.position, p(t))
        assert.deepEqual(sample.velocity, v(t))
        assert.deepEqual(sample.angularVelocity, [0,0,0])
    }
})

test('a shifted clock observes both sides of a split at the original cut', () => {
    const flow = createHermiteFlow({ t0: 0, t1: 4000, positions: [p(0),p(4)], velocities: [v(0),v(4)] })
    for (const cut of [901, 907, 1902]) {
        const { closed, remainder } = splitFlow(flow, cut)
        const time = (cut + 100) / 1000
        const story = shifted([closed, remainder])
        const exact = flowStateAt(flow, cut)
        for (const side of ['left', 'at', 'right']) {
            const at = story.observe(time, side)
            assert.deepEqual(at.position, exact.position)
            assert.deepEqual(at.velocity, exact.velocity)
        }
        assert.deepEqual(story.sample(time).position, exact.position)
        assert.equal(overTime(position, story).rateAt(time).status, 'known')
    }
})

function shifted(flows) {
    return flowHistoryEpoch(flows.map(flow =>
        ({ flow, t0: flow.t0, t1: flow.t1, parentWt: SE3.identity() })), { shiftMs: 100 })
}

test('a genuine jump at a shifted cut survives even one unit in the last place', () => {
    const still = x => [x,0,0]
    const hold = (t0, t1, x) => createHermiteFlow({
        t0, t1, positions: [still(x), still(x)], velocities: [still(0), still(0)],
    })
    const story = shifted([hold(0,901,1), hold(901,2000,1 + Number.EPSILON)])
    assert.equal(story.observe(1.001, 'left').position[0], 1)
    assert.equal(story.observe(1.001, 'right').position[0], 1 + Number.EPSILON)
    assert.equal(overTime(position, story).rateAt(1.001).status, 'jump')
})

test('a secant or a callback’s claim of velocity cannot certify a corner', () => {
    for (const velocity of [undefined,[0,0,0]]) {
        const flow = createCurveFlow({ t0: 0, t1: 100, pureSampler: true, sample: t =>
            ({ position: [Math.abs(t-50),0,0], velocity }) })
        assert.equal(hasMotionRates(flow), false)
        assert.equal(flowEpoch(flow,0).observe(0.05).velocity,null)
    }
    const original = createHermiteFlow(inputs())
    const copy = createCurveFlow({ ...original, sample: t => original.sample(t) })
    assert.equal(hasMotionRates(copy),false)
    assert.equal(hasMotionRates(poseSource(original)),true)
})

test('a bowed path cannot borrow the drawing budget of its straight chord', () => {
    const flow = createHermiteFlow({ t0: 0, t1: 1000, positions: [[0,0,0],[0,0,0]],
        velocities: [[0,200,0],[0,-200,0]] })
    const [run] = flowHistoryEpoch([{ t0: 0, t1: 1000, motion: [poseSource(flow)], times: [0,1000] }]).runs
    const marks = []
    run.visitInterior(0,1000,ms => marks.push(ms))
    assert.ok(marks.includes(500))
    assert.deepEqual(run.sample(0.5).position,[0,50,0])
    assert.deepEqual(flowStateAt(flow,500).velocity,[0,0,0])
})

test('a passage needs a positive clock, matched endpoints and finite derivatives', () => {
    for (const edit of [
        { t1: 500 }, { velocities: [v(0),v(1)] }, { positions: [p(0),[1,2],p(2)] },
        { velocities: [v(0),[0,0,Infinity],v(2)] }, { positions: [p(0),[0,0,1,2],p(2)] },
    ]) assert.throws(() => createHermiteFlow({ ...inputs(), ...edit }))
})
