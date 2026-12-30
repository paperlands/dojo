import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { handTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { inventory, profile, references, route } from '../../../assets/js/turtling/profile/observatory_model.js'
import { captureFrames, startFrameTrace } from '../../../assets/js/turtling/profile/trace_spans.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { walk } from '../laws/walk.mjs'

test('a lens follows roles, not stage names, counts, or matching numbers', () => {
    const event = {
        stage: 'crossing', frame: 3, sources: 4,
        roles: {
            from: { operands: ['f3', 'r3', 'f3', '…'], other: null },
            to: { place: 'p3' }, about: { definition: 'd3' },
        },
    }
    assert.deepEqual(route(event), [['f3', 'r3'], ['p3']])
    assert.deepEqual(references(event), new Map([['d3', 'definition'], ['f3', 'operands'], ['r3', 'operands'], ['p3', 'place']]))
    assert.deepEqual(route({ ...event, stage: 'submit', lane: 'hand' }), route(event))
    assert.equal(route({ stage: 'submit', paint: 3, frame: 3, from: 'x', to: 'y' }), null)
    assert.equal(references({ lane: 'world', stage: 'dependencies', frames: 3, sources: 1 }).size, 0)
})

test('equal numbers do not join identities; only the measured draw links to submission', t => {
    const turtle = { scheduler: walk('let A').s, _frameSeq: 3 }
    const trace = startObservatory(turtle)
    t.after(trace.stop)
    handTrace.begin('first')
    handTrace.begin('second')
    handTrace.input('scrub', () => {
        const paint = {}
        handTrace.offer({ cue: {} })
        handTrace.offer({ cue: {} })
        handTrace.offer({ cue: paint })
        handTrace.cue(turtle, 'number-scrub', paint)
        handTrace.cue(turtle, 'witness', paint)
    })
    handTrace.submitted(turtle)
    const [submit, witness] = trace.read().events.filter(e => e.stage === 'submit')
    assert.deepEqual(new Set(references(submit).keys()), new Set(['h3', 'h3.3', 'v3', 'o3']))
    assert.deepEqual(route(submit), [['o3'], ['v3']])
    assert.ok(!references(witness).has('h3.3'))
})

test('a failed read names the frame, not a produced pose', t => {
    const w = walk('let A\nlet B=(A.x+1,3,0)\nlet B.x<=4\nas A do\n speed 10\n fw 10\nend\nwait 2')
    w.advance(301)
    const trace = startObservatory({ scheduler: w.s })
    t.after(trace.stop)
    const b = w.point('B')
    assert.equal(createObservation(w.s, 301).motion(b), null)
    const { events } = trace.read()
    const ask = events.find(e => e.stage === 'ask')
    const answer = events.find(e => e.stage === 'answer')
    assert.equal(answer.frame, b.id)
    assert.equal(references(answer).get('f' + b.id), 'frame')
    assert.deepEqual(route(answer), [['w' + ask.worldSeq], []])
})

test('a finish closes compute, not the life of a hand; a later offer cannot borrow a receipt', t => {
    const turtle = { scheduler: walk('let A').s }
    let time = 0
    const trace = startObservatory(turtle, { now: () => time })
    t.after(trace.stop)
    const row = handTrace.begin('scrub')
    handTrace.finish(row, 'ready')
    const paint = {}
    function draw(at, fn) {
        time = at - 1
        handTrace.run(row, fn)
        time = at
        handTrace.submitted(turtle)
        return profile(trace.read().events)
    }
    const first = draw(6, () => {
        handTrace.offer({ cue: paint })
        handTrace.cue(turtle, 'number-scrub', paint)
    })
    assert.equal(first.gestures[0].submit, 6)
    const receipt = trace.read().events.at(-1)
    assert.equal(profile([receipt]).gestures[0].submit, undefined)
    const cleared = draw(7, () => handTrace.cue(turtle, 'number-scrub', null, paint))
    assert.equal(cleared.gestures[0].submit, undefined)
    const summary = draw(10, () => {
        handTrace.offer({ cue: paint })
        handTrace.cue(turtle, 'witness', paint)
    })
    assert.equal(summary.gestures[0].submit, undefined)
    assert.equal(summary.submissions, 1)
    assert.equal(summary.offers, 2)
    assert.equal(first.gestures[0].submit, 6)
})

test('inventory is detached and does not request world poses or inject new observations', () => {
    const w = walk('let A\nlet B = (A.x+1,3,0)\nas A do\n speed 10\n fw 10\nend\nwait 2')
    w.advance(500)
    const turtle = { scheduler: w.s }
    const recorder = startObservatory(turtle)
    try {
        const a = w.point('A'), b = w.point('B')
        const world = inventory(turtle)
        const record = world.frames.find(f => f.name === 'B')
        assert.ok(record.driven)
        assert.notEqual(record.local, b.transform.deref().position)
        assert.ok(world.laws.some(law => law.endpoints.includes(record.id)))
        assert.equal(recorder.read().total, 0)
        assert.deepEqual(createObservation(w.s, 500).motion(b).position, [6, 3, 0])
        const evidence = recorder.read()
        assert.equal(profile(evidence.events).projections, 1)
        for (const e of evidence.events) {
            const refs = references(e)
            for (const id of route(e)?.flat() ?? []) assert.ok(refs.has(id), e.stage + ' ' + id)
        }
        inventory(turtle)
        assert.deepEqual(recorder.read(), evidence)
        w.advance(1200)
        assert.equal(world.frames.find(f => f.id === 'f' + a.id).state, 'moving')
    } finally {
        recorder.stop()
    }
})

test('frame timing is bounded, observes only work inside the draw, and never reuses an old view id', () => {
    let t = 0
    const turtle = {
        scheduler: {}, _frameSeq: 0,
        _drawCues() { t += 3 },
        onFrame(skip) {
            t += 2
            if (skip) return
            this._frameSeq++
            this._drawCues()
            this._drawCues()
        },
    }
    const original = turtle.onFrame
    const timings = captureFrames(turtle, () => t)
    turtle._drawCues()
    turtle.onFrame()
    const first = timings.read()
    assert.deepEqual(first.recent, [{ id: 1, at: 3, duration: 8, spans: { 'cue-draw': 6 } }])
    turtle.onFrame(true)
    assert.equal(timings.read().recent[0].id, null)
    for (let i = 0; i < 120; i++) turtle.onFrame()
    assert.equal(timings.read().recent.length, 120)
    assert.equal(timings.read().total, 122)
    assert.equal(first.recent.length, 1)
    turtle.scheduler = {}
    turtle.onFrame()
    assert.equal(turtle.onFrame, original)
    const stop = startFrameTrace(turtle)
    const traced = turtle.onFrame
    timings.stop()
    assert.equal(turtle.onFrame, traced)
    stop()
    assert.equal(turtle.onFrame, original)
})
