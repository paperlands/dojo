import test from 'node:test'
import assert from 'node:assert/strict'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { witnessLines } from '../../../assets/js/editor/witness-lines.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { visitAxis } from '../../../assets/js/nerve/visit-rail.js'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { familyAt } from '../../../assets/js/editor/parameter-passage.js'
import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { originOf, readersOf } from '../../../assets/js/turtling/witness.js'

function inspect(source, line, focus) {
    const witness = recordTerms(source)
    assert.ok(witness, source)
    const head = source.split('\n').slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0)
    const from = source.indexOf(focus, head)
    const row = witness.sightings.find(r => r.line === line)
    const term = row.nameRange ? { ...row.nameRange, text: focus } : null
    const field = createWitnessField()
    assert.ok(field.attend(witness, line, from, 1, term), source)
    function view(index) {
        if (index != null) assert.ok(field.focusVisit(field.state.term, index))
        const { lens, highlight } = projectWitnessView(field.state)
        return { lens, cue: visitCue(highlight) }
    }
    return { field, view, witness, ...field.state }
}

const tree = `def twig n len do
 fw len
 wait 0.1
 when n>0 do
  lt 31
  twig n-1 len/2
  rt 57
  twig n-1 len/3
  lt 26
 end
 jmp -len
end`

test('time orders the forest, but a return and its inverse stay inside one run', () => {
    const a = 'as A do\n twig 1 90\nend'
    for (const delay of [0, 0.05, 0.1, 0.25]) {
        const b = 'as B do\n wait ' + delay + '\n rt 70\n twig 1 60\nend'
        for (const pair of [[a, b], [b, a]]) {
            const { field, view, visits, family, witness, term } = inspect([tree, ...pair].join('\n'), 1, 'len')
            assert.equal(visits.length, 6)
            assert.equal(family.ink.sightings.length, 6)
            assert.equal(family.walk, null)
            assert.deepEqual(visits.map(r => r.seq), visits.map(r => r.seq).sort((x, y) => x - y))
            for (const [name, length] of [['A', 90], ['B', 60]]) {
                const index = visits.findIndex(r => r.owner.name === name)
                const { owner } = visits[index]
                assert.equal(originOf(witness, owner.launchedBy).nodeValue, name)
                const { walk, run } = view(index).lens
                assert.equal(run, name)
                assert.deepEqual(walk.steps.map(s => s.move.line), [2, 5, 2, 11, 7, 2, 11, 9, 11])
                assert.ok(walk.steps.every(s => s.move.owner === owner))
                const grip = { term, visitIndex: index, visitCount: visits.length, walk, origin: 0 }
                assert.ok(field.stepVisit(3, grip))
                const back = view().lens
                assert.equal(back.action.resume, length)
                assert.equal(back.callerHook.target, 4)
                assert.equal(back.callerHook.nextLine, 7)
                assert.ok(field.stepVisit(4, grip))
                assert.equal(field.state.visitIndex, index)
                assert.equal(view().lens.action.line, 7)
                assert.ok(field.stepVisit(3, grip))
                assert.equal(view().lens.callerHook, back.callerHook)
            }
        }
    }
})

test('repeating a held visit or a clamped step leaves the projection alone', () => {
    const witness = recordTerms(tree + '\ntwig 1 90')
    let paints = 0, changes = 0
    const field = createWitnessField({
        turtle: { setCue: () => paints++ },
        onStateChange: () => changes++,
    })
    assert.ok(field.attend(witness, 1, tree.indexOf('len'), 1))
    const { term, family, visits } = field.state
    const { walk } = family
    const grip = { term, walk, visitIndex: 0, visitCount: visits.length, origin: 0 }
    assert.ok(field.focusVisit(term, 0))
    const held = field.state
    assert.ok(field.focusVisit(term, 0))
    assert.equal(field.state, held)
    assert.deepEqual([paints, changes], [2, 2])
    assert.ok(field.stepVisit(0, grip))
    const draw = field.state
    assert.equal(draw.walkIndex, 0)
    assert.ok(field.stepVisit(-10, grip))
    assert.equal(field.state, draw)
    assert.deepEqual([paints, changes], [3, 3])
    assert.ok(field.stepVisit(0, { ...grip, restore: true }))
    assert.equal(field.state.walkIndex, null)
    assert.deepEqual([paints, changes], [4, 4])
    field.previewVisit(term, 1)
    assert.ok(field.focusVisit(term, 0))
    assert.equal(field.probe(), null)
    assert.deepEqual([paints, changes], [6, 4])
})
test('a canvas choice holds the call while the pointer travels to its return hook', () => {
    const code = tree + '\nas A do\n twig 1 90\nend\nas B do\n rt 70\n twig 1 60\nend'
    const { field, view, family, term, visits } = inspect(code, 1, 'len')
    const leaf = family.members.find(m => m.row.owner.name === 'B' && m.row.line === 6)
    const { walk, index } = leaf
    assert.ok(field.selectMatches(family.ink, [walk.stroke(index).seq]))
    assert.equal(field.state.watching, true)
    const grip = { term, walk, visitIndex: index, visitCount: visits.length, origin: walk.outward[index] }
    assert.ok(field.stepVisit(1, grip))
    const { callerHook } = view().lens
    assert.equal(callerHook.value, 60)
    assert.ok(field.stepVisit(callerHook.target - grip.origin, grip))
    assert.equal(view().lens.run, 'B')
    assert.equal(view().lens.action.line, 7)
})

test('a branch locates an unused parameter but cannot measure it', () => {
    const code = tree.replace('n len do', 'n len tag do').replaceAll(/twig n-1 len\/[23]/g, '$& tag') + '\ntwig 1 90 7'
    const { view, family } = inspect(code, 1, 'tag')
    assert.equal(family.ink.sightings.length, 3)
    assert.equal(family.members[1].moves.length, 0)
    assert.equal(view(1).cue.measure, null)
    assert.equal(inspect(code, 1, 'n').view(1).cue.measure.name, 'n')
})

test('a foreign turn during a wait cannot sever the waiting caller', () => {
    const code = tree.replace(' wait 0.1', '').replace('  rt 57', '  wait 0.05\n  rt 57')
    for (const other of ['', 'as B do\n wait 0.025\n rt 30\nend\n']) {
        const { family } = inspect(code + '\n' + other + 'twig 1 90', 1, 'len')
        const step = family.walk.at(1, 3)
        assert.equal(step.caller.target, 4)
        assert.equal(step.action.resume, 90)
    }
})

test('the launch copies a parameter token without adopting the launching call stack', () => {
    for (const delay of ['', '  wait 0.1\n']) {
        const code = 'def pair len do\n as A do\n' + delay + '  fw len\n end\n fw len/2\nend\npair 40'
        const { family, view, witness } = inspect(code, 1, 'len')
        const [member] = family.members
        const child = member.moves.find(row => row.owner.name === 'A')
        assert.equal(child.terms[0].write, member.write)
        assert.equal(child.context, null)
        assert.notEqual(child.owner, member.row.owner)
        assert.ok(originOf(witness, child.owner.launchedBy))
        assert.equal(view().cue.segments.length, 2)
    }
})

test('a rule keeps its source positions in a child and a repeated receiver is not the same run', () => {
    const code = 'fn scale[x] x*2\nloop 3 do\n as A do\n  fw scale(7)\n end\n wait 0.1\nend'
    const { family, view, visits } = inspect(code, 1, 'x')
    assert.equal(family.ink.sightings.length, 3)
    assert.equal(new Set(visits.map(row => row.owner)).size, 3)
    for (const i of [2, 0, 1]) {
        const { lens, cue } = view(i)
        assert.equal(lens.run, 'A · ' + (i + 1))
        assert.equal(cue.measure.value, 7)
        assert.equal(lens.effects[0].values[0], 14)
    }
})

test('reading is not consumption, even through another rule or a recursive call', () => {
    const first = 'fn first[a,b] a\n'
    for (const [body, name] of [
        ['fn inc[x] x+1\nfw first(8,inc(7))', 'x'],
        ['fn outer[x] first(8,x)\nfw outer(7)', 'x'],
        ['fn x 7\nfw first(8,x)', 'x'],
        ['fn x 7\nfn add[y] first(y,x)\nfw add(8)', 'x'],
    ]) {
        const { view, values, passage } = inspect(first + body, 2, name)
        assert.deepEqual(values, [7])
        assert.equal(view(0).cue, null)
        assert.equal(passage.ink.sightings.length, 0)
    }
    const source = first + 'def go x do\n fw x\n when x>0 do\n go first(0,x)\n end\nend\ngo 7'
    const { witness, family } = inspect(source, 2, 'x')
    assert.deepEqual(family.members.map(m => m.children), [[], []])
    assert.deepEqual(readersOf(witness, family.members[0].write).map(r => r.line), [3, 4, 5])
    assert.deepEqual(familyAt(witness, 8, source.lastIndexOf('7')).values, [7])
})

test('the selected dependency names a guard, not the first operand or a discarded argument', () => {
    const first = 'fn first[a,b] a\n'
    for (const [declarations, body, line] of [
        ['fn limit 5\nfn size 10', '', 3],
        ['def hop limit size do', '\nend\nhop 5 10', 2],
    ]) {
        for (const guard of ['limit<size', 'first(1,limit)<size', 'size+size>limit']) {
            const src = first + declarations + '\nwhen ' + guard + ' do\n fw size\nend' + body
            const { lens } = inspect(src, line, 'size').view(0)
            assert.equal(witnessLines(lens).effects.get(line + 1), 'size = 10 · true', src)
            assert.ok(!lens.spans?.some(s => src.slice(s.from, s.to) === 'limit'))
        }
    }
})

test('a guard with no unique supplying binding shows its truth without guessing a name', () => {
    const src = 'fn x 5\nfn a x+1\nfn b x-1\nwhen a>b do\n fw x\nend'
    const { lens } = inspect(src, 1, 'x').view(0)
    assert.equal(witnessLines(lens).effects.get(4), 'true')
    assert.deepEqual(lens.effects.find(e => e.line === 4).reads.map(t => t.write.name), ['a', 'b'])
})

test('the same binding can appear twice in a rule but feed its answer only once', () => {
    const src = 'fn first[a,b] a\nfn add[x] first(x,x)\nfw add(7)'
    const { lens } = inspect(src, 2, 'x').view(0)
    const uses = lens.spans.filter(s => src.slice(s.from, s.to) === 'x')
    assert.deepEqual(uses.map(s => s.from), [src.indexOf('x'), src.indexOf('(x') + 1])
    assert.equal(witnessLines(lens).effects.get(3), '→ 7')
})
test('the same guard admits whole, decimal and exact fractional suppliers', () => {
    for (const value of ['2', '0.5', '1/3']) {
        const src = 'fn x ' + value + '\nwhen x>0 do\n fw x\nend'
        const { lens } = inspect(src, 1, 'x').view()
        assert.equal(witnessLines(lens).effects.get(2), 'x = ' + value + ' · true')
    }
})
test('one captured read feeds two guards without merging the receiving expressions', () => {
    const src = 'fn x 7\nfn check[a] a+x\nwhen check(8)>14 do\n when check(0)>14 do\n  fw 20\n end\nend'
    const { lens } = inspect(src, 1, 'x').view(0)
    assert.deepEqual(lens.effects.map(e => [e.line, ...e.values]), [[3, true], [4, false]])
    assert.deepEqual(lens.effects.map(e => e.reads[0].from), [src.indexOf('+x') + 1, src.indexOf('+x') + 1])
})
test('a captured operand belongs to the write at definition, never the value at the call', () => {
    const source = 'fn size 7\nfn add[x] x+size\nfw add(4)\nfn size 20\nfw add(4)'
    const first = inspect(source, 1, 'size').view()
    assert.equal(first.cue.segments.length, 2)
    assert.deepEqual(first.lens.effects.map(e => [e.line, ...e.values]), [[3, 11], [5, 11]])
    assert.equal(inspect(source, 4, 'size').view().cue, null)
    const drawing = 'def rod size do\n fn add[x] x+size\n fw add(4)\nend\nrod 7\nrod 20'
    const { view } = inspect(drawing, 1, 'size')
    for (const [i, expected] of [[0, 11], [1, 24]]) {
        assert.equal(view(i).cue.segments.length, 1)
        assert.deepEqual(view().lens.effects[0].values, [expected])
    }
})

test('switching the question preserves application identity, not just the enclosing row', () => {
    for (const [expr, input] of [['scale(3)+scale(4)', 4], ['scale(scale(3))', 6]]) {
        const code = 'fn scale[x] x*2\nfw ' + expr
        const { field, view } = inspect(code, 1, 'x')
        view(1)
        assert.ok(field.switchParameter(code.indexOf('scale')))
        assert.equal(field.state.visitIndex, 1)
        assert.equal(view().lens.observation.value, input * 2)
        assert.ok(field.switchParameter(code.indexOf('x')))
        assert.equal(view().lens.observation.value, input)
    }
})

test('a direct sighting keeps its occurrence; a stroke pick cycles shared ink', () => {
    for (const expr of ['scale(3)+scale(4)', 'scale(scale(3))', 'scale(3)+scale(3)']) {
        const { field, view, witness, visits } = inspect('fn scale[x] x*2\nfw ' + expr, 1, 'x')
        assert.equal(visits[0], visits[1])
        view(1)
        assert.ok(field.selectVisit(visits[1].seq, { direct: true, witness }))
        assert.equal(field.state.visitIndex, 1)
        assert.ok(field.selectVisit(visits[1].seq))
        assert.equal(field.state.visitIndex, 0)
    }
})

function previewAt(source, name, before, insert) {
    const s = EditorState.create({ doc: source })
    const comparison = createVisitComparison()
    const field = createWitnessField({ comparison, viewOf: () => ({ state: s }) })
    assert.ok(field.attend(recordTerms(source), 1, source.indexOf(name), 1))
    const from = source.lastIndexOf(before)
    const change = { from, to: from + before.length, insert }
    const tr = s.update({ changes: change })
    const show = scrub => {
        comparison.preview(tr.newDoc.toString(), undefined, tr.changes, scrub ? change : null)
        return projectWitnessView(field.state, comparison.read(field.state))
    }
    return { field, comparison, show }
}

test('an unmatched application is not an observation of the unchanged document', () => {
    const { field, comparison, show } = previewAt('fn scale[x] x*2\nfw scale(35)+scale(40)', 'x', '40', '55')
    field.focusVisit(field.state.term, 1)
    const held = field.state
    assert.equal(field.observe().value, 40)
    assert.equal(show(true).lens, null)
    assert.equal(visitAxis({ read: () => field.state, comparison: comparison.read }), null)
    assert.equal(field.observe(), null)
    comparison.preview(null)
    assert.equal(field.state, held)
    assert.equal(field.observe().value, 40)
})

test('an aligned number alone cannot borrow the old branch or its return address', () => {
    const { field, comparison, show } = previewAt(tree + '\ntwig 1 90', 'len', '90', '120')
    const { term, visits, family: { walk } } = field.state
    field.focusVisit(term, 0)
    field.stepVisit(3, { term, walk, visitIndex: 0, visitCount: visits.length, origin: 0 })
    const held = field.state
    assert.equal(projectWitnessView(held).lens.action.value, -45)
    for (const scrub of [false, true]) {
        const { lens, highlight } = show(scrub)
        assert.equal(lens.observation.value, 60)
        assert.equal(lens.observation.sighting, null)
        assert.equal(highlight, null)
        assert.equal(lens.action, undefined)
        assert.equal(lens.value, lens.observation.value)
        assert.equal(held.values[held.visitIndex], 45)
        assert.equal(lens.callerHook, undefined)
        assert.equal(lens.walk, undefined)
        assert.equal(lens.watchSource, null)
        if (!scrub) assert.equal(lens.spans, undefined)
    }
    comparison.preview(null)
    assert.equal(projectWitnessView(held).lens.action.value, -45)
    field.selectVisit(visits[0].seq, { direct: true })
    assert.equal(field.state.visitIndex, 0)
    assert.equal(field.state.walkIndex, null)
    assert.equal(field.state.selectedSighting, visits[0])
})
