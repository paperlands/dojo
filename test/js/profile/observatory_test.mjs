import assert from 'node:assert/strict'
import test from 'node:test'
import { walk } from '../laws/walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { handTrace, startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { startWorldFlow, worldFlow } from '../../../assets/js/turtling/profile/world_flow.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { inventory, profile, recurrences, references, route } from '../../../assets/js/turtling/profile/observatory_model.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { tracePath } from '../../../assets/js/turtling/profile/paths.js'
import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { gesture } from './scrub_gesture.mjs'

function observe(t, options) {
    const w = walk('let A\nlet k=A.x+1\nlet B=(k,3,0)\nwait 2')
    w.advance(500)
    const turtle = { scheduler: w.s }
    const trace = startObservatory(turtle, options)
    t.after(trace.stop)
    return { w, turtle, ...trace }
}

function frozenTree(value) {
    if (value && typeof value === 'object') {
        assert.ok(Object.isFrozen(value))
        for (const child of Object.values(value)) frozenTree(child)
    }
}

test('a new crossing is navigable after export; missing or opaque inputs cannot become identities', t => {
    const { w, read } = observe(t, { capacity: 2 })
    const trace = worldFlow(w.s.root)
    const source = Object.freeze(['a1', 'a2', '…'])
    const opaque = {}
    trace.emit('unrelated', {})
    trace.emit('crossing', { source }, e => ({
        from: { feeders: e.source }, to: { sink: 'z1' }, about: { unsafe: opaque },
    }))
    trace.emit('echo', {}, () => ({ from: { sample: 'z1' } }))
    const held = read()
    frozenTree(held)
    assert.ok(!Object.isFrozen(opaque))
    const saved = JSON.parse(JSON.stringify(held))
    const [crossing] = saved.events
    assert.deepEqual(route(crossing), [['a1', 'a2'], ['z1']])
    assert.deepEqual([...references(crossing).keys()], ['a1', 'a2', 'z1'])
    const { matches, gaps } = recurrences(saved, e => e.seq === 2, e => e.seq === 3)
    assert.deepEqual(matches, [{ id: 'z1', role: 'sample', prior: 2, next: 3 }])
    assert.deepEqual(new Set(gaps), new Set(['field-omitted', 'inputs-truncated', 'ring-evicted']))
})

test('scope follows actual execution, not the last hand; wall clock and playhead stay distinct', t => {
    const { w, read } = observe(t, { now: () => 10 })
    const other = walk('let A')
    const row = handTrace.begin('scrub')
    handTrace.run(row, () => w.move('A', 2, 0))
    handTrace.finish(row, 'done')
    w.advance(500)
    const motion = () => createObservation(w.s, 500).motion(w.point('B'))
    assert.deepEqual(motion().position, [3, 3, 0])
    const { events, gaps, total } = read()
    assert.deepEqual(gaps, [])
    assert.ok(events.every((e, i) => e.seq === i + 1 && e.at === 10))
    const at = stage => events.find(e => e.stage === stage)
    assert.equal(at('write').time, 500)
    assert.equal(at('queue').hand, row.id)
    assert.equal(at('reply').request, at('request').worldSeq)
    const [scalar, place] = events.filter(e => e.stage === 'readout')
    assert.deepEqual(route(scalar), [['f' + w.point('A').id], ['r' + scalar.node]])
    assert.equal(references(scalar).get('d' + scalar.definition), 'definition')
    assert.deepEqual(route(place), [['r' + scalar.node], ['r' + place.node]])
    assert.deepEqual(route(at('queue')), [['r' + place.node], [at('queue').obligation]])
    assert.equal(references(at('queue')).get('f' + w.point('B').id), 'target')
    assert.equal(at('publish').obligation, at('queue').obligation)
    assert.deepEqual(route(at('request')), [[], ['w' + at('request').worldSeq]])
    assert.deepEqual(route(at('reply')), [['w' + at('request').worldSeq], []])
    const reply = tracePath({ events, gaps }, 'upstream #' + at('reply').seq)
    assert.ok(reply.rows.includes(at('request')))
    assert.ok(!reply.rows.includes(at('queue')))
    assert.equal(at('publish').hand, null)
    assert.equal(at('answer').request, at('ask').worldSeq)
    assert.ok(at('finish').seq < at('publish').seq)
    createObservation(other.s, 0).motion(other.point('A'))
    assert.equal(read().total, total)
    const nested = handTrace.begin('nested')
    handTrace.run(row, () => {
        handTrace.run(nested, motion)
        motion()
    })
    assert.deepEqual(read().events.filter(e => e.stage === 'ask').map(e => e.hand), [null, nested.id, row.id])
})

test('two identical questions at one instant own separate work, not each other’s projections', t => {
    const w = walk('let A\nlet k=A.x*A.x\nlet B=(k,3,0)\nas A do\n speed 4\n fw 4\nend\nwait 2')
    w.advance(500)
    const trace = startObservatory({ scheduler: w.s }, { local: true, now: () => 0 })
    t.after(trace.stop)
    const eye = createObservation(w.s, 500)
    const ask = () => eye.motions([w.point('A'), w.point('B')])
    const first = ask()
    assert.deepEqual(first[1].position, [4, 3, 0])
    const boundary = trace.read().total
    assert.deepEqual(ask(), first)
    const cut = JSON.parse(JSON.stringify(trace.read()))
    const batch = cut.events.slice(0, boundary)
    assert.ok(batch.some(e => e.stage === 'project'))
    const start = '#' + batch[0].seq
    assert.deepEqual(tracePath(cut, 'downstream ' + start + ' direct').rows, [batch[0], batch.at(-1)])
    assert.deepEqual(tracePath(cut, 'downstream ' + start).rows.map(e => e.seq), batch.map(e => e.seq))
    assert.deepEqual(tracePath(cut, 'upstream #' + boundary).rows, batch)
    assert.deepEqual(tracePath(cut, 'between ' + start + ' #' + boundary).rows, batch)
    assert.deepEqual(tracePath(cut, 'upstream #' + boundary + ' direct').rows, [batch[0], batch.at(-1)])
    const projection = batch.find(e => e.stage === 'project')
    assert.deepEqual(tracePath(cut, 'upstream #' + projection.seq).rows, [batch[0], projection])
})

test('a denied shared projection belongs to the failed answer but not the next question', t => {
    const w = walk('let U\nlet clock\nlet c=(clock.x,0)\nlet c.x<=10\nlet twin=(c.x,0)\nas clock do\n speed 10\n fw 40\nend\nwait 5')
    w.advance(2000)
    const trace = startObservatory({ scheduler: w.s }, { local: true })
    t.after(trace.stop)
    const subjects = [w.point('U'), w.point('c'), w.point('twin')]
    assert.equal(createObservation(w.s, 2000).motions(subjects), null)
    assert.equal(createObservation(w.s, 2001).motions(subjects), null)
    const cut = JSON.parse(JSON.stringify(trace.read()))
    const [failed, unmatched] = cut.events.filter(e => e.stage === 'answer')
    assert.equal(failed.status, 'unavailable')
    assert.equal(unmatched.status, 'unmatched-instant')
    const ancestors = e => tracePath(cut, 'upstream #' + e.seq).rows.map(r => r.stage)
    assert.ok(ancestors(failed).includes('deny'))
    assert.equal(failed.frame, w.point('c').id)
    assert.ok(tracePath(cut, 'upstream #' + failed.seq).rows.some(e => e.stage === 'support' && e.frame === w.point('U').id))
    const world = inventory({ scheduler: w.s })
    assert.doesNotMatch(inspectCapture({ ...cut, world }, 'why U'), /Refusals \(/)
    assert.deepEqual(ancestors(unmatched), ['ask', 'answer'])
    assert.equal(profile(cut.events).refusals, 3)
})

test('a guard can refuse a projection and a proposal separately without changing the committed pose', t => {
    for (const motion of ['speed 10\n fw 40', 'wait 4\n jmpto 40 0']) {
        const w = walk(`let clock
let breeze
let twin=(clock.x,breeze.y)
let twin.x<=20
as clock do
 ${motion}
end
as breeze do
 speed 1
 fw 5
end
wait 4
goto twin`)
        const turtle = { scheduler: w.s }
        const trace = startObservatory(turtle, { local: true })
        t.after(trace.stop)
        w.advance(5100)
        const cut = { ...trace.read(), world: inventory(turtle) }
        const report = inspectCapture(cut, 'why twin')
        assert.match(report, /0, 0, 0 · committed/)
        assert.match(report, /Refusals \(2\)/)
        assert.match(report, /#\d+ propose · contradiction/)
        assert.match(report, /#\d+ deny · coordinate/)
        assert.equal(profile(cut.events).refusals, 2)
    }
})

test('read is passive; submission appends evidence without rewriting the offer or an earlier snapshot', t => {
    let clock = 0
    const { turtle, read } = observe(t, { now: () => ++clock })
    const first = {}, second = {}
    handTrace.input('scrub', () => {
        handTrace.stage('editorMs')
        handTrace.offer({ status: 'ready', cue: first })
        handTrace.cue(turtle, 'number-scrub', first)
        handTrace.offer({ status: 'ready', cue: second })
        handTrace.cue(turtle, 'number-scrub', second, first)
    })
    const before = read(), held = clock
    assert.deepEqual(read(), before)
    assert.equal(held, clock)
    handTrace.submitted(turtle)
    const { events } = read()
    assert.deepEqual(events.slice(0, -1), before.events)
    const [a, b] = events.filter(e => e.stage === 'cue')
    const submit = events.at(-1)
    assert.notEqual(a.paint, b.paint)
    assert.equal(a.paint, b.previous)
    assert.equal(references(b).get('o' + a.paint), 'previous')
    assert.deepEqual(route(b), [['h1.2'], ['o' + b.paint]])
    assert.deepEqual(route(submit), [['o' + b.paint], []])
    assert.equal(submit.stage, 'submit')
    assert.equal(submit.paint, b.paint)
    assert.equal(submit.offer, 2)
    assert.equal(submit.submitMs, submit.at - events[0].at)
    assert.equal(events[1].elapsed, events[1].at - events[0].at)
    assert.equal(events.at(-2).finishMs, events.at(-2).at - events[0].at)
    assert.equal(before.events.some(e => e.stage === 'submit'), false)
})

test('submit uses only the draw owner’s actual frame, never an offer timestamp or a previous draw', t => {
    const { turtle, read } = observe(t, { now: () => 7 })
    for (const frame of [42, undefined, NaN, Infinity, 0]) {
        turtle._frameSeq = 41
        handTrace.input('scrub', () => {
            const paint = {}
            handTrace.offer({ cue: paint, status: 'ready' })
            handTrace.cue(turtle, 'number-scrub', paint)
            handTrace.cue(turtle, 'witness', {})
        })
        handTrace.submitted({ _frameSeq: 99 })
        turtle._frameSeq = frame
        handTrace.submitted(turtle)
    }
    const submissions = read().events.filter(e => e.stage === 'submit')
    assert.deepEqual(submissions.map(e => e.frame), [42, 42, undefined, undefined, undefined, undefined, undefined, undefined, 0, 0])
    assert.ok(submissions.slice(2, 8).every(e => !Object.hasOwn(e, 'frame')))
})

test('real return gesture identifies the same witness and lens; detached links survive disposal', t => {
    const { read, stop } = observe(t, { now: () => 0 })
    const hand = gesture(8, 'mounted', () => 0)
    try {
        for (const n of [39, 40, 41, 40]) hand.sample(n)
        const held = read()
        const at = (id, stage) => held.events.find(e => e.hand === id && e.stage === stage)
        assert.equal(at(2, 'record').witness, at(4, 'offer').witness)
        assert.equal(at(2, 'project').lens, at(4, 'reuse-view').lens)
        const { matches, gaps } = recurrences(held, e => e.hand === 2, e => e.hand === 4)
        assert.deepEqual(gaps, [])
        const lens = matches.find(m => m.role === 'lens')
        assert.deepEqual(lens, { role: 'lens', id: 'o' + at(2, 'project').lens,
            prior: at(2, 'project').seq, next: at(4, 'reuse-view').seq })
        assert.ok(at(2, 'record').links.length > 0)
        frozenTree(held)
        assert.deepEqual(JSON.parse(JSON.stringify(held)), held)
        stop()
        assert.deepEqual(read(), { ...held, active: false })
    } finally { hand.dispose() }
})

test('streaming captures each crossing beyond the legacy row cap; distinguish loss from a short history', t => {
    const { w, read } = observe(t, { capacity: 45 })
    const a = w.point('A')
    handTrace.input('edit', () => {
        for (let i = 0; i < 40; i++) handTrace.flow.follow(a, 1, i, 1)
    })
    const held = read()
    assert.equal(held.events.filter(e => e.stage === 'follow').length, 40)
    assert.deepEqual(held.gaps, [])
    createObservation(w.s, 500).motions(Array(40).fill(a))
    handTrace.input('edit', () => recordTerms('fn n 42\n' + 'fw n\n'.repeat(30)))
    const { events, dropped, total, gaps } = read()
    assert.equal(dropped, total - 45)
    assert.equal(events[0].seq, dropped + 1)
    assert.ok(gaps.includes('ring-evicted'))
    assert.ok(gaps.includes('inputs-truncated'))
    assert.ok(gaps.includes('links-truncated'))
    assert.equal(held.events[0].seq, 1)
})

test('opaque values, invalid numbers, throwing clocks and frozen containers cannot leak into evidence', t => {
    const { read } = observe(t, { now: () => { throw new Error('no clock') } })
    let accesses = 0
    const opaque = Object.freeze({ get object() { accesses++; throw new Error('not passive') } })
    for (const value of [opaque, Object.freeze([opaque]), Symbol(), Infinity, 3n]) {
        handTrace.input(value, () => handTrace.offer({ status: value }))
    }
    const held = read()
    assert.ok(held.gaps.includes('clock-unavailable'))
    assert.ok(held.gaps.includes('field-omitted'))
    assert.equal(accesses, 0)
    assert.deepEqual(JSON.parse(JSON.stringify(held)), held)
})

test('an expired or interrupted hand does not capture later independent work', t => {
    const { w, read } = observe(t, { capacity: 2 })
    const old = handTrace.begin('scrub')
    handTrace.begin('next')
    handTrace.begin('latest')
    const answer = () => createObservation(w.s, 500).motion(w.point('A'))
    handTrace.run(old, answer)
    const fault = new Error('interrupted')
    assert.throws(() => handTrace.input('edit', () => { throw fault }), error => error === fault)
    answer()
    const { events, gaps } = read()
    assert.ok(gaps.includes('missing-hand'))
    assert.ok(gaps.includes('interrupted-hand'))
    assert.ok(events.every(e => e.hand === null))
    assert.equal(events.at(-1).stage, 'answer')
})

test('identity ends at a scheduler boundary, even when swapping only the root', t => {
    const { turtle, read, w } = observe(t)
    handTrace.input('before', () => {})
    const first = read()
    turtle.scheduler = walk('let B').s
    handTrace.input('after', () => {})
    assert.deepEqual(read(), { ...first, active: false, gaps: ['scheduler-changed'] })
    assert.equal(worldFlow(w.s.root), undefined)
    assert.equal(handTrace, null)
    turtle.scheduler = { root: {} }
    const next = startObservatory(turtle)
    t.after(next.stop)
    turtle.scheduler.root = {}
    assert.notEqual(next.read().session, first.session)
    assert.equal(next.read().active, false)
})

test('conflicts and invalid options leave existing traces alone; stale stop cannot close a successor', t => {
    const { turtle, read, stop } = observe(t)
    assert.throws(() => startObservatory(turtle), /active recorder/)
    const world = startWorldFlow(turtle.scheduler)
    t.after(world.stop)
    const hand = startHandTrace(turtle)
    t.after(hand.stop)
    assert.deepEqual(read().gaps, ['recorder-replaced'])
    stop()
    assert.equal(handTrace, hand)
    assert.ok(world.active)
    hand.stop()
    assert.throws(() => startObservatory(turtle), /active recorder/)
    world.stop()
    for (const capacity of [0, -1, 1.5, 65537]) assert.throws(() => startObservatory(turtle, { capacity }), RangeError)
    assert.throws(() => startObservatory({ scheduler: { root: 1 } }), /scheduler/)
    assert.equal(handTrace, null)
    assert.equal(worldFlow(turtle.scheduler.root), undefined)
})
