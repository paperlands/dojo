import assert from 'node:assert/strict'
import test from 'node:test'
import { walk } from '../laws/walk.mjs'
import { createReadouts } from '../../../assets/js/turtling/laws/readout.js'
import { topology } from '../../../assets/js/turtling/profile/observatory_topology.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'

test('the cone records direct edges in both directions without running a query', t => {
    const w = walk('let A\nlet k=A.x+A.y\nlet B=(k,3,0)\nlet C=(B.z+k,4,0)\nwait 2')
    const s = w.s, before = s.readouts.stats(), trace = startObservatory({ scheduler: s })
    t.after(trace.stop)
    const [a, b, c] = ['A', 'B', 'C'].map(name => 'f' + w.point(name).id)
    const held = topology(s)
    const [k, first, second] = held.nodes
    assert.equal(k.key, 'k')
    assert.equal(k.source, 'f' + w.host.id)
    assert.deepEqual(k.frames, [{ id: a, mask: 3 }])
    assert.deepEqual(first.dependencies, [k.id])
    assert.deepEqual(first.targets, [b])
    assert.deepEqual(second.frames, [{ id: b, mask: 4 }])
    assert.deepEqual(second.dependencies, [k.id, b])
    assert.deepEqual(held.consumers, { [a]: [k.id], [k.id]: [first.id, second.id], [b]: [second.id] })
    assert.deepEqual(held.producers, { [b]: [first.id], [c]: [second.id] })
    assert.equal(held.truncated, false)
    assert.equal(trace.read().total, 0)
    assert.deepEqual(s.readouts.stats(), before)
    assert.throws(() => { k.frames[0].mask = 0 }, TypeError)
    assert.throws(() => held.consumers[a].pop(), TypeError)
    s.removeChild('host')
    assert.equal(topology(s).total, 0)
    assert.deepEqual(held, JSON.parse(JSON.stringify(held)))
})

test('no capture, evaluation, question, projection or build is needed to inspect pending and refused nodes', () => {
    const r = createReadouts(), scene = { readouts: r }
    let calls = 0
    const opaque = { get deferredQuestion() { throw Error('not passive') } }
    const compute = () => { calls++; return opaque }
    r.register(1, 'not a name', { capture: () => { calls++; return 42 }, build: () => { calls++ } })
    assert.equal(topology(scene).nodes[0].pending, false)
    assert.equal(calls, 0)
    r.recompute()
    assert.equal(topology(scene).nodes[0].pending, true)
    assert.equal(calls, 1)
    r.drain()
    const id = r.register(1, { toString() { throw Error('not passive') } }, () => opaque)
    r.recompute()
    r.register(1, 'next', { capture: () => {}, build: () => {}, seed: opaque })
    r.register(1, 'guarded', compute)
    Object.defineProperty(compute, 'projection', { get() { throw Error('not passive') } })
    const before = calls, held = topology(scene)
    assert.ok(held.nodes[0].refused)
    assert.equal(held.nodes[0].key, null)
    assert.equal(held.nodes.find(n => n.id === 'r' + id).key, null)
    assert.ok(!JSON.stringify(held).includes('not a name'))
    assert.equal(calls, before)
    assert.deepEqual(JSON.parse(JSON.stringify(held)), held)
})

test('replacement at the same slot drops a cycle and its previous inputs without mutating held evidence', () => {
    const r = createReadouts(), s = { readouts: r }
    const a = r.register(3, 'a', () => r.value(a))
    r.register(3, 'b', () => r.value(a))
    r.recompute()
    const before = topology(s)
    assert.equal(before.nodes[0].cycled, true)
    assert.equal(before.nodes[1].invalid, true)
    assert.equal(before.nodes[1].cycled, false)
    assert.equal(r.register(3, 'a', () => 3), a)
    r.recompute()
    const after = topology(s)
    assert.deepEqual(after.nodes[0].dependencies, [])
    assert.equal(after.nodes[1].invalid, false)
    assert.deepEqual(before.consumers, { r1: ['r1', 'r2'] })
    assert.deepEqual(after.consumers, { r1: ['r2'] })
})

test('retired or opaque frame identities cannot masquerade as the current holder of that id', () => {
    const w = walk('let A'), f = w.point('A')
    const r = w.s.readouts
    const old = { id: f.id }, opaque = { get id() { throw Error('not passive') } }
    const id = r.register(w.host.id, 'k', () => {
        r.readsink(old, 1)
        r.readsink(f, 2)
        return 1
    })
    r.produces(id, old)
    r.produces(id, opaque)
    r.recompute()
    const held = topology(w.s)
    assert.equal(held.truncated, true)
    assert.equal(held.nodes[0].omitted, 3)
    assert.deepEqual(held.nodes[0].frames, [{ id: 'f' + f.id, mask: 2 }])
    assert.deepEqual(held.nodes[0].targets, [])
    assert.deepEqual(held.producers, {})
})

test('width and node limits distinguish incomplete evidence from a world with no readouts', () => {
    const r = createReadouts(), s = { readouts: r }
    assert.equal(topology(null).available, false)
    assert.equal(topology(s).available, true)
    const frames = Array.from({ length: 40 }, (_, i) => ({ id: i + 1 }))
    const id = r.register(1, 'wide', () => { for (const f of frames) r.readsink(f); return 1 })
    for (const f of frames) r.produces(id, f)
    r.register(1, 'other', () => 42)
    r.recompute()
    const snap = topology(s, 1)
    assert.equal(snap.dropped, 1)
    assert.equal(snap.nodes[0].omitted, 16)
    assert.equal(snap.nodes[0].frames[0].mask, 7)
    assert.equal(snap.nodes[0].frames.length, 32)
    assert.equal(snap.nodes[0].targets.length, 32)
    assert.equal(topology(s, 0).dropped, 2)
    assert.equal(topology(s).truncated, true)
    assert.throws(() => topology(s, NaN), RangeError)
})
