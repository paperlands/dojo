import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as cm6 from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { functionTrial } from '../../../assets/js/editor/function-trial.js'
import { functionBead } from '../../../assets/js/editor/number-scrub-extension.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { visitAxis, visitLayout } from '../../../assets/js/nerve/visit-rail.js'
import { projectAttention } from '../../../assets/js/nerve/sill-attention.js'

import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { sightingsAtLine } from '../../../assets/js/turtling/witness.js'
const timed = new WeakSet()
function editor(t, doc, play = null, comparison = createVisitComparison(), { pass = false } = {}) {
    if (!timed.has(t)) { timed.add(t); t.mock.timers.enable({ apis: ['setTimeout'] }) }
    const rootStyle = new Map()
    const view = {
        dom: { style: {
            setProperty(name, value) { rootStyle.set(name, String(value)) },
            removeProperty(name) { rootStyle.delete(name) },
            getPropertyValue(name) { return rootStyle.get(name) ?? '' },
        } },
        dispatch(spec) { this.state = this.state.update(spec).state },
    }
    const cues = new Map()
    const frames = new Set(), passWatchers = new Set()
    let reads = 0, currentPlay = play
    const clearing = createClearing({
        cm6, viewOf: () => view, turtle: {
            setCue: (key, cue) => cues.set(key, cue),
            onViewFrame(fn) { frames.add(fn); return () => frames.delete(fn) },
            ...(pass ? { onPass(fn) { passWatchers.add(fn); return () => passWatchers.delete(fn) } } : null),
        },
        readPlay: () => { reads += 1; return currentPlay },
        visitComparison: comparison, onVisitChange() {},
    })
    view.state = cm6.EditorState.create({ doc, extensions: clearing.extensions })
    t.after(() => clearing.dispose())
    const field = clearing.faces.witness
    const source = () => view.state.doc.toString()
    function select(from, to = from) {
        view.dispatch({ selection: { anchor: from, head: to } })
        clearing.onSelection(view.state.selection, false, "inspect")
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
        pass: passWatchers, reads: () => reads, resetReads() { reads = 0 }, setPlay(next) { currentPlay = next },
        axis: () => visitAxis(field, currentPlay), settle: () => t.mock.timers.tick(100),
        view, play(patch) { Object.assign(currentPlay, patch); clearing.onPlay() },
        focus(text) { const at = source().indexOf(text); select(at, at + text.length) },
        replace(text, insert) {
            const from = source().indexOf(text)
            edit({ from, to: from + text.length, insert }, from + insert.length)
        },
    }
}

const receiverOf = cue => cue?.layers?.find(layer => layer.measure?.kind === 'spark')?.measure?.receiver ?? null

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

const looks = readFileSync(new URL('../../../scripts/play/rungs/two-hundred-looks.plang', import.meta.url), 'utf8')

test('typing and navigation both wait for 500 ms of caret rest before sampling play', t => {
    const e = editor(t, 'fw 2+')
    e.view.hasFocus = true
    const move = (anchor, head = anchor) => {
        e.view.dispatch({ selection: { anchor, head } })
        e.clearing.onSelection(e.view.state.selection)
    }
    e.edit({ from: 5, insert: '3' }, 6)
    t.mock.timers.tick(130)
    e.edit({ from: 6, insert: '4' }, 7)
    t.mock.timers.tick(499)
    assert.equal(e.field.read().phase, 'idle')
    t.mock.timers.tick(1)
    assert.equal(e.field.observe().value, 36)
    move(3)
    assert.equal(e.field.read().phase, 'idle')
    e.edit({ from: 7, insert: '5' }, 8)
    t.mock.timers.tick(100)
    e.resetReads()
    move(3, 8)
    t.mock.timers.tick(500)
    assert.equal(e.field.read().phase, 'idle')
    move(6)
    t.mock.timers.tick(130)
    move(8)
    t.mock.timers.tick(499)
    assert.equal(e.field.read().phase, 'idle')
    assert.equal(e.reads(), 0)
    t.mock.timers.tick(1)
    assert.equal(e.field.observe().value, 347)
    assert.equal(e.reads(), 1)
})

test('caret rest checks playback once and leaves a paused performance alone', t => {
    const e = editor(t, walk, paused())
    e.view.hasFocus = true
    const anchor = walk.indexOf('sin')
    e.view.dispatch({ selection: { anchor } })
    e.clearing.onSelection(e.view.state.selection)
    t.mock.timers.tick(500)
    assert.equal(e.field.read().phase, 'idle')
    assert.equal(e.reads(), 1)
})
test('a mixed-axis calculation follows the visit without pretending it is a span', t => {
    const source = looks.replace('label beacon.x', 'label beacon.x-seeker.y')
    const clock = { ...paused(source, 200), phase: 'running', canScrub: false }
    const e = editor(t, source, clock)
    e.focus('beacon.x-seeker.y')
    assert.equal(e.field.observe().value, null)
    e.play({ tMs: 1150 })
    assert.equal(e.field.observe().value, 20)
    assert.equal(e.cues.get('witness')?.figure ?? null, null)
    e.play({ tMs: 1700 })
    assert.equal(e.field.observe().value, 30)
})

test('one look can widen into a difference and a half without borrowing a later position', t => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/half-a-look.plang', import.meta.url), 'utf8')
    const clock = { ...paused(source, 1000), phase: 'running', canScrub: false }
    const e = editor(t, source, clock)
    const cue = () => e.cues.get('witness')
    e.focus('beacon.x')
    assert.equal(cue(), null)
    e.play({ tMs: 2000 })
    assert.equal(e.field.observe().value, 140)
    assert.deepEqual(cue().figure.guides, [{ from: [140,80,0], to: [140,0,0] }])
    e.focus('beacon.x-seeker.x')
    assert.equal(e.field.observe().value, 220)
    assert.deepEqual(cue().figure.spans, [{ from: [-80,0,0], to: [140,0,0], directed: true }])
    e.focus('(beacon.x-seeker.x)/2')
    assert.equal(e.field.observe().value, 110)
    assert.equal(clock.tMs, 2000)
    const { sources, spans, guides } = cue().figure
    assert.deepEqual(sources.map(s => s.position), [[140,80,0],[-80,-80,0]])
    assert.deepEqual(spans, [{ from: [-80,0,0], to: [30,0,0], directed: true }])
    assert.deepEqual(guides.at(-1), { from: [30,0,0], to: [140,0,0] })
    assert.equal(cue().animating(2100), false)
    e.field.watch(e.field.read().term)
    e.play({ tMs: 6000 })
    assert.equal(e.field.observe().value, 110)
    assert.deepEqual(cue().figure.sources, sources)
    assert.equal(e.axis().source, null, 'two inputs do not masquerade as a single supplier')
    e.play({ phase: 'paused', canScrub: true, tMs: 1999 })
    assert.equal(cue(), null)
    assert.equal(e.field.observe().value, null)
    e.play({ tMs: 2000 })
    assert.deepEqual(cue().figure.spans, spans)
    e.play({ authorized: false })
    assert.equal(cue(), null)
})

test('a running watch receives all 200 looks without revealing a future label or seeking', t => {
    const clock = { ...paused(looks, 100), phase: 'running', canScrub: false }
    const e = editor(t, looks, clock)
    const read = e.field.read
    const cue = () => e.cues.get('witness')
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    assert.equal(read().term.text, 'beacon.x')
    assert.equal(read().following, true)
    assert.equal(read().visits.length, 200)
    assert.equal(read().visitIndex, -1)
    assert.equal(e.field.observe().value, null)
    assert.equal(cue(), null)
    e.field.watch(read().term)
    assert.ok(read().watching)
    const lights = now => {
        const heads = []
        cue().paint({ now, projectPoint: ([x,y]) => [x,y], sink: {
            fillPoly(_, style) {
                heads.push({ origin: style.fanOrigin, alpha: style.afterStrokes[0].paint.alpha })
            },
            fillDisc() { assert.fail('the sampled head and the receiving label need no floating points') },
        } })
        return heads
    }
    e.play({ tMs: 500 })
    const first = lights(0)
    assert.deepEqual(first.map(head => head.origin), [[10, 0]])
    e.play({ tMs: 690, phase: 'paused', canScrub: true })
    const held = lights(190)
    assert.ok(held.at(-1).alpha < first.at(-1).alpha)
    assert.deepEqual(lights(9000), held)
    e.play({ phase: 'running', canScrub: false, tMs: 1000, caughtUp: false })
    assert.deepEqual(lights(9300), held)
    e.play({ caughtUp: true })
    for (let i = 2; i <= 200; i++) {
        e.play({ tMs: i * 500 })
        assert.equal(e.field.observe().value, i * 10)
        assert.equal(read().selectedSighting.inscription.text, String(i * 10))
        assert.equal(cue().spark.atMs, clock.tMs)
        const silhouettes = lights(i * 500)
        assert.equal(silhouettes.length, 1)
        assert.deepEqual(silhouettes[0].origin, [i * 10, 0])
        assert.equal(read().selectedSighting.position[0], i * 30)
    }
    assert.equal(clock.phase, 'running')
    assert.equal(e.view.state.selection.main.head, head)
    e.play({ phase: 'finished' })
    assert.equal(e.field.observe().value, 2000)
    e.field.watch(read().term)
    assert.equal(cue(), null)
})

test('selecting a facet mid-run joins the current look, not the first or last', t => {
    const clock = { ...paused(looks, 61510), phase: 'running', canScrub: false }
    const e = editor(t, looks, clock)
    e.focus('beacon.x')
    assert.equal(e.field.observe().value, 1230)
    e.play({ tMs: 62000 })
    assert.equal(e.field.observe().value, 1240)
    e.play({ authorized: false })
    assert.equal(e.cues.get('witness'), null)
})

test('resting on a timed expression follows confirmed visits without pinning or seeking', t => {
    const source = 'loop 50 do\n  fw mod(count*8, 12)\n  wait 1/2\nend'
    const clock = { ...paused(source, 0), phase: 'running', canScrub: false }
    const e = editor(t, source, clock)
    const head = source.indexOf(')') + 1
    e.view.hasFocus = true
    e.select(head)
    t.mock.timers.tick(500)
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

test('a figure borrows its line for drawing, not a second reading of its input', t => {
    const source = 'let A\nlet A.distance = 50\nlet line = fw A.x'
    const e = editor(t, source)
    e.view.hasFocus = true
    e.select(source.length)
    t.mock.timers.tick(500)
    const state = e.field.read()
    assert.equal(state.term?.text, 'A.x')
    assert.deepEqual(state.values, [50])
    assert.equal(state.selectedSighting.nodeType, 'Declaration')
    assert.equal(state.selectedSighting.terms[0].facet, 'x')
    assert.ok(sightingsAtLine(state.witness, 3).some(row => row.drew && row.scalar === 50))
    assert.equal(decorations(e.view).find(r => r.widget?.reading)?.widget.reading.number, '50')
    assert.ok(e.field.watch(state.term))
    e.replace('50', '65')
    e.settle()
    assert.equal(e.field.read().watching, true)
    assert.deepEqual(e.field.read().values, [65])
})

test('a declaration input preserves its own value and its enclosing result', t => {
    for (const statement of ['let line = fw A.x +  10', 'let d = A.x +  10', 'let B.distance = A.x +  10']) {
        const e = editor(t, `let A\nlet A.distance = 50\nlet B\n  ${statement} # input`)
        e.focus('A.x')
        const state = e.field.read()
        assert.deepEqual(state.values, [50], statement)
        const lens = decorations(e.view).find(r => r.widget?.reading)?.widget
        assert.equal(lens?.step?.text, 'A.x +  10', statement)
        assert.equal(lens.step.label, '→ 60')
    }
})

test('two identical inputs keep separate slots and repeated declarations count only authored reads', t => {
    const src = 'let A\nlet A.distance = 50\n  let line = goto[ A.x,  A.x ]'
    const e = editor(t, src)
    const at = src.lastIndexOf('A.x')
    e.select(at, at + 3)
    assert.deepEqual(e.field.read().selectedSighting.terms.map(r => [r.slot, r.from, r.to, r.value]), [
        [0, src.indexOf('A.x'), src.indexOf('A.x') + 3, 50], [1, at, at + 3, 50],
    ])
    const loop = editor(t, 'loop 3 do\n  let line = fw count+1\nend')
    loop.focus('count')
    assert.deepEqual(loop.field.read().values, [0, 1, 2])
})

test('retrying a blocked input discards only the unfinished slot', () => {
    const src = 'as stem do\n let line = goto[4,1+beacon.heading]\nend\nas beacon do\n rt 45\nend'
    const rows = sightingsAtLine(recordTerms(src), 2)
    const terms = rows.find(r => r.nodeType === 'Declaration').terms
    assert.deepEqual(terms.map(term => [term.slot, src.slice(term.from, term.to)]), [
        [0, '4'], [1, '1'], [1, 'beacon.heading'], [1, '1+beacon.heading'],
    ])
    assert.equal(terms[3].value, terms[2].value + 1)
})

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
    t.mock.timers.tick(500)
    assert.equal(lens(), undefined)
})

test('a watched scrub updates just the callout, then hands it back without a second entrance', t => {
    const e = editor(t, 'fw 192')
    let now = 100
    t.mock.method(performance, 'now', () => now)
    e.focus('192')
    e.field.watch(e.field.read().term)
    const cue = () => e.cues.get('witness')
    assert.equal(cue().measure.value, 192)
    assert.ok(cue().animating(now))
    const preview = insert => {
        const change = { from: 3, to: 6, insert }
        const changes = e.view.state.changes(change)
        e.comparison.preview(changes.apply(e.view.state.doc).toString(), undefined, changes, change)
        e.field.refresh()
        assert.deepEqual(cue().layers.map(l => l.kind), ['branch-measure'])
        assert.equal(cue().measure.value, Number(insert))
        assert.equal(cue().measure.to[0], Number(insert))
        assert.equal(cue().animating(280), false)
    }
    now = 150
    preview('193')
    now = 300
    preview('0')
    preview('99')
    e.comparison.preview(null)
    e.field.refresh()
    assert.equal(cue().measure.value, 192)
    preview('205')
    e.replace('192', '205')
    assert.equal(cue().measure.value, 205)
    assert.equal(cue().animating(now), false)
    assert.equal(cue().segments.length, 1)
    e.replace('205', '206')
    assert.equal(cue().measure.value, null)
    assert.equal(cue().measure.lastValue, 205)
    t.mock.timers.tick(50)
    e.replace('206', '207')
    t.mock.timers.tick(50)
    assert.equal(cue().measure.lastValue, 205)
    assert.equal(cue().segments.length, 0)
    e.settle()
    assert.equal(cue().measure.value, 207)
    e.replace('207', '207+')
    assert.equal(cue().measure.lastValue, 207)
    e.settle()
    assert.equal(cue().measure.value, null)
    assert.equal(cue().measure.lastValue, null)
    assert.equal(cue().animating(now), false)
})

test('an equal watched overview follows the scrubbed turn without lighting a second arc', t => {
    const source = 'loop 4 do\n  rt 90\nend'
    const e = editor(t, source)
    const from = source.indexOf('90')
    e.view.hasFocus = true
    e.view.dispatch({ selection: { anchor: from + 2 } })
    e.clearing.onSelection(e.view.state.selection)
    t.mock.timers.tick(500)
    e.field.watch(e.field.read().term)
    const change = { from, to: from + 2, insert: '45' }
    const changes = e.view.state.changes(change)
    e.comparison.preview(changes.apply(e.view.state.doc).toString(), undefined, changes, change)
    e.field.refresh()
    const cue = e.cues.get('witness')
    assert.equal(cue.turns.length, 0)
    assert.equal(cue.measure.value, 45)
    assert.equal(cue.measure.turn.axial.degrees, -45)
    e.replace('90', '45')
    assert.equal(e.field.read().visitIndex, null)
    assert.equal(e.cues.get('witness').measure.value, 45)
})

test('Watch labels a repeated movement once, without choosing a visit', t => {
    const source = 'loop 4 do\n  fw 100\n  rt 360/4\nend'
    const e = editor(t, source)
    e.view.hasFocus = true
    for (const [operand, value] of [['100', 100], ['360/4', 90]]) {
        const anchor = source.indexOf(operand) + operand.length
        e.view.dispatch({ selection: { anchor } })
        e.clearing.onSelection(e.view.state.selection)
        t.mock.timers.tick(500)
        const { term } = e.field.read()
        assert.equal(e.cues.get('witness').measure, null)
        assert.ok(e.field.watch(term))
        const cue = e.cues.get('witness')
        assert.equal(cue.measure.value, value)
        assert.equal(cue.layers.filter(layer => layer.kind === 'branch-measure').length, 1)
        assert.equal(e.field.read().visitIndex, null)
        assert.ok(e.field.watch(term))
        assert.equal(e.cues.get('witness').measure, null)
    }
})
test('direct inspection does not borrow the elastic entrance from a rested caret', t => {
    const e = editor(t, 'fw 192')
    e.view.hasFocus = true
    assert.ok(e.field.inspectAt(5))
    assert.equal(e.cues.get('witness').envelope.spread, undefined)
})
test('Watch keeps the ivory guide and restores the glance only if the caret is still there', t => {
    t.mock.method(performance, 'now', () => 1000)
    const e = editor(t, 'fw 100')
    e.view.hasFocus = true
    const move = anchor => {
        e.view.dispatch({ selection: { anchor } })
        e.clearing.onSelection(e.view.state.selection)
    }
    const lens = () => decorations(e.view).find(row => row.widget?.reading)?.widget
    const palette = Object.freeze({ sun: '#ff9900', moon: '#ffeedd' })
    function ink() {
        const strokes = []
        e.cues.get('witness').paint({
            now: guide.startedAt + 200, palette, project: (a, b) => [a, b], projectPoint: () => null,
            sink: { strokePolyline(lines, bands) { strokes.push({ lines, paint: bands.at(-1).paint }) } },
        })
        return strokes[0]
    }
    move(5)
    t.mock.timers.tick(500)
    const { term, witness } = e.field.read()
    const guide = e.cues.get('witness').envelope
    assert.deepEqual([0, 100, 200, 300, 400].map(ms => guide.intensity(guide.startedAt + ms)),
        [0, .15625, .5, .84375, 1])
    assert.equal(guide.animating(guide.startedAt + 400), false)
    assert.ok(guide.spread(guide.startedAt + 210) > 1)
    const glance = ink()
    assert.equal(glance.paint.color, palette.moon)
    assert.deepEqual(glance.paint.rgb, [255, 238, 221])
    assert.ok(e.field.watch(term))
    assert.equal(lens().watching, true)
    assert.equal(e.cues.get('witness').measure.value, 100)
    assert.deepEqual(ink(), glance)
    assert.ok(e.field.watch(term))
    assert.equal(lens().watching, false)
    assert.equal(lens().continuing, true)
    assert.equal(e.field.read().witness, witness)
    assert.deepEqual(ink(), glance)
    assert.ok(e.field.watch(term))
    move(0)
    assert.ok(e.field.watch(term))
    assert.equal(lens(), undefined)
    assert.equal(e.cues.get('witness'), null)
})
test('a fresh line cannot inherit a result from the previous line', t => {
    const e = editor(t, 'fw sin(30)\nfw sin(30)')
    e.view.hasFocus = true
    const lens = () => decorations(e.view).find(row => row.widget?.reading)?.widget
    e.select(9)
    t.mock.timers.tick(500)
    assert.equal(lens().reading.number, '0.5')
    e.select(20)
    assert.equal(lens(), undefined)
    t.mock.timers.tick(500)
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
    assert.equal(e.field.inspectAt(e.source().indexOf('loop') + 1), true)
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

test('rail withholds pre-callback evidence and guards retained instant steps', () => {
    const witness = recordTerms(looks)
    assert.ok(witness)
    const visits = sightingsAtLine(witness, 5)
    const selected = visits.find(v => v.atMs === 1500)
    const from = looks.indexOf('beacon.x')
    const term = { from, to: from + 8, text: 'beacon.x', label: 'beacon.x' }
    const state = { phase: 'active', following: true, watching: true, witness, visits,
        values: visits.map(v => v.scalar), selectedSighting: selected, visitIndex: visits.indexOf(selected),
        term, followKey: 'a' }
    const play = extra => ({ key: 'a', phase: 'running', tMs: 1550, authorized: true, alone: true,
        caughtUp: true, admittedSource: looks, can: { hold: true }, ...extra })
    const field = { read: () => state, follow: () => true }
    const good = visitAxis(field, play())
    assert.equal(good.hasWitness, true)
    assert.equal(good.reading.number, String(selected.scalar))
    assert.ok(good.source)
    assert.ok(good.trace(1550, 100))
    for (const [name, patch] of [
        ['new run key', { key: 'b' }],
        ['revoked authority', { authorized: false }],
        ['paused without scrub', { phase: 'paused', canScrub: false, can: {} }],
    ]) {
        const axis = visitAxis(field, play(patch))
        assert.equal(axis.hasWitness, false, name)
        assert.equal(axis.reading, null, name)
        assert.equal(axis.source, null, name)
        assert.equal(axis.trace(1550, 100), null, name)
        assert.equal(axis.catchTime, null, name)
    }
    const held = visitAxis(field, play({ caughtUp: false }))
    assert.equal(held.reading.number, String(selected.scalar))
    assert.ok(held.trace(1550, 100))
    assert.equal(held.adjacent(1), null, 'held lag evidence cannot step into unconfirmed future')
    const pending = { ...state, selectedSighting: null, visitIndex: -1 }
    const pendingAxis = visitAxis({ read: () => pending, follow: () => true },
        { ...play(), phase: 'paused', tMs: 250, canScrub: true })
    assert.equal(pendingAxis.reading, null)
    assert.ok(pendingAxis.stepInstant(1), 'paused time navigation survives before the first read')
    const lagPending = visitAxis({ read: () => ({ ...pending, followKey: null }), follow: () => true },
        play({ key: 'b', caughtUp: false, tMs: 850 }))
    assert.equal(lagPending.catchTime, null, 'lagging pending without a confirmed selection cannot offer catch')
})

test('paused pre-look selections reject invalid timed cross-actor reads but keep detached exploration', t => {
    const head = looks.indexOf('beacon.x')
    for (const patch of [{ authorized: false }, { caught: true }, { canScrub: false },
        { admittedSource: `${looks}\n` }]) {
        const play = { key: 'a', phase: 'paused', tMs: 100, authorized: true, alone: true,
            caughtUp: true, canScrub: true, admittedSource: looks, ...patch }
        const e = editor(t, looks, play)
        e.view.hasFocus = true
        e.focus('beacon.x')
        assert.equal(e.field.read().phase, 'idle', JSON.stringify(Object.keys(patch)))
        assert.equal(e.axis(), null)
        assert.equal(e.cues.get('witness') ?? null, null)
    }
    const held = editor(t, looks, { key: 'a', phase: 'paused', tMs: 100, authorized: true, alone: true,
        caughtUp: true, canScrub: false, admittedSource: looks })
    held.view.hasFocus = true
    assert.equal(held.field.inspectAt(looks.indexOf('loop') + 1), true)
    assert.equal(held.field.read().phase, 'active')
    held.focus('beacon.x')
    assert.equal(held.field.read().phase, 'idle')
    assert.equal(held.axis(), null)
    const play = { key: 'a', phase: 'paused', tMs: 100, authorized: false, alone: true,
        caughtUp: true, canScrub: false, admittedSource: 'fw 10+5' }
    const det = editor(t, 'fw 10+5', play)
    det.view.hasFocus = true
    det.focus('10+5')
    assert.equal(det.field.read().phase, 'active')
    assert.equal(projectWitnessView(det.field.read()).lens.reading.number, '15')
})

test('pass delivery owns a read-only cut and receiver paint never reads play', t => {
    const clock = { key: 'a', phase: 'running', tMs: 100, authorized: true, alone: true,
        caughtUp: true, canScrub: false, admittedSource: looks, can: { hold: true }, pause() {} }
    const e = editor(t, looks, clock, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    assert.equal(e.pass.size, 1, 'running following uses onPass')
    assert.equal(e.frames.size, 0, 'onViewFrame is not also subscribed')
    assert.equal(e.field.read().following, true)
    assert.equal(e.field.read().visitIndex, -1, 'pending before the first look')
    e.resetReads()
    Object.assign(clock, { caughtUp: false, tMs: 500 })
    for (const fn of [...e.pass]) fn()
    assert.equal(e.reads(), 1, 'late pending pass reads play once')
    assert.equal(e.field.read().visitIndex, -1, 'pending survives a late frame')
    assert.equal(e.field.read().following, true)
    e.resetReads()
    Object.assign(clock, { caughtUp: true, tMs: 500 })
    for (const fn of [...e.pass]) fn()
    assert.equal(e.reads(), 1)
    assert.equal(e.field.read().visitIndex, 0)
    const term = e.field.read().term
    assert.equal(e.field.watch(term), true)
    assert.equal(e.pass.size, 1, 'pinning keeps the single pass subscription')
    const cue = e.cues.get('witness')
    assert.ok(cue)
    const receiver = cue.layers.find(l => l.measure?.kind === 'spark')?.measure?.receiver
    assert.ok(receiver, 'spark receiver published with the cue')
    e.resetReads()
    assert.equal(receiver.age(), 0, 'first look arrives at its own cut')
    assert.equal(receiver.age(), 0)
    assert.equal(e.reads(), 0, 'receiver paint never pulls play')
    Object.assign(clock, { tMs: 650 })
    for (const fn of [...e.pass]) fn()
    assert.equal(e.reads(), 1, 'one read for the next pass')
    assert.equal(e.cues.get('witness'), cue, 'advancing within the same look does not rebuild the cue')
    assert.equal(receiver.age(), 150)
    e.resetReads()
    Object.assign(clock, { tMs: 900, caughtUp: false })
    for (const fn of [...e.pass]) fn()
    assert.equal(e.reads(), 1)
    assert.equal(receiver.age(), 150, 'lag holds the last confirmed age')
    assert.equal(e.cues.get('witness'), cue, 'lag does not rebuild the cue')
    Object.assign(clock, { tMs: 900, caughtUp: true })
    for (const fn of [...e.pass]) fn()
    assert.equal(receiver.age(), 400, 'confirmed cut advances the receiver without a rebuild')
    assert.equal(e.cues.get('witness'), cue)
    e.resetReads()
    receiver.age()
    assert.equal(e.reads(), 0)
    assert.equal(e.field.watch(term), true)
    assert.equal(receiver.age(), null, 'releasing the watch clears the confirmed receipt')
    e.clearing.dispose()
    assert.equal(e.pass.size, 0)
})

test('play signal releases on loss or clear and falls back to view frames', t => {
    const clock = { key: 'a', phase: 'running', tMs: 100, authorized: true, alone: true,
        caughtUp: true, canScrub: false, admittedSource: looks, can: { hold: true } }
    const e = editor(t, looks, clock, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    assert.equal(e.pass.size, 1)
    e.setPlay(null)
    for (const fn of [...e.pass]) fn()
    assert.equal(e.pass.size, 0, 'lost play releases the pass subscription')
    assert.equal(e.field.read().phase, 'idle')
    e.setPlay({ ...clock })
    e.select(head)
    t.mock.timers.tick(500)
    assert.equal(e.pass.size, 1, 'a new selection re-subscribes after loss')
    e.clearing.clear()
    assert.equal(e.pass.size, 0, 'clearing releases the signal')

    const play2 = { key: 'a', phase: 'paused', tMs: 1550, authorized: true, alone: true,
        canScrub: true, caughtUp: true, admittedSource: looks }
    const f = editor(t, looks, play2)
    f.view.hasFocus = true
    f.select(head)
    t.mock.timers.tick(500)
    assert.equal(f.frames.size, 0, 'paused following needs no frame subscription')
    assert.equal(f.field.watch(f.field.read().term), true)
    assert.equal(f.frames.size, 1, 'pinned watch falls back to view frames without onPass')
    f.clearing.dispose()
    assert.equal(f.frames.size, 0)
})

test('a fresh question during valid running lag waits pending for confirmation', t => {
    const clock = { key: 'a', phase: 'running', tMs: 500, authorized: true, alone: true,
        caughtUp: false, canScrub: false, admittedSource: looks, can: { hold: true } }
    const e = editor(t, looks, clock, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    const pending = e.field.read()
    assert.deepEqual([pending.phase, pending.glance, pending.following, pending.visitIndex, pending.selectedSighting],
        ['active', true, true, -1, null])
    const axis = e.axis()
    assert.equal(axis?.reading ?? null, null)
    assert.equal(axis?.hasWitness ?? false, false)
    assert.equal(axis?.trace?.(500, 100) ?? null, null)
    assert.equal(axis?.catchTime ?? null, null)
    assert.equal(axis?.stepInstant?.(1) ?? null, null)
    Object.assign(clock, { tMs: 510, caughtUp: true })
    for (const fn of [...e.pass]) fn()
    assert.equal(e.field.read().visitIndex, 0)
    assert.equal(e.field.read().selectedSighting.atMs, 500)
    assert.equal(projectWitnessView(e.field.read()).lens.reading.number, '10')

    const lag = { ...clock, caughtUp: false, tMs: 500 }
    const s = editor(t, looks, lag, undefined, { pass: true })
    s.view.hasFocus = true
    s.focus('beacon.x')
    assert.deepEqual([s.field.read().phase, s.field.read().following, s.field.read().visitIndex],
        ['active', true, -1])
    assert.equal(s.axis()?.reading ?? null, null)
    assert.equal(s.axis()?.trace?.(500, 100) ?? null, null)
    Object.assign(lag, { tMs: 510, caughtUp: true })
    for (const fn of [...s.pass]) fn()
    assert.equal(s.field.read().visitIndex, 0)
    assert.equal(projectWitnessView(s.field.read()).lens.reading.number, '10')

    const foreign = editor(t, looks, { ...lag, caughtUp: false, tMs: 500, admittedSource: `${looks}\n` },
        undefined, { pass: true })
    foreign.view.hasFocus = true
    foreign.select(head)
    t.mock.timers.tick(500)
    assert.equal(foreign.field.read().phase, 'idle')
    const pausedLag = editor(t, looks, { key: 'a', phase: 'paused', tMs: 1550, authorized: true, alone: true,
        canScrub: false, caughtUp: false, admittedSource: looks }, undefined, { pass: true })
    pausedLag.view.hasFocus = true
    pausedLag.select(head)
    t.mock.timers.tick(500)
    assert.equal(pausedLag.field.read().phase, 'idle')
    pausedLag.focus('beacon.x')
    assert.equal(pausedLag.field.read().phase, 'idle')
    foreign.focus('beacon.x')
    assert.equal(foreign.field.read().phase, 'idle')
})

test('a pending lag question is released on move-away or Escape before confirmation', t => {
    const make = () => {
        const clock = { key: 'a', phase: 'running', tMs: 500, authorized: true, alone: true,
            caughtUp: false, canScrub: false, admittedSource: looks, can: { hold: true } }
        const e = editor(t, looks, clock, undefined, { pass: true })
        e.view.hasFocus = true
        const head = looks.indexOf('beacon.x') + 3
        e.select(head)
        t.mock.timers.tick(500)
        assert.equal(e.field.read().visitIndex, -1)
        assert.equal(e.pass.size, 1)
        return { e, clock, head }
    }
    const moved = make()
    const stale = [...moved.e.pass]
    moved.e.select(0)
    assert.equal(moved.e.field.read().phase, 'idle')
    assert.equal(moved.e.pass.size, 0)
    Object.assign(moved.clock, { tMs: 510, caughtUp: true })
    stale[0]()
    assert.equal(moved.e.field.read().phase, 'idle')

    const escaped = make()
    const late = [...escaped.e.pass]
    assert.equal(escaped.e.clearing.handleEscape(null, { inEditor: true }), true)
    assert.equal(escaped.e.field.read().phase, 'idle')
    assert.equal(escaped.e.pass.size, 0)
    Object.assign(escaped.clock, { tMs: 510, caughtUp: true })
    late[0]()
    assert.equal(escaped.e.field.read().phase, 'idle')
})
test('receipts and subscriptions belong to their visit rather than a timestamp', t => {
    const clock = { key: 'a', phase: 'running', tMs: 1550, authorized: true, alone: true,
        caughtUp: true, canScrub: false, admittedSource: looks, can: { hold: true } }
    const e = editor(t, looks, clock, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    const watcher = [...e.pass][0]
    assert.equal(e.field.read().selectedSighting.atMs, 1500)
    const cue30 = e.cues.get('witness')
    const receiver30 = receiverOf(cue30)
    assert.equal(receiver30.age(), 50)

    Object.assign(clock, { tMs: 2010, caughtUp: true })
    watcher()
    assert.equal(e.field.read().selectedSighting.atMs, 2000)
    assert.equal(e.pass.size, 1)
    assert.equal([...e.pass][0], watcher, 'receipts within a following visit keep one subscription')
    assert.equal(receiver30.age(), null, 'the old visit closure goes inert after the next receipt')
    const receiver40 = receiverOf(e.cues.get('witness'))
    assert.equal(receiver40.age(), 10)

    Object.assign(clock, { caughtUp: false, tMs: 2050 })
    watcher()
    assert.equal(receiver40.age(), 10, 'same authorized watch holds its prior cut during lag')
    assert.equal([...e.pass][0], watcher)
    Object.assign(clock, { caughtUp: false, tMs: 1000 })
    watcher()
    assert.equal(receiver40.age(), null, 'a late rewind cannot borrow a future age')
    assert.equal(receiver30.age(), null)
    assert.equal(e.field.read().phase, 'idle')
    assert.equal(e.pass.size, 0)
})

test('release and reselect at the same paused instant is a new subscription and receipt', t => {
    const play = { key: 'a', phase: 'paused', tMs: 1550, authorized: true, alone: true,
        canScrub: true, caughtUp: true, admittedSource: looks }
    const e = editor(t, looks, play, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    assert.equal(e.field.read().phase, 'active')
    assert.equal(e.field.read().selectedSighting.atMs, 1500)
    const term = e.field.read().term
    assert.equal(e.field.watch(term), true)
    assert.equal(e.pass.size, 1)
    const expired = [...e.pass][0]
    const oldReceiver = receiverOf(e.cues.get('witness'))
    assert.equal(oldReceiver.age(), 50)

    Object.assign(play, { tMs: 1650 })
    expired()
    assert.equal(e.pass.size, 1)
    assert.equal([...e.pass][0], expired, 'paused receipts within one visit keep the subscription')
    assert.equal(oldReceiver.age(), 150)

    assert.equal(e.field.watch(term), true)
    assert.equal(e.field.read().phase, 'idle')
    assert.equal(e.pass.size, 0)
    assert.equal(oldReceiver.age(), null)

    Object.assign(play, { tMs: 1550 })
    e.select(head)
    assert.equal(e.field.read().phase, 'active')
    assert.equal(e.field.read().selectedSighting.atMs, 1500)
    assert.equal(e.field.watch(e.field.read().term), true)
    assert.equal(e.pass.size, 1)
    const fresh = [...e.pass][0]
    assert.notEqual(fresh, expired)
    const newReceiver = receiverOf(e.cues.get('witness'))
    assert.notEqual(newReceiver, oldReceiver)
    assert.equal(oldReceiver.age(), null, 'the old closure stays dead after reselect at the same time')
    assert.equal(newReceiver.age(), 50)
    e.resetReads()
    expired()
    assert.equal(e.reads(), 0, 'an expired pass callback is inert before reading play')
    assert.equal(e.field.read().phase, 'active')
    assert.equal(e.field.read().selectedSighting.atMs, 1500)
    assert.equal(newReceiver.age(), 50)
})

test('paused same-instant step hands the cut to the new receiver without rotating the subscription', t => {
    const source = `as beacon do
  speed 100
  loop 2 do
    wait 1/2
    jmp 10
  end
end
as seeker do
  wait 1/2
  loop 2 do
    loop 2 do
      label beacon.x
    end
  end
end`
    const play = { key: 'a', phase: 'paused', tMs: 500, authorized: true, alone: true,
        canScrub: true, caughtUp: true, admittedSource: source }
    const e = editor(t, source, play, undefined, { pass: true })
    e.view.hasFocus = true
    const at = source.indexOf('beacon.x') + 3
    e.select(at)
    assert.equal(e.field.read().phase, 'active')
    assert.equal(e.field.read().selectedSighting.atMs, 500)
    assert.equal(e.field.watch(e.field.read().term), true)
    assert.equal(e.pass.size, 1)
    const watcher = [...e.pass][0]
    const oldReceiver = receiverOf(e.cues.get('witness'))
    assert.equal(oldReceiver.age(), 0)
    const axis = e.axis()
    const step = axis.stepInstant(-1)
    assert.ok(step)
    assert.equal(step.apply(play), true)
    const newReceiver = receiverOf(e.cues.get('witness'))
    assert.notEqual(newReceiver, oldReceiver)
    assert.equal(oldReceiver.age(), null, 'the stepped-away receiver is dead')
    assert.equal(newReceiver.age(), 0, 'the new receiver inherits the existing paused cut')
    assert.equal(e.pass.size, 1)
    assert.equal([...e.pass][0], watcher, 'same-instant step keeps the same observer')
})

test('receipt warmth follows the confirmed cut age and freezes on lag and pin', t => {
    const clock = { key: 'a', phase: 'running', tMs: 500, authorized: true, alone: true,
        caughtUp: true, canScrub: false, admittedSource: looks, can: { hold: true } }
    const e = editor(t, looks, clock, undefined, { pass: true })
    e.view.hasFocus = true
    const head = looks.indexOf('beacon.x') + 3
    e.select(head)
    t.mock.timers.tick(500)
    assert.equal(e.field.read().selectedSighting.atMs, 500)
    const age = () => e.view.dom.style.getPropertyValue('--witness-receipt-age')
    assert.equal(age(), '0')
    const watcher = [...e.pass][0]
    Object.assign(clock, { tMs: 650 })
    watcher()
    assert.equal(age(), '150')
    Object.assign(clock, { tMs: 900, caughtUp: false })
    watcher()
    assert.equal(age(), '150', 'lag holds the receipt age')
    const term = e.field.read().term
    assert.equal(e.field.watch(term), true)
    assert.equal(age(), '150', 'pin keeps the same instantaneous age')
    assert.equal(e.pass.size, 1)
    assert.equal(e.field.watch(term), true)
    assert.equal(e.field.read().phase, 'idle')
    assert.equal(age(), '', 'release removes the receipt age')
})
