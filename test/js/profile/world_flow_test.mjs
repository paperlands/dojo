import assert from 'node:assert/strict'
import test from 'node:test'
import { walk, near } from '../laws/walk.mjs'
import { at, buildWorld, drive, fork } from '../laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { createCurveFlow } from '../../../assets/js/turtling/flow.js'
import { startWorldFlow } from '../../../assets/js/turtling/profile/world_flow.js'

function capture(s, act) {
    const trace = startWorldFlow(s)
    try {
        const result = act()
        const { events, dropped } = trace.read()
        assert.equal(dropped, 0)
        return { result, events, all: stage => events.filter(e => e.stage === stage) }
    } finally { trace.stop() }
}

test('changed input, changed result, admission, publication and carried observation are separate facts', () => {
    const w = walk('let A\nlet U\nlet k=A.x*A.x\nlet B=(k,3,0)\nas B do\n as tip do\n jmp 5\n end\nend\nwait 2')
    const tip = w.point('B').children.get('tip'), b = w.point('B').id
    w.advance(500)
    function trial(name, x) {
        return capture(w.s, () => {
            w.move(name, x, 0)
            w.advance(500)
            return createObservation(w.s, 500).motion(tip)
        })
    }
    const move = trial('A', 2)
    near(move.result.position, [9, 3, 0])
    const [k, place] = move.all('readout')
    assert.deepEqual(k.frames, ['f' + w.point('A').id + ':1'])
    assert.deepEqual(place.dependencies, ['r' + k.node])
    assert.deepEqual(place.targets, ['f' + b])
    assert.equal(move.all('queue')[0].node, place.node)
    assert.equal(move.all('gate')[0].status, 'valid')
    assert.equal(move.all('reply')[0].status, 'accept')
    assert.equal(move.all('publish')[0].status, 'commit')
    assert.ok(move.all('reply')[0].seq < move.all('publish')[0].seq)
    assert.ok(move.all('write').some(e => e.frame === b && e.moved))
    assert.ok(move.all('support')[0].heads.includes('f' + b))
    const equal = trial('A', -2), unrelated = trial('U', 8)
    assert.ok(equal.all('readout').some(e => e.node === k.node && e.work === 'evaluate' && !e.changed))
    assert.ok(!unrelated.all('readout').some(e => e.node === k.node))
    for (const run of [equal, unrelated]) {
        assert.equal(run.all('queue').length, 0)
        assert.equal(run.all('write').some(e => e.frame === b), false)
        assert.deepEqual(run.result, move.result)
    }
})

test('refusal at admission is not an installed producer; stale hand requests never reach the gate', () => {
    const s = buildWorld({ admit: ({ requested }) => ({ accepted: true, transform: requested }) })
    const failed = capture(s, () => {
        s.hotSwapChild('host', fork('host', 'let B\nas A do\n wait 100\nend\nlet A.position=(B.x,100,0)'))
        drive(s, { maxTicks: 5 })
    })
    assert.equal(failed.all('gate').at(-1).status, 'unsupported')
    assert.equal(s.laws.active().length, 0)
    assert.equal(s.readouts.size, 0)
    const w = walk('let U')
    const stale = capture(w.s, () => w.s.requestMotion(w.point('U'), at(8), -1))
    assert.equal(stale.all('reply')[0].status, 'stale')
    assert.equal(stale.all('gate').length, 0)
})

function moving(w, a, pureSampler, sample) {
    w.s.launchFlow(createCurveFlow({ target: a, owner: a, t0: 0, t1: 1000, segments: 2,
        draw: false, pureSampler, sample }))
    w.advance(500)
    return createObservation(w.s, 500)
}

test('a shared source supplies a chain and its riders once, independent of request order', () => {
    const n = 16
    const chain = Array.from({ length: n }, (_, i) =>
        'let P' + i + '=(' + (i ? 'P' + (i-1) + '.x' : 'A.x/k') + '+1,3,0)')
    const w = walk(['let A', 'let k=2', ...chain, 'as P0 do', 'as tip do', 'jmp 5', 'end', 'end', 'wait 2'].join('\n'))
    let calls = 0
    const o = moving(w, w.point('A'), true, t => { calls++; return { position: [t / 100, 0, 0] } })
    const first = w.point('P0'), tip = first.children.get('tip')
    const points = chain.map((_, i) => w.point('P' + i))
    for (const subjects of [[tip, ...points, first], [...points].reverse(), [tip, first, tip]]) {
        const expected = subjects.map(o.motion)
        calls = 0
        const run = capture(w.s, () => o.motions(subjects))
        assert.deepEqual(run.result, expected)
        assert.equal(calls, 1)
        assert.equal(run.all('plan').length, 1)
        assert.equal(run.all('supply').length, 1)
        assert.equal(run.all('project').length, subjects.length === 3 ? 2 : n + 1)
        assert.equal(run.all('dependencies').length, 1)
        assert.equal(run.all('dependencies')[0].nodes, subjects.length === 3 ? 2 : n + 1)
        assert.equal(run.all('ask')[0].distinct, new Set(subjects).size)
        assert.equal(run.all('answer')[0].request, run.all('ask')[0].seq)
        near(o.motion(tip).position, [8.5, 3, 0])
        assert.equal(calls, 2)
    }
})

test('an untagged sampler can invalidate the batch on its second call, even above the source', () => {
    for (const ship of [false, true]) {
        const w = walk(['let U', ship ? 'as ship do\n as A do\n jmp 2\n end' : 'let A',
            'let B=(A.x+1,3,0)', 'let C=(A.x+2,3,0)', ship ? 'end' : '', 'wait 2'].join('\n'))
        const parent = ship ? w.point('ship') : w.host
        let calls = 0, armed = false
        const o = moving(w, ship ? parent : w.point('A'), false, t => {
            if (armed && ++calls === 2) w.point('U').origin = at(12)
            return { position: [t / 100, 0, 0] }
        })
        armed = true
        const run = capture(w.s, () => o.motions(['B', 'C', 'B'].map(k => parent.children.get(k))))
        assert.equal(run.result, null)
        assert.equal(calls, 2)
        assert.equal(run.all('answer')[0].status, 'changed')
        assert.equal(run.all('isolate')[0].status, ship ? 'dependent-basis' : 'opaque-sampler')
    }
})

test('a missing axis falls back to its committed coordinate; a failed guard withholds the batch', () => {
    const scene = law => walk('let A\n' + law + '\nlet C=(A.x+2,3,0)\nas A do\n speed 10\n fw 10\nend\nwait 2')
    const read = (w, time) => {
        w.advance(time)
        return capture(w.s, () => createObservation(w.s, time).motions(['C','B'].map(w.point)))
    }
    const partial = scene('let B\nlet B.x=A.x+1\nlet B.z=0')
    const fallback = read(partial, 500)
    assert.deepEqual(fallback.result.map(r => r.position[0]), [7, 1])
    assert.deepEqual(fallback.all('plan')[0].unsupported, ['f' + partial.point('B').id])
    const guarded = scene('let B=(A.x+1,3,0)\nlet B.x<=4')
    assert.deepEqual(read(guarded, 300).result.map(r => r.position[0]), [5, 4])
    const denied = read(guarded, 301)
    assert.equal(denied.result, null)
    assert.equal(denied.all('deny')[0].line, 3)
    assert.equal(denied.all('answer')[0].frame, guarded.point('B').id)
})

test('a stationary input can support a moving answer without waking its unrelated consumers', () => {
    const w = walk(`let A
let K
let U
let scale=K.x+2
let B=(A.x/scale,3,0)
let C=(B.x+1,3,0)
let S=(scale,0,0)
let T=(U.x,0,0)
as A do
  speed 10
  fw 10
end
wait 2`)
    w.advance(500)
    const o = createObservation(w.s, 500)
    for (const names of ['TSBCB', 'CBST']) {
        const points = [...names].map(w.point)
        const run = capture(w.s, () => o.motions(points))
        assert.deepEqual(run.result, points.map(o.motion))
        assert.deepEqual(run.result[names.indexOf('C')].position, [3.5, 3, 0])
        const [plan] = run.all('plan')
        assert.equal(plan.steps, 5)
        assert.equal(plan.required, 3)
        assert.equal(run.all('project').length, 3)
        assert.deepEqual(new Set(run.all('supply')[0].frames), new Set(['A','K'].map(k => 'f' + w.point(k).id)))
    }
    const quiet = capture(w.s, () => o.motions(['S', 'T'].map(w.point)))
    assert.equal(quiet.all('dependencies').length, 1)
    assert.equal(quiet.all('plan').length, 0)
    assert.equal(quiet.all('project').length, 0)
})

test('a pair of independent motions supplies both axis laws and a whole position once', () => {
    const w = walk(`let A
let K
let B
let B.x=A.x+K.x
let B.y=K.x
let B.z=0
let C=(B.x-K.x,A.x,0)
as A do
  speed 10
  fw 10
end
as K do
  speed 4
  fw 4
end
wait 2`)
    for (const t of [0, 1, 500, 999, 1000]) {
        w.advance(t)
        const o = createObservation(w.s, t)
        const points = ['C', 'B', 'C'].map(w.point)
        const run = capture(w.s, () => o.motions(points))
        assert.deepEqual(run.result, points.map(o.motion))
        near(run.result[0].position, [t / 100, t / 100, 0])
        near(run.result[1].position, [14 * t / 1000, t / 250, 0])
        if (t > 0 && t < 1000) {
            assert.equal(run.all('plan').length, 1)
            assert.equal(run.all('supply').length, 1)
            assert.equal(run.all('supply')[0].count, 2)
        }
    }
})

test('a replacement can change the source set without changing the seats', () => {
    const w = walk(`let A
let U
let k=U.y
let S=(k,3,0)
let B=(A.x+S.x,3,0)
let C=(A.x+1,4,0)
as A do
  speed 10
  fw 10
end
wait 0.25
let k=2
wait 0.25
let k=U.y
wait 1`)
    const points = ['C', 'B', 'S', 'C'].map(w.point)
    for (const [time, sources] of [[100, 2], [300, 1], [600, 2]]) {
        w.advance(time)
        const o = createObservation(w.s, time)
        const run = capture(w.s, () => o.motions(points))
        assert.deepEqual(run.result, points.map(o.motion))
        assert.equal(run.all('dependencies')[0].sources, sources)
        assert.equal(run.all('plan').length, 1)
        assert.equal(run.all('supply')[0].count, sources)
        if (time === 600) {
            w.move('U', 0, 8)
            w.advance(time)
            assert.deepEqual(o.motions(points).map(m => m.position[0]), [7, 14, 8, 7])
            assert.deepEqual(run.result.map(m => m.position[0]), [7, 6, 0, 7])
        }
    }
})

test('recording belongs to one world, bounded snapshots outlive the observer, a stale stop cannot cancel a successor', () => {
    const a = walk('let A'), b = walk('let B')
    const old = startWorldFlow(a.s)
    const trace = startWorldFlow(a.s, 2)
    old.stop()
    createObservation(b.s, 0).motion(b.point('B'))
    assert.equal(trace.read().total, 0)
    const observe = () => createObservation(a.s, 0).motion(a.point('A'))
    const result = observe()
    const held = trace.read()
    assert.equal(held.dropped, 1)
    assert.equal(held.events[1].stage, 'answer')
    assert.throws(() => held.events[0].heads.push('f0'), TypeError)
    trace.stop()
    assert.deepEqual(observe(), result)
    a.s.removeChild('host')
    assert.deepEqual(trace.read(), held)
})
