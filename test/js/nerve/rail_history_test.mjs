import test from 'node:test'
import assert from 'node:assert/strict'
import { visitAxis } from '../../../assets/js/nerve/visit-rail.js'
import { handTrace, startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'

function series(rows) {
    const visits = Object.freeze(rows.map(Object.freeze))
    const values = Object.freeze(visits.map(r => r.scalar))
    const witness = { sightings: visits, experiment: { kind: 'detached', standalone: true, ageMs: null, source: 'x', extent: 'finished' } }
    const play = { key: 'A', phase: 'paused', authorized: true, canScrub: true, admittedSource: 'x' }
    return (visitIndex, unit = 1, ghost = null) => {
        const selectedSighting = visits[visitIndex]
        const state = Object.freeze({ phase: 'active', watching: true, following: true, witness, visits, values, ghost,
            visitIndex, selectedSighting, term: { from: 0, to: 1, label: 'x' } })
        const tMs = selectedSighting.atMs
        const axis = visitAxis({ read: () => state, follow: () => true }, { ...play, tMs })
        return { axis, ...axis.trace(tMs, unit, null) }
    }
}

test('one indexed history survives actor changes, gaps, tied encounters and reverse cuts', t => {
    const trace = startHandTrace(null)
    t.after(trace.stop)
    const a = {}, b = {}
    const view = series([
        { seq: 4, atMs: 30, owner: a, scalar: 4, durationMs: 5 },
        { seq: 2, atMs: 20, owner: b, scalar: 2, durationMs: 8 },
        { seq: 1, atMs: 20, owner: a, scalar: 1, durationMs: 10 },
        { seq: 3, atMs: 25, owner: a, scalar: null },
        { seq: 5, atMs: 40, owner: a, scalar: 3 },
    ])
    const cut = (...args) => trace.input('seek', () => view(...args))
    const first = cut(2)
    assert.equal(first.path, 'M20 10h0')
    assert.equal(first.siblings, '')
    assert.equal(first.breath, 'M10 10L20 10')
    assert.equal(first.axis.adjacent(-1), null)
    assert.equal(first.axis.adjacent(1), 25)
    assert.equal(first.axis.stepInstant(1).index, 1)
    const next = cut(1)
    assert.equal(next.path, 'M20 8h0')
    assert.equal(next.siblings, first.path)
    assert.equal(next.breath, 'M10 10L20 10M12 8L20 8')
    assert.equal(cut(4).path, 'M20 10h0M30 4L40 6')
    assert.equal(cut(0).path, 'M20 10h0M30 4h0')
    assert.equal(cut(2).breath, first.breath)
    assert.equal(cut(2, 2).path, 'M10 10h0')
    const ghost = Object.freeze([4, 4, 4, 4, 4])
    assert.ok(cut(2, 2, ghost).ghost)
    assert.equal(cut(1, 2, ghost).siblings, 'M10 10h0')
    assert.deepEqual(trace.read().rows.map(r => r.indexed), [5, 0, 0, 0, 0, 5, 5, 0])
})

test('the trace retains only recent timings and credits the last submitted cue, not a superseded one', () => {
    const turtle = {}
    let time = 2
    const trace = startHandTrace(turtle, () => time, 3)
    try {
        const first = trace.begin('old')
        for (let i = 0; i < 3; i++) {
            trace.input('stepVisit', () => {
                time++
                trace.stage('editorMs')
                trace.paths(7)
                trace.input('follow', () => trace.cue(turtle, 'witness'))
            })
        }
        trace.finish(first, 'ready')
        trace.submitted({})
        assert.ok(trace.read().rows.every(row => row.submitMs == null))
        time++
        trace.submitted(turtle)
        const { total, rows } = trace.read()
        assert.equal(total, 4)
        assert.deepEqual(rows.map(r => [r.id, r.svgChars, r.editorMs, r.submitMs]), [
            [2, 7, 1, undefined], [3, 7, 1, undefined], [4, 7, 1, 2],
        ])
        rows[2].id = 99
        assert.equal(trace.read().rows[2].id, 4)
        assert.throws(() => trace.input('fault', () => { throw new Error('failed') }))
        trace.paths(10)
        assert.equal(trace.read().rows.at(-1).svgChars, 0)
    } finally {
        trace.stop()
    }
    assert.equal(handTrace, null)
})
