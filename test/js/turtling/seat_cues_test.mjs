import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, IDENT } from '../laws/harness.mjs'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { createLinearFlow, createScrewFlow, flowPolyline } from '../../../assets/js/turtling/flow.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { facingOf } from '../../../assets/js/turtling/facing.js'
import { inkWorldTransform, worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'

const source = { docId: 'observer-test', sourceRev: 1 }
const world = () => buildWorld({ clock: () => 0, breathEvery: 0 })
const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 1e-5)
const paths = (trace, name) => (trace.get(name) ?? []).filter(event => event.type === 'path')
const landed = (path, frame) => path.points.map(p => SE3.apply(inkWorldTransform(frame), p))
const drag = (s, f, x, y) => assert.equal(s.requestMotion(f, at(x, y), s.motionRevision, 'world').kind, 'accept')

function seat(s, text, origin) {
    const spec = fork('seat', text, origin)
    const frame = s.hotSwapChild('seat', { ...spec, source }, { deferStart: true })
    const index = indexWalkCursor(spec.code.ast)
    return { frame, observe: line => createSeatCueObserver(s, 'seat', source, resolveSelection(index, line)) }
}

test('an installation belongs to its source seat, but its ink lives in the receiver chart', () => {
    const s = world()
    const host = s.hotSwapChild('host', fork('host', 'jmp 10\nlet A\nas A do\n  jmp 4\nend', at(200, 20)))
    drive(s)
    const { frame, observe } = seat(s, 'def attach receiver do\n  as receiver do\n    fw 3\n  end\nend\njmp 50\nattach A', at(100, 30))
    const [stroke] = paths(drive(s), 'A')
    const receiver = host.children.get('A')
    const [installation] = s.installationsOf(frame)
    assert.equal(installation.receiver, receiver)
    assert.deepEqual(stroke.points, [[4, 0, 0], [7, 0, 0]])
    assert.deepEqual(landed(stroke, receiver), [[214, 20, 0], [217, 20, 0]])
    const observer = observe(3), light = observer.read()
    assert.deepEqual(light.segments, [{ from: [214, 20, 0], to: [217, 20, 0] }])
    assert.equal(stroke.tagSpace, light.sourceAdmission.provenance)
    assert.deepEqual(observer.snapshot().segments, light.segments)
})

test('a drag between legs moves sheet ink, not the places the writer already visited', () => {
    const s = buildWorld({ clock: () => 0, breathEvery: 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', 'jmp 10\nlet A\nas A do\n  jmp 4\nend\nlet ink = trace A', at(200, 20)))
    drive(s)
    const receiver = host.children.get('A')
    const { frame, observe } = seat(s, 'def attach receiver do\n  as receiver do\n    speed 10\n    fw 20\n  end\nend\nattach A', at(100, 30))
    const ink = []
    const tick = t => {
        s.tick(t)
        for (const f of s.registry.values()) {
            const events = f.channel.drain()
            if (f === receiver) ink.push(...events.filter(e => e.type === 'path'))
        }
    }
    tick(0)
    tick(1000)
    const [{ frame: writer }] = s.installationsOf(frame)
    const release = s.defer(writer)
    s.cutEpochAt(receiver, 1000, { continue: true })
    const light = observe(4)
    assert.deepEqual(light.read().segments, [{ from: [214,20,0], to: [224,20,0] }])
    assert.equal(s.requestMotion(receiver, at(224,27), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    release({ armed: false })
    for (let i = 1; !s.done && i <= 10; i++) tick(i * 1000)
    assert.ok(s.done)
    const places = [[214,20,0], [224,20,0], [224,27,0], [234,27,0]]
    assert.deepEqual(s.readScalar('ink').value.runs, [places])
    assert.deepEqual(writer.actorState.traceBuilder.materializeRuns(), [places.slice(0,2), places.slice(2)])
    assert.equal(receiver._flowHistory.length, 2)
    assert.deepEqual(ink.map(e => landed(e, receiver)), [[[214,27,0],[224,27,0]], places.slice(2)])
    assert.deepEqual(light.read().segments, ink.map(e => {
        const [from, to] = landed(e, receiver)
        return { from, to }
    }))
})

test('a targeted deposit follows the sink after it moves independently of the writer', () => {
    const s = world()
    const { frame, observe } = seat(s, 'jmp 10\nlet A\njmp 15\nas dep A do\n  fw 4\nend', at(100, 20))
    const [stroke] = paths(drive(s), 'A'), pin = frame.children.get('A')
    assert.deepEqual(stroke.points, [[15, 0, 0], [19, 0, 0]])
    const light = observe(5)
    assert.deepEqual(light.read().segments, [{ from: [125, 20, 0], to: [129, 20, 0] }])
    const writer = frame.children.get('dep'), basis = worldTransform(writer)
    drag(s, pin, 115, 32)
    assert.deepEqual(worldTransform(writer), basis)
    const [from, to] = landed(stroke, pin)
    assert.deepEqual({ from, to }, { from: [130, 32, 0], to: [134, 32, 0] })
    assert.deepEqual(light.read().segments, [{ from, to }])
})

test('waits, no-op poses, and a later playhead do not invalidate a static cue snapshot', () => {
    const s = world(), { frame, observe } = seat(s, 'fw 10\nlet A\nwait 1')
    s.tick(0)
    assert.equal(frame.done, false)
    const observer = observe(1), first = observer.read(), rev = s.spatialRevision
    for (const t of [3000, 4000, 5000]) s.tick(t)
    const pin = frame.children.get('A')
    assert.equal(s.requestMotion(pin, pin.transform.deref(), s.motionRevision).kind, 'accept')
    assert.equal(s.spatialRevision, rev)
    assert.strictEqual(observer.read(), first)
    const gpu = observer.read({ includeSegments: false })
    assert.deepEqual(gpu.segments, [])
    assert.equal(gpu.hasStrokes, true)
})

test('a moving parent supplies the playhead for a child with only committed cues', () => {
    const s = world(), { frame, observe } = seat(s, 'as child do\n  fw 4\nend')
    drive(s)
    const child = frame.children.get('child')
    child.origin = null
    const observer = observe(2)
    const flow = createLinearFlow({ q0: [0, 0, 0], q1: [20, 0, 0], rotation: IDENT.rotation,
        t0: 0, t1: 1000, target: frame, owner: frame })
    s.launchFlow(flow)
    s.tick(250)
    const first = observer.read()
    assert.deepEqual(first.segments, [{ from: [5, 0, 0], to: [9, 0, 0] }])
    s.tick(500)
    assert.deepEqual(observer.read().segments, [{ from: [10, 0, 0], to: [14, 0, 0] }])
    assert.equal(child.inFlight, null)
})

test('a paced jump publishes its live glide and arrival head before the knot', () => {
    const s = world(), { frame, observe } = seat(s, 'speed 10\njmp 10')
    s.tick(0)
    const observer = observe(2)
    assert.equal(observer.read().hasStrokes, false)
    s.tick(400)
    const light = observer.read()
    assert.ok(frame.inFlight)
    assert.equal(light.hasStrokes, false)
    assert.deepEqual(light.glides.map(g => [g.from, g.to]), [[[0, 0, 0], [4, 0, 0]]])
    assert.deepEqual(light.heads[0].position, [4, 0, 0])
})

test('a curved knot retains the same polyline as deposited ink, not its endpoint chord', () => {
    const s = world(), { frame, observe } = seat(s, 'rt 0')
    drive(s)
    const admission = frame.actorState.sourceAdmission
    const flow = createScrewFlow({ q0: [0, 0, 0], r0: IDENT.rotation, omegaBody: [0, 0, Math.PI / 2],
        vBody: [20, 0, 0], t0: 0, t1: 1000, target: frame, owner: frame, draw: true,
        tag: admission.provenance.intern(0, 1), segments: 8 })
    const observer = observe(1)
    s.launchFlow(flow)
    s.tick(500)
    const mid = observer.read().segments
    assert.ok(mid.length > 1)
    assert.ok(near(mid.at(-1).to, flowPolyline(flow, 500).at(-1)))
    s.tick(1000)
    const points = frame.channel.drain().find(e => e.type === 'path').points
    const segments = observer.snapshot().segments
    assert.equal(segments.length, points.length - 1)
    segments.forEach(({ from, to }, i) => {
        assert.ok(near(from, points[i]))
        assert.ok(near(to, points[i + 1]))
    })
})

test('source intents select a live vector and its declared endpoint pin', () => {
    const s = world(), { frame, observe } = seat(s, 'let A\njmp 10\nlet B\nlet v = B.position - A.position')
    drive(s)
    const ray = observe(4), pin = observe(3)
    assert.deepEqual(ray.read().segments, [{ from: [10, 0, 0], to: [20, 0, 0] }])
    assert.deepEqual([...pin.read().pins], [frame.children.get('B').id])
    drag(s, frame.children.get('B'), 25, 5)
    s.readouts.drain()
    assert.deepEqual(ray.read().segments, [{ from: [10, 0, 0], to: [35, 5, 0] }])
    assert.equal(ray.read({ includeSegments: false }).hasStrokes, true)
})

test('a parked arc selects only the edges delivered so far, even across a command boundary', () => {
    const s = buildWorld({ clock: () => 0, breathEvery: 0, capacity: 1, strokeMax: 5, trace: true })
    const { frame, observe } = seat(s, 'fw 2\narc 10 90\nfw 3')
    const arc = observe(2), edges = []
    for (let i = 0; !s.done && i < 20; i++) {
        s.tick(0)
        for (const path of frame.channel.drain().filter(e => e.type === 'path')) {
            for (let j = 1; j < path.points.length; j++) edges.push({ from: path.points[j - 1], to: path.points[j] })
        }
        const selected = arc.read().segments
        assert.equal(selected.length, Math.min(24, edges.length - 1))
        selected.forEach(({ from, to }, j) => {
            assert.ok(near(from, edges[j + 1].from) && near(to, edges[j + 1].to))
        })
        if (!i) {
            assert.equal(frame.suspension.kind, 'credit')
            assert.equal(frame.batch.traceBuilder.pointCount, 26)
        }
    }
    assert.ok(s.done)
    assert.equal(edges.length, 26)
    assert.equal(arc.snapshot().segments.length, edges.length)
    assert.equal(frame.actorState.cueStep, 3)
})

test('a glide, turn and stroke take one walk step apiece, at either pace', () => {
    for (const pace of ['', 'speed 10\nturnSpeed 90\n']) {
        const s = world()
        const { frame, observe } = seat(s, pace + 'jmp 10\nrt 90\nfw 10')
        drive(s)
        const first = pace ? 3 : 1
        assert.equal(observe(first).read().glides.length, 1)
        assert.equal(observe(first + 1).read().turns.length, 1)
        assert.equal(observe(first + 2).read().segments.length, 1)
        assert.equal(frame.actorState.cueStep, 3)
    }
})

test('a parked flight has already happened; delivery adds only the ink and its selection', () => {
    const s = buildWorld({ clock: () => 0, breathEvery: 0, capacity: 1, trace: true })
    const { frame, observe } = seat(s, 'speed 10\narc 10 90\nfill')
    s.tick(0)
    const arc = observe(2), t = frame.inFlight.t1
    const expected = flowPolyline(frame.inFlight)
    assert.ok(frame.channel.full)
    s.tick(t)
    assert.equal(frame.suspension.kind, 'credit')
    const trace = frame.batch.traceBuilder
    assert.equal(trace.pointCount, expected.length)
    assert.equal(frame._flowHistory.length, 1)
    assert.equal(arc.read().segments.length, 0)
    const events = []
    frame.channel.drain()
    for (let i = 0; i < 10 && !s.done; i++) {
        s.tick(t)
        events.push(...frame.channel.drain())
    }
    assert.ok(s.done)
    assert.deepEqual(events.filter(e => e.type === 'path' || e.type === 'face').map(e => e.points), [expected, expected])
    assert.equal(arc.read().segments.length, expected.length - 1)
    assert.equal(trace.pointCount, expected.length)
    assert.equal(frame._flowHistory.length, 1)
    assert.equal(frame.actorState.cueStep, 1)
})

test('an owed-credit deposit parks with zero cue, then records once at the retry live sink placement', () => {
    const s = buildWorld({ clock: () => 0, breathEvery: 0, capacity: 1 })
    const { frame, observe } = seat(s, 'jmp 10\nlet A\njmp 15\nas dep A do\n  fw 2\n  fw 4\nend', at(100, 20))
    s.tick(0)
    const pin = frame.children.get('A')
    const dep = frame.children.get('dep')
    assert.ok(pin && dep)
    assert.equal(dep.suspension?.kind, 'credit')
    assert.equal(dep.suspension?.owed?.type, 'path')

    assert.equal(observe(5).read().segments.length, 1)
    const light = observe(6)
    assert.equal(light.read().hasStrokes, false)
    assert.deepEqual(light.read().segments, [])

    drag(s, pin, 115, 32)
    assert.equal(pin.channel.drain().length, 1)

    const delivered = []
    let guard = 0
    while (guard++ < 20 && !dep.done) {
        s.tick(0)
        delivered.push(...pin.channel.drain().filter(e => e.type === 'path'))
    }
    assert.equal(dep.done, true)
    assert.equal(dep.suspension, null)
    assert.equal(delivered.length, 1)
    assert.deepEqual(delivered[0].points, [[12, -12, 0], [16, -12, 0]])
    const [from, to] = landed(delivered[0], pin)
    assert.deepEqual({ from, to }, { from: [127, 20, 0], to: [131, 20, 0] })
    assert.deepEqual(light.read().segments, [{ from, to }])
    assert.deepEqual(light.snapshot().segments, [{ from: [130, 32, 0], to: [132, 32, 0] }, { from, to }])

    drag(s, pin, 120, 40)
    assert.deepEqual(light.read().segments, [{ from: [132, 28, 0], to: [136, 28, 0] }])
})

test('a drawn flow split by cutEpochAt with remainder continuation records each leg once', () => {
    const s = world(), { frame, observe } = seat(s, 'speed 10\nfw 20')
    s.tick(0)
    s.tick(1000)
    assert.ok(frame.inFlight)
    const light = observe(2)
    assert.deepEqual(light.read().segments.map(g => [g.from, g.to]), [[[0, 0, 0], [10, 0, 0]]])

    s.cutEpochAt(frame, 1000, { continue: true })
    assert.equal(frame.inFlight, null)
    s.tick(1000)
    s.tick(2500)
    assert.equal(frame.done, true)

    const segs = light.snapshot().segments
    assert.equal(segs.length, 2)
    assert.ok(near(segs[0].from, [0, 0, 0]) && near(segs[0].to, [10, 0, 0]))
    assert.ok(near(segs[1].from, [10, 0, 0]) && near(segs[1].to, [20, 0, 0]))
})

test('a standing facing select lights its head and current target; replacement retires the old claim', () => {
    const s = world()
    const text = 'let needle\njmpto 100 75\nlet sun\njmpto -20 0\nlet moon\nlet needle.facing = sun\nwait 1\nlet needle.facing = moon'
    const { frame, observe } = seat(s, text)
    drive(s)
    const needle = frame.children.get('needle')
    const sun = frame.children.get('sun')
    const moon = frame.children.get('moon')
    assert.equal(facingOf(needle).frames[0], moon)
    assert.deepEqual([...observe(6).read().pins], [], 'the replaced facing line claims nothing')
    assert.deepEqual(observe(8).read().pins, new Set([needle.id, moon.id]))
    assert.equal(observe(8).read().pins.has(sun.id), false, 'the old target is no longer claimed')
    assert.deepEqual([...observe(1).read().pins], [needle.id], 'the head keeps its own declaration role')
    assert.deepEqual(observe([1, 8]).read().pins, new Set([needle.id, moon.id]))
})

test('a selected facing lets go when its target retires or its live input is invalidated; reset/mismatch claims none', () => {
    const s = world()
    const target = s.hotSwapChild('sun', fork('sun', 'jmpto (0,30)'))
    const { frame, observe } = seat(s, 'let needle\nlet needle.facing = sun')
    drive(s)
    const needle = frame.children.get('needle')
    const observer = observe(2)
    assert.deepEqual(observer.read().pins, new Set([needle.id, target.id]))
    s.removeChild('sun')
    assert.deepEqual([...observer.read().pins], [], 'a retired target vanishes with its link')

    const live = world()
    const inval = (() => {
        const text = 'let A\nlet needle\nlet k = A.x\nlet needle.facing = (k, 4)\nwait 1\nlet k = A.heading'
        const spec = fork('seat', text)
        const f = live.hotSwapChild('seat', { ...spec, source }, { deferStart: true })
        const index = indexWalkCursor(spec.code.ast)
        return { frame: f, observe: line => createSeatCueObserver(live, 'seat', source, resolveSelection(index, line)) }
    })()
    live.tick(0)
    const needleI = inval.frame.children.get('needle')
    const aI = inval.frame.children.get('A')
    const facingLine = inval.observe(4)
    assert.deepEqual(facingLine.read().pins, new Set([needleI.id, aI.id]))
    live.tick(1000)
    assert.equal(facingOf(needleI), undefined)
    assert.deepEqual([...facingLine.read().pins], [], 'a released facing claim disappears')

    const reset = world()
    const text = 'let needle\nlet sun\nlet needle.facing = sun'
    const { observe: oldObserve } = seat(reset, text)
    drive(reset)
    const old = oldObserve(3)
    assert.equal(old.read().pins.size, 2)
    const nextSource = { docId: 'observer-test', sourceRev: 2 }
    const spec = fork('seat', text)
    const fresh = reset.hotSwapChild('seat', { ...spec, source: nextSource })
    const index = indexWalkCursor(spec.code.ast)
    const liveObserve = line => createSeatCueObserver(reset, 'seat', nextSource, resolveSelection(index, line))
    drive(reset)
    assert.equal(old.read(), null, 'a mismatched source claim disappears')
    assert.deepEqual(liveObserve(3).read().pins,
        new Set([fresh.children.get('needle').id, fresh.children.get('sun').id]))
})

