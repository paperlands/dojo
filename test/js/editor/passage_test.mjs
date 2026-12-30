import test from 'node:test'
import assert from 'node:assert/strict'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { frameChange, originOf, unfold } from '../../../assets/js/turtling/witness.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'

function capture(source, options = {}) {
    const result = evaluateCandidate(source, { ...termInspection, ...options })
    assert.equal(result.status, 'ready', result.reason ?? result.error)
    return result.witness
}

function attend(source, line, name, index = 0) {
    const witness = capture(source)
    const from = source.split('\n').slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0)
    const head = source.indexOf(' ' + name + ' ', from) + 1
    const field = createWitnessField()
    const target = witness.sightings.find(r => r.line === line)?.nameRange
    const term = target ? { ...target, text: name } : null
    assert.ok(field.attend(witness, line, head, 1, term))
    const focus = i => field.focusVisit(field.state.term, i)
    assert.ok(focus(index))
    const view = () => projectWitnessView(field.state)
    const lines = () => view().highlight?.moves.map(r => r.line) ?? []
    const links = () => view().lens.links.map(link => [link.index, Number(link.value)])
    return { field, focus, view, lines, links, witness }
}

test('naming an intermediate never costs the turn or borrows the following stroke', () => {
    for (const body of [
        'rt x+1', 'fn y x+1\nrt y', 'fn y x+1\nfn z y\nrt z',
        'def take v do\n fn y v+1\n rt y\nend\ntake x',
        'as A do\n fn y x+1\n rt y\nend',
    ]) {
        const { view } = attend('fn x 7\n' + body + '\nfw 10', 1, 'x')
        const cue = visitCue(view().highlight)
        assert.deepEqual(cue.turns.map(t => t.axial.degrees), [-8], body)
        assert.deepEqual(cue.segments, [], body)
    }
})

test('the branch using h survives the renewal of x, on either side of the write', () => {
    const source = `fn x 0
loop 4 do
 fn h x/2
 rt h
 fn x x+38
 fw h
end`
    for (const order of ['rt h\n fn x x+38\n fw h', 'fw h\n fn x x+38\n rt h', 'fn x x+38\n rt h\n fw h']) {
        const text = source.replace('rt h\n fn x x+38\n fw h', order)
        const line = text.slice(0, text.indexOf('fn x x')).split('\n').length
        const { focus, view, lines, links } = attend(text, line, 'x')
        assert.deepEqual(lines(), [3, 4, 5, 6].filter(n => n !== line))
        assert.deepEqual(links(), [[1, 76]])
        const cue = visitCue(view().highlight)
        assert.equal(cue.segments.length, 1)
        assert.equal(cue.turns[0].axial.degrees, -19)
        focus(3)
        assert.deepEqual(lines(), [])
        assert.deepEqual(links(), [])
        assert.equal(visitCue(view().highlight), null)
    }
})

test('every legal interleaving of a fork, a join, two turns and an equal overwrite', () => {
    const jobs = [
        ['fn a x+1'], ['fn b x-1'], ['fn d a-b', 0, 1], ['fw d', 2],
        ['rt a', 0], ['lt b', 1], ['fn x 7', 0, 1],
    ]
    let orders = 0
    function check(order) {
        if (order.length < jobs.length) {
            for (const [index, [, ...needs]] of jobs.entries())
                if (!order.includes(index) && needs.every(n => order.includes(n))) check([...order, index])
            return
        }
        const body = order.map(i => jobs[i][0])
        const source = ['fn x 7', ...body, 'fw x'].join('\n')
        const { view, lines } = attend(source, 1, 'x')
        const expected = order.filter(i => i !== 6)
        assert.deepEqual(lines().map(n => order[n - 2]), expected, source)
        const cue = visitCue(view().highlight)
        assert.equal(cue.segments.length, 1)
        assert.deepEqual(cue.turns.map(t => t.axial.degrees),
            expected.filter(i => i === 4 || i === 5).map(i => i === 4 ? -8 : 6), source)
        orders++
    }
    check([])
    assert.equal(orders, 144)
})

test('a diamond keeps both operands, one stroke, and the unchanged answer', () => {
    const source = `fn x 7
fn a x+1
fn b x-1
fn d a-b
fw d
rt a`
    for (const x of [7, 8]) {
        const { view, lines } = attend(source.replace('7', String(x)), 1, 'x')
        assert.deepEqual(lines(), [2, 3, 4, 5, 6])
        const difference = view().lens.effects.find(e => e.line === 4)
        assert.deepEqual(difference.reads.map(r => r.value), [x + 1, x - 1])
        assert.deepEqual(difference.values, [2])
        const cue = visitCue(view().highlight)
        assert.equal(cue.segments.length, 1)
        assert.equal(cue.turns[0].axial.degrees, -(x + 1))
    }
})

test('a scalar feeds only the receiving helper slot even when both numbers are 8', () => {
    const { lines } = attend(`fn x 7
def fan a b do
 fw a
 rt b
end
fan x+1 8`, 1, 'x')
    assert.deepEqual(lines(), [6, 3])
})

test('return means a witnessed passage to this role, not this name, number or iteration', () => {
    const alternating = attend(`fn q 1
loop 5 do
 rt q
 fn q 7-q
end`, 4, 'q')
    assert.deepEqual(alternating.links(), [[1, 1]])
    const twice = attend(`fn q 1
loop 3 do
 fn q q+1
 fw q
 fn q q+10
 rt q
end`, 3, 'q')
    assert.deepEqual(twice.lines(), [4, 5, 6])
    assert.deepEqual(twice.links(), [[1, 13]])
    const inner = attend(`fn q 0
loop 2 do
 loop 3 do
 fn q q+1
 rt q
 end
end`, 4, 'q', 2)
    assert.deepEqual(inner.links(), [[3, 4]])
    const reset = attend(`fn q 0
loop 2 do
 fn q 0
 loop 3 do
 fn q q+1
 rt q
 end
end`, 5, 'q', 2)
    assert.deepEqual(reset.links(), [])
    const foreign = attend(`fn x 1
fn y x
loop 6 do
 fn y y+1
 fw y
end`, 1, 'x')
    assert.deepEqual(foreign.lines(), [2, 4, 5, 4])
    assert.deepEqual(foreign.links(), [])
})

test('coupled updates can return through two paths of unequal length', () => {
    const { lines, links, focus } = attend(`fn a 1
fn b 1
loop 5 do
 fn p a+b
 fn a b
 fn b p
 fw a
 rt b
end`, 6, 'b')
    assert.deepEqual(lines(), [8, 4, 5, 7, 4])
    assert.deepEqual(links(), [[1, 3], [2, 5]])
    focus(2)
    assert.deepEqual(links(), [[3, 8], [4, 13]])
})

test('a swapped recursive pair returns through the other slot, not the next call', () => {
    const { lines, links, focus, field } = attend(`def pair a b do
 fw a
 rt b
 when a>0 do
 pair b a-1
 end
end
pair 3 2`, 1, 'a')
    assert.deepEqual(lines(), [2, 4, 5, 3, 5])
    assert.deepEqual(links(), [[2, 2]])
    const calls = field.state.visits
    assert.equal(calls[1].terms.find(t => t.write?.name === 'a').write, calls[0].writes[0])
    assert.notEqual(calls[1].writes[1], calls[0].writes[0])
    focus(2)
    assert.deepEqual(links(), [[0, 3], [4, 1]])
})

test('same call site, length and depth are still two choices on the dial', () => {
    const { links, focus, field } = attend(`def fork v do
 fw v
 when v>2 do
 loop 2 do
 fork v/2
 end
 end
end
fork 6`, 1, 'v')
    assert.deepEqual(links(), [[1, 3], [4, 3]])
    focus(1)
    const first = field.state.selectedSighting
    assert.deepEqual(links(), [[0, 6], [2, 1.5], [3, 1.5]])
    focus(4)
    assert.notEqual(first, field.state.selectedSighting)
    assert.deepEqual(links(), [[0, 6], [5, 1.5], [6, 1.5]])
})

test('a spiral gains an occurrence across the threshold; a cut before return has no outgoing pose', () => {
    const source = `def spiral len do
  fw len
  rt 90
  when len > 8 do
    spiral len/2
  end
end
spiral 100`
    for (const [seed, count] of [[128, 5], [129, 6]]) {
        const { focus, field, links, view } = attend(source.replace('100', String(seed)), 1, 'len')
        assert.equal(field.state.values.length, count)
        assert.deepEqual(links(), [[1, seed / 2]])
        focus(count - 1)
        assert.equal(links().length, 1)
        assert.ok(view().lens.links[0].prior)
    }
    const timed = 'def leg n do\n fw n\n wait 2\n rt 90\nend\nleg 15'
    const call = ageMs => capture(timed, { ageMs }).sightings.find(r => r.invocation)
    assert.equal(frameChange(call(1000)), null)
    assert.deepEqual(frameChange(call(2000)), { distance: 15, degrees: 90 })
})

test('a complete revolution has a sweep but no net rotation; a timed follower never sees a future return', () => {
    const { field, view } = attend('def ring x do\n rt x\nend\nring 360', 1, 'x')
    assert.equal(view().lens.frame.degrees, 0)
    assert.equal(visitCue(view().highlight).turns[0].axial.degrees, -360)
    field.follow(0, { tMs: 0, key: 'live' })
    assert.equal(view().lens.frame, undefined)
    assert.equal(view().lens.links, undefined)
})

function revise(source, index, before, insert) {
    const { field } = attend(source, 1, 'len', index)
    const state = EditorState.create({ doc: source })
    const comparison = createVisitComparison()
    comparison.select(field.state, state.doc)
    const from = source.lastIndexOf(before)
    const change = { from, to: from + before.length, insert }
    const { changes, newDoc } = state.update({ changes: change })
    const candidate = capture(newDoc.toString())
    const preview = () => comparison.preview(newDoc.toString(), candidate, changes, change)
    const read = () => projectWitnessView(field.state, comparison.read(field.state))
    const release = () => {
        const held = comparison.advance(source, changes)
        const focus = createTermFocus()
        assert.ok(focus.edit(field, state.doc, newDoc, 2, changes, task => task(), held))
    }
    preview()
    return { field, preview, read, release, cancel: () => comparison.preview(null) }
}

test('the right-left visit survives a changed scale; its sibling with the same length is not its address', () => {
    const twig = `def twig n len do
  fw len
  when n>0 do
    lt 31
    twig n-1 len*0.62
    rt 57
    twig n-1 len*0.80
    lt 26
  end
  jmp -len
end
twig 5 80`
    const { field, read, preview, cancel, release } = revise(twig, 33, '0.62', '0.65')
    assert.equal(read().lens.reading.number, '41.6')
    assert.equal(read().lens.reading.old, '39.68')
    assert.equal(read().lens.links, null)
    assert.equal(read().highlight, null)
    assert.ok(read().lens.effects.some(e => e.line === 2 && e.values[0] === 41.6))
    cancel()
    assert.equal(read().lens.reading.number, '39.68')
    assert.equal(read().lens.links[0].index, 32)
    preview()
    release()
    assert.equal(field.state.visitIndex, 33)
    assert.equal(field.state.family.members[33].parents[0], 32)
    assert.equal(read().lens.reading.number, '41.6')
    assert.ok(read().lens.frame.distance < 1e-9)
    assert.ok(read().lens.frame.degrees < 1e-9)

    const fork = revise(twig, 0, '26', '25')
    assert.equal(fork.read().lens.reading.number, '80')
    assert.equal(Math.round(fork.read().lens.frame.degrees), 31)
    assert.ok(fork.read().lens.frame.distance > 90)
    assert.equal(fork.read().lens.frame.line, 11)
    fork.cancel()
    assert.equal(fork.read().lens.frame.degrees, 0)
})

test('an extra spiral stroke withdraws the preview correspondence; release opens the new family', () => {
    const source = `def spiral len do
  fw len
  rt 90
  when len > 8 do
    spiral len/2
  end
end
spiral 128`
    const { field, read, release } = revise(source, 3, '128', '129')
    assert.equal(read().lens, null)
    assert.equal(read().highlight, null)
    release()
    assert.equal(field.state.visitIndex, null)
    assert.equal(field.state.values.length, 6)
    assert.ok(field.state.watching)
})

test('a parameter passes through a scalar and a helper before the next invocation', () => {
    const source = `def relay v do
  branch v
end
def branch len do
  fn half len/2
  fw half
  when len>2 do
    relay half
  end
end
branch 8`
    const { links, lines, field } = attend(source, 4, 'len')
    assert.deepEqual(field.state.values, [8, 4, 2])
    assert.deepEqual(lines(), [5, 6, 7, 8, 2])
    assert.deepEqual(links(), [[1, 4]])
})

test('no passage outlives its recording or claims a clipped family', () => {
    const source = 'fn x 2\nfn y x+1\nfw y'
    const w = capture(source), token = w.sightings[0].writes[0]
    assert.equal(unfold(capture(source), [token]), null)
    for (const options of [{ maxSightings: 2 }, { lines: [1, 3] }]) {
        const cut = capture(source, { witness: { terms: true, ...options } })
        const write = cut.sightings[0].writes[0]
        assert.ok(originOf(cut, write))
        assert.equal(unfold(cut, [write]), null)
    }
})
