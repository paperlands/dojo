import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'
import { flightPassage, flowPolyline, flowPoseAt, poseSource, readFlowState, splitFlow } from '../../../assets/js/turtling/flow.js'
import { flowEpoch, flowHistoryEpoch } from '../../../assets/js/turtling/epoch.js'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'

const quarter = 'arc 10 90'
const fourTicks = 5000 * Math.PI * 2 ** 29
const at = u => [10 * Math.sin(u * Math.PI / 2), 10 * (1 - Math.cos(u * Math.PI / 2)), 0]
const near = (point, expected) => assert.ok(Math.hypot(...point.map((x, i) => x - expected[i])) < 1e-11,
    `${point} expected ${expected}`)

function start(move, speed, wait = 0) {
    const s = buildWorld({ clock: () => 0, trace: true, strokeMax: 512, breathEvery: 0 })
    const source = [wait && `wait ${wait}`, speed && `speed ${speed}`, move, 'label "landed"'].filter(Boolean).join('\n')
    const a = s.hotSwapChild('a', fork('a', source), { deferStart: true })
    const events = []
    const tick = t => {
        s.tick(t)
        events.push(...a.channel.drain())
        assert.deepEqual(s.errors, [])
    }
    tick(0)
    if (wait) tick(wait * 1000)
    return { a, s, tick, events, flow: a.inFlight }
}

function finish({ a, s, tick, events, flow }) {
    if (flow) tick(flow.t1)
    assert.ok(s.done)
    const ink = events.filter(e => e.type === 'path').flatMap(e => e.points)
    const trace = Array.from(tracePoints(s.readAcceptedTrace(['a'])), p => p.pt)
    assert.deepEqual(trace, ink)
    assert.deepEqual(events.find(e => e.type === 'label').position, worldOf(a))
    assert.deepEqual(ink.at(-1), worldOf(a))
    return ink
}

test('a one-second step survives a change of length unit', () => {
    for (const length of [2e-9, 1e-9, 5e-10]) {
        const run = start(`fw ${length}`, length)
        assert.equal(run.flow?.t1, 1000)
        assert.deepEqual(finish(run), [[0, 0, 0], [length, 0, 0]])
    }
})

test('a small turn can last a second and a whole arc can fit below a nanosecond', () => {
    const tiny = start('turnSpeed 5e-10\nlt 5e-10')
    assert.equal(tiny.flow?.t1, 1000)
    tiny.tick(1000)
    assert.ok(tiny.s.done)
    const quick = start(quarter, 1e19)
    assert.ok(quick.flow?.t1 > 0 && quick.flow.t1 < 1e-9)
    near(finish(quick).at(-1), at(1))
})

test('a quarter turn stays a quarter turn at a small angular rate', () => {
    for (const speed of [10, 1e-11, 5e-12]) {
        const run = start(quarter, speed)
        const { flow } = run
        near(flowPoseAt(flow, flow.t1 / 2).position, at(0.5))
        near(finish(run).at(-1), at(1))
        const replay = flowHistoryEpoch(run.a._flowHistory)
        assert.equal(replay.fidelity, 'direct')
        near(replay.sample(replay.t1 / 2).position, at(0.5))
    }
})

test('one gentle bend and two half bends climb the same distance', () => {
    for (const [radius, degrees] of [[1e18, 1e-7], [1e22, 1e-9], [1e22, -1e-9]]) {
        const arc = angle => `arc ${radius} ${angle}`
        const rise = Math.sign(degrees) * radius * (degrees * Math.PI / 180) ** 2 / 2
        const whole = finish(start(arc(degrees), 1e10))
        const half = arc(degrees / 2)
        const pair = finish(start(`${half}\n${half}`))
        assert.ok(whole.length > 2)
        near([whole.at(-1)[1], pair.at(-1)[1]], [rise, rise])
        near([whole[(whole.length - 1) / 2][1]], [rise / 4])
    }
})

test('a clock shift cannot coarsen the pencil or change the admitted sweep', () => {
    const direct = finish(start(quarter))
    assert.ok(direct.length > 5)
    for (const speed of [fourTicks, 1e13]) {
        for (const wait of [0, 3600]) {
            const run = start(quarter, speed, wait)
            const { flow, a } = run
            const { sampleAtU } = flightPassage([flow])
            near(sampleAtU(1 / 6).get(a.id).position, at(1 / 6))
            const ink = finish(run)
            assert.equal(ink.length, direct.length)
            ink.forEach((p, i) => near(p, direct[i]))
        }
    }
})

test('replay keeps the drawing grid even when several vertices share a clock reading', () => {
    const run = start(quarter, fourTicks, 3600)
    const held = flowEpoch(run.flow, run.flow.t0)
    const ink = finish(run)
    for (const epoch of [held, flowHistoryEpoch(run.a._flowHistory)]) {
        assert.equal(epoch.fidelity, 'direct')
        assert.ok(epoch.knots.length < ink.length)
        const ledger = createGhostLedger()
        ledger.add({ mode: 'previous-walk', epoch })
        const [{ samples }] = ledger.sampleSpan(0, 4000000)
        assert.equal(samples.length, ink.length)
        samples.forEach(({ reading, breakBefore }, i) => {
            assert.ok(!breakBefore)
            near(reading.position, ink[i])
        })
        const [{ samples: partial }] = ledger.sampleSpan(0, 4000000, {
            id: ledger.add({ mode: 'previous-walk', epoch, t0Ms: run.flow.t0 + 2 ** -31 }),
        })
        assert.equal(partial.length, (ink.length - 1) * 3 / 4 + 1)
        near(partial[0].reading.position, at(0.25))
    }
})

test('shifting a retained performance does not shorten its last step', () => {
    const run = start(quarter, 1e13)
    const ink = finish(run)
    const epoch = flowHistoryEpoch(run.a._flowHistory, { shiftMs: 3600000 })
    const ledger = createGhostLedger()
    ledger.add({ mode: 'previous-walk', epoch })
    const [{ samples }] = ledger.sampleSpan(0, 4000000)
    assert.equal(samples.length, ink.length)
    samples.forEach(({ reading }, i) => near(reading.position, ink[i]))
    near(epoch.sample(epoch.t1).position, at(1))
})

test('an off-grid cut restricts the original curve, not the representable timestamps', () => {
    const run = start(quarter, 6.5e12, 3600)
    const { flow, a, s, tick, events } = run
    const cut = flow.t0 + 2 ** -31
    const u = (cut - flow.t0) / (flow.t1 - flow.t0)
    const { closed, remainder } = splitFlow(flow, cut)
    near(closed.q1, at(u))
    near(remainder.q0, at(u))
    const joined = [...flowPolyline(poseSource(closed)), ...flowPolyline(poseSource(remainder)).slice(1)]
    const expected = flowPolyline(flow)
    assert.ok(!Number.isInteger(u * flow.segments))
    expected.splice(Math.ceil(u * flow.segments), 0, at(u))
    assert.equal(joined.length, expected.length)
    joined.forEach((p, i) => near(p, expected[i]))
    tick(cut)
    s.cutEpochAt(a, cut, { continue: true })
    tick(cut)
    tick(flow.t1 + 1)
    assert.ok(s.done)
    const [prefix, suffix] = events.filter(e => e.type === 'path')
    near(prefix.points.at(-1), at(u))
    near(suffix.points[0], at(u))
    near(suffix.points.at(-1), at(1))
    near(worldOf(a), at(1))
    const drawn = [...prefix.points, ...suffix.points.slice(1)]
    assert.equal(drawn.length, expected.length)
    drawn.forEach((p, i) => near(p, expected[i]))
})

test('a mechanism shares one parameter, or starts no member when the clock cannot advance', () => {
    for (const wait of [3600, 100000]) {
        const s = buildWorld({ clock: () => 0, trace: true, breathEvery: 0 })
        const host = s.hotSwapChild('host', fork('host', `let A = (0,0)
let B
let M
let M.position - A.position = B.position - M.position
let ink = trace M
as B do
  wait ${wait}
  speed 1e13
  arc 10 90
end`), { deferStart: true })
        const advance = t => {
            s.tick(t)
            for (const frame of s.registry.values()) frame.channel.drain()
        }
        advance(0)
        const start = wait * 1000
        const b = host.children.get('B'), m = host.children.get('M')
        for (let i = 0; i < 10 && !b.inFlight && !s.done; i++) advance(start)
        assert.deepEqual(s.errors, [])
        if (wait === 100000) {
            assert.match(b.unresolved?.reason ?? '', /clock/)
            for (const member of [b, m]) {
                assert.equal(member.inFlight, null)
                assert.deepEqual(worldOf(member), [0, 0, 0])
            }
            assert.deepEqual(s.readScalar('ink').value.runs, [])
            continue
        }
        const driver = flowPolyline(b.inFlight), half = flowPolyline(m.inFlight)
        assert.equal(driver.length, half.length)
        assert.ok(new Set(half.map(String)).size > 4)
        half.forEach((p, i) => near(p.map(x => 2 * x), driver[i]))
        const velocity = readFlowState(m.inFlight, start).velocity
        assert.ok(Math.abs(2 * velocity[0] / b.inFlight.vBody[0] - 1) < 1e-7)
        for (let i = 0; i < 10 && !s.done; i++) advance(start + 1)
        assert.ok(s.done)
        near(worldOf(m), [5, 5, 0])
        const [recorded] = s.readScalar('ink').value.runs
        assert.equal(recorded.length, half.length)
        recorded.forEach((p, i) => near(p, half[i]))
    }
})

test('a deadline indistinguishable from departure cannot start a flight', () => {
    for (const [move, speed, wait] of [[quarter, 1e13, 100000], [quarter, 1e19, 1], ['fw 10', 1e19, 1]]) {
        const { a, flow, events } = start(move, speed, wait)
        assert.equal(flow, null)
        assert.match(a.unresolved?.reason ?? '', /clock/)
        assert.deepEqual(worldOf(a), [0, 0, 0])
        assert.ok(!events.some(e => e.type === 'path' || e.type === 'label'))
    }
})
