import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork } from './harness.mjs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'

const source = `let A
jmp 5
let B
let distance(A,B)=5
let U
jmp 3
let V
let distance(U,V)=3
let a = A.position
let b = B.position
let u = U.position
let sum = a + b`

function rig(full = false) {
    const s = buildWorld({})
    let host
    const point = name => host.children.get(name)
    const events = [], hints = []
    const readouts = s.root._readouts
    const recompute = readouts.recompute
    readouts.recompute = function (snapshot, change) {
        hints.push(change?.frames && [...change.frames].map(f => f.name))
        const changed = full
            ? recompute.call(this, { ...snapshot, committedInputs: null })
            : recompute.call(this, snapshot, change)
        events.push(changed.map(({ id, value }) => [id, value]))
        return changed
    }
    const load = code => {
        host = s.hotSwapChild('host', fork('host', code))
        drive(s)
        assert.deepEqual(s.errors, [])
        assert.equal(s.readouts.size, 4)
        events.length = hints.length = 0
    }
    load(source)
    const snapshot = () => ({
        poses: ['A', 'B', 'U', 'V'].map(name => frameWorldTransform(point(name))),
        home: s.handHome(point('A')),
        choices: s.handChoices(host),
        values: s.readouts.list().map(({ id }) => s.readouts.value(id)),
        events: events.splice(0),
    })
    function move(name, x, ref = null, intent = { drag: true }) {
        const frame = point(name)
        const finished = s.root._finished
        if (full) s.root._finished = false
        const answer = s.requestMotion(frame, { ...frame.transform.deref(), position: [x, 0, 0] }, s.motionRevision, ref, intent)
        if (full) s.root._finished = finished
        const { status, reason, residual } = s.root._lastAttempt.gate
        return { kind: answer.kind, message: answer.message, status, reason, residual, ...snapshot() }
    }
    return { s, point, load, move, hints, snapshot }
}

test('an external edit gets a draft, and a denied edit cannot borrow the published pose', () => {
    const { s, point } = rig()
    const a = point('A')
    let borrowed, denied
    const rev = s.spatialRevision
    a.transform.swap(pose => { borrowed = pose; return pose })
    borrowed.position[0] = 99
    assert.equal(s.spatialRevision, rev)
    assert.equal(a.transform.deref().position[0], 0)
    a.transform.watch('attempt', () => {
        denied = a.transform.swap(() => { throw new Error('not allowed during delivery') })
    })
    a.transform.swap(pose => {
        pose.position[0] = 3
        return pose
    })
    denied.position[0] = 21
    assert.equal(a.transform.deref().position[0], 3)
    assert.equal(s.spatialRevision, rev + 1)
})

test('no-op receipts and external pose replacements do not share writable coordinates with the frame', () => {
    const { s, point } = rig()
    const u = point('U')
    const same = s.requestMotion(u, u.transform.deref(), s.motionRevision)
    assert.equal(same.kind, 'accept')
    same.pose.rotation.w = 0
    same.pose.position[0] = 42
    assert.equal(u.transform.deref().rotation.w, 1)
    assert.equal(u.transform.deref().position[0], 0)
    for (const method of ['swap', 'swapDeferred']) {
        const input = s.handHome(u)
        input.position[0] = 2
        const result = u.transform[method](() => input)
        input.position[0] = 17
        input.rotation.w = 0
        if (method === 'swapDeferred') result()
        else result.position[0] = 19
        assert.equal(u.transform.deref().position[0], 2)
        assert.equal(u.transform.deref().rotation.w, 1)
    }
})

test('neither a hand receipt nor a home pose lends its coordinates back to the accepted world', () => {
    for (const full of [false, true]) {
        const { s, point, move, snapshot } = rig(full)
        const u = point('U')
        const answer = s.requestMotion(u, { ...u.transform.deref(), position: [1, 0, 0] }, s.motionRevision, null, { drag: true })
        assert.equal(answer.kind, 'accept')
        assert.equal(answer.component.length, 1)
        assert.equal(move('A', 1).kind, 'accept')
        const home = s.handHome(u)
        assert.throws(() => { u.handBase.position[0] = 123 }, TypeError)
        assert.throws(() => { u.handBase.rotation.w = 0 }, TypeError)
        const before = snapshot()
        for (const { frame, pose } of [{ frame: u, pose: answer.pose }, ...answer.component]) {
            assert.notEqual(pose.position, frame.transform.deref().position)
            assert.notEqual(pose.rotation, frame.transform.deref().rotation)
            pose.position[0] += 2
        }
        const resting = s.handHome(point('B'))
        resting.position[0] += 2
        home.position[0] += 2
        assert.deepEqual(snapshot(), before)
        const result = move('A', 2)
        assert.equal(result.kind, 'accept')
        assert.equal(result.poses[2].position[0], 6)
        assert.equal(result.values[2][0], 6)
        assert.equal(s.handHome(u).position[0], 0)
    }
})

test('a retained hand and a full check agree through changing readers, withdrawal, reset and replay', () => {
    const local = rig(), full = rig(true)
    const both = (...args) => {
        const result = local.move(...args)
        assert.deepEqual(result, full.move(...args))
        return result
    }
    for (const x of [1, 2, -1, 0, 1]) assert.equal(both('A', x).kind, 'accept')
    assert.equal(both('A', 0, null, { reset: true }).choices.length, 0)
    assert.equal(both('A', 1).choices.length, 1)
    for (const { point } of [local, full]) point('U').transform.swap(p => ({ ...p, position: [17, 0, 0] }))
    assert.equal(both('A', 2).kind, 'refuse')
    for (const { point } of [local, full]) point('U').transform.swap(p => ({ ...p, position: [0, 0, 0] }))
    assert.equal(both('A', 2).kind, 'accept')
    for (const run of [local, full]) run.load('jmp 2\n' + source)
    assert.deepEqual(local.snapshot(), full.snapshot())
})

test('a spatial snapshot covers the written poses before either notice is delivered', t => {
    const { s, point, move } = rig()
    const u = point('U')
    let reads = 0
    const readouts = s.root._readouts
    const recompute = readouts.recompute
    const stamps = []
    readouts.recompute = function (snapshot, change) {
        const proof = snapshot.committedInputs
        snapshot.committedInputs = (source, terms, inputs) => {
            if (terms.some(term => term.target === u)) reads++
            return proof(source, terms, inputs)
        }
        const before = reads
        const result = recompute.call(this, snapshot, change)
        stamps.push([change?.before, s.spatialRevision, reads - before])
        return result
    }
    const notices = []
    for (const name of ['A', 'B']) point(name).transform.watch('revision', () => notices.push(s.spatialRevision))
    for (const x of [1, 2, 0]) {
        const previous = s.spatialRevision
        assert.equal(move('A', x).kind, 'accept')
        assert.ok(s.spatialRevision > previous)
        assert.deepEqual(stamps.at(-1), [previous, s.spatialRevision, 0])
        assert.deepEqual(notices.splice(0), [s.spatialRevision, s.spatialRevision])
    }
    const send = u.transform.swapDeferred(p => ({ ...p, position: [50, 0, 0] }))
    const written = s.spatialRevision
    assert.equal(stamps.at(-1)[0], undefined)
    assert.ok(stamps.at(-1)[2] > 0)
    assert.equal(move('A', 3).kind, 'refuse')
    send()
    assert.equal(s.spatialRevision, written, 'delivery is not a second movement')
})

test('a hand can redirect a reader through a carrier, a frozen point or its observer', () => {
    const aimed = `let pilot
let needle
let needle.facing = pilot
as needle do
    as tip do
        jmpto 5 0
    end
    let V = [80, tip.x, 0]
end`
    for (const ref of [null, 'world']) for (const mode of ['aim', 'cycle', 'capture']) {
        const s = buildWorld({})
        const code = mode === 'aim' ? aimed : 'let pilot\nlet U\nlet V = [80, U.x, 0]'
        const host = s.hotSwapChild('host', fork('host', code))
        drive(s)
        assert.deepEqual(s.errors, [])
        const pilot = host.children.get('pilot'), u = host.children.get('U')
        const move = (x, y) => {
            const pose = { ...pilot.transform.deref(), position: [x, y, 0] }
            assert.equal(s.requestMotion(pilot, pose, s.motionRevision, ref, { drag: true }).kind, 'accept')
            return s.readouts.value(s.readouts.list()[0].id)
        }
        assert.deepEqual(move(10, 0), [80, mode === 'aim' ? 5 : 0, 0])
        if (mode === 'cycle') {
            u._cycleEpoch = s.root._obsEpoch
            u._cycleLocal = { ...u.transform.deref(), position: [77, 0, 0] }
        }
        if (mode === 'capture') {
            const world = { ...frameWorldTransform(u), position: [55, 0, 0] }
            host.observation = { poses: new Map([[u, { world }]]) }
        }
        const expected = { aim: 0, cycle: 77, capture: 55 }
        assert.deepEqual(move(0, 10), [80, expected[mode], 0], mode)
        if (mode === 'cycle') s.root._obsEpoch++
        if (mode === 'capture') host.observation = null
        assert.deepEqual(move(10, 0), [80, mode === 'aim' ? 5 : 0, 0])
    }
})

test('a cached witness list retains rows, not the last answer of a witness accessor', () => {
    const { s, point } = rig()
    const a = point('A'), u = point('U'), v = point('V')
    const references = [u.id, v.id]
    let blocked = false
    s.laws.apply({
        feature: 'distance', scope: u.parent.id, endpoints: references,
        expression: { type: 'distance', references, radius: 3 }, predicate: 3,
        get witnesses() { return blocked ? [a.id] : [] },
    })
    const move = x => s.requestMotion(a, { ...a.transform.deref(), position: [x, 0, 0] }, s.motionRevision)
    assert.equal(move(1).kind, 'accept')
    const active = s.laws.active()
    blocked = true
    assert.equal(move(2).kind, 'unresolved')
    assert.equal(s.laws.active(), active)
    assert.equal(frameWorldTransform(a).position[0], 1)
    blocked = false
    assert.equal(move(2).kind, 'accept')
})

test('the same proposal evidence works in both directions without confusing origin with motion', t => {
    const { s, point, move, hints } = rig()
    const a = point('A'), u = point('U')
    const measure = AUTHORED.distance.measure
    let visits = 0
    t.mock.method(AUTHORED.distance, 'measure', (law, ctx) => {
        if (law.expression.references.includes(u.id)) visits++
        return measure(law, ctx)
    })
    assert.equal(move('A', 1).kind, 'accept')
    assert.equal(visits, 1)
    assert.equal(move('A', 2).kind, 'accept')
    assert.equal(move('A', 3, 'world').kind, 'accept')
    assert.equal(visits, 1)
    assert.equal(a.origin.position[0], 1)
    assert.equal(a.transform.deref().position[0], 2)
    const next = move('A', 3)
    assert.equal(visits, 1)
    assert.equal(next.poses[0].position[0], 4)
    assert.equal(next.choices.length, 1)
    assert.deepEqual(hints, Array.from({ length: 4 }, () => ['A', 'B']))
    assert.deepEqual(s.handHome(a).position, [0, 0, 0])
})
