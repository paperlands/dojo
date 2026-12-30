import test from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { stepLine, witnessLines } from '../../../assets/js/editor/witness-lines.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { familyAt } from '../../../assets/js/editor/parameter-passage.js'
import { scalarOverview, scalarPassage } from '../../../assets/js/editor/binding-passage.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { operandsOf } from '../../../assets/js/turtling/witness.js'

function read(source, head) {
    const field = createWitnessField()
    const { doc } = cm.EditorState.create({ doc: source })
    const context = { line: doc.lineAt(head).number }
    assert.ok(createTermFocus().rest(field, { doc, head, context }, 1))
    const { witness, term } = field.state
    function view(index) {
        if (index != null) assert.ok(field.focusVisit(term, index))
        const { lens, highlight } = projectWitnessView(field.state)
        assert.equal(field.state.witness, witness)
        return { lens, cue: visitCue(highlight), lines: witnessLines(lens).effects }
    }
    return { field, view, witness }
}

test('a scalar renewal connects the supplying pass, the consuming guard and only its own stroke', () => {
    const source = `fn size 10
loop 4 do
  fn size size+10
  when size>20 do
    fw size
  end
  rt 25
end`
    for (const head of [source.indexOf('size size') + 1, source.indexOf('+10') + 3]) {
        const { field, view } = read(source, head)
        assert.deepEqual(field.state.values, [20, 30, 40, 50])
        assert.equal(view().cue.segments.length, 3)
        assert.equal(view(0).cue, null)
        const { lens, cue, lines } = view(1)
        assert.equal(lines.get(4), 'size = 30 · true')
        assert.equal(stepLine(lens), 3)
        assert.deepEqual(lens.priorLinks.map(l => l.index), [0])
        assert.deepEqual(lens.links.map(l => l.index), [2])
        assert.equal(cue.measure.value, 30)
        assert.equal(cue.turns.length, 0)
        const { passage, term } = field.state
        const last = passage.ink.sightings.at(-1)
        assert.ok(field.selectMatches(passage.ink, [last.seq]))
        assert.equal(field.state.term, term)
        assert.equal(field.state.visitIndex, 3)
        assert.equal(view().cue.measure.value, 50)
        assert.deepEqual(view().lens.links, [])
    }
})

test('one overview traversal agrees with the individual passages through guards, aliases and renewals', () => {
    const source = `fn size 10
loop 12 do
  fn size size+1
  fn width size*2
  when size>12 do
    fw width
  end
  rt size+width
end`
    for (const head of [source.indexOf('size size') + 1, source.indexOf('+1') + 2]) {
        const { field, witness } = read(source, head)
        const { passage, visits, term } = field.state
        const overview = scalarOverview(witness, visits, term)
        const rows = new Set(passage.members.flatMap(member => member.moves))
        assert.deepEqual(overview.moves, [...rows].sort((a, b) => a.seq - b.seq))
        assert.ok(rows.size > visits.length)
        for (const row of witness.sightings) for (const input of operandsOf(row))
            assert.equal(overview.consumes(input), passage.consumes(input))
        assert.equal(scalarOverview({ ...witness, truncated: true }, visits, term), null)

        const state = cm.EditorState.create({ doc: source })
        const comparison = createVisitComparison()
        comparison.select(field.state, state.doc, true)
        const from = source.indexOf('+1') + 1
        const change = { from, to: from + 1, insert: '123' }
        const { changes, newDoc } = state.update({ changes: change })
        const trial = evaluateCandidate(newDoc.toString(), termInspection)
        assert.ok(comparison.preview(newDoc.toString(), trial.witness, changes, change))
        const series = comparison.read(field.state), { scrub } = series
        assert.ok(scrub.back)
        const detail = scalarPassage(scrub.witness, scrub.visits, scrub.term)
        assert.ok(detail)
        const preview = projectWitnessView(field.state, series)
        const control = projectWitnessView(field.state, { ...series, scrub: { ...scrub, passage: detail } })
        assert.ok(preview.lens.effects.length > 0)
        assert.deepEqual(preview.lens.effects, control.lens.effects)
        field.dispose()
    }
})

test('named function inputs and subterms use actual callers, never the synthetic trial domain', () => {
    for (const signature of ['scale[x]', 'scale(x)']) {
        const source = 'fn ' + signature + ' x*2+1\nfw scale(5)\nrt scale(20)\nfw scale(5)'
        const { field, view } = read(source, source.indexOf('x'))
        assert.deepEqual(field.state.values, [5, 20, 5])
        assert.equal(view(0).lines.get(2), '→ 11')
        assert.equal(view(1).cue.turns[0].axial.degrees, -41)
        const { lens, cue } = view(2)
        assert.equal(stepLine(lens), 4)
        assert.equal(cue.measure.name, 'x')
        assert.equal(cue.measure.value, 5)
        assert.equal(lens.spans.filter(s => source.slice(s.from, s.to) === 'x').length, 2)
        assert.ok(field.switchParameter(source.indexOf('scale')))
        assert.deepEqual(field.state.values, [11, 41, 11])
        assert.equal(field.state.visitIndex, 2)
        assert.equal(view().cue.measure.value, 11)
        assert.equal(field.state.visits[2].line, 4)
    }
})

test('a rule around an expression preserves the written parameter, its input and its result', () => {
    for (const command of ['fw', 'rod']) {
        const source = `fn scale[x] x*2
def rod q do
 fw q
end
def pen len do
 ${command} scale(2*len+1)
end
pen 7
pen 11`
        const at = source.indexOf('len+1')
        const bound = read(source, at + 1)
        assert.equal(bound.field.state.term.text, 'len')
        assert.deepEqual(bound.field.state.values, [7, 11])
        assert.equal(bound.view(1).cue.segments[0].to[0], 76)
        const input = read(source, at + 'len+1'.length)
        assert.equal(input.field.state.term.label, 'x')
        assert.deepEqual(input.field.state.values, [15, 23])
        assert.deepEqual(read(source, at + 'len+1)'.length).field.state.values, [30, 46])
    }
})
test('a scalar inside a rule input keeps its own reading without borrowing a discarded result', () => {
    const source = `fn first[a,b] a
loop 2 do
 fn size count+7
 fw first(2*size+1,size+1)
end`
    const kept = read(source, source.indexOf('*size') + 2)
    const dropped = read(source, source.lastIndexOf('size') + 1)
    for (const { field } of [kept, dropped]) {
        assert.equal(field.state.term.text, 'size')
        assert.deepEqual(field.state.values, [7, 8])
    }
    assert.deepEqual(kept.view(1).lens.effects[0].values, [17])
    assert.equal(kept.view(1).cue.segments.length, 1)
    assert.equal(dropped.view(1).cue, null)
})

test('a discarded use cannot borrow a live sibling of the same parameter', () => {
    const source = 'fn twice[x] x*2\nfn first[a,b] a\ndef jump s do\n fw first(twice(s),twice(s))\nend\njump 5'
    const live = read(source, source.indexOf('(s)') + 1)
    const unused = read(source, source.lastIndexOf('(s)') + 1)
    assert.equal(live.view(0).lines.get(4), '→ 10')
    const { lens, cue, lines } = unused.view(0)
    assert.equal(lens.observation.value, 5)
    assert.equal(lens.term.from, source.lastIndexOf('(s)') + 1)
    assert.equal(cue, null)
    assert.equal(lines.size, 0)
    assert.ok(!lens.spans.some(s => s.from === live.field.state.term.from))
    const formal = familyAt(live.witness, 3, source.indexOf('s do'))
    assert.equal(formal.family.ink.sightings.length, 1)
})
test('the written input identifies the specific application even when its sibling has the same value', () => {
    const source = 'fn square(x) x*x\nfw square(5)+square(5)'
    const { field, view } = read(source, source.lastIndexOf('5'))
    assert.deepEqual(field.state.values, [5])
    assert.equal(field.state.term.from, source.lastIndexOf('5'))
    const { lens, cue } = view()
    assert.equal(cue.measure.value, 5)
    assert.deepEqual(lens.spans.map(s => source.slice(s.from, s.to)), ['x', 'x', 'x', '5'])
    assert.equal(lens.spans.at(-1).from, source.lastIndexOf('5'))
    assert.equal(witnessLines(lens).effects.get(2), '→ 25 → 50')
})

test('the evaluated subexpression and final result keep distinct exact readings', () => {
    const source = 'fn half[x] (x/2)+1\nfw half(5)\nfw half(7)'
    const sub = read(source, source.indexOf(')') + 1)
    const result = read(source, source.indexOf('\n'))
    assert.deepEqual(sub.field.state.values.map(String), ['5/2', '7/2'])
    assert.deepEqual(result.field.state.values.map(String), ['7/2', '9/2'])
})

test('two applications in one command keep both visits and the enclosing distance', () => {
    const source = 'fn scale[x] x*2\nfw scale(3)+scale(4)'
    const { field, view } = read(source, source.indexOf('x'))
    assert.deepEqual(field.state.values, [3, 4])
    const { passage } = field.state
    assert.equal(passage.ink.sightings.length, 1)
    const seq = passage.ink.sightings[0].seq
    assert.deepEqual(passage.indicesOf(seq), [0, 1])
    for (const i of [0, 1, 0]) {
        assert.ok(field.selectVisit(seq))
        assert.equal(field.state.visitIndex, i)
        assert.equal(view().lines.get(2), i ? '→ 8 → 14' : '→ 6 → 14')
    }
})

test('a function returning through another rule, a scalar and a drawing keeps its source', () => {
    const source = `fn grow[x] x+1
fn twice[y] grow(y)*2
def stick d do
  fw d
end
loop 3 do
  fn size twice(count+4)
  stick size
end`
    const { field, view } = read(source, source.indexOf('x'))
    assert.deepEqual(field.state.values, [4, 5, 6])
    const { lines, cue } = view(1)
    assert.equal(lines.get(7), '→ 6 → 12')
    assert.equal(cue.segments.length, 1)
    assert.equal(cue.measure.name, 'x')
    assert.equal(cue.measure.value, 5)
    assert.equal(field.state.passage.ink.sightings.length, 3)
})

test('an unused equal parameter, a redefinition and a cut recording cannot supply a false stroke', () => {
    const source = 'fn pass[a,b] a\nfw pass(8,8)\nfn pass[a,b] b\nfw pass(10,10)'
    const { field, view } = read(source, source.indexOf('b'))
    assert.deepEqual(field.state.values, [8])
    assert.equal(view().cue, null)
    assert.equal(field.state.passage.ink.sightings.length, 0)
    assert.ok(field.watch(field.state.term))
    assert.ok(field.switchParameter(source.indexOf('[a') + 1))
    assert.equal(view().cue.measure.value, 8)
    const clipped = evaluateCandidate(source, { ...termInspection, witness: { maxSightings: 2, terms: true } }).witness
    assert.equal(familyAt(clipped, 1, source.indexOf('b')), null)
})

test('a scalar canvas preview can be borrowed, cancelled, selected and dragged without losing the question', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const source = 'loop 3 do\n fn d 10+count\n fw d\nend'
    let hand, cue
    const view = { hasFocus: true, dispatch(spec) { this.state = this.state.update(spec).state } }
    const shell = createClearing({ cm6: cm, viewOf: () => view, onVisitChange() {}, turtle: {
        lastView: () => ({ project: ([x, y]) => ({ x, y }) }),
        setGhostPickHandler(voice, handler) { if (voice === 'witness') hand = handler },
        setCue(voice, next) { if (voice === 'witness') cue = next },
    } })
    t.after(() => shell.dispose())
    view.state = cm.EditorState.create({ doc: source, extensions: shell.extensions })
    view.dispatch({ selection: { anchor: source.indexOf('d ') } })
    shell.onSelection(view.state.selection, false, "inspect")
    t.mock.timers.tick(500)
    const field = shell.faces.witness
    const { term } = field.read()
    assert.ok(field.watch(term))
    const first = hand.pick([5, 0], 1), third = hand.pick([27, 0], 1)
    hand.onHover(third)
    assert.equal(cue.measure.value, 12)
    assert.equal(field.read().visitIndex, null)
    hand.onHover(null)
    assert.equal(cue.segments.length, 3)
    hand.onDown(first)
    assert.equal(field.read().visitIndex, 0)
    hand.onMove(third, null, first)
    assert.equal(field.read().visitIndex, 2)
    assert.equal(field.read().term, term)
    assert.equal(view.state.doc.toString(), source)
})
