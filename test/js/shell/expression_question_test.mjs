import test from 'node:test'
import assert from 'node:assert/strict'
import * as cm6 from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { functionTrial } from '../../../assets/js/editor/function-trial.js'
import { functionBead } from '../../../assets/js/editor/number-scrub-extension.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { visitAxis, visitLayout } from '../../../assets/js/nerve/visit-rail.js'
import { projectAttention } from '../../../assets/js/nerve/sill-attention.js'

function editor(t, doc, play = null, comparison = createVisitComparison()) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const view = { dispatch(spec) { this.state = this.state.update(spec).state } }
    const cues = new Map()
    const frames = new Set()
    const clearing = createClearing({
        cm6, viewOf: () => view, turtle: {
            setCue: (key, cue) => cues.set(key, cue),
            onViewFrame(fn) { frames.add(fn); return () => frames.delete(fn) },
        },
        readPlay: () => play,
        visitComparison: comparison, onVisitChange() {},
    })
    view.state = cm6.EditorState.create({ doc, extensions: clearing.extensions })
    t.after(() => clearing.dispose())
    const field = clearing.faces.witness
    const source = () => view.state.doc.toString()
    function select(from, to = from) {
        view.dispatch({ selection: { anchor: from, head: to } })
        clearing.onSelection(view.state.selection)
    }
    function edit(changes, caret) {
        const before = view.state.doc
        const tr = view.state.update({ changes, selection: { anchor: caret } })
        view.state = tr.state
        clearing.onDoc({ before, text: source(), changes: tr.changes })
        clearing.onSelection(view.state.selection, true)
    }
    return {
        field, clearing, comparison, source, select, edit, cues, frames,
        axis: () => visitAxis(field, play), settle: () => t.mock.timers.tick(100),
        view, play(patch) { Object.assign(play, patch); clearing.onPlay() },
        focus(text) { const at = source().indexOf(text); select(at, at + text.length) },
        replace(text, insert) {
            const from = source().indexOf(text)
            edit({ from, to: from + text.length, insert }, from + insert.length)
        },
    }
}

const walk = `fn x 0
loop 360 do
  fw 50sin[x]
  rt 3
  fn x x+1
  wait 1/24
end`

const paused = (source = walk, tMs = 1251) => ({
    phase: 'paused', authorized: true, alone: true, canScrub: true, key: 'one',
    admittedSource: source, tMs, caughtUp: true,
})

test('resting on a timed expression follows confirmed visits without pinning or seeking', t => {
    const source = 'loop 50 do\n  fw mod(count*8, 12)\n  wait 1/2\nend'
    const clock = { ...paused(source, 0), phase: 'running', canScrub: false }
    const e = editor(t, source, clock)
    const head = source.indexOf(')') + 1
    e.view.hasFocus = true
    e.select(head)
    t.mock.timers.tick(300)
    const reading = () => projectWitnessView(e.field.read()).lens?.reading.number
    assert.equal(reading(), '0')
    assert.equal(e.field.read().watching, false)
    assert.equal(e.axis(), null)
    e.play({ tMs: 499 })
    assert.equal(reading(), '0')
    e.play({ tMs: 500 })
    assert.equal(reading(), '8')
    const visit = e.field.observe()
    assert.equal(visit.atMs, 500)
    assert.equal(visit.term.text, 'mod(count*8, 12)')
    assert.equal(visit.value, 8)
    assert.equal(visit.sighting.turn.index, 1)
    assert.deepEqual(e.cues.get('witness').segments.map(s => [s.from[0], s.to[0]]), [[0, 8]])
    e.play({ tMs: 1000, caughtUp: false })
    assert.equal(reading(), '8')
    assert.equal(e.field.observe(), visit)
    e.play({ caughtUp: true })
    assert.equal(reading(), '4')
    e.play({ phase: 'finished', tMs: 25000 })
    assert.equal(e.field.read().visitIndex, 49)
    assert.equal(reading(), '8')
    assert.equal(e.view.state.selection.main.head, head)
    e.select(0)
    assert.equal(e.field.read().phase, 'idle')
})
test('pause reveals the innermost completed reading without claiming the ruler or the caret', t => {
    const clock = paused()
    const e = editor(t, walk, clock)
    const fw = walk.indexOf('fw')
    e.view.dispatch({ selection: { anchor: fw } })
    e.play({})
    const read = e.field.read
    const sample = () => [read().term.text, read().visitIndex, projectWitnessView(read()).lens.reading.number]
    assert.deepEqual(sample(), ['50sin[x]', 30, '25'])
    const { turn, turnCount } = projectWitnessView(read()).lens
    assert.deepEqual([turn.line, turn.index, turnCount], [2, 30, 360])
    assert.equal(e.axis(), null)
    assert.ok(e.cues.get('witness'))
    e.select(walk.indexOf('sin'))
    assert.deepEqual(sample(), ['sin[x]', 30, '0.5'])
    e.select(walk.indexOf('x]'))
    assert.deepEqual(sample(), ['x', 30, '30'])
    e.play({ tMs: 3751 })
    assert.deepEqual(sample(), ['x', 90, '90'])
    e.select(walk.indexOf('x x+1'))
    assert.deepEqual(sample(), ['x', 90, '91'])
    assert.equal(e.view.state.selection.main.head, walk.indexOf('x x+1'))
    e.play({ phase: 'running', canScrub: false })
    assert.equal(read().phase, 'idle')
    assert.equal(e.cues.get('witness'), null)
})

test('one glow follows the clock, never selects or stops it, and releases without reopening', t => {
    const clock = paused()
    const e = editor(t, walk, clock)
    const read = e.field.read
    e.play({})
    e.select(walk.indexOf('fw'))
    const { term, witness } = read()
    assert.equal(e.frames.size, 0)
    assert.equal(e.field.watch({ ...term }), false)
    assert.equal(e.field.watch(term), true)
    e.select(walk.indexOf('rt'))
    assert.equal(read().term, term)
    const axis = e.axis()
    const projected = projectAttention({ axis, play: clock })
    assert.equal(projected.ruler, 'time')
    assert.equal(projected.magnet, null)
    assert.equal(projected.seekOffer, null)
    assert.equal(axis.seek, undefined)
    assert.equal(axis.trace(1251, 100).path.match(/[ML]/g).length, 31)
    assert.equal(e.frames.size, 1)
    Object.assign(clock, { phase: 'running', tMs: 3751, canScrub: false })
    for (const tick of e.frames) tick()
    assert.equal(read().witness, witness)
    assert.equal(e.axis().reading.number, '50')
    assert.equal(e.axis().trace(3751, 100).path.match(/[ML]/g).length, 91)
    assert.equal(e.view.state.selection.main.head, walk.indexOf('rt'))
    const same = read()
    e.play({ tMs: 3752 })
    assert.equal(read(), same)
    e.play({ phase: 'paused', canScrub: true, tMs: 1 })
    assert.equal(read().visitIndex, 0)
    assert.equal(e.field.watch(term), true)
    assert.equal(e.frames.size, 0)
    e.play({ tMs: 1251 })
    assert.equal(read().phase, 'idle')
    assert.equal(e.cues.get('witness'), null)
    assert.equal(e.axis(), null)
})

function decorations(view) {
    const rows = []
    for (const set of view.state.facet(cm6.EditorView.decorations)) {
        set.between?.(0, view.state.doc.length, (from, to, d) => {
            rows.push({ from, to, mark: d.spec.class, widget: d.spec.widget })
        })
    }
    return rows
}

test('editing a sine keeps its place, never its old answer or watch target', t => {
    const e = editor(t, 'fw sin(30)')
    e.view.hasFocus = true
    const lens = () => decorations(e.view).find(row => row.widget?.place)?.widget
    e.focus('30')
    assert.equal(lens().reading.number, '0.5')
    assert.equal(lens().continuing, false)
    e.replace('30', '4')
    assert.equal(lens().place.column, 10)
    assert.equal(lens().term, undefined)
    assert.equal(lens().reading, undefined)
    assert.equal(e.cues.get('witness'), null)
    e.settle()
    assert.equal(lens().reading.number, '0.0697565')
    assert.equal(lens().place.column, 10)
    e.edit({ from: 8, insert: '5' }, 9)
    e.settle()
    assert.equal(lens().reading.number, '0.707107')
    assert.equal(lens().continuing, true)
    e.select(10)
    assert.equal(lens().term.text, 'sin(45)')
    assert.equal(lens().continuing, true)
    e.select(9)
    assert.equal(lens().term.text, '45')
    assert.equal(lens().continuing, true)
    e.edit({ from: 8, to: 9, insert: '' }, 8)
    assert.equal(lens().reading, undefined)
    e.select(0)
    assert.equal(lens(), undefined)
    e.clearing.clear()
    t.mock.timers.tick(300)
    assert.equal(lens(), undefined)
})

test('a fresh line cannot inherit a result from the previous line', t => {
    const e = editor(t, 'fw sin(30)\nfw sin(30)')
    e.view.hasFocus = true
    const lens = () => decorations(e.view).find(row => row.widget?.reading)?.widget
    e.select(9)
    t.mock.timers.tick(200)
    assert.equal(lens().reading.number, '0.5')
    e.select(20)
    assert.equal(lens(), undefined)
    t.mock.timers.tick(200)
    assert.equal(lens().continuing, false)
})

test('the button stays under the hand; its quiet echo follows the write, not the spelling', t => {
    const e = editor(t, walk, paused(walk, 0))
    const { view } = e
    const widget = () => decorations(view).find(row => row.widget?.term).widget
    const echo = () => decorations(view).filter(row => row.mark === 'cm-witness-source').map(row => row.from)
    const doc = {
        createElement(tag) {
            return {
                tagName: tag.toUpperCase(), ownerDocument: doc, dataset: {}, children: [],
                appendChild(child) { this.children.push(child); return child },
                setAttribute(key, value) { this[key] = value },
            }
        },
    }
    e.select(walk.indexOf('fw'))
    view.dom = { ownerDocument: doc }
    const button = widget().toDOM(view)
    const [answer, input] = button.children
    assert.deepEqual([button.tagName, button['aria-pressed'], answer.children[1].textContent, input.textContent], ['BUTTON', 'false', '0', ' x = 0'])
    assert.deepEqual(echo(), [])
    button.onclick()
    assert.deepEqual(echo(), [walk.indexOf('x 0')])
    e.play({ tMs: 1251 })
    assert.equal(widget().updateDOM(button, view), true)
    assert.equal(button.children[0], answer)
    assert.equal(button.children[1], input)
    assert.deepEqual([button['aria-pressed'], answer.children[1].textContent, input.textContent], ['true', '25', ' x = 30'])
    assert.equal(answer.children[2].textContent, '', 'no next value before its time')
    assert.deepEqual(echo(), [walk.indexOf('x x+1')])
    button.onclick()
    assert.deepEqual(echo(), [])
    e.play({ tMs: 3751 })
    assert.equal(e.field.read().phase, 'idle')
    e.select(walk.indexOf('sin'))
    assert.equal(e.field.read().term.text, 'sin[x]')
    assert.equal(view.state.selection.main.head, walk.indexOf('sin'))
})

test('a delayed exhale cannot erase a new question, and reduced motion leaves no residue', async t => {
    const e = editor(t, walk, paused())
    const { view, field } = e
    let finish, motion = true
    const finished = new Promise(resolve => { finish = resolve })
    view.dom = {
        ownerDocument: { defaultView: { matchMedia: () => ({ matches: motion }) } },
        querySelector: () => ({ getAnimations: () => [{ animationName: 'witness-warm', finished }] }),
    }
    e.select(walk.indexOf('fw'))
    field.watch(field.read().term)
    field.watch(field.read().term)
    assert.equal(field.read().phase, 'idle')
    assert.deepEqual(decorations(view).map(r => r.mark), ['cm-witness-afterglow'])
    e.select(walk.indexOf('x]'))
    field.watch(field.read().term)
    finish()
    await finished
    assert.equal(field.read().term.text, 'x')
    assert.ok(decorations(view).some(r => r.widget?.watching))
    motion = false
    assert.equal(e.clearing.handleEscape(null, { inEditor: true }), true)
    assert.equal(field.read().phase, 'idle')
    assert.deepEqual(decorations(view), [])
})

test('two independent inputs never nominate an arbitrary supplier', t => {
    const doc = 'fn a 4\nfn b 6\nfw a+b\nwait 1'
    const e = editor(t, doc, paused(doc, 0))
    e.select(doc.indexOf('fw'))
    e.field.watch(e.field.read().term)
    assert.equal(e.field.read().term.text, 'a+b')
    assert.equal(decorations(e.view).some(r => r.mark === 'cm-witness-source'), false)
})
test('a late running frame keeps the last confirmed visit, cue and trace without predicting the next', t => {
    const clock = paused()
    const e = editor(t, walk, clock)
    const read = e.field.read
    e.select(walk.indexOf('fw'))
    e.field.watch(read().term)
    const held = read(), cue = e.cues.get('witness')
    const path = e.axis().trace(clock.tMs, 100).path
    const running = { phase: 'running', canScrub: false, caughtUp: false, tMs: 3751 }
    Object.assign(clock, running)
    assert.equal(e.axis().trace(clock.tMs, 100)?.path, path, 'the sill can paint before the frame callback')
    for (const tick of e.frames) tick()
    assert.equal(read(), held)
    assert.equal(e.cues.get('witness'), cue)
    assert.equal(e.axis().reading.number, '25')
    e.play({ caughtUp: true })
    assert.equal(e.axis().reading.number, '50')
    assert.equal(e.axis().trace(clock.tMs, 100).path.match(/[ML]/g).length, 91)

    for (const patch of [{ key: 'replacement' }, { tMs: 1 }, { caught: true }, { alone: false },
        { authorized: false }, { handGrabbing: true }, { admittedSource: 'fw 25' }]) {
        e.play({ ...running, ...patch })
        assert.equal(e.cues.get('witness'), null)
        assert.equal(e.axis().trace(clock.tMs, 100), null)
        e.play({ ...running, key: 'one', caught: false, alone: true, authorized: true,
            handGrabbing: false, admittedSource: walk })
        assert.equal(e.axis().reading, null, 'lag alone cannot revive a withdrawn visit')
        e.play({ caughtUp: true })
        assert.equal(e.axis().reading.number, '50')
    }
})

test('a watch needs no comparison: edits, missing evidence and new visits leave it in place', t => {
    const e = editor(t, 'loop 3 do\n  fw mod(count, 2)\nend', null, null)
    const read = e.field.read
    e.focus('mod(count, 2)')
    e.field.watch(read().term)
    e.replace('2)', ')')
    e.settle()
    assert.equal(read().phase, 'holding')
    assert.equal(read().watching, true)
    e.replace(')', '4)')
    e.settle()
    assert.deepEqual(read().values, [0, 1, 2])
    e.replace('3 do', '6 do')
    e.settle()
    assert.equal(read().visitIndex, null)
    assert.deepEqual(read().values, [0, 1, 2, 3, 0, 1])
    assert.equal(read().watching, true)
    e.field.watch(read().term)
    assert.equal(read().phase, 'idle')
})
test('a watched expression outlives its visit count, but the ordinal comparison does not', t => {
    const e = editor(t, 'loop 5 do\n  fw mod(count, 3)\nend')
    const read = e.field.read
    e.focus('mod(count, 3)')
    e.field.watch(read().term)
    e.axis().seek(4)
    e.replace('5', '2')
    e.settle()
    assert.equal(read().watching, true)
    assert.equal(read().visitIndex, null)
    assert.deepEqual(read().values, [0, 1])
    assert.equal(e.comparison.read(read()).ghost, null)
    e.replace('3', '4')
    assert.equal(projectWitnessView(read()).lens.reading.number, '…')
    e.settle()
    assert.equal(read().term.text, 'mod(count, 4)')
    assert.equal(read().watching, true)
    e.replace('2', '6')
    e.field.watch(read().term)
    e.settle()
    assert.equal(read().phase, 'idle')
})

test('a new line beside a watch is not part of its spelling', t => {
    const e = editor(t, 'fn x 20\nfw x')
    const read = e.field.read
    e.select(11, 12)
    e.field.watch(read().term)
    e.edit({ from: 12, insert: '\nrt 90' }, 18)
    e.settle()
    assert.equal(read().term.text, 'x')
    assert.equal(read().watching, true)
    e.edit({ from: 0, insert: 'rt 30\n' }, 6)
    e.settle()
    assert.equal(read().line, 3)
    assert.equal(read().values[0], 20)
    assert.equal(read().watching, true)
})

test('a watch between runs can be edited before the first encounter', t => {
    const source = 'wait 1\nfw 25\nwait 1'
    const e = editor(t, source, paused(source, 1100))
    e.select(source.indexOf('fw'))
    const read = e.field.read
    e.field.watch(read().term)
    e.play({ phase: 'running', tMs: 0, key: 'again' })
    assert.equal(read().visitIndex, -1)
    e.replace('25', '45')
    e.settle()
    assert.equal(read().watching, true)
    e.play({ admittedSource: e.source(), tMs: 1100 })
    assert.equal(read().values[read().visitIndex], 45)
})
test('a watch keeps the original answer through editing and follows the admitted replacement', t => {
    const clock = paused()
    const e = editor(t, walk, clock)
    const read = e.field.read
    e.select(walk.indexOf('fw'))
    e.field.watch(read().term)
    e.replace('sin', 'co')
    e.settle()
    assert.equal(read().phase, 'holding')
    assert.ok(read().watching)
    assert.equal(e.axis().trace(clock.tMs, 100), null, 'unfinished text keeps time without drawing a detached answer')
    assert.equal(e.axis().seek, undefined)
    e.replace('co[', 'cos[')
    e.settle()
    assert.equal(read().watching, true)
    assert.equal(e.axis().reading.old, '25')
    assert.equal(e.axis().trace(clock.tMs, 100), null, 'a candidate is not yet the admitted walk')
    e.play({ phase: 'running', canScrub: false, admittedSource: e.source(), tMs: 3751 })
    const axis = e.axis()
    assert.deepEqual([axis.reading.old, axis.reading.number], ['50', '≈0'])
    assert.ok(axis.trace(3751, 100).ghost)
    assert.equal(read().term.text, '50cos[x]')
    e.field.watch(read().term)
    assert.equal(read().phase, 'idle')
})

test('no future value, wrong source, other seat or caught instant can pose as a pause', t => {
    const source = 'wait 1\nfw 25\nwait 1'
    const clock = paused(source, 500)
    const e = editor(t, source, clock)
    const read = e.field.read
    e.play({})
    e.select(source.indexOf('fw'))
    assert.equal(read().phase, 'idle')
    e.play({ tMs: 1100 })
    assert.equal(read().values[read().visitIndex], 25)
    e.field.watch(read().term)
    for (const patch of [{ tMs: 0 }, { authorized: false }, { alone: false }, { caughtUp: false },
        { caught: true }, { moon: { comparing: true } }, { admittedSource: 'fw 25' }]) {
        e.play(patch)
        assert.equal(e.axis().trace(clock.tMs, 10), null)
        assert.equal(e.cues.get('witness'), null)
        assert.equal(projectWitnessView(read()).lens.reading.number, '…')
        e.play({ ...paused(source, 1100), moon: null, caught: false })
        assert.equal(e.axis().reading.number, '25')
    }
})

test('a deferred random value has no stand-in at pause', t => {
    const other = 'fw 5random\nwait 1'
    const random = editor(t, other, paused(other))
    random.select(1)
    assert.equal(random.field.read().phase, 'idle')
})

test('the first different reading is about the selected expression, not the final position', t => {
    const e = editor(t, 'loop 6 do\n  fw mod(10, 3)\nend')
    e.focus('mod(10, 3)')
    e.axis().seek(5)
    e.replace('10', 'count')
    assert.equal(e.axis().difference, null, 'no claim during the edit')
    e.settle()
    const axis = e.axis()
    assert.equal(axis.difference, 0)
    assert.equal(e.field.read().visitIndex, 5, 'discovering a difference does not move attention')
    assert.ok(visitLayout(axis, null).differenceX < 88)
    axis.seek(axis.difference)
    assert.deepEqual([e.axis().old, e.axis().number], ['1', '0'])
    e.replace('count', '10')
    e.settle()
    assert.equal(e.axis().difference, null, 'equal walks have no marked visit')
})
test('a loop without elapsed time remains explorable from its written keyword', t => {
    const e = editor(t, 'loop 3 do\n fw 2\nend')
    e.focus('loop')
    assert.equal(e.axis().count, '1/3')
    e.axis().seek(2)
    assert.equal(e.axis().count, '3/3')
})
test('typing across refusals and a valid intermediate keeps sine at the chosen pass, without pause', t => {
    const e = editor(t, walk)
    e.focus('50sin[x]')
    e.axis().seek(90)
    const sin = walk.indexOf('sin')
    e.select(sin + 3)
    e.focus('sin')
    assert.equal(e.axis().number, '50')
    e.replace('sin', 'si')
    e.settle()
    const held = e.axis()
    assert.equal(held.old, '50')
    assert.equal(held.number, '')
    assert.equal(held.plot.path, '')
    assert.equal(held.reading.number, '…')
    assert.equal(e.cues.get('witness'), null)
    assert.ok(held.plot.memory)
    assert.equal(held.timeLinked, false)
    assert.equal(projectWitnessView(e.field.read()).highlight, null)
    e.replace('si[', '[')
    e.settle()
    assert.equal(e.axis().number, '4500')
    e.edit({ from: sin, insert: 'c' }, sin + 1)
    e.replace('c[', 'co[')
    e.settle()
    assert.equal(e.axis().old, '50')
    assert.equal(e.axis().number, '')
    e.replace('co[', 'cos[')
    e.settle()
    assert.equal(e.axis().at, 90)
    assert.equal(e.axis().old, '50')
    assert.ok(Math.abs(Number(e.axis().number)) < 1e-10)
    assert.equal(e.axis().reading.number, '≈0')
    const { lens } = projectWitnessView(e.field.read(), e.comparison.read(e.field.read()))
    assert.equal(lens.sharedInput.value, 90)
    assert.deepEqual(lens.reading, e.axis().reading)
    e.axis().seek(45)
    assert.equal(e.axis().reading.join, ' ≈ ')
    assert.equal(visitLayout(e.axis(), null).thread, false)
    e.axis().seek(135)
    assert.equal(visitLayout(e.axis(), null).thread, true)
    const cue = e.cues.get('witness')
    assert.equal(cue.segments.length, 1, 'the old stroke is not a current visit')
    assert.equal(cue.layers.filter(layer => layer.kind === 'stroke-layer').length, 2)
    assert.equal(e.field.read().term.text, '50cos[x]')
    assert.equal(e.field.read().witness.experiment.source, e.source())
    assert.equal(held.seek(3), false)
    e.select(0)
    assert.equal(e.axis(), null)
})

test('actual transaction maps a sibling, statement and loop ancestry, never an ordinal into a changed loop', t => {
    const e = editor(t, 'loop 4 do\n fw 2*sin[count]\nend')
    e.focus('sin[count]')
    e.axis().seek(2)
    const two = e.source().indexOf('2'), sin = e.source().indexOf('sin')
    e.edit([{ from: 0, insert: '\n' }, { from: two, to: two + 1, insert: '100' },
        { from: sin, to: sin + 3, insert: 'cos' }], sin + 6)
    e.settle()
    assert.equal(e.field.read().line, 3)
    assert.equal(e.field.read().term.text, 'cos[count]')
    assert.equal(e.axis().at, 2)
    assert.ok(e.axis().old && e.axis().number)
    e.replace('4', '5')
    e.settle()
    assert.equal(e.field.read().phase, 'holding')
    assert.equal(e.axis().number, '')
    e.replace('5', '4')
    e.clearing.onBeforeBufferSwitch()
    e.settle()
    assert.equal(e.axis(), null)
})

test('same pass with different inputs is not labelled as a shared x', t => {
    const e = editor(t, 'fn x 0\nloop 3 do\n fw 50sin[x]\n fn x x+1\nend')
    e.focus('50sin[x]')
    e.replace('0', '30')
    e.settle()
    const state = e.field.read()
    const { lens } = projectWitnessView(state, e.comparison.read(state))
    assert.equal(lens.compositeInput.value, 30)
    assert.equal(lens.sharedInput, null)
})

test('a wider scrub maps downstream arguments back onto the editor without borrowing the old values', t => {
    const source = 'fn x 7\nfw 2*x\nrt x\nfn x 7\nfw x'
    const e = editor(t, source)
    e.focus('7')
    const change = { from: 5, to: 6, insert: '123' }
    const changes = e.view.state.changes(change)
    e.comparison.preview(changes.apply(e.view.state.doc).toString(), undefined, changes, change)
    e.field.refresh()
    const marks = () => decorations(e.view).filter(r => r.mark === 'cm-witness-use').map(r => r.from)
    const values = () => decorations(e.view).filter(r => r.widget?.text?.startsWith('→')).map(r => r.widget.text)
    assert.deepEqual(marks(), [source.indexOf('*x') + 1, source.indexOf('rt x') + 3])
    assert.deepEqual(values(), ['→ 246'], 'a direct use glows; only a transformed argument repeats a number')
    assert.equal(e.cues.get('witness'), null)
    e.comparison.preview(null)
    e.field.refresh()
    assert.deepEqual(values(), ['→ 14'])
    assert.equal(e.source(), source)
})
test('the dragged operand is already visible; the lens previews the enclosing command argument at that visit', t => {
    const e = editor(t, 'loop 3 do\n  arc 50 sin(59 + count)\nend')
    e.focus('59')
    const from = e.source().indexOf('59')
    const change = { from, to: from + 2, insert: '101' }
    const changes = e.view.state.changes(change)
    const lens = () => {
        const state = e.field.read()
        return projectWitnessView(state, e.comparison.read(state)).lens
    }
    const source = changes.apply(e.view.state.doc).toString()
    assert.equal(lens().reading.number, '0.857167')
    assert.equal(e.axis().number, '59')
    e.comparison.preview(source, undefined, changes)
    assert.equal(lens().reading.number, '101')
    e.comparison.preview(source, undefined, changes, change)
    assert.equal(lens().reading.number, '0.981627')
    assert.equal(lens().reading.preview, true)
    assert.equal(lens().reading.old, '')
    assert.equal(e.axis().number, '101')
    e.axis().seek(1)
    assert.equal(lens().reading.number, '0.978148')
    e.comparison.preview(null)
    assert.equal(lens().reading.number, '0.866025')
    assert.equal(e.axis().number, '59')
    e.field.watch(e.field.read().term)
    assert.equal(lens().reading.number, '59')
    assert.equal(e.field.read().visitIndex, 1)
})
test('release keeps the verified remainder immediately, but never borrows a different candidate', t => {
    const e = editor(t, 'fw mod(18, 33)')
    e.focus('33')
    const preview = insert => {
        const from = e.source().lastIndexOf(', ') + 2
        const change = { from, to: from + 2, insert }
        const changes = e.view.state.changes(change)
        e.comparison.preview(changes.apply(e.view.state.doc).toString(), undefined, changes, change)
    }
    const lens = () => {
        const state = e.field.read()
        return projectWitnessView(state, e.comparison.read(state)).lens
    }
    preview('19')
    assert.equal(lens().reading.number, '18')
    preview('18')
    assert.equal(lens().reading.number, '0')
    e.replace('33', '18')
    assert.equal(e.field.read().phase, 'active')
    assert.equal(lens().reading.number, '0')
    assert.equal(lens().reading.old, '')
    assert.equal(e.axis().number, '18')
    assert.equal(e.axis().reading.old, '33')
    preview('19')
    e.edit({ from: 11, to: 13, insert: '17' }, 13)
    assert.equal(e.field.read().phase, 'holding')
    e.settle()
    assert.equal(lens().reading.number, '1')
})
test('a smaller rehearsal does not magnify the remembered curve and cancellation restores the scale', t => {
    const e = editor(t, 'fn wave[x] 50sin[x]')
    e.focus('50sin[x]')
    e.replace('50', '100')
    e.settle()
    const memory = e.axis().plot.memory
    const candidate = e.source().replace('100', '10')
    const state = cm6.EditorState.create({ doc: e.source() })
    const from = e.source().indexOf('100')
    e.comparison.preview(candidate, undefined, state.changes({ from, to: from + 3, insert: '10' }))
    assert.equal(e.axis().plot.memory, memory)
    assert.equal(e.axis().plot.peak, 100)
    e.comparison.preview(null)
    assert.equal(e.axis().plot.memory, memory)
})
test('opening after pause maps the selected term backwards through all edits, then inherits that answer', t => {
    const source = 'loop 3 do\n fw 2*(count+1)\nend'
    const e = editor(t, source)
    e.comparison.reference(source)
    e.edit({ from: 0, insert: '\n' }, 1)
    e.replace('2', '100')
    e.focus('100*(count+1)')
    e.axis().seek(1)
    assert.deepEqual([e.axis().old, e.axis().number], ['4', '200'])
    e.replace('100', '7')
    e.settle()
    assert.deepEqual([e.axis().old, e.axis().number], ['4', '14'])
})

test('a question can outlive its entire spelling but not a replacement crossing its boundary', t => {
    const e = editor(t, 'loop 3 do\n fw count+1\nend')
    e.focus('count+1')
    e.axis().seek(2)
    const from = e.source().indexOf('count')
    e.replace('count+1', '')
    e.settle()
    assert.equal(e.axis().old, '3')
    e.edit({ from, insert: 'count*4' }, from + 7)
    e.settle()
    assert.deepEqual([e.axis().old, e.axis().number], ['3', '8'])
    e.replace('fw count*4', 'rt 90')
    e.settle()
    assert.equal(e.axis(), null)
})
test('a trial lends one input, not a sighting, stroke, live seek or time magnet', t => {
    const e = editor(t, 'fn wave[x] 100*sin(x)')
    e.focus('100*sin(x)')
    assert.equal(e.field.read().witness, null)
    e.axis().seek(90)
    const axis = e.axis()
    assert.equal(axis.count, 'x = 90')
    assert.equal(axis.number, '100')
    assert.equal(axis.origin, null)
    assert.equal(axis.canSeekVisit, false)
    assert.equal(projectAttention({ axis }).seekOffer, null)
    assert.equal(visitLayout(axis, null).ticks[0].label, '0')
    e.replace('sin', 's')
    e.settle()
    assert.equal(e.axis().old, '100')
    e.axis().seek(0)
    e.replace('s(', 'cos(')
    e.settle()
    assert.deepEqual([e.axis().count, e.axis().old, e.axis().number], ['x = 0', '0', '100'])
    e.select(e.source().lastIndexOf('x'), e.source().lastIndexOf('x') + 1)
    assert.equal(e.axis().old, '')
    assert.equal(e.axis().number, '0')
})

test('a token rehearsal crosses no invalid spelling and withdraws without editing the document', t => {
    const e = editor(t, 'fn wave[x] 50sin[x]')
    e.focus('50sin[x]')
    const base = e.source()
    const bead = functionBead(e.field.read().term, base.indexOf('sin') + 1)
    const { from, to } = bead
    assert.equal(bead.at(0).text, 'sin')
    const replacement = bead.at(25).text
    assert.equal(replacement, 'cos')
    const proposed = e.clearing.faces.proposal.proposeCandidate(base.replace('sin', replacement), {}, {
        id: 'trial', kind: 'completion', anchor: { from, to }, replacement, ghostText: replacement,
    })
    assert.ok(proposed.ok)
    assert.equal(e.axis().reading.join, ' ⇢ ')
    assert.deepEqual([e.axis().old, e.axis().number], ['0', '50'])
    assert.equal(e.source(), base)
    assert.equal(e.field.read().values[0], 0)
    e.clearing.faces.proposal.clear()
    assert.deepEqual([e.axis().old, e.axis().number], ['', '0'])
})

test('an explicit caller holds nonuniform inputs, including through an edit and a change of term', t => {
    const e = editor(t, 'fn near[a,b,t] a+(b-a)*t')
    const domain = [-1, 0, .25, 1]
    assert.equal(e.field.inspectAtCaret(), false)
    assert.equal(e.axis(), null)
    assert.equal(e.field.inspectAtCaret({ input: 't', domain, bindings: { a: 20, b: 80 } }), true)
    const caller = e.field.read().caller
    domain[2] = 10
    e.axis().seek(2)
    assert.deepEqual([e.axis().count, e.axis().number], ['t = 0.25', '35'])
    e.replace('*t', '*t*2')
    e.settle()
    assert.deepEqual([e.axis().count, e.axis().old, e.axis().number], ['t = 0.25', '35', '50'])
    e.focus('b-a')
    assert.equal(e.field.read().term.text, 'b-a')
    assert.equal(e.field.read().caller, caller)
    assert.deepEqual([e.axis().count, e.axis().number], ['t = 0.25', '60'])
    e.replace('a,b,t', 'b,a,t')
    e.settle()
    assert.equal(e.field.read().phase, 'holding')
    assert.equal(e.axis().number, '')
})

test('equal coordinates do not erase the distinction between a place and an arrow', t => {
    const e = editor(t, 'fn orbit[a] (cos[a],sin[a])')
    e.focus('(cos[a],sin[a])')
    assert.equal(e.axis().number, '(1, 0)')
    e.replace('(cos[a],sin[a])', '[cos[a],sin[a]]')
    e.settle()
    assert.deepEqual([e.axis().old, e.axis().number], ['(1, 0)', '[1, 0]'])
    assert.equal(e.axis().plot.path, '')
    e.replace('[cos[a],sin[a]]', '(cos[a],sin[a])')
    e.settle()
    assert.equal(e.axis().old, '')
    assert.equal(e.field.read().witness, null)
})

test('ink reuses the existing swatch and the actual trial position, without borrowing time', t => {
    const e = editor(t, 'fn dye[t] mix(coral,indigo,t)')
    e.focus('mix(coral,indigo,t)')
    e.axis().seek(50)
    assert.deepEqual([e.axis().count, e.axis().number], ['t = 0.5', '#b3367a'])
    const state = e.field.read()
    const { lens, highlight } = projectWitnessView(state, e.comparison.read(state))
    assert.equal(lens.swatches[0].hex, '#b3367a')
    assert.equal(highlight, null)
    assert.equal(e.axis().timeLinked, false)
})

test('a pole keeps its position but cannot join the two finite branches', t => {
    const e = editor(t, 'fn pole[x] 1/(x-180)')
    e.focus('1/(x-180)')
    e.axis().seek(180)
    const axis = e.axis()
    assert.equal(axis.count, 'x = 180')
    assert.equal(axis.number, '∞')
    assert.equal(axis.plot.path.match(/M/g).length, 2)
    assert.equal(visitLayout(axis, null).y, null)
    assert.doesNotMatch(axis.plot.path, /Infinity|NaN/)
    axis.seek(181)
    assert.equal(e.axis().number, '1')
})

test('a local refusal is not unfinished text, nor is it the number zero', t => {
    const e = editor(t, 'fn f[x] [1/x,1]>[0,0]')
    e.focus('[1/x,1]>[0,0]')
    assert.equal(e.field.read().phase, 'trial')
    assert.match(e.axis().description, /finite numbers/)
    assert.equal(e.axis().plot.levels[0], null)
    e.axis().seek(1)
    assert.equal(e.axis().number, '1')
})
test('the automatic caller never invents a second argument, free binding or deferred random value', () => {
    for (const text of ['fn a 10', 'fn a[x,y] x+y', 'fn a[x] x+z', 'fn a[x] 50random']) {
        assert.equal(functionTrial({ from: 0, number: 1, text }), null, text)
    }
})
