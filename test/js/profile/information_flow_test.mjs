import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { handTrace, startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { attachProbe } from '../../../assets/js/turtling/probe.js'
import { followWrites } from '../../../assets/js/editor/binding-passage.js'
import { createInformationFlow, writeFlow } from '../../../assets/js/turtling/profile/information_flow.js'
import { gesture } from './scrub_gesture.mjs'

function edits(mode) {
    const trace = startHandTrace(null, () => 0, 8, createInformationFlow)
    const hand = gesture(8, mode, () => 0)
    try {
        for (const n of [39, 40, 41, 40]) hand.sample(n)
        return trace.read().rows
    } finally {
        hand.dispose()
        trace.stop()
    }
}

const at = (row, stage) => row.flow.find(event => event.stage === stage)

test('a return carries the same evidence, answer and lens, not just the same numbers', () => {
    const [first, next, , back] = edits('mounted')
    const offer = at(next, 'offer'), answer = at(next, 'answer'), view = at(next, 'project')
    assert.equal(offer.reference, at(first, 'offer').reference)
    assert.notEqual(offer.reference, offer.witness)
    assert.equal(at(next, 'record').kind, 'readings')
    assert.equal(at(next, 'record').witness, offer.witness)
    assert.equal(answer.witness, offer.witness)
    assert.equal(view.series, answer.series)
    assert.equal(view.effects, 1)
    assert.deepEqual(at(next, 'follow'), { stage: 'follow', witness: offer.witness, calls: 1, seeds: 8, inspected: 14, moves: 14 })
    assert.equal(back.ticks, 0)
    assert.deepEqual(back.flow.map(e => e.stage), ['offer', 'reuse-answer', 'reuse-view'])
    assert.deepEqual(at(back, 'offer'), offer)
    assert.equal(at(back, 'reuse-answer').series, answer.series)
    assert.equal(at(back, 'reuse-view').lens, view.lens)
})

test('withholding a cached witness exposes re-recording despite zero preview ticks', () => {
    const [, next, , back] = edits('replay')
    assert.equal(back.ticks, 0)
    assert.deepEqual(at(back, 'offer'), at(next, 'offer'))
    const answer = at(back, 'answer'), record = at(back, 'record')
    assert.equal(record.rows, 26)
    assert.equal(record.origin, 'editor')
    assert.equal(answer.input, null)
    assert.equal(answer.witness, record.witness)
    assert.notEqual(answer.witness, at(back, 'offer').witness)
    assert.notEqual(answer.witness, at(next, 'answer').witness)
    assert.equal(at(back, 'follow').inspected, 14)
    assert.equal(at(back, 'project').series, answer.series)
})

test('parentheses expose more selectable spans, not more write-to-reader pairs', () => {
    for (const [expr, reads] of [['n', 1], ['(((n)))', 4], ['(n)+(n)', 4]]) {
        const flow = writeFlow(recordTerms('fn n 3\nfw ' + expr))
        assert.equal(flow.reads, reads)
        assert.equal(flow.readerPairs, 1)
        assert.equal(flow.unread, 0)
    }
})

test('the loop count is read once, even if the body is never entered', () => {
    for (const readingsOnly of [true, false]) for (const [head, steps] of [['loop n', 3], ['for (n-3)', 0]]) {
        const source = 'fn n 3\n  ' + head + ' do\n fw 1\nend'
        const result = evaluateCandidate(source, { witness: { terms: true, readingsOnly } })
        const w = result.witness ?? result.readings
        assert.equal(result.terminalPose.position[0], steps)
        const read = w.sightings[1].terms.find(t => t.write)
        assert.equal(read.write, w.sightings[0].writes[0])
        assert.equal(source.slice(read.from, read.to), 'n')
        const flow = writeFlow(w)
        assert.equal(flow.unread, 0)
        assert.equal(flow.readerPairs, 1)
        assert.equal(flow.links[0].to, 2)
    }
    const condition = writeFlow(recordTerms('fn n 3\nloop until n==n do\n fw 1\nend'))
    assert.equal(condition.unobservedLoops, 1)
    assert.equal(condition.unread, null)
})

test('same-valued writes stay distinct; a captured write passes twice through the rule', () => {
    const source = 'fn n 38\nfn f(x) n+x\nfn n 38\nfn d f(f(1))\nfw d'
    for (const readingsOnly of [false, true]) {
        const { witness, readings } = evaluateCandidate(source, { witness: { terms: true, readingsOnly } })
        const flow = writeFlow(witness ?? readings)
        assert.equal(flow.unread, 1)
        assert.deepEqual(flow.firstUnread, { line: 3, seq: 2 })
        assert.deepEqual(flow.links, [
            { from: 1, via: 2, to: 4, reads: 2, firstWrite: 0, firstRead: 3 },
            { from: 4, via: null, to: 5, reads: 1, firstWrite: 3, firstRead: 4 },
        ])
    }
})

test('a write still waiting for its reader is not an unused write', () => {
    const source = 'fn d 7\nfw d\nfn e 8\nwait 1\nfw e'
    for (const readingsOnly of [false, true]) {
        const read = ageMs => {
            const { witness, readings } = evaluateCandidate(source, { ageMs, witness: { terms: true, readingsOnly } })
            return writeFlow(witness ?? readings)
        }
        const early = read(500)
        assert.equal(early.reads, 1)
        assert.equal(early.writes, 2)
        assert.equal(early.incomplete, true)
        assert.equal(early.unread, null)
        assert.equal(early.firstUnread, null)
        const later = read(1500)
        assert.equal(later.reads, 2)
        assert.equal(later.unread, 0)
    }
})

test('missing evidence is not an unused write; a bounded display still counts all observed reads', () => {
    const source = 'fn n 42\n' + 'fw n\n'.repeat(30)
    const read = maxSightings => writeFlow(evaluateCandidate(source, { witness: { terms: true, maxSightings } }).witness)
    const cut = read(1)
    assert.equal(cut.incomplete, true)
    assert.equal(cut.unread, null)
    assert.equal(cut.firstUnread, null)
    const all = read(64)
    assert.equal(all.reads, 30)
    assert.equal(all.links.length, 24)
    assert.equal(all.omittedReads, 6)
    assert.equal(all.unread, 0)
})

test('a second publication cannot borrow a draw from the first, or from a surviving witness change', () => {
    const turtle = {}
    let now = 0
    const trace = startHandTrace(turtle, () => ++now, 8, createInformationFlow)
    try {
        const row = trace.begin('scrub')
        const result = { status: 'ready', witness: {}, cue: {} }
        const first = {}, second = {}
        trace.run(row, () => {
            trace.offer(result)
            trace.cue(turtle, 'number-scrub', first)
        })
        const beforeDraw = trace.read().rows[0]
        trace.submitted(turtle)
        assert.equal(beforeDraw.flow[1].submitMs, undefined)
        assert.ok(trace.read().rows[0].submitMs > 0)
        trace.run(row, () => {
            trace.offer(result, { baseline: { witness: {} } })
            trace.cue(turtle, 'number-scrub', second, first)
            trace.cue(turtle, 'witness', null, {})
        })
        trace.finish(row, 'ready')
        assert.equal(trace.read().rows[0].submitMs, undefined)
        trace.input('scrub-cancel', () => trace.cue(turtle, 'number-scrub', null, second))
        trace.submitted(turtle)
        const [preview, cancel] = trace.read().rows
        const [a, painted, b, unseen, restore] = preview.flow
        assert.equal(a.cue, b.cue)
        assert.deepEqual([a.offer, painted.offer, b.offer, unseen.offer], [1, 1, 2, 2])
        assert.ok(painted.submitMs >= a.publishMs && painted.submitMs < b.publishMs)
        assert.equal(unseen.previous, painted.paint)
        assert.equal(unseen.submitMs, undefined)
        assert.equal(preview.submitMs, undefined)
        assert.ok(restore.submitMs > b.publishMs)
        assert.equal(cancel.flow[0].previous, unseen.paint)
        assert.equal(cancel.flow[0].paint, null)
        assert.ok(cancel.flow[0].submitMs > 0)
    } finally { trace.stop() }
})

test('the shell probe folds repeated walks over one witness without hiding the next handoff', () => {
    const prior = globalThis.window
    globalThis.window = {}
    const detach = attachProbe({}, {})
    try {
        window.__probe.hand('flow')
        handTrace.input('selection', () => {
            const witness = recordTerms('fn n 5\nfw n')
            const writes = witness.sightings[0].writes
            for (let i = 0; i < 100; i++) followWrites(witness, writes)
            recordTerms('fw 1')
        })
        const snapshot = window.__probe.hand(false)
        const [record, follow, next] = snapshot.rows[0].flow
        assert.deepEqual(follow, { stage: 'follow', witness: record.witness, calls: 100, seeds: 100, inspected: 100, moves: 100 })
        assert.notEqual(record.witness, next.witness)
        assert.equal(handTrace, null)
        assert.equal(window.__probe.hand(), null)
    } finally {
        detach()
        if (prior === undefined) delete globalThis.window
        else globalThis.window = prior
    }
})

test('only an armed, live hand receives bounded events; snapshots keep neither source nor mutable aliases', () => {
    const record = () => recordTerms('fn privateName 314159\nfw privateName')
    const plain = startHandTrace(null)
    try {
        plain.input('edit', record)
        assert.equal(plain.read().rows[0].flow, undefined)
    } finally { plain.stop() }
    const trace = startHandTrace(null, () => 0, 1, createInformationFlow)
    try {
        const old = trace.begin('old')
        trace.input('edit', () => {
            for (let i = 0; i < 40; i++) trace.flow.offer({}, null)
        })
        trace.run(old, record)
        assert.equal(trace.read().rows[0].omittedEvents, 8)
        trace.input('fresh', record)
        record()
        const snapshot = trace.read()
        assert.doesNotMatch(JSON.stringify(snapshot), /privateName|314159/)
        const { flow } = snapshot.rows[0]
        assert.throws(() => { flow[0].links[0].from = 9 }, TypeError)
        flow.length = 0
        assert.equal(trace.read().rows[0].flow.length, 1)
    } finally { trace.stop() }
})
