import assert from 'node:assert/strict'
import test from 'node:test'
import { at } from '../laws/harness.mjs'
import { drawing } from './force_journey.mjs'
import { handTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { experience } from '../../../assets/js/turtling/profile/world_flow.js'
import { followJourney } from '../../../assets/js/turtling/profile/journey.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'

function setup(t, score) {
    const run = drawing(score)
    t.after(run.dispose)
    return { ...run, input: experience(run.scheduler) }
}

test('two pointer samples share one wake batch; only the admitted result reaches the line', t => {
    const { scheduler, actor, input, view, trace } = setup(t, 'let P=(pointer.x,pointer.y,0)\nlet V=[40,P.x,0]\nwait 2')
    const pointer = scheduler.ambients.mount('pointer')
    pointer.update(at(0))
    view.seekTo(500)
    const move = x => input.pointer('live', 'canvas', 'mouse', () => pointer.update(at(x)))
    move(2)
    move(3)
    const held = trace.read()
    scheduler.tick(500)
    view.flush()
    assert.deepEqual(actor.sheet.marks.get('vector:V').to, [40, 3, 0])
    assert.doesNotMatch(inspectCapture(held, 'journey pointer'), /react ·/)
    const capture = JSON.parse(JSON.stringify(trace.read()))
    assert.deepEqual(capture.gaps, [])
    const samples = capture.events.filter(e => e.stage === 'pointer')
    assert.equal(samples.length, 2)
    const groups = samples.map(e => followJourney(capture.events, e.roles.to.pointer))
    for (const group of groups) {
        assert.equal(group.filter(e => e.stage === 'pointer').length, 1)
        assert.equal(group.find(e => e.stage === 'react').count, 2)
        const queued = group.find(e => e.stage === 'queue')
        const mark = group.find(e => e.stage === 'mark')
        assert.equal(mark.roles.about.obligation, queued.obligation)
        assert.equal(group.find(e => e.stage === 'reconcile').mark, mark.mark)
        assert.equal(group.filter(e => e.stage === 'publish').length, 1)
    }
    assert.equal(groups[0].at(-1), groups[1].at(-1))
    assert.match(inspectCapture(capture, 'journey pointer'), /2 wakes together/)
    move(3)
    assert.doesNotMatch(inspectCapture(trace.read(), 'journey pointer'), /queue|reconcile|wake/)
})

test('interrupted scopes unwind and an independent move of the same point does not join a grip', t => {
    const { scheduler, actor, input, view, trace } = setup(t, 'let A\nlet B=(A.x+1,0,0)\nwait 2')
    view.seekTo(500)
    const a = actor.children.get('A')
    const move = x => scheduler.requestMotion(a, at(x), scheduler.motionRevision)
    input.capture(a)
    assert.throws(() => input.motion(() => { move(2); throw Error('lost grip') }), /lost grip/)
    input.release(true, false, false)
    move(3)
    scheduler.tick(500)
    const { events } = trace.read()
    const grip = events.find(e => e.stage === 'grip').roles.to.grip
    const rows = followJourney(events, grip)
    assert.equal(rows.filter(e => e.stage === 'request').length, 1)
    assert.equal(rows.find(e => e.stage === 'skip').status, 'no-revision')
    assert.ok(rows.some(e => e.status === 'cancel'))
    assert.ok(events.some(e => e.stage === 'publish'))
    assert.ok(!rows.some(e => e.stage === 'publish'))
    trace.stop()
    assert.equal(experience(scheduler), undefined)
})

test('seeking inside a hold reports the observed window separately from the serviced frontier', t => {
    const { view, trace } = setup(t, 'speed 10\nfw 10')
    view.seekTo(800)
    const token = { id: 7, witness: () => true }
    assert.ok(view.hold(token))
    const seek = lease => handTrace.input('seek', () => view.seekTo(300, { quiet: true, lease }))
    assert.equal(seek(8), false)
    assert.match(inspectCapture(trace.read(), 'journey seek'), /refused → 300ms · frontier 800ms/)
    assert.equal(seek(7), true)
    assert.equal(view.playhead, 800)
    assert.equal(view.observedAt, 300)
    const held = trace.read()
    assert.match(inspectCapture(held, 'journey seek'), /accepted → 300ms · window 300ms \/ H 800ms/)
    const sample = held.events.findLast(e => e.stage === 'sample')
    assert.equal(sample.time, 300)
    assert.equal(sample.hand, 2)
    assert.equal(sample.roles.about.seek, held.events.findLast(e => e.stage === 'seek').roles.from.seek)
    assert.ok(view.releaseHold(token))
    assert.equal(trace.read().events.at(-1).status, 'release')
    assert.deepEqual(held.gaps, [])
})

test('a scrub receipt can reach the measured view, never another hand sharing the draw', t => {
    const { turtle, input, trace } = setup(t, 'let A')
    turtle._frameSeq = 42
    handTrace.input('scrub', () => {
        const paint = {}
        handTrace.offer({ cue: paint })
        handTrace.cue(turtle, 'number-scrub', paint)
    })
    handTrace.input('unrelated', () => handTrace.cue(turtle, 'witness', {}))
    input.view(42, null, false, null, { status: 'ready' }, trace.read().total)
    handTrace.submitted(turtle)
    const capture = trace.read()
    const rows = followJourney(capture.events, 'h1')
    assert.ok(rows.some(e => e.stage === 'view' && e.roles.to.render === 'v42'))
    assert.ok(rows.every(e => e.hand !== 2))
    assert.equal(rows.filter(e => e.stage === 'submit').length, 1)
    assert.match(inspectCapture(capture, 'journey scrub'), /submit · number-scrub/)
    assert.deepEqual(trace.read(), capture)
})
