import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, near } from '../laws/walk.mjs'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { createCurveFlow, createLinearFlow, flowStateAt, poseSource } from '../../../assets/js/turtling/flow.js'
import { flowEpoch, flowHistoryEpoch } from '../../../assets/js/turtling/epoch.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { distanceReading, overTime, position } from '../../../assets/js/turtling/quantity.js'

function past(w, frame = w.host, shift = 0) {
    return capturePreviousWalkSpecs(w.s, { targetBirthMs: shift })
        .find(g => g.meta?.frameId === frame.id && g.epoch.timed).epoch
}

test('a rigid orbit survives beyond the adaptive pencil budget', () => {
    const w = walk(`as arm do
  as wrist do
    jmp 390000
    let tip
  end
  turnSpeed 90
  lt 90
end
wait 2`)
    const tip = w.point('arm').children.get('wrist').children.get('tip')
    w.advance(1000)
    const epoch = past(w, tip)
    w.s.removeChild('host')
    const x = 390000 / Math.SQRT2, v = x * Math.PI / 2
    near(epoch.observe(0.5).position, [x, x, 0])
    near(epoch.observe(0.5).velocity, [-v, v, 0])
    const id = w.s.ghosts.add({ mode: 'previous-walk', epoch })
    const [{ samples }] = w.s.ghosts.sampleSpan(0, 1000, { id })
    for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1].reading.position, b = samples[i].reading.position
        const r = Math.hypot(...a.map((x, j) => (x + b[j]) / 2))
        assert.ok(Math.abs(390000 - r) <= 0.05)
    }
})

for (const command of ['fw 10', 'arc 10 90']) test(`a retained ${command} remembers the law of motion, not the actor`, () => {
    const w = walk(`speed 10\n${command}`)
    w.advance(400)
    const flow = w.host.inFlight, live = w.s.kinematicsOf(w.host, 250)
    const source = poseSource(flow)
    assert.ok(!('target' in source || 'owner' in source || 'group' in source))
    near(flowStateAt(source, 250).velocity, live.velocity)
    const cut = past(w)
    const value = cut.observe(0.25)
    assert.equal(value.time, 0.25)
    near(value.position, live.position)
    near(value.velocity, live.velocity)
    assert.throws(() => { value.velocity[0] = 99 }, TypeError)
    assert.throws(() => { value.rotation.w = 0 }, TypeError)
    assert.equal(cut.observe(0.5), null)
    assert.equal(cut.observe(0.4).velocity, null)
    near(cut.observe(0.4, 'left').velocity, w.s.kinematicsOf(w.host, 400).velocity)
    assert.equal(cut.observe(0.4, 'right'), null)
    w.advance(2000)
    assert.equal(w.s.kinematicsOf(w.host, 250), null)
    const replay = past(w, w.host, 3000)
    w.s.removeChild('host')
    assert.deepEqual(cut.observe(0.25), value)
    near(replay.observe(3.25).velocity, live.velocity)
    assert.equal(replay.observe(0.25), null)
})

test('a jump has two limits and no velocity across it; both neighbouring waits are real', () => {
    const w = walk('speed 10\nfw 5\nspeed\nwait 0.1\njmp 7\nwait 0.15\nspeed 10\nfw 5')
    w.advance(1300)
    const { observe } = past(w)
    near(observe(0.55).velocity, [0, 0, 0])
    near(observe(0.6, 'left').position, [5, 0, 0])
    near(observe(0.6, 'right').position, [12, 0, 0])
    near(observe(0.6).position, [12, 0, 0])
    assert.equal(observe(0.6).velocity, null)
    near(observe(0.65).velocity, [0, 0, 0])
    assert.equal(observe(0.75).velocity, null)
    near(observe(0.75, 'right').velocity, [10, 0, 0])
})

test('a change of speed is not a gap; splitting an unchanged velocity is not a corner', () => {
    const w = walk('speed 10\nfw 5\nfw 5\nspeed 20\nfw 10')
    w.advance(1600)
    const { observe } = past(w)
    near(observe(0.5).velocity, [10, 0, 0])
    assert.equal(observe(1).velocity, null)
    near(observe(1, 'left').velocity, [10, 0, 0])
    near(observe(1, 'right').velocity, [20, 0, 0])
})

test('even a subpixel lift with equal speeds cannot lend a derivative across a jump', () => {
    const w = walk('speed 10\nfw 5\nspeed\njmp 0.0000000001\nspeed 10\nfw 5')
    w.advance(1100)
    const { observe } = past(w)
    assert.notEqual(observe(0.5, 'left').position[0], observe(0.5, 'right').position[0])
    assert.equal(observe(0.5).velocity, null)
})
test('a tip carves a spiral: its extension and the motion of its chart both contribute', () => {
    const w = walk(`as arm do
  as tip do
    speed 10
    fw 10
  end
  turnSpeed 90
  lt 90
end
wait 2`)
    const arm = w.point('arm'), tip = arm.children.get('tip')
    w.advance(400)
    const held = past(w, tip)
    w.advance(1200)
    const replay = past(w, tip)
    const pivot = past(w, arm)
    w.s.removeChild('host')
    for (const epoch of [held, replay]) for (const t of [0.123, 0.317]) {
        const { position, velocity } = epoch.observe(t)
        const omega = Math.PI / 2, c = Math.cos(omega*t), s = Math.sin(omega*t)
        near(position, [10*t*c, 10*t*s, 0])
        near(velocity, [10*c - omega*position[1], 10*s + omega*position[0], 0])
        near(epoch.sample(t).position, position)
        const radius = distanceReading(epoch.observe(t), pivot.observe(t))
        assert.ok(Math.abs(radius.value - 10*t) < 1e-10)
        assert.ok(Math.abs(radius.rate - 10) < 1e-10)
    }
})

test('memory takes values even from frozen coordinates with live getters', () => {
    let x = 10
    const q1 = [0, 0, 0]
    Object.defineProperty(q1, 0, { get: () => x })
    const flow = createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: Object.freeze(q1) })
    const retained = flowEpoch(flow, 0)
    x = 20
    near(retained.observe(0.5).position, [5, 0, 0])
    near(retained.observe(0.5).velocity, [10, 0, 0])
})

test('a distance is differentiable on either side of a crossing, not at the crossing', () => {
    const a = walk('speed 10\nfw 10'), b = walk('jmp 10\nspeed 10\nfw -10')
    a.advance(1100)
    b.advance(1100)
    const { ghosts } = a.s
    const add = w => ghosts.add({ mode: 'previous-walk', epoch: past(w) })
    const p = add(a), q = add(b)
    const span = (ms, side) => distanceReading(ghosts.observe(p, ms, side), ghosts.observe(q, ms, side))
    assert.equal(span(250).value, 5)
    assert.equal(span(250).rate, -20)
    assert.equal(span(500).value, 0)
    assert.equal(span(500).rate, null)
    assert.equal(span(500, 'left').rate, -20)
    const atCrossing = overTime(distanceReading, past(a), past(b)).rateAt(0.5)
    assert.equal(atCrossing.status, 'corner')
    assert.deepEqual([atCrossing.left.rate, atCrossing.at.rate, atCrossing.right.rate], [-20, null, 20])
    assert.equal(span(500, 'right').rate, 20)
    assert.equal(span(750).rate, 20)
    assert.equal(distanceReading(ghosts.observe(p, 250), ghosts.observe(q, 500)), null)
    assert.equal(distanceReading(ghosts.observe(p, 500, 'left'), ghosts.observe(q, 500, 'right')), null)
    const memory = ghosts.observe(p, 250)
    ghosts.dismiss(p)
    assert.equal(ghosts.observe(p, 250), null)
    assert.equal(distanceReading(memory, ghosts.observe(q, 250)).rate, -20)
})
test('an archived chart and a position-only witness each own what they saw', () => {
    const parentWt = SE3.identity()
    const flow = createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0] })
    const chart = flowHistoryEpoch([{ t0: 0, t1: 1000, flow, parentWt }])
    parentWt.position[0] = 50
    near(chart.observe(0.5).position, [5, 0, 0])
    const samples = [{ tMs: 0, position: [0, 0, 0] }, { tMs: 1000, position: [1, 0, 0] }]
    const record = flowHistoryEpoch([{ t0: 0, t1: 1000, samples }])
    samples[0].position[1] = 8
    const value = record.observe(0.5)
    near(value.position, [0.5, 0, 0])
    assert.equal(value.rotation, null)
    assert.equal(value.velocity, null)
})
test('sampled points do not identify a derivative, and observation cannot reopen the producer', () => {
    let reads = 0
    const curve = createCurveFlow({ t0: 0, t1: 1000, segments: 2, sample(t) {
        reads++
        return { position: [t * t / 1e6, 0, 0] }
    } })
    const frozen = flowEpoch(curve, 0)
    const n = reads
    near(frozen.observe(0.5).position, [0.25, 0, 0])
    assert.equal(frozen.observe(0.5).velocity, null)
    const cut = overTime(position, frozen).rateAt(0.5)
    assert.equal(cut.status, 'insufficient')
    for (const side of [cut.left, cut.at, cut.right]) {
        near(side.value, [0.25, 0, 0])
        assert.equal(side.rate, null)
    }
    assert.equal(reads, n)
})
