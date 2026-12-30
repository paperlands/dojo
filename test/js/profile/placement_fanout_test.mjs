import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { walk } from '../laws/walk.mjs'
import { worldOf } from '../laws/harness.mjs'

function traced(w, step) {
    const trace = startObservatory({ scheduler: w.s })
    try {
        step()
        const { events, gaps } = trace.read()
        assert.deepEqual(gaps, [])
        return events
    } finally { trace.stop() }
}

test('one hand wakes only its placements, not their siblings after each publication', () => {
    const pins = Array.from({ length: 16 }, (_, i) => 'let B' + i + '=(' + (i < 8 ? 'A' : 'U') + '.x+' + i + ',3,0)')
    const w = walk(['let A', 'let U', 'let V', ...pins, 'wait 2'].join('\n'))
    w.advance(500)
    const row = AUTHORED.position, propose = row.propose
    const snapshots = []
    row.propose = (env, candidates) => {
        snapshots.push({ scope: env.retained.length, poses: env.operation.snapshot.map(p => p.id) })
        return propose(env, candidates)
    }
    try {
        for (const [name, x] of [['V', 8], ['A', 3], ['U', 2], ['A', 0]]) {
            const events = traced(w, () => { w.move(name, x, 0); w.advance(500) })
            const count = name === 'V' ? 0 : 8
            const checks = events.filter(e => e.stage === 'readout')
            assert.equal(checks.length, count)
            assert.ok(checks.every(e => e.work === 'evaluate' && e.changed))
            assert.equal(events.filter(e => e.stage === 'publish' && e.status === 'commit').length, count)
            assert.equal(snapshots.length, count)
            for (const { scope, poses } of snapshots.splice(0)) {
                assert.equal(scope, 16)
                assert.equal(poses.length, 3)
                assert.ok(poses.includes(w.point(name).id))
            }
            for (let i = 0; i < 16; i++) {
                const source = w.point(i < 8 ? 'A' : 'U')
                assert.deepEqual(worldOf(w.point('B' + i)), [worldOf(source)[0] + i, 3, 0])
            }
        }
    } finally { row.propose = propose }
})

test('a distant law can still obstruct a queued placement after the hand was admitted', () => {
    const w = walk('let A\nlet B=(A.x+1,3,0)\nlet U\njmp 3\nlet V\nlet distance(U,V)=3\nwait 2')
    w.advance(500)
    const events = traced(w, () => {
        w.move('A', 2, 0)
        w.point('U').transform.swap(p => ({ ...p, position: [17, 0, 0] }))
        w.advance(500)
    })
    assert.ok(events.some(e => e.stage === 'queue'))
    assert.ok(events.some(e => e.stage === 'propose' && e.status === 'obstructed'))
    assert.ok(!events.some(e => e.stage === 'publish'))
    assert.deepEqual(worldOf(w.point('B')), [1, 3, 0])
})

function journey(full) {
    const w = walk(`let A
let U
let k=A.x*A.x
let B=(k,3,0)
let D=(A.x+1,3,0)
as B do
  as tip do
    jmp 5
  end
end
let C=(B.x+D.x,4,0)
wait 2`)
    w.advance(500)
    if (full) {
        const readers = w.s.root._readouts, recompute = readers.recompute
        readers.recompute = (snapshot, _, trace) => recompute.call(readers, { ...snapshot, committedInputs: null }, null, trace)
    }
    const tip = w.point('B').children.get('tip')
    const poses = () => [w.point('B'), tip, w.point('D'), w.point('C')].map(f => worldOf(f))
    const seen = []
    w.s.onAcceptedChange(() => seen.push(poses()))
    return [['A', 2], ['A', -2], ['U', 6], ['A', 0]].map(([name, x]) => {
        const events = traced(w, () => { w.move(name, x, 0); w.advance(500) })
        const a = worldOf(w.point('A'))[0]
        assert.deepEqual(poses(), [[a*a, 3, 0], [a*a+5, 3, 0], [a+1, 3, 0], [a*a+a+1, 4, 0]])
        const flow = events.filter(e => ['queue', 'propose', 'publish', 'reply'].includes(e.stage))
        return { accepted: seen.splice(0), flow: flow.map(e => [e.stage, e.status]) }
    })
}

test('a carried child and a converging pair agree with full recomputation at every publication', () => {
    const local = journey(false)
    assert.ok(local[0].accepted.length >= 4)
    assert.deepEqual(local, journey(true))
})
