import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { visitAxis, visitLayout } from '../../../assets/js/nerve/visit-rail.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { directVisits, visitMovements, matchesPlayback } from '../../../assets/js/turtling/witness.js'
import { createVisitComparison, alignedReadings, scrubWitness } from '../../../assets/js/editor/visit-comparison.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

function inspect(source, line, maxSightings = 4096) {
    let cue = null
    const field = createWitnessField({ turtle: { setCue: (_, value) => { cue = value } } })
    const result = field.inspectSource(source, line, { docRevision: 1, evalOpts: { witness: { maxSightings } } })
    assert.equal(result.ok, true, result.result.reason)
    const lens = () => projectWitnessView(field.state).lens
    function paths(kind, ...lines) {
        const rows = directVisits(field.state.witness, lens().turn)
        const expected = lines.map(line => {
            const s = rows.find(row => row.line === line)
            return { from: s.position, to: s.endPosition }
        })
        assert.deepEqual(cue?.[kind], expected)
    }
    return { field, lens, paths, cue: () => cue }
}

test('a detached graph fits the complete pattern and points to the same visit at either end', () => {
    const source = 'loop 50 do\n  fw mod(count*8, 12)\nend\nfw 100'
    const field = createWitnessField()
    const from = source.indexOf('mod'), to = source.indexOf(')') + 1
    field.inspectSource(source, 2, { term: { from, to, text: source.slice(from, to) }, evalOpts: termInspection })
    const controls = { read: () => field.state, stepVisit: field.stepVisit }
    const axis = visitAxis(controls)
    const first = visitLayout(axis, null)
    assert.ok(first.trackEnd - first.trackStart >= 140)
    assert.equal(first.cursor, first.trackStart)
    assert.equal(first.y, 20)
    axis.seek(7)
    const eighth = visitAxis(controls)
    const { lens, highlight } = projectWitnessView(field.state)
    assert.equal(field.observe(), eighth.observation)
    assert.equal(eighth.observation, lens.observation)
    assert.equal(eighth.reading, lens.reading)
    assert.equal(highlight.sighting, lens.observation.sighting)
    assert.equal(lens.observation.value, 8)
    assert.equal(lens.observation.index, 7)
    assert.ok(Object.isFrozen(lens.observation))
    const peak = visitLayout(eighth, null)
    assert.equal(peak.y, 4)
    assert.equal(peak.offset, first.offset)
    assert.equal(peak.path, first.path)
    assert.equal(Math.round(eighth.indexAt(peak.cursor)), 7)
    assert.equal(visitLayout(axis, peak.cursor).hoverX, peak.cursor)
    eighth.seek(49)
    const last = visitLayout(visitAxis(controls), null)
    assert.equal(last.cursor, first.trackEnd)
    assert.equal(last.offset, first.offset)
})
test('each value in the inline reel borrows only its own stroke, including repeats and zero travel', () => {
    const source = 'loop 5 do\n  fw mod(count*8, 12)\nend\nfw 100'
    const { doc } = EditorState.create({ doc: source })
    const head = source.indexOf(')') + 1
    let cue
    let dial
    const field = createWitnessField({
        turtle: { setCue: (_, value) => { cue = value } },
        onPreviewChange: () => { dial = visitAxis(controls) },
    })
    const controls = { read: () => field.state, probe: field.probe, stepVisit: field.stepVisit }
    createTermFocus().rest(field, { doc, head, context: { line: 2 } }, 1)
    const overview = field.state
    const glance = field.observe()
    assert.equal(glance.kind, 'overview')
    assert.equal(glance.sighting, null)
    const { term } = overview
    assert.deepEqual(projectWitnessView(overview).lens.samples, [0, 8, 4, 0, 8])
    const full = cue
    const check = index => {
        const edge = [null, [0, 8], [8, 12], null, [12, 20]][index]
        if (!edge) return assert.equal(cue, null)
        const layers = field.state.watching ? ['stroke-layer', 'branch-measure'] : ['stroke-layer']
        assert.deepEqual(cue.layers.map(layer => layer.kind), layers)
        if (field.state.watching) assert.equal(cue.measure.value, overview.values[index])
        assert.deepEqual(cue.segments.map(s => [s.from[0], s.to[0]]), [edge])
    }
    for (const index of [1, 4, 3, 2, 0]) {
        field.previewVisit(term, index)
        check(index)
        assert.equal(field.state, overview)
        assert.equal(field.observe(), glance)
        assert.equal(dial.at, index)
        assert.equal(dial.observation.sighting, overview.visits[index])
        assert.equal(dial.number, String(overview.values[index]))
        assert.equal(dial.seek(1), false)
        assert.equal(dial.canSeekVisit, false)
    }
    field.previewVisit(term, null)
    assert.equal(cue, full)
    assert.equal(dial, null)
    const grip = { term, visitIndex: null, visitCount: 5 }
    field.stepVisit(99, grip)
    assert.equal(visitAxis(controls).at, 4)
    assert.equal(field.state.visitIndex, 4)
    check(4)
    field.previewVisit(term, 1)
    assert.equal(dial.at, 1)
    assert.equal(field.state.visitIndex, 4)
    check(1)
    field.previewVisit(term, null)
    assert.equal(dial.at, 4)
    check(4)
    field.stepVisit(-99, { ...grip, visitIndex: 4 })
    assert.equal(field.state.visitIndex, 0)
    check(0)
    field.previewVisit(term, 1)
    assert.equal(field.focusVisit(term, 1), true)
    assert.equal(field.probe(), null)
    assert.equal(field.state.watching, true)
    assert.equal(visitAxis(controls).at, 1)
    check(1)
    assert.equal(field.focusVisit(term, 4), true)
    assert.equal(visitAxis(controls).at, 4)
    assert.equal(field.state.watching, true)
    check(4)
    assert.equal(field.focusVisit({ ...term }, 0), false)
    assert.equal(field.focusVisit(term, 5), false)
    assert.equal(field.state.visitIndex, 4)
    assert.equal(field.watch(term, head), true)
    assert.equal(field.state.watching, false)
    assert.equal(field.state.visitIndex, null)
    field.clear()
    field.previewVisit(term, 1)
    assert.equal(cue, null)
})
test('loop header, fn and command share the exact turn and only project its movements', () => {
    const { field, lens, paths, cue } = inspect(`def half len rot do
  fn x 0
  loop 360 do
    fw len/360
    lt 90rot
    fw sin(x)*len/360
    rt 90rot
    fn x x+1
  end
  fill
end

half 360 1`, 3)
    const witness = field.state.witness
    assert.equal(field.state.visits.length, 360)
    assert.equal(witness.truncated, false)
    field.stepVisit(90)
    paths('segments', 4, 6)
    const turn = lens().turn
    assert.equal(turn.index, 90)
    assert.deepEqual(lens().readings.map(s => s.scalar), [1, 90, 1, 90, 91])
    assert.equal(lens().readings.at(-1).previous, 90)
    field.focusLine(6)
    assert.equal(field.state.visitIndex, 90)
    assert.equal(lens().turn, turn)
    paths('segments', 6)
    field.focusLine(8)
    paths('segments', 4, 6)
    field.stepVisit(180)
    assert.equal(lens().readings[2].scalar, -1)
    field.focusLine(3)
    assert.equal(field.state.visitIndex, 270)
    assert.equal(field.state.witness, witness)
    field.onContextChange({ docRevision: 2 })
    assert.equal(field.stepVisit(1), false)
    assert.deepEqual(lens().readings, [])
    assert.equal(cue(), null)
})

test('each nested turn and repeated invocation owns its scalar readings', () => {
    const { field, lens } = inspect(`def child n do
  loop 2 do
    loop 2 do
      fw n+count
    end
  end
end
child 10
child 20`, 3)
    assert.equal(field.state.visits.length, 8)
    const first = lens().turn
    field.stepVisit(4)
    assert.notEqual(lens().turn, first)
    assert.deepEqual(lens().readings.map(s => s.scalar), [20])
    field.focusLine(4)
    assert.equal(field.state.visitIndex, 4)
    field.stepVisit(1)
    assert.equal(lens().readings[0].scalar, 21)
})

test('selecting nested terms holds one visit, projects the actual command and never takes a second reading', () => {
    const source = `def half len rot do
  fn x 0
  loop 360 do
    fw len/360
    lt 90rot
    fw sin(x)*len/360
    rt 90rot
    fn x x+1
  end
  fill
end

half 360 1`
    const line = source.split('\n')[5], from = source.indexOf(line)
    const doc = {
        lineAt: () => ({ number: 6, text: line, from, to: from + line.length }),
        sliceString: (a, b) => source.slice(a, b),
        toString: () => source,
    }
    let cue = null
    const field = createWitnessField({ turtle: { setCue: (_, value) => { cue = value } } })
    const focus = createTermFocus()
    const select = text => {
        const start = source.indexOf(text, from)
        focus(field, doc, { from: start, to: start + text.length, head: start }, 1)
    }
    const controls = { read: () => field.state, stepVisit: field.stepVisit }
    select('sin(x)')
    const witness = field.state.witness
    const initial = visitAxis(controls)
    assert.equal(initial.end, 359)
    initial.seek(90)
    assert.equal(visitAxis(controls).number, '1')
    assert.equal(cue.segments.length, 1)
    assert.equal(cue.heads[0].position[0], 91)
    assert.equal(cue.envelope.intensity(0), 1)
    select('sin(x)*')
    assert.equal(visitAxis(controls), null)
    assert.equal(cue, null)
    select('sin(x)*len')
    assert.equal(field.state.witness, witness)
    assert.equal(initial.seek(1), false)
    const axis = visitAxis(controls)
    assert.equal(axis.at, 90)
    assert.equal(axis.number, '360')
    assert.ok(visitLayout(axis, null).path.startsWith('M'))
    axis.seek(270)
    assert.equal(cue.heads[0].position[0], 271)
    assert.equal(visitAxis(controls).number, '-360')
    select('sin(x)*len/360')
    assert.equal(projectWitnessView(field.state).lens.value, -1)
    field.onContextChange({ docRevision: 2 })
    assert.equal(visitAxis(controls), null)
    assert.equal(cue, null)
    assert.equal(axis.seek(0), false)
})

test('a stroke pick preserves the term, not just its occurrence', () => {
    const source = 'loop 3 do\n fw (count+1)*10\nend'
    const field = createWitnessField()
    const from = source.indexOf('count+1')
    const term = { from, to: from + 7, text: 'count+1' }
    field.inspectSource(source, 2, { term, evalOpts: termInspection })
    const visits = field.state.visits
    field.pickWorldPoint([20, 0, 0], { maxDist: 0.1 })
    assert.equal(field.state.visits, visits)
    assert.equal(field.state.term, term)
    assert.equal(projectWitnessView(field.state).lens.value, 2)
})

test('a numeric scrub previews one matched series, releases it on cancel and transfers the visit on commit', () => {
    const source = 'loop 4 do\n fw (count+1)*2\nend'
    const next = source.replace('*2', '*10')
    const old = source.replace('*2', '*1')
    const field = createWitnessField()
    const from = source.indexOf('('), to = source.indexOf('\nend')
    const term = { from, to, text: source.slice(from, to) }
    field.inspectSource(source, 2, { term, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2)
    const c = createVisitComparison()
    const visits = { read: () => field.state, stepVisit: field.stepVisit, comparison: c.read }
    c.reference(old)
    c.select(field.state, source)
    const base = visitAxis(visits)
    assert.deepEqual([base.old, base.number], ['3', '6'])
    const candidate = evaluateCandidate(next, termInspection).witness
    const tr = EditorState.create({ doc: source }).update({ changes: { from: to - 1, to, insert: '10' } })
    c.preview(next, candidate, tr.changes)
    const preview = visitAxis(visits)
    assert.equal(preview.difference, null)
    const projected = projectWitnessView(field.state, c.read(field.state))
    assert.equal(preview.observation, projected.lens.observation)
    assert.equal(preview.observation.kind, 'preview')
    assert.equal(preview.observation.value, 30)
    assert.equal(preview.observation.sighting, null)
    assert.equal(projected.highlight, null)
    assert.deepEqual([preview.old, preview.number], ['3', '30'])
    const layout = visitLayout(preview, null)
    const level = value => 20 - 16 * ((value - 1) / (40 - 1))
    assert.equal(layout.y, level(30))
    assert.equal(layout.oldY, level(3))
    assert.notEqual(layout.path, layout.ghost)
    assert.equal(projectWitnessView(field.state).lens.value, 6, 'a preview is not the document')
    c.preview(null)
    assert.equal(visitAxis(visits).number, '6')
    createTermFocus().edit(field, source, tr.newDoc, 2, tr.changes, run => run(), c.advance(source, tr.changes))
    c.select(field.state, next)
    assert.equal(field.state.visitIndex, 2)
    assert.equal(field.state.term.to, to + 1)
    assert.equal(visitAxis(visits).old, '3')
    assert.equal(visitAxis(visits).number, '30')
    c.reference(null)
    assert.equal(visitAxis(visits).old, '3', 'the question inherited its baseline; resuming cannot evict it')
})

test('a mounted but unread input lends its recording to a scrub, never to playback', () => {
    const source = 'loop 4 do\n fw (count+1)*2\n wait 1/2\nend'
    const from = source.indexOf('('), to = source.indexOf('\n wait')
    const term = { from, to, text: source.slice(from, to) }
    const field = createWitnessField()
    field.inspectSource(source, 2, { term, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2)
    const comparison = createVisitComparison()
    comparison.select(field.state, source)
    const change = { from: to - 1, to, insert: '10' }
    const tr = EditorState.create({ doc: source }).update({ changes: change })
    const next = tr.newDoc.toString()
    const trial = evaluateCandidate(next, { witness: termInspection.witness, ambients: { pointer: false } })
    const play = { authorized: true, tMs: 500, admittedSource: next }
    assert.equal(matchesPlayback(trial.witness, play), false)
    assert.ok(comparison.preview(next, scrubWitness(trial), tr.changes, change))
    const series = comparison.read(field.state)
    assert.deepEqual(series.values, [10, 20, 30, 40])
    assert.equal(series.scrub.witness, trial.witness)
    const evidence = comparison.advance(source, tr.changes)
    const focus = createTermFocus()
    focus.edit(field, source, tr.newDoc, 2, tr.changes, () => assert.fail('lost the held visit'), evidence)
    assert.equal(field.state.visitIndex, 2)
    assert.notEqual(field.state.witness, trial.witness)
    assert.equal(matchesPlayback(field.state.witness, play), true)
    assert.equal(field.state.witness.basisDigest, evaluateCandidate(next, termInspection).basis.digest)
    field.dispose()
})

test('an ambient lookup, even an absent name or a spawn, keeps the standalone fallback', () => {
    const beacon = { position: [10, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }
    for (const input of [false, beacon]) {
        for (const source of ['fw beacon.x', 'let beacon = (1,2,3)\nfw beacon.x',
            'when beacon do\n fw 1\nend', 'as beacon do\n fw 10\nend', 'fn beacon 5\nfw beacon']) {
            const trial = evaluateCandidate(source, { ...termInspection, ambients: { beacon: input } })
            assert.equal(trial.status, 'ready', source)
            assert.equal(trial.witness.experiment.ambientIndependent, false, source)
            assert.equal(scrubWitness(trial), undefined, source)
        }
        const source = 'fn angle\nloop 5 do\n fw 1\n rt angle\n fn angle angle+38\nend\nas child do\n fw 3\nend'
        const blind = evaluateCandidate(source, { ...termInspection, ambients: { beacon: input } })
        assert.equal(blind.witness.experiment.standalone, false)
        assert.equal(scrubWitness(blind), blind.witness)
        assert.deepEqual(blind.witness.sightings, evaluateCandidate(source, termInspection).witness.sightings)
    }
})

test('never align by ordinal across a changed loop, missing term, cap, or ambiguous invocation', () => {
    const src = 'def step n do\n loop 3 do\n  fw n*count\n end\nend\nstep 10'
    const field = createWitnessField()
    const from = src.indexOf('n*count')
    const term = { from, to: from + 7, text: 'n*count' }
    const compare = (source, other, opts = termInspection) => {
        field.inspectSource(source, 3, { term, evalOpts: termInspection })
        return alignedReadings(field.state, source, other, evaluateCandidate(other, opts).witness)
    }
    assert.deepEqual(compare(src, src.replace('step 10', 'step 5')).values, [0, 5, 10])
    assert.equal(compare(src, src.replace('loop 3', 'loop 4')), null)
    assert.equal(compare(src, src.replace('fw n*count', 'rt n*count')), null)
    assert.equal(compare(src, src, { witness: { terms: true, maxSightings: 3 } }), null)
    const twice = src + '\nstep 20'
    assert.deepEqual(compare(twice, twice.replace('step 20', 'step 25')).values, [0, 10, 20, 0, 25, 50])
    const calls = 'def step n do\n fw n*2\nend\nloop 3 do\n step count+1\nend'
    const site = calls.indexOf('n*2')
    const question = { from: site, to: site + 3, text: 'n*2' }
    field.inspectSource(calls, 2, { term: question, evalOpts: termInspection })
    const changed = calls.replace('count+1', 'count+2')
    const witness = evaluateCandidate(changed, termInspection).witness
    assert.deepEqual(alignedReadings(field.state, calls, changed, witness).values, [4, 6, 8])
    const unmarked = rows => rows.map(row => ({ ...row, context: null }))
    const ambiguous = { ...field.state, visits: unmarked(field.state.visits) }
    assert.equal(alignedReadings(ambiguous, calls, changed, { ...witness, sightings: unmarked(witness.sightings) }), null)
    const left = calls.replace(' step count+1', ' step count+1\n')
    const right = left.replace(' step count+1\n\n', '\n step count+1\n')
    field.inspectSource(left, 2, { term: question, evalOpts: termInspection })
    assert.equal(alignedReadings(field.state, left, right, evaluateCandidate(right, termInspection).witness), null)
})
test('absolute spans distinguish repeated expressions, grouped differences, and substituted names', () => {
    const source = `def lotus len do
  fw 50
  loop 5 do
    jmp len
    rt 90+36
    jmp (2len^2 - 2len^2cos(72))^0.5
    rt 90+36
    jmp len
    rt 180
  end
end

lotus 100`
    const field = createWitnessField()
    const { ok } = field.inspectSource(source, 6, { evalOpts: termInspection })
    assert.equal(ok, true)
    const { terms } = field.state.selectedSighting
    const matching = text => terms.filter(t => source.slice(t.from, t.to) === text)
    const squares = matching('2len^2')
    assert.equal(squares.length, 2)
    assert.notEqual(squares[0].from, squares[1].from)
    assert.equal(squares[1].value, 20000)
    assert.ok(Math.abs(matching('cos(72)')[0].value - 0.30901699437) < 1e-9)
    const gap = matching('2len^2 - 2len^2cos(72)')[0]
    assert.equal(gap.value, matching('(2len^2 - 2len^2cos(72))')[0].value)
    assert.ok(Math.abs(gap.value - 13819.6601125) < 1e-7)
})
test('zero iterations are not a header visit; a captured prefix stays marked', () => {
    const empty = inspect('loop 0 do\n  fw 1\nend', 1)
    assert.equal(empty.lens().visitCount, 0)
    assert.equal(empty.cue(), null)
    const partial = inspect('loop 10 do\n  fw count\nend', 1, 4)
    assert.equal(partial.lens().visitCount, 3)
    assert.equal(partial.lens().truncated, true)
})

test('the question survives a direct sequence pick, even when the representative is a body line', () => {
    const { field, lens } = inspect('loop 3 do\n fw 1\nend', 1)
    const visits = field.state.visits
    field.selectVisit(visits[1].seq)
    assert.equal(field.state.line, 1)
    assert.equal(field.state.visits, visits)
    assert.equal(lens().turn.index, 1)
    const empty = inspect('loop 3 do\nend', 1)
    assert.equal(empty.field.state.visits.length, 0)
    empty.field.selectVisit(empty.field.state.witness.sightings[0].seq)
    assert.equal(empty.field.state.visits.length, 0)
    assert.equal(empty.lens().turn, null)
})

test('same-valued siblings remain distinct dynamic calls under one turn', () => {
    const { field, lens } = inspect('def hop n do\n fw n\nend\nloop 2 do\n hop 5\n hop 5\nend', 2)
    const [a, b, c] = field.state.visits
    assert.notEqual(a.context, b.context)
    assert.equal(a.context.parent, b.context.parent)
    assert.notEqual(a.context.parent, c.context.parent)
    const labels = new Set([lens().label])
    for (let i = 0; i < 3; i++) {
        field.stepVisit(1)
        labels.add(lens().label)
    }
    assert.equal(labels.size, 4)
    field.focusLine(6)
    assert.equal(field.state.visitIndex, 1)
    assert.deepEqual(projectWitnessView(field.state).highlight.moves.map(s => s.endPosition[0]), [20])
})
test('a loop owns the same travel when a word is named, without importing the callee’s local variables', () => {
    const direct = inspect('loop 3 do\n fw count+1\nend', 1)
    const extracted = inspect('def step n do\n fw n\nend\nloop 3 do\n step count+1\nend', 4)
    for (const { field, lens } of [direct, extracted]) {
        field.stepVisit(1)
        const { highlight } = projectWitnessView(field.state)
        assert.deepEqual(highlight.moves.map(s => [s.position[0], s.endPosition[0]]), [[1, 3]])
        assert.deepEqual(lens().readings.map(s => s.scalar), [2])
    }
    const { field } = extracted
    const parent = field.state.selectedSighting
    field.focusLine(2)
    const child = field.state.selectedSighting
    assert.equal(child.context, parent.invocation)
    assert.equal(child.context.parent, parent.turn)
    assert.equal(child.turn, null)
    assert.deepEqual(child.loopPath, [])
    assert.deepEqual(child.callStack, ['step'])
    assert.equal(field.state.visitIndex, 1)
    assert.ok(Object.isFrozen(child.context))
    field.stepVisit(1)
    field.focusLine(5)
    assert.equal(field.state.visitIndex, 2)
    assert.equal(projectWitnessView(field.state).highlight.moves[0].endPosition[0], 6)
    field.focusLine(4)
    assert.equal(field.state.visitIndex, 2)
})

test('nested turns keep both their own values and the enclosing walk in order', () => {
    const { field, lens } = inspect('loop 3 do\n fw 10\n loop 2 do\n  fw count+1\n end\n jmp 4\nend', 1)
    field.stepVisit(1)
    const outer = lens().turn
    assert.deepEqual(lens().readings.map(s => s.scalar), [10, 4])
    const { highlight } = projectWitnessView(field.state)
    assert.deepEqual(highlight.moves.map(s => s.endPosition[0]), [27, 28, 30, 34])
    assert.deepEqual(highlight.moves.map(s => s.drew), [true, true, true, false])
    assert.equal(visitCue(highlight).glides.length, 1)
    field.focusLine(3)
    assert.equal(field.state.visitIndex, 2)
    assert.equal(lens().turn.parent, outer)
    field.stepVisit(1)
    field.focusLine(4)
    assert.equal(field.state.visitIndex, 3)
    assert.deepEqual(field.state.selectedSighting.loopPath, [[1, 1], [3, 1]])
    field.focusLine(1)
    assert.equal(lens().turn, outer)
})

test('recursive calls and independent frames do not lend a sibling their ink', () => {
    const { field } = inspect('def spiral(n) do\n when n > 0 do\n  fw n\n  spiral(n - 1)\n end\nend\nloop 2 do\n spiral(2)\nend', 7)
    field.stepVisit(1)
    const { moves } = projectWitnessView(field.state).highlight
    assert.deepEqual(moves.map(s => s.endPosition[0]), [5, 6])
    assert.equal(moves[1].context.parent, moves[0].context)
    assert.equal(moves[0].context.parent, field.state.selectedSighting.turn)
    const other = inspect('loop 2 do\n as sky do\n  fw 5\n end\n fw 2\nend', 1)
    assert.deepEqual(projectWitnessView(other.field.state).highlight.moves.map(s => s.line), [5])
})

test('a cut or a filtered recording still has its own parent chain, never a guess from adjacent rows', () => {
    const source = 'def hop n do\n fw n\n wait 1\n fw n\nend\nloop 2 do\n hop 10\nend'
    const cut = evaluateCandidate(source, { ageMs: 1, witness: { lines: [2] } }).witness
    const capped = evaluateCandidate(source, { witness: { maxSightings: 4 } }).witness
    assert.equal(cut.sightings.length, 1)
    assert.ok(cut.filtered > 0)
    assert.equal(cut.truncated, false)
    const field = createWitnessField()
    field.inspectWitness(cut, 2)
    assert.equal(projectWitnessView(field.state).lens.filtered, true)
    assert.equal(capped.truncated, true)
    const child = cut.sightings[0]
    const outer = child.context.parent
    assert.equal(outer.line, 6)
    assert.equal(outer.index, 0)
    assert.deepEqual(directVisits(cut, outer), [])
    assert.deepEqual(visitMovements(cut, outer), [child])
    assert.deepEqual(visitMovements(capped, outer), [])
    assert.notEqual(capped.sightings.at(-1).context.parent, outer)
})

test('resting on fw keeps the arrival head when the command lens replaces the line lamp', () => {
    const { doc } = EditorState.create({ doc: 'speed 60\nfw 130' })
    let cue
    const field = createWitnessField({ turtle: { setCue(_, value) { cue = value } } })
    const site = { doc, head: doc.line(2).from + 1, context: { kind: 'statement', line: 2 }, form: { slots: [{}] } }
    createTermFocus().rest(field, site, 1)
    assert.equal(field.state.glance, true)
    assert.equal(cue.heads.length, 1)
    assert.deepEqual(cue.heads[0].position, [130, 0, 0])
    assert.deepEqual(cue.heads[0].position, cue.segments[0].to)
    field.clear()
    assert.equal(cue, null)
})
test('a resting turn keeps all 500 sweeps, lends one to the reel and exhales only on leaving', () => {
    const source = 'fn angle\nloop 500 do\n  fw 1\n  rt angle\n  fn angle angle+29\nend'
    const { doc } = EditorState.create({ doc: source })
    let cue
    let now = 1000
    const field = createWitnessField({ turtle: { setCue(_, value) { cue = value } }, now: () => now })
    const focus = createTermFocus()
    const site = { doc, head: doc.line(4).to, context: { line: 4 } }
    focus.rest(field, site, 1)
    const all = cue
    assert.equal(all.turns.length, 500)
    assert.equal(all.heads.length, 0)
    assert.equal(all.active(60000), true)
    assert.equal(all.animating(60000), false)
    const { term } = field.state
    field.previewVisit(term, 360)
    assert.equal(cue.turns.length, 1)
    assert.equal(cue.turns[0].axial.degrees, -10440)
    field.previewVisit(term, null)
    assert.equal(cue, all)
    const head = doc.line(3).to
    now += 200
    focus(field, doc, { from: head, to: head, head }, 1)
    assert.equal(field.state.phase, 'idle')
    assert.equal(cue.layers[0].turns, all.turns)
    assert.equal(cue.layers[0].envelope.intensity(now), .5)
    assert.equal(cue.layers[0].envelope.spread(now + 100), all.envelope.spread(now))
    assert.ok(cue.animating(cue.startedAt))
    assert.equal(cue.active(cue.startedAt + 220), false)
    focus.rest(field, site, 1)
    field.onContextChange({ docRevision: 2 })
    assert.equal(cue, null)
})
test('scrubbing a binding previews its direct readers across the loop, not the seed or the last unused write', () => {
    const source = 'fn angle\nloop 5 do\n  fw 1\n  rt angle\n  fn angle angle+38\nend'
    const state = EditorState.create({ doc: source })
    const comparison = createVisitComparison()
    const field = createWitnessField({ comparison, viewOf: () => ({ state }) })
    const focus = createTermFocus()
    const handleFrom = source.indexOf('38'), handleTo = handleFrom + 2
    const handle = { handleLine: 5, handleFrom, handleTo }
    const baseline = evaluateCandidate(source, termInspection).witness
    const borrowed = focus.binding(field, state.doc, 1, handle, baseline)
    assert.equal(borrowed.text, 'angle+38')
    assert.equal(field.state.visitIndex, null)
    comparison.select(field.state, state.doc, true)
    const change = { from: handleFrom, to: handleTo, insert: '43' }
    const changes = state.changes(change)
    const project = () => projectWitnessView(field.state, comparison.read(field.state))
    assert.deepEqual(project().lens.effects[0].values, [38, 76, 114, 152])
    comparison.preview(changes.apply(state.doc).toString(), undefined, changes, change)
    const { lens, highlight } = project()
    assert.equal(highlight, null)
    assert.equal(lens.effects.length, 1)
    assert.equal(lens.effects[0].line, 4)
    assert.deepEqual(lens.effects[0].values, [43, 86, 129, 172])
    comparison.preview(null)
    assert.deepEqual(project().lens.effects[0].values, [38, 76, 114, 152])
})
test('the write on pass 46 lights the turn on pass 47; the final write has no reader', () => {
    const source = 'fn angle 0\nloop 500 do\n  fw 1\n  rt angle\n  fn angle angle+1\nend'
    const { doc } = EditorState.create({ doc: source })
    let lens, cue
    const field = createWitnessField({
        turtle: { setCue(_, value) { cue = value } },
        viewOf: () => ({}),
        witnessLens: { paint(_, value) { lens = value } },
    })
    const head = source.indexOf('+1') + 2
    createTermFocus().rest(field, { doc, head, context: { line: 5 } }, 1)
    const { term } = field.state
    field.watch(term, head)
    field.stepVisit(46)
    const selected = field.state
    const turn = selected.witness.sightings.find(row => row.line === 4 && row.turn.index === 46)
    const { highlight } = projectWitnessView(selected)
    assert.deepEqual(highlight.moves, [turn])
    assert.equal(lens.compositeInput.value, 45)
    assert.equal(lens.effects[0].reads[0].write, selected.selectedSighting.writes[0])
    assert.deepEqual(lens.effects[0].values, [46])
    assert.equal(lens.effects[0].pass, 47)
    assert.equal(cue.heads.length, 0)
    assert.equal(cue.turns.length, 1)
    assert.equal(cue.turns[0].axial.degrees, -46)
    assert.deepEqual(cue.turns[0].position, turn.endPosition)
    assert.deepEqual(cue.segments, [])
    field.previewVisit(term, 46)
    assert.equal(field.state, selected)
    assert.equal(lens.probe.effects[0].pass, 48)
    assert.deepEqual(lens.probe.effects[0].values, [47])
    field.previewVisit(term, null)
    assert.equal(lens.effects[0].pass, 47)
    field.stepVisit(454)
    assert.equal(lens.value, 500)
    assert.deepEqual(lens.effects, [])
    assert.equal(cue, null)
})

test('one scalar definition reaches its derived turn but not an equal-valued overwrite', () => {
    const source = 'fn x 7\nfw x+x\nfn y x+1\nrt y\nfn x 7\nfw x'
    const field = createWitnessField()
    const term = { from: 3, to: 4, text: 'x' }
    field.inspectSource(source, 1, { term, evalOpts: termInspection })
    const { lens, highlight } = projectWitnessView(field.state)
    assert.deepEqual(lens.effects.map(e => [e.line, e.values]), [[2, [14]], [3, [8]], [4, [8]]])
    assert.equal(lens.effects[0].reads.length, 2)
    assert.deepEqual(highlight.moves.map(row => row.line), [2, 3, 4])
    assert.equal(visitCue(highlight).turns.length, 1)
    assert.equal(visitCue(highlight).segments.length, 1)
    field.follow(0, { key: 'play', tMs: 0 })
    assert.deepEqual(projectWitnessView(field.state).lens.effects, [])
})

test('a purely numerical recurrence has state, not a pretend spatial effect', () => {
    const { field, lens } = inspect('fn q 0.1\nloop 3 do\n fn q 3q*(1-q)\nend', 2)
    assert.equal(lens().readings[0].previous, 0.1)
    assert.equal(visitCue(projectWitnessView(field.state).highlight), null)
    const mixed = 'loop 2 do\n fw 10\n fn q 12\nend'
    const from = mixed.indexOf('12')
    field.inspectSource(mixed, 3, { term: { from, to: from + 2, text: '12' }, evalOpts: termInspection })
    assert.equal(lens().value, 12)
    assert.equal(visitCue(projectWitnessView(field.state).highlight), null, 'sharing a turn is not evidence of data flow')
})
test('the selected lotus turn has three jump cues, not a positional match across all five', () => {
    const { field, lens, paths, cue } = inspect(`def lotus len do
  fw 50
  loop 5 do
    jmp len
    rt 90+36
    jmp (2len^2 - 2len^2cos(72))^0.5
    rt 90+36
    jmp len
    rt 180
  end
end

lotus 100`, 3)
    field.stepVisit(4)
    assert.equal(lens().turn.index, 4)
    paths('glides', 4, 6, 8)
    assert.deepEqual(cue().turns.map(t => t.axial.degrees), [-126, -126, -180])
    assert.deepEqual(cue().heads.at(-1).forward, cue().turns.at(-1).forward)
    field.focusLine(6)
    assert.ok(Math.abs(field.state.selectedSighting.scalar - 117.55705045849) < 1e-8)
    paths('glides', 6)
    field.clear()
    assert.equal(cue(), null)
})

test('only the current document revision can answer; retiring a question cancels outstanding work', () => {
    const source = 'loop 4 do\n fw count*2\nend'
    const state = EditorState.create({ doc: source })
    const from = source.indexOf('count')
    const term = { from, to: from + 7, text: 'count*2' }
    const focus = createTermFocus()
    const field = createWitnessField()
    field.inspectSource(source, 2, { term, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2)
    const tr = state.update({ changes: { from: from + 6, to: from + 7, insert: '3' } })
    let pending
    const queue = run => { pending = run }
    assert.equal(focus.edit(field, source, tr.newDoc, 3, tr.changes, queue), false)
    assert.equal(focus.edit(field, source.replace('2', '9'), tr.newDoc, 2, tr.changes, queue), false)
    assert.equal(focus.edit(field, source, tr.newDoc, 2, tr.changes, queue), true)
    assert.equal(field.state.visitIndex, 2)
    assert.equal(field.state.phase, 'holding')
    assert.equal(field.state.witness, null)
    field.clear()
    pending()
    assert.equal(field.state.phase, 'idle')
})

test('term-focus retires stale witness on collapsed caret, invalid selection, and failed evaluation', () => {
    const source = 'loop 3 do\n fw count*2\nend'
    const makeDoc = (text) => {
        const line = text.split('\n')[1], from = text.indexOf(line)
        return {
            lineAt: () => ({ number: 2, text: line, from, to: from + line.length }),
            sliceString: (a, b) => text.slice(a, b),
            toString: () => text,
        }
    }
    const field = createWitnessField()
    const focus = createTermFocus()
    const from = source.indexOf('count*2')
    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 1, evalOpts: termInspection })
    field.onContextChange({ docRevision: 2 })
    assert.equal(field.state.phase, 'stale')
    focus(field, makeDoc(source), { from, to: from, head: from }, 2)
    assert.equal(field.state.phase, 'idle')

    field.inspectSource(source, 2, { term: { from, to: from + 7, text: 'count*2' }, docRevision: 3, evalOpts: termInspection })
    field.onContextChange({ docRevision: 4 })
    focus(field, makeDoc('loop 3 do\n fw 1+\nend'), { from: 14, to: 16, head: 16 }, 4)
    assert.equal(field.state.phase, 'idle')
})

test('time-linked visit axis only gives aligned observations an encounter time', () => {
    const source = 'fn d 1\nloop 4 do\n fw count*d\n wait d\nend'
    const scrubbed = source.replace('fn d 1', 'fn d 2')
    const from = source.indexOf('count*d')
    const term = { from, to: from + 7, text: 'count*d' }
    const field = createWitnessField()
    field.inspectSource(source, 3, { term, docRevision: 1, evalOpts: termInspection })
    field.stepVisit(2)
    const c = createVisitComparison()
    c.select(field.state, source)
    c.preview(scrubbed, evaluateCandidate(scrubbed, termInspection).witness)

    const controls = { read: () => field.state, stepVisit: field.stepVisit, comparison: c.read }
    const goodPlay = {
        phase: 'paused', tMs: 2000, authorized: true, canScrub: true,
        caught: false, handGrabbing: false, caughtUp: true,
        admittedSource: source, incarnationPhase: 'paused', moon: null,
    }
    const linked = visitAxis(controls, goodPlay)
    assert.equal(linked.timeLinked, true)
    assert.equal(linked.pinAt, null, 'preview suppresses Visits magnet so it never projects onto another clock')
    assert.equal(linked.number, '4', 'Visits axis shows live visit-aligned scrub preview')
    assert.equal(linked.selectedAtMs, null, 'preview is not an instant in this play')
    c.preview(null)
    assert.equal(visitAxis(controls, goodPlay).pinAt, 2, 'pause pin returns once preview clears')

    assert.equal(visitAxis(controls, { phase: 'paused', tMs: 2000 }).timeLinked, false, 'missing authorization/admittedSource fails closed')
    assert.equal(visitAxis(controls, { ...goodPlay, canScrub: false }).timeLinked, false)
    assert.equal(visitAxis(controls, { ...goodPlay, moon: { comparing: true } }).timeLinked, false)
    assert.equal(visitAxis(controls, { ...goodPlay, incarnationPhase: 'fault' }).timeLinked, false)
    assert.equal(visitAxis(controls, { ...goodPlay, admittedSource: scrubbed }).timeLinked, false)
    assert.equal(visitAxis(controls, { ...goodPlay, caughtUp: false }).pinAt, null)
    assert.equal(visitAxis(controls, { ...goodPlay, caughtUp: false }).selectedAtMs, null)
})

test('fn LHS write target, single-supplier composite input, and constant unselected wait projection', () => {
    const prog = `fn x 0
loop 360 do
  fw 50sin[x]
  rt 30
  fn x x+1
  wait 1/24
end`
    const field = createWitnessField()
    const sinFrom = prog.indexOf('50sin[x]')
    field.inspectSource(prog, 3, { term: { from: sinFrom, to: sinFrom + 8, text: '50sin[x]' }, evalOpts: termInspection })
    field.stepVisit(90)
    const sinLens = projectWitnessView(field.state).lens
    assert.equal(sinLens.value, 50)
    assert.equal(sinLens.compositeInput?.name, 'x')
    assert.equal(sinLens.compositeInput?.value, 90)
    assert.equal(sinLens.compositeInput?.origin.line, 5)
    assert.equal(sinLens.compositeInput?.origin.turn.index, 89)

    const l5 = prog.indexOf('fn x x+1')
    field.focusLine(5, { from: l5 + 3, to: l5 + 4, text: 'x' })
    const lhsLens = projectWitnessView(field.state).lens
    assert.equal(lhsLens.value, 91)
    assert.equal(lhsLens.previous, 90)
    assert.equal(lhsLens.supplier, null)
    assert.equal(lhsLens.compositeInput, null)

    const step2 = prog.replace('fn x x+1', 'fn x x+2')
    const renamed = prog.replace('fn x x+1', 'fn y x+1')
    assert.deepEqual(alignedReadings(field.state, prog, step2, evaluateCandidate(step2, termInspection).witness).values.slice(0, 3), [2, 4, 6])
    assert.equal(alignedReadings(field.state, prog, renamed, evaluateCandidate(renamed, termInspection).witness), null)

    field.focusLine(5, { from: l5 + 5, to: l5 + 6, text: 'x' })
    const rhsLens = projectWitnessView(field.state).lens
    assert.equal(rhsLens.value, 90)
    assert.equal(rhsLens.previous, null)
    assert.equal(rhsLens.supplier?.line, 5)
    assert.equal(rhsLens.supplier?.turn.index, 89)

    const multi = 'fn x 2\nfn y 3\nloop 2 do\n fw x+y\nend'
    const mf = multi.indexOf('x+y')
    field.inspectSource(multi, 4, { term: { from: mf, to: mf + 3, text: 'x+y' }, evalOpts: termInspection })
    assert.equal(projectWitnessView(field.state).lens.compositeInput, null, 'multiple distinct supplied variables are omitted')

    field.inspectSource(prog, 2, { evalOpts: termInspection })
    assert.deepEqual(projectWitnessView(field.state).lens.readings.map(r => r.line), [3, 4, 5])
    field.focusLine(6)
    assert.deepEqual(projectWitnessView(field.state).lens.readings.map(r => r.line), [3, 4, 5, 6])

    const waitOnly = 'loop 3 do\n wait 1/24\nend'
    field.inspectSource(waitOnly, 1, { evalOpts: termInspection })
    assert.deepEqual(projectWitnessView(field.state).lens.readings.map(r => r.line), [2], 'never suppress the sole scalar on a wait-only turn')
})

test('visitAxis exposes stable clamped Visits magnet origin and visitLayout snaps hover to pinAt', () => {
    const source = 'loop 3 do\n  fw 10\n  wait 1/24\nend'
    const field = createWitnessField()
    field.inspectSource(source, 1, { evalOpts: termInspection })
    field.stepVisit(2) // pass 3 (atMs = 2000/24)
    const controls = { read: () => field.state, stepVisit: (d) => field.stepVisit(d) }
    const play = {
        phase: 'paused', tMs: 1000 / 24, pinMs: 2000 / 24, originMs: 2000 / 24, endMs: 3000 / 24,
        authorized: true, canScrub: true, caught: false, handGrabbing: false, caughtUp: true,
        admittedSource: source, incarnationPhase: 'paused', moon: null,
    }
    const headerAxis = visitAxis(controls, play)
    assert.equal(headerAxis.isLoopPass, true)
    assert.equal(headerAxis.canSeekVisit, true)
    assert.equal(headerAxis.pinAt, 1, 'pinAt derives from clamped play.tMs (not pinMs/originMs)')
    assert.equal(headerAxis.origin, 1)

    // pinAt === 0 is valid; originX hides when at === origin and appears when away
    const atZero = visitAxis(controls, { ...play, tMs: 0 })
    assert.equal(atZero.origin, 0)
    assert.notEqual(visitLayout(atZero, null).originX, null, 'originX visible when at(2) !== origin(0)')
    field.stepVisit(-2)
    const centeredAtZero = visitAxis(controls, { ...play, tMs: 0 })
    assert.equal(visitLayout(centeredAtZero, null).originX, null, 'originX hides when at === origin')

    // Hover within 3px of origin snaps directly to originX
    const awayAxis = visitAxis(controls, { ...play, tMs: 2000 / 24 }) // at=0, origin=2
    const baseLayout = visitLayout(awayAxis, null)
    const nearOrigin = visitLayout(awayAxis, baseLayout.originX - 2)
    assert.equal(nearOrigin.hoverX, baseLayout.originX, 'hover within 3px snaps to pause-pin magnet')

    // Before first visit normalizes -1 to null (no magnet)
    const waitFirst = 'loop 3 do\n  wait 1\n  fw 10\nend'
    const wf = createWitnessField()
    wf.inspectSource(waitFirst, 3, { evalOpts: termInspection })
    const beforeFirst = visitAxis(
        { read: () => wf.state, stepVisit: (d) => wf.stepVisit(d) },
        { ...play, admittedSource: waitFirst, tMs: 500, endMs: 3000 },
    )
    assert.equal(beforeFirst.origin, null, 'tMs before first visit has no magnet (-1 normalized to null)')
    assert.equal(visitLayout(beforeFirst, null).originX, null)

    // Same-cut fan magnet stays on settled representative and never chases selectedSighting
    const fanVisits = [
        { atMs: 0, line: 2, turn: { line: 1 } },
        { atMs: 500, line: 2, turn: { line: 1 } },
        { atMs: 500, line: 2, turn: { line: 1 } },
        { atMs: 500, line: 2, turn: { line: 1 } },
    ]
    const fakeWitness = {
        truncated: false, filtered: 0,
        experiment: { kind: 'detached', standalone: true, ageMs: null, extent: 'finished', source },
    }
    const fanAxis0 = visitAxis({
        read: () => ({
            phase: 'active', line: 2, witness: fakeWitness, visits: fanVisits,
            visitIndex: 1, selectedSighting: fanVisits[1], values: [0, 1, 2, 3], term: null,
        }),
    }, { ...play, tMs: 500, endMs: 1000 })
    const fanAxis1 = visitAxis({
        read: () => ({
            phase: 'active', line: 2, witness: fakeWitness, visits: fanVisits,
            visitIndex: 2, selectedSighting: fanVisits[2], values: [0, 1, 2, 3], term: null,
        }),
    }, { ...play, tMs: 500, endMs: 1000 })
    assert.equal(fanAxis0.origin, 3, 'same-cut fan magnet settles to representative index 3')
    assert.equal(fanAxis1.origin, 3, 'magnet does not chase selectedSighting across a same-cut fan')

    // Lagging and preview suppress Visits magnet
    const lagging = visitAxis(controls, { ...play, caughtUp: false })
    assert.equal(lagging.timeLinked, true, 'temporary lag does not change source compatibility')
    assert.equal(lagging.canSeekVisit, false)
    assert.equal(lagging.origin, null)

    const previewing = visitAxis({
        ...controls,
        comparison: (s) => ({ values: s.values, ghost: s.values, preview: true }),
    }, play)
    assert.equal(previewing.origin, null, 'preview suppresses Visits magnet')
})

