import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { createWalkDisplay } from '../../../assets/js/hooks/shell/walk-display.js'
import { applyCheckedSplice, createSourceSnapshot } from '../../../assets/js/turtling/trial_reading.js'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { createVisitComparison, scrubWitness } from '../../../assets/js/editor/visit-comparison.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { matchesPlayback, readersOf, unfold } from '../../../assets/js/turtling/witness.js'
import { startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

const source = () => createSourceSnapshot('loop 3 do\n fw 5\n wait 1\nend\nfw 2')
const edit = (snapshot, insert) => applyCheckedSplice(snapshot, { from: 5, to: 6, expectedText: '3', insert }).edit

function rig() {
    const frames = new Set(), seen = []
    let time = 0, captures = 0
    const preview = createWalkPreview({
        getAmbients() { captures++; return [] },
        clock: () => time += 10,
        requestFrame(fn) { frames.add(fn); return fn },
        cancelFrame: fn => frames.delete(fn),
        canPreview: () => true,
        publish: (result, edit) => seen.push({ result, edit }),
    })
    const tick = () => {
        assert.equal(frames.size, 1)
        const [fn] = frames
        frames.delete(fn)
        fn()
    }
    return { preview, frames, seen, tick, captures: () => captures }
}

test('only the current measured reading can cross a release; the thread never crosses with it', () => {
    const visibility = []
    let displayed
    const display = createWalkDisplay({
        key: 'test', now: () => 100, reducedMotion: () => false,
        turtle: { setCue: (_, cue) => { displayed = cue } },
        onVisibilityChange: event => visibility.push(event.visible),
    })
    const leg = { from: [0, 0, 0], to: [50, 0, 0] }
    const reading = {
        cue: { segments: [leg] }, measure: { kind: 'distance', ...leg },
        diff: { status: 'ready', ink: { status: 'ready', added: [leg], removed: [] } },
    }
    display.move(10, 10)
    display.show('A', 'fw 50', reading, { hit: [50, 10, 0] })
    const held = display.snapshot()
    assert.equal(held.bufferId, 'A')
    assert.equal(held.cue.passage.light, displayed.passage.light)
    assert.equal(held.cue.passage.measure, reading.measure)
    assert.equal(held.cue.layers.find(l => l.kind === 'measure-layer').aim, null)
    display.show('A', 'fw 51', { ...reading, status: 'partial' })
    assert.equal(display.snapshot(), null)
    display.show('A', 'fw 52', { ...reading, diff: null })
    assert.equal(display.snapshot(), null)
    display.clear()
    display.clear()
    assert.equal(displayed, null)
    assert.deepEqual(visibility, [true, false])
    const landing = held.cue.yieldLight(300)
    const ink = landing.layers.find(layer => layer.kind === 'stroke-layer')
    assert.equal(ink.envelope.intensity(300), held.cue.envelope.intensity(300))
})

test('paint the candidate before its reference settles; reuse the reference across samples', () => {
    const { preview, frames, seen, tick, captures } = rig()
    const snapshot = source()
    preview.replace(edit(snapshot, '1'), {})
    preview.replace(edit(snapshot, '0'), {})
    assert.equal(captures(), 0)
    tick()
    assert.equal(seen[0].edit.change.insert, '0')
    assert.equal(seen[0].result.cue.segments.length, 1)
    assert.equal(seen[0].result.diff, undefined)
    tick()
    tick()
    assert.equal(seen.length, 1, 'the reference never replaces the candidate on screen')
    tick()
    assert.equal(seen.at(-1).result.diff.status, 'ready')
    preview.replace(null)
    preview.replace(edit(snapshot, '1'), {})
    tick()
    assert.equal(seen.at(-1).result.status, 'partial')
    tick()
    assert.equal(seen.at(-1).result.diff.status, 'ready')
    assert.equal(captures(), 1)
    assert.equal(frames.size, 0)
    preview.clear()
})

test('a held form advances in whole samples, coalesces the hand and drops work on reversal', () => {
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    const move = n => preview.replace(edit(snapshot, String(n)), {})
    const drain = () => {
        for (let i = 0; i < 20 && frames.size; i++) tick()
        assert.equal(frames.size, 0)
    }
    move(0)
    drain()
    seen.length = 0
    move(2)
    tick()
    assert.equal(seen.length, 0, 'a building prefix cannot replace a complete form')
    move(4)
    move(5)
    drain()
    assert.deepEqual(seen.map(({ result, edit }) => [edit.change.insert, result.status, result.cue.segments.length]),
        [['2', 'ready', 3], ['5', 'ready', 6]])
    move(6)
    tick()
    move(7)
    move(5)
    assert.equal(frames.size, 0, 'back at the visible shape, neither outstanding sample is wanted')
    assert.equal(seen.length, 2)
    move(1)
    tick()
    move(2)
    preview.clear()
    assert.equal(frames.size, 0)
    assert.equal(seen.at(-1).result, null)
})

test('backtracking through settled values costs no ticks, interrupts a miss and rebinds the edit receipt', t => {
    const trace = startHandTrace(null)
    t.after(trace.stop)
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    const move = n => {
        const next = edit(snapshot, String(n))
        preview.replace(next, { whole: true })
        while (frames.size) tick()
        assert.equal(seen.at(-1).edit, next)
        assert.equal(seen.at(-1).result.snapshot, next.toSnapshot)
        return seen.at(-1).result
    }
    const a = move(1), b = move(2)
    preview.replace(edit(snapshot, '9'), { whole: true })
    tick()
    const reversed = move(1)
    assert.equal(reversed.cue, a.cue)
    assert.equal(reversed.diff, a.diff)
    assert.notEqual(reversed.snapshot, a.snapshot)
    assert.equal(move(2).cue, b.cue)
    assert.deepEqual(trace.read().rows.slice(-2).map(row => [row.slices, row.ticks]), [[1, 0], [1, 0]])
    preview.clear()
    assert.notEqual(move(1).cue, a.cue)
    preview.clear()
})

test('the first full sample and later compact readings both survive a reversal without exchanging authority', () => {
    const drag = dragLiteral('fn n 38\nfw n', 1)
    const a = drag.move('39'), b = drag.move('40')
    assert.equal(drag.move('39').witness, a.witness)
    const again = drag.move('40')
    assert.equal(again.readings, b.readings)
    assert.equal(again.witness, null)
    drag.clear()
})
test('a whole preview can give way once, then must complete even under continuous input', t => {
    const trace = startHandTrace(null)
    t.after(trace.stop)
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    const move = n => preview.replace(edit(snapshot, String(n)), { whole: true })
    const drain = () => {
        for (let i = 0; frames.size && i < 100; i++) tick()
        assert.equal(frames.size, 0)
    }
    move(0)
    drain()
    seen.length = 0
    move(7)
    tick()
    move(4)
    tick()
    move(1)
    move(2)
    drain()
    assert.deepEqual(seen.map(({ edit }) => edit.change.insert), ['4', '2'])
    const rows = trace.read().rows
    assert.deepEqual(rows.slice(1).map(r => r.outcome), ['cancelled', 'behind', 'coalesced', 'ready'])
    assert.equal(rows[1].slices, 1)
    assert.equal(rows[1].publishMs, undefined)
    assert.ok(rows[4].publishMs >= rows[4].startMs)
    assert.ok(rows[4].computeMs >= rows[4].longestMs)
    assert.ok(rows[4].ticks > 0)
    assert.ok(rows[4].inspected >= rows[4].ticks)
    assert.ok(rows[4].drained <= rows[4].inspected)
    move(6)
    tick()
    move(5)
    move(2)
    assert.equal(frames.size, 0)
    preview.clear()
})

test('publishing behind the hand does not buy another cancellation until the queue empties', () => {
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    const move = n => preview.replace(edit(snapshot, String(n)), { whole: true })
    const drain = () => {
        for (let i = 0; frames.size && i < 100; i++) tick()
        assert.equal(frames.size, 0)
    }
    move(0)
    drain()
    move(7)
    tick()
    move(4)
    tick()
    move(6)
    const count = seen.length
    for (let i = 0; seen.length === count && i < 100; i++) tick()
    move(5)
    tick()
    move(2)
    drain()
    assert.deepEqual(seen.slice(count).map(s => s.edit.change.insert), ['4', '5', '2'])
    move(9)
    tick()
    move(1)
    drain()
    assert.equal(seen.at(-1).edit.change.insert, '1')
    assert.ok(!seen.some(s => s.edit.change.insert === '9'))
    preview.clear()
})
function dragLiteral(source, line, occurrence = 0) {
    const { preview, frames, seen, tick } = rig()
    const snapshot = createSourceSnapshot(source)
    const from = source.indexOf('38')
    const handle = findScrubTargetAt(source, from)
    const open = { whole: true, line, handle, occurrence }
    return {
        move(insert) {
            const { edit } = applyCheckedSplice(snapshot, { from, to: from + 2, expectedText: '38', insert })
            preview.replace(edit, open, termInspection.witness)
            for (let i = 0; frames.size && i < 200; i++) tick()
            assert.equal(frames.size, 0)
            assert.equal(seen.at(-1).edit, edit)
            return seen.at(-1).result
        },
        clear: preview.clear,
    }
}

test('a compact visit keeps the captured write through nested calls and its downstream movement', () => {
    const drag = dragLiteral('fn n 38\nfn f(x) n+x\nfn d f(f(1))\nfw d', 1)
    const first = drag.move('39').witness
    const next = drag.move('40').readings
    drag.clear()
    for (const [witness, value] of [[first, 79], [next, 81]]) {
        const [definition, , application, movement] = witness.sightings
        const [write] = definition.writes
        assert.deepEqual(readersOf(witness, write), [application])
        assert.deepEqual(unfold(witness, [write]).moves, [application, movement])
        assert.equal(application.scalar, value)
        assert.equal(application.applications.length, 2)
        assert.ok(Object.isFrozen(application.applications))
    }
    assert.deepEqual(readersOf(next, first.sightings[0].writes[0]), [])
    assert.equal(next.sightings[3].position, undefined)
})

test('a compact visit reports a truncated call list without keeping a misleading prefix', () => {
    const source = 'fn n 38\nfn f(x) n+x\nfw ' + Array(65).fill('f(1)').join('+')
    const drag = dragLiteral(source, 1)
    for (const witness of [drag.move('39').witness, drag.move('40').readings]) {
        const last = witness.sightings.at(-1)
        assert.equal(last.callsTruncated, true)
        assert.equal(last.applications, undefined)
        assert.deepEqual(readersOf(witness, witness.sightings[0].writes[0]), [])
    }
    drag.clear()
})

test('only a witnessed binding borrows a smaller capture on later samples', () => {
    for (const [source, measure] of [
        ['fn x 38\nfw x', null], ['func x 38\nfw x', null],
        ['fw 38', 'distance'], ['rt 38', 'heading'], ['arc 38 90', 'radius'], ['bold 38\nfw 1', 'width'],
    ]) {
        const drag = dragLiteral(source, 1)
        assert.ok(drag.move('39').witness)
        const result = drag.move('40')
        assert.equal(result.measure?.kind ?? null, measure, source)
        assert.equal(!!result.readings, !measure, source)
        assert.equal(!!result.witness, !!measure, source)
        drag.clear()
    }
})

test('the write on visit 200 lights turn 201 through preview, cancellation and release', () => {
    const source = 'fn angle\nloop 500 do\n fw 1\n rt angle/2\n fn angle angle+38\nend'
    const state = EditorState.create({ doc: source })
    const field = createWitnessField()
    const focus = createTermFocus(), comparison = createVisitComparison()
    const from = source.indexOf('38'), to = from + 2
    focus.rest(field, { doc: state.doc, head: to, context: { line: 5 } }, 1)
    field.focusVisit(field.state.term, 199)
    comparison.select(field.state, state.doc, true)
    const drag = dragLiteral(source, 5, 199)
    drag.move('39')
    const candidate = drag.move('41')
    const change = { from, to, insert: '41' }
    const tr = state.update({ changes: change })
    const next = tr.newDoc.toString()
    const complete = evaluateCandidate(next, { witness: termInspection.witness })
    assert.deepEqual(candidate.cue, complete.cue)
    assert.deepEqual(candidate.terminalPose, complete.terminalPose)
    assert.equal(candidate.witness, null)
    const readings = scrubWitness(candidate)
    assert.equal(readings.experiment.kind, 'readings')
    assert.equal(readings.sightings.length, 1502)
    assert.ok(readings.sightings.every(r => Object.isFrozen(r) && !('position' in r) && !('vars' in r)))
    assert.equal(matchesPlayback(readings, { authorized: true, tMs: 0, admittedSource: next }), false)
    assert.equal(field.inspectWitness(readings, 5), false)
    const show = () => comparison.preview(next, readings, tr.changes, change)
    const check = (value, turns) => {
        const { highlight, lens } = projectWitnessView(field.state, comparison.read(field.state))
        assert.equal(field.state.visitIndex, 199)
        assert.equal(lens.observation.value, value)
        assert.equal(lens.effects[0].pass, 201)
        assert.deepEqual(lens.effects[0].values, [value / 2])
        assert.equal(visitCue(highlight)?.turns.length ?? 0, turns)
    }
    show()
    check(8200, 0)
    comparison.preview(null)
    check(7600, 1)
    show()
    const evidence = comparison.advance(source, tr.changes)
    focus.edit(field, state.doc, tr.newDoc, 2, tr.changes, () => assert.fail('lost the visit'), evidence)
    assert.notEqual(field.state.witness, readings)
    assert.equal(field.state.witness.experiment.kind, 'detached')
    check(8200, 1)
    field.focusVisit(field.state.term, 499)
    const last = projectWitnessView(field.state)
    assert.equal(last.lens.observation.value, 20500)
    assert.deepEqual(last.lens.effects, [])
    assert.deepEqual(readersOf(readings, readings.sightings.at(-1).writes[0]), [])
    drag.clear()
    field.dispose()
})

test('a known whole walk need not paint its first sample in pieces', () => {
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    preview.replace(edit(snapshot, '2'), { whole: true })
    tick()
    assert.equal(seen.length, 0)
    for (let i = 0; i < 12 && frames.size; i++) tick()
    assert.equal(frames.size, 0)
    assert.ok(seen.length > 0)
    assert.ok(seen.every(({ result }) => result.status === 'ready' && result.cue.segments.length === 3))
    preview.clear()
})
test('retiring a held comparison cannot take the next frame, even with identical source bytes', () => {
    const { preview, frames, seen, tick, captures } = rig()
    preview.replace(edit(source(), '0'), {})
    tick()
    const [stale] = frames
    preview.clear()
    preview.clear()
    assert.equal(frames.size, 0)
    assert.equal(seen.length, 2)
    const next = edit(source(), '1')
    preview.replace(next, {})
    stale()
    assert.equal(seen.at(-1).result, null)
    tick()
    assert.equal(seen.at(-1).edit, next)
    assert.equal(captures(), 2)
    preview.clear()
    assert.equal(frames.size, 0)
})
