import test from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { visitAxis } from '../../../assets/js/nerve/visit-rail.js'
import { projectAttention } from '../../../assets/js/nerve/sill-attention.js'
import { familyAt } from '../../../assets/js/editor/parameter-passage.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { createViewSnapshot } from '../../../assets/js/turtling/view_snapshot.js'

function recording(source) {
    const result = evaluateCandidate(source, termInspection)
    assert.equal(result.status, 'ready')
    return result.witness
}

const flake = `def flake len step do
  when step > 0 do
    loop 3 do
      fw len
      lt 120
      flake len/2 step-1
    end
  end
end
flake 100 3`

test('the declaration, argument and read expose the same family of distinct bindings', () => {
    for (const signature of ['pair a b', 'pair(a,b)', 'pair (a,b)']) {
        const src = `def ${signature} do\n  fw a\n  rt b\nend\npair 50 50\npair 50 50`
        const w = recording(src)
        const header = familyAt(w, 1, src.indexOf('b'))
        const read = familyAt(w, 3, src.indexOf('rt b') + 3)
        const call = familyAt(w, 6, src.length)
        assert.deepEqual(header.values, [50, 50])
        assert.equal(call.visitIndex, 0)
        assert.equal(call.visits.length, 1)
        const [first, second] = header.family.members
        assert.notEqual(first.write, second.write)
        assert.equal(read.family.members[0].write, first.write)
        assert.equal(call.family.members[0].write, second.write)
        assert.equal(call.term.label, 'b')
        assert.deepEqual(second.moves.map(r => r.line), [3])
        assert.equal(familyAt(w, 5, src.indexOf('pair 50')), null)
    }
})

test('one binding can feed multiple arguments; repeated reads do not duplicate a movement', () => {
    const src = 'def pair a b do\n fw a\n rt b\nend\ndef both v do\n pair v+v v\nend\nboth 45'
    const w = recording(src)
    const root = familyAt(w, 8, src.length).family.members[0]
    assert.equal(root.moves[0].terms.filter(t => t.write === root.write).length, 3)
    assert.deepEqual(root.moves.map(s => s.line), [6, 2, 3])
    assert.deepEqual(familyAt(w, 6, src.indexOf('v+v')).values, [90])
    assert.deepEqual(familyAt(w, 6, src.indexOf('v+v') + 4).values, [45])
})

test('brush the calls, never the stack: three sides at each living flake and none at a leaf', () => {
    const field = createWitnessField()
    const w = recording(flake)
    assert.ok(field.attend(w, 10, flake.lastIndexOf('100'), 4))
    const { family, values } = field.state
    assert.equal(values.length, 40)
    assert.equal(family.ink.sightings.length, 39)
    assert.equal(projectWitnessView(field.state).lens.spans.length, 3)
    assert.equal(field.state.visitIndex, null)
    assert.equal(projectWitnessView(field.state).highlight.moves.filter(row => row.drew).length, 39)
    field.stepVisit(1)
    for (let i = 0; i < values.length; i++) {
        const { highlight } = projectWitnessView(field.state)
        if (Number(values[i]) === 12.5) assert.equal(visitCue(highlight), null)
        else {
            const strokes = highlight.moves.filter(row => row.drew)
            assert.equal(strokes.length, 3)
            assert.ok(strokes.every(row => family.indexOf(row.seq) === i))
        }
        field.stepVisit(1)
    }
    assert.equal(field.state.witness, w)
    field.onContextChange({ docRevision: 5 })
    assert.equal(field.state.phase, 'idle')
})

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

test('opposite orders of asymmetric turns have equal lengths but different strokes; a pick returns to the exact call', () => {
    const field = createWitnessField()
    const w = recording(twig)
    field.attend(w, 12, twig.length, 2)
    const { family, values } = field.state
    assert.equal(values.length, 63)
    const stroke = () => projectWitnessView(field.state).highlight.moves.find(s => s.drew)
    field.stepVisit(18)
    const lr = stroke()
    field.stepVisit(16)
    const rl = stroke()
    assert.ok(Math.abs(Number(values[17]) - 39.68) < 1e-10)
    assert.ok(Math.abs(Number(values[33]) - 39.68) < 1e-10)
    assert.notDeepEqual(lr.position, rl.position)
    assert.ok(field.selectMatches(family.ink, [lr.seq]))
    assert.equal(field.state.visitIndex, 17)
    assert.equal(stroke(), lr)
    assert.ok(field.selectMatches(family.ink, [lr.seq, rl.seq]))
    assert.equal(stroke(), rl)
    field.clear()
    field.attend(w, 12, twig.length, 2)
    assert.equal(field.selectMatches(family.ink, [lr.seq]), false)
    assert.equal(field.state.visitIndex, null)
})

test('a partial recording cannot claim a complete family', () => {
    for (const opts of [{ maxSightings: 3 }, { lines: [10] }]) {
        const cut = evaluateCandidate(flake, { witness: { terms: true, ...opts } }).witness
        assert.equal(familyAt(cut, 10, flake.length), null)
    }
})

test('rest, explicit selection and release share one recording without pinning the caret', () => {
    const focus = createTermFocus(), field = createWitnessField()
    const { doc } = cm.EditorState.create({ doc: flake })
    const head = flake.lastIndexOf('100')
    const site = { doc, context: { line: 10 }, head }
    focus.rest(field, site, 1)
    const held = field.state
    assert.equal(held.phase, 'active')
    assert.equal(held.glance, true)
    focus(field, doc, { from: head, to: head + 3, head: head + 3 }, 1)
    assert.equal(field.state.phase, 'active')
    assert.equal(field.state.witness, held.witness)
    assert.equal(field.selectMatches(held.family.ink, [held.family.ink.sightings[0].seq]), false)
    focus(field, doc, { from: 1, to: 1, head: 1 }, 1)
    assert.equal(field.state.phase, 'idle')
})

test('a wide integer comes from the argument reading without a conversion through floating point', () => {
    const src = 'def echo n do\n fw n\nend\ndef foo n do\n echo n\nend\nfoo 9007199254740993'
    const w = recording(src)
    const node = familyAt(w, 7, src.length).family.members[0]
    assert.equal(node.term.value, 9007199254740993n)
    assert.equal(node.moves[0].terms.find(t => t.write === node.write).value, node.term.value)
    const distance = familyAt(w, 2, src.indexOf('fw n') + 3).family.members[0]
    assert.equal(distance.moves[0].terms.find(t => t.write === distance.write).value, node.term.value)
    assert.equal(distance.moves[0].endPosition[0], Number(node.term.value))
})

test('a settled caret lends a family to the canvas until playback, Escape or an edit', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let play = null
    const view = {
        hasFocus: true,
        dispatch(tr) { this.state = this.state.update(tr).state },
    }
    let pick, canPick
    const turtle = {
        setGhostPickHandler(voice, handlers, options) {
            if (voice === 'witness') {
                pick = handlers
                canPick = options.canPick
            }
        },
        lastView: () => ({ project: ([x, y]) => [x, y] }),
    }
    const shell = createClearing({ cm6: cm, turtle, viewOf: () => view, onVisitChange() {}, readPlay: () => play })
    t.after(() => shell.dispose())
    view.state = cm.EditorState.create({ doc: flake, extensions: shell.extensions })
    const witness = shell.faces.witness
    const rest = (anchor, edited = false) => {
        view.dispatch({ selection: { anchor } })
        shell.onSelection(view.state.selection, edited)
    }
    const inspect = anchor => {
        view.dispatch({ selection: { anchor } })
        return witness.inspectAt(anchor)
    }
    const settle = () => t.mock.timers.tick(500)
    const start = flake.lastIndexOf('100')
    rest(start)
    settle()
    assert.equal(witness.read().values[0], 100)
    rest(1)
    settle()
    assert.equal(witness.read().phase, 'idle')
    rest(start, true)
    settle()
    assert.equal(witness.read().values[0], 100)
    const decorations = () => {
        const rows = []
        for (const set of view.state.facet(cm.EditorView.decorations))
            set.between?.(0, view.state.doc.length, (from, to, d) => rows.push({ from, ...d.spec }))
        return rows
    }
    const ember = () => decorations().find(d => d.widget?.term === witness.read().term)
    assert.equal(ember().widget.reading.number, '100 · 50 · 25 …')
    assert.equal(ember().from, view.state.doc.lineAt(start).to)
    assert.equal(view.state.facet(cm.showTooltip).some(Boolean), false)
    assert.equal(visitAxis(witness), null)
    assert.ok(witness.watch(ember().widget.term))
    assert.equal(ember().widget.watching, true)
    assert.equal(visitAxis(witness).label, 'Inspect len')
    assert.ok(canPick())
    const row = witness.read().family.ink.sightings.find(s => witness.read().family.indexOf(s.seq) === 2)
    const mid = row.position.slice(0, 2).map((v, i) => (v + row.endPosition[i]) / 2)
    const hit = pick.pick(mid, .001)
    assert.ok(hit.seqs.includes(row.seq))
    pick.onDown(hit)
    assert.equal(witness.read().visitIndex, 1)
    pick.onDown(hit)
    assert.equal(witness.read().visitIndex, 2)
    assert.equal(ember().widget.reading.number, '25')
    assert.equal(visitAxis(witness).at, 2)
    pick.onMove(hit, null, hit)
    assert.equal(visitAxis(witness).at, 2)
    const first = witness.read().family.ink.sightings[0]
    pick.onMove({ witness: hit.witness, seqs: [first.seq] }, null, hit)
    assert.equal(visitAxis(witness).at, 0)
    assert.equal(view.state.selection.main.head, start)
    assert.equal(view.state.doc.toString(), flake)
    assert.equal(witness.suppressesLamp(), true)
    view.dom = {
        ownerDocument: { defaultView: { matchMedia: () => ({ matches: true }) } },
        querySelector: () => ({ getAnimations: () => [{ animationName: 'witness-warm', finished: Promise.resolve() }] }),
    }
    assert.equal(shell.handleEscape(null, { inEditor: true }), true)
    assert.equal(witness.suppressesLamp(), false)
    assert.equal(view.state.facet(cm.showTooltip).some(Boolean), false)
    assert.ok(decorations().some(d => d.class === 'cm-witness-afterglow' && d.from === start))
    inspect(flake.indexOf('len') + 1)
    settle()
    assert.equal(witness.read().family.members.length, 40)
    pick.onDown(hit)
    assert.equal(witness.read().visitIndex, null)
    inspect(flake.indexOf('fw len') + 4)
    settle()
    assert.equal(witness.read().term.label, 'len')
    play = { phase: 'running' }
    shell.onPlay()
    assert.equal(witness.read().phase, 'idle')
    play = null
    inspect(start)
    shell.onDoc()
    settle()
    assert.equal(witness.read().phase, 'idle')
})

const delayed = `def arc len do
  wait 0.05
  fw len
  wait 0.05
  rt 90
end
arc 80
arc 40`

function reading(t, source, turtle = null) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const view = { hasFocus: true, dispatch(spec) { this.state = this.state.update(spec).state } }
    const play = { phase: 'idle', key: 'run', admittedSource: source, authorized: true, caughtUp: true,
        tMs: 0, canScrub: true, scrubTo() { assert.fail('inspection must not seek') } }
    const shell = createClearing({ cm6: cm, turtle, viewOf: () => view, onVisitChange() {}, readPlay: () => play })
    t.after(() => shell.dispose())
    view.state = cm.EditorState.create({ doc: source, extensions: shell.extensions })
    const field = shell.faces.witness
    const axis = () => visitAxis(field, play)
    return {
        field, axis, play, view,
        see: () => projectWitnessView(field.read()),
        widgets() {
            const byLine = new Map()
            for (const set of view.state.facet(cm.EditorView.decorations))
                set.between?.(0, source.length, (_, __, { spec }) => {
                    const widget = spec.widget
                    if (widget && !byLine.get(widget.line)?.reading) byLine.set(widget.line, widget)
                })
            return byLine
        },
        ruler: () => projectAttention({ axis: axis(), play }).ruler,
        rest(head, anchor = head, edited = false) {
            view.dispatch({ selection: { anchor, head } })
            shell.onSelection(view.state.selection, edited, "inspect")
            t.mock.timers.tick(500)
        },
        move(patch) { Object.assign(play, patch); shell.onPlay() },
    }
}

const spiral = `def spiral len do
  fw len
  rt 90
  when len > 8 do
    spiral len/2
  end
end
spiral 100`

test('a finished expression, its inputs and its command share the recorded result', t => {
    const source = 'fw mod(10, 3)'
    const e = reading(t, source)
    e.rest(source.length, source.length, true)
    const { witness, term, glance } = e.field.read()
    assert.equal(glance, true)
    assert.equal(term.text, 'mod(10, 3)')
    assert.equal(e.widgets().get(1).reading.number, '1')
    for (const [head, input] of [[8, '10'], [11, '3']]) {
        e.rest(head)
        const badge = e.widgets().get(1)
        assert.equal(e.field.read().term.text, input)
        assert.equal(badge.reading.join, '→ ')
        assert.equal(badge.reading.number, '1')
        assert.equal(badge.effect, undefined)
        assert.equal(e.field.read().witness, witness)
    }
    for (const head of [1, 4, source.length]) {
        e.rest(head)
        assert.equal(e.widgets().get(1).reading.number, '1')
        assert.equal(e.widgets().get(1).effect, undefined)
        assert.equal(e.field.read().witness, witness)
    }
})

test('a computed operand ends on its result, not the last literal, and keeps its own slot', t => {
    const source = 'arc mod(10, 3) 3+4'
    const e = reading(t, source)
    e.rest(source.length)
    assert.equal(e.field.read().term.text, '3+4')
    assert.equal(e.widgets().get(1).reading.number, '7')
    e.rest(source.indexOf('10'))
    assert.equal(e.widgets().get(1).reading.number, '1')
    assert.equal(e.widgets().get(1).reading.join, '→ ')
})

test('a top-level read and a loop expression report the values actually encountered', t => {
    const source = 'let side = 50\nfw side\nloop 4 do\n  fw mod(count, 3)\nend'
    const e = reading(t, source)
    e.rest(source.indexOf('fw side') + 4)
    assert.equal(e.widgets().get(2).reading.number, '50')
    e.rest(source.indexOf(')') + 1)
    assert.equal(e.field.read().visitIndex, null)
    assert.deepEqual(e.field.read().values, [0, 1, 2, 0])
    assert.equal(e.widgets().get(4).reading.number, '0 · 1 · 2 …')
})

test('a repeated remainder is one answer; its input is not a second copy of the same series', t => {
    const source = 'loop 5 do\n  fw mod(18, 33)\nend'
    const e = reading(t, source)
    e.rest(source.indexOf('18') + 1)
    assert.equal(e.widgets().get(2).reading.number, '18')
    assert.equal(e.widgets().get(2).effect, undefined)
    e.rest(source.indexOf(')') + 1)
    assert.equal(e.widgets().get(2).reading.number, '18')
    assert.equal(e.field.read().visits.length, 5)
    assert.equal(e.axis(), null)
})
test('rest reads a literal but never invents a value for an unvisited call', t => {
    const source = 'fw 10\nwhen 1>2 do\n  fw mod(10, 3)\nend'
    const e = reading(t, source)
    e.rest(5)
    assert.equal(e.widgets().get(1).reading.number, '10')
    e.rest(source.indexOf(')') + 1)
    assert.equal(e.field.read().phase, 'idle')
})
test('a family has no first answer until stepped; releasing the ember restores the whole recording', t => {
    const e = reading(t, spiral)
    e.rest(spiral.indexOf('len'))
    const { term, visits, values, witness } = e.field.read()
    const whole = (pinned = false) => {
        assert.equal(e.field.read().visitIndex, null)
        assert.equal(e.field.read().selectedSighting, null)
        assert.equal(e.widgets().get(1).reading.number, '100 · 50 · 25 …')
        assert.equal(e.widgets().get(2).text, pinned ? '→ 100 · 50 · 25 …' : '')
        assert.equal(e.widgets().get(5).text, pinned ? '→ 50 · 25 · 25/2 …' : '')
        assert.equal(e.see().highlight.moves.filter(row => row.drew).length, 5)
        assert.ok(visitCue(e.see().highlight))
    }
    whole()
    const { button } = dial(e)
    const room = () => [2, 4, 5].map(line => e.widgets().get(line).reserve)
    const reserved = room()
    for (const index of [2, 0, 1]) {
        button.onpointermove({ target: { dataset: { visit: String(index) } } })
        assert.deepEqual(room(), reserved)
        assert.equal(e.widgets().get(2).text, '→ ' + values[index])
        assert.equal(e.field.read().visitIndex, null)
    }
    button.onpointerleave()
    whole()
    assert.equal(e.axis(), null)
    assert.ok(e.field.watch(term))
    whole(true)
    const axis = e.axis()
    assert.equal(axis.count, '5 visits')
    assert.equal(axis.canSeekVisit, false)
    assert.ok(axis.seek(0))
    assert.equal(e.field.read().selectedSighting, visits[0])
    assert.equal(e.widgets().get(1).reading.number, '100')
    assert.equal(e.widgets().get(5).text, '↓ 50')
    assert.equal(e.see().highlight.moves.filter(row => row.drew).length, 1)
    assert.ok(axis.seek(2))
    assert.equal(e.widgets().get(1).reading.number, '25')
    assert.equal(e.widgets().get(5).text, '↓ 25/2')
    assert.ok(e.field.watch(term))
    whole()
    assert.equal(e.field.read().witness, witness)
    assert.equal(e.field.read().values, values)
    assert.equal(e.axis(), null)
    assert.equal(axis.seek(2), false)
})

test('a recursive inlet shows only the values that passed through it and their descendants', t => {
    const e = reading(t, spiral)
    e.rest(spiral.indexOf('len/2') + 4)
    assert.equal(e.field.read().visitIndex, null)
    assert.equal(e.field.read().visits.length, 4)
    assert.equal(e.widgets().get(5).reading.number, '50 · 25 · 25/2 …')
    assert.ok(e.field.stepVisit(1))
    assert.equal(e.see().lens.reading.number, '50')
    e.rest(spiral.indexOf('100'))
    assert.equal(e.field.read().visitIndex, null)
    assert.equal(e.field.read().visits.length, 5)
    assert.equal(e.see().lens.reading.number, '100 · 50 · 25 …')
})

test('a stroke can select the first of equal visits without a prior selection', t => {
    const source = 'def side len do\n  fw len\nend\nside 50\nside 50'
    const e = reading(t, source)
    e.rest(source.indexOf('fw len') + 4)
    assert.equal(e.see().lens.reading.number, '50 · 50')
    assert.equal(e.see().highlight.moves.length, 2)
    assert.ok(e.field.pickWorldPoint([25, 0, 0], { maxDist: 1 }))
    assert.equal(e.field.read().visitIndex, 0)
    assert.equal(e.see().highlight.moves.length, 1)
    assert.ok(e.field.pickWorldPoint([75, 0, 0], { maxDist: 1 }))
    assert.equal(e.field.read().visitIndex, 1)
})

test('one ember lends the sill a family, then follows the clock without revealing a future stroke', t => {
    const e = reading(t, delayed)
    e.rest(delayed.indexOf('len'))
    const { term, visits } = e.field.read()
    assert.equal(e.axis(), null)
    assert.equal(e.see().lens.reading.number, '80 · 40')
    assert.equal(e.field.read().selectedSighting, null)
    assert.deepEqual(visits.map(s => s.atMs), [0, 100])
    assert.ok(e.field.watch(term))
    const borrowed = e.axis()
    assert.equal(e.ruler(), 'visits')
    assert.ok(borrowed.seek(1))
    assert.equal(e.see().lens.reading.number, '40')
    assert.equal(e.play.tMs, 0)
    e.move({ phase: 'running', tMs: 10 })
    assert.equal(e.ruler(), 'time')
    assert.equal(borrowed.seek(1), false)
    assert.equal(e.field.read().visits, visits)
    assert.equal(e.see().lens.reading.number, '80')
    assert.equal(e.see().highlight, null)
    assert.equal(e.axis().adjacent(1), 100)
    assert.equal(e.axis().trace(10, 1).path.includes('L'), false)
    e.move({ tMs: 50 })
    assert.equal(e.see().highlight.moves[0].line, 3)
    e.move({ tMs: 110, caughtUp: false })
    assert.equal(e.see().lens.reading.number, '80')
    e.move({ caughtUp: true })
    assert.equal(e.axis().reading.number, '40')
    assert.equal(e.see().highlight, null)
    e.move({ phase: 'paused', tMs: 150 })
    assert.equal(e.see().highlight.moves[0].atMs, 150)
    e.move({ tMs: 30 })
    assert.equal(e.see().highlight, null)
    e.move({ admittedSource: 'fw 90' })
    assert.equal(e.see().lens.reading.holding, true)
    assert.equal(e.axis().trace(100, 1), null)
    assert.ok(e.field.watch(term))
    assert.equal(e.field.read().phase, 'idle')
})

test('a paused declaration answers at binding time; a command answers at its own completion', t => {
    const e = reading(t, delayed)
    e.move({ phase: 'paused', tMs: 110 })
    e.rest(delayed.indexOf('len'))
    assert.equal(e.see().lens.reading.number, '40')
    assert.equal(e.axis(), null)
    e.rest(delayed.indexOf('fw'))
    assert.equal(e.see().lens.reading.number, '80')
    assert.ok(e.field.watch(e.field.read().term))
    assert.equal(e.ruler(), 'time')
    e.move({ tMs: 150 })
    assert.equal(e.axis().reading.number, '40')
})

test('a command uses the same quiet glance and watch as its parameter', t => {
    const e = reading(t, delayed)
    e.rest(delayed.indexOf('fw') + 1)
    const { term, visits } = e.field.read()
    assert.equal(term.text, 'len')
    assert.deepEqual(visits.map(s => s.atMs), [50, 150])
    assert.equal(e.axis(), null)
    assert.ok(e.field.watch(term))
    assert.equal(e.ruler(), 'visits')
    e.move({ phase: 'running', tMs: 30 })
    assert.equal(e.see().lens.reading.holding, true)
    e.move({ tMs: 50 })
    assert.equal(e.axis().reading.number, '80')
})

const split = twig.replace('0.62', '1/2').replace('0.80', '3/4').replace('5 80', '5 100')

test('the selected operand and its dependency share one highlight per source span', t => {
    const source = 'fn twice[x] x*2\nfn first[a,b] a\ndef jump s do\n fw first(twice(s),twice(s))\nend\njump 5'
    const e = reading(t, source)
    const left = source.indexOf('(s)') + 1, right = source.lastIndexOf('(s)') + 1
    for (const head of [left, right]) {
        e.rest(head)
        const marks = []
        for (const set of e.view.state.facet(cm.EditorView.decorations))
            set.between?.(left, right + 1, (from, to, { spec }) => {
                if (spec.class?.includes('cm-family-read')) marks.push([from, to])
            })
        assert.deepEqual(marks, [[head, head + 1]])
    }
})
test('at the fork both n-1 expressions read the same 5, even though the second runs first at the tip', t => {
    const e = reading(t, split)
    for (const pos of [split.indexOf('n-1'), split.lastIndexOf('n-1')]) {
        e.rest(pos + 2)
        const { witness, line, term, visitIndex } = e.field.read()
        assert.equal(line, 1)
        assert.equal(term.text, 'n')
        assert.equal(visitIndex, 0)
        assert.equal(e.see().lens.reading.number, '5')
        assert.deepEqual(e.see().lens.links.map(l => [l.line, l.index, l.value]), [[5, 1, 4], [7, 32, 4]])
        assert.equal(e.widgets().get(5).text, '↓ 4')
        assert.equal(e.widgets().get(7).text, '↓ 4')
        assert.equal(e.widgets().get(3).text, 'n = 5 · true')
        assert.equal(visitCue(e.see().highlight).anchors[0].position, witness.sightings[2].endPosition)
        assert.equal(familyAt(witness, 7, split.lastIndexOf('n-1')).values[0], 0)
    }
})

test('coincident tips cycle on a press, never on hover or drag', t => {
    const source = `def fork n len do
 fw len
 when n>0 do
  loop 2 do
   fork n-1 len/2
  end
 end
 jmp -len
end
fork 1 80`
    let hand
    const e = reading(t, source, {
        lastView: () => ({ project: ([x, y]) => [x, y] }),
        setGhostPickHandler(voice, handler) { if (voice === 'witness') hand = handler },
    })
    e.rest(source.indexOf('len') + 1)
    const { family } = e.field.read()
    const tip = hand.pick([120, 0], 2)
    const middle = hand.pick([100, 0], 2)
    assert.deepEqual(tip.seqs, [1, 2].map(i => family.walk.stroke(i).seq))
    hand.onDown(tip)
    assert.equal(e.field.read().visitIndex, 1)
    hand.onDown(tip)
    const held = e.field.read()
    assert.equal(held.visitIndex, 2)
    hand.onHover(middle)
    assert.equal(e.field.probe(), null)
    hand.onMove(middle, null, tip)
    assert.equal(e.field.read(), held)
    hand.onDown(middle)
    assert.equal(e.field.read().visitIndex, 1)
})
test('Watch picks the visible part of a stroke even when the camera excludes its ends', t => {
    const source = 'fn x 400\nfw x'
    const projection = [0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    let center = 200, hand, eligible
    const e = reading(t, source, {
        lastView: () => createViewSnapshot({
            status: 'ready', width: 200, height: 200, projection,
            worldToView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -center, 0, 0, 1],
        }),
        stage: { contentRect: () => ({ left: 30, top: 20 }) },
        setGhostPickHandler(_, handler, options) { hand = handler; eligible = options.canPick },
    })
    e.rest(source.indexOf('\n'))
    assert.ok(e.field.watch(e.field.read().term))
    assert.ok(eligible())
    for (center of [200, 50, 350]) {
        assert.equal(hand.pick([130, 120], 2)?.sighting.line, 2)
        assert.equal(hand.pick([130, 124], 2), null)
    }
    center = 600
    assert.equal(hand.pick([130, 120], 2), null)
})

test('the camera lets the hand walk between two fours without treating n as the length', t => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    const projection = identity.map((v, i) => i === 0 || i === 5 ? v / 300 : v)
    let view = createViewSnapshot({ status: 'ready', width: 600, height: 600, worldToView: identity, projection })
    let hand
    const e = reading(t, split, {
        lastView: () => view,
        stage: { contentRect: () => ({ left: 30, top: 20 }) },
        setGhostPickHandler(voice, handler) { if (voice === 'witness') hand = handler },
    })
    e.rest(split.indexOf(' n ') + 1)
    const { term } = e.field.read()
    assert.equal(e.field.read().visitIndex, 0)
    assert.ok(e.field.watch(term))
    const upper = hand.pick([451, 307], 2)
    const lower = hand.pick([464, 336], 2)
    assert.ok(upper && lower)
    assert.equal(hand.pick([432, 320], 7).sighting.seq, e.field.read().witness.sightings[2].seq)
    hand.onDown(upper)
    assert.equal(e.field.read().visitIndex, 1)
    const first = visitCue(e.see().highlight)
    assert.equal(first.measure.name, 'n')
    assert.equal(first.measure.value, 4)
    assert.equal(first.measure.to, first.anchors[0].position)
    hand.onMove(lower, null, upper)
    assert.equal(e.field.read().visitIndex, 32)
    assert.equal(e.see().lens.reading.number, '4')
    assert.notDeepEqual(visitCue(e.see().highlight).segments, first.segments)
    assert.ok(!e.see().lens.effects.some(effect => effect.line === 2))
    e.rest(split.indexOf('len') + 1)
    assert.equal(e.field.read().visitIndex, 32)
    assert.equal(e.see().lens.reading.number, '75')
    assert.equal(e.widgets().get(3).text, 'n = 4 · true')
    assert.equal(visitCue(e.see().highlight).measure.value, 75)
    assert.equal(visitCue(e.see().highlight).measure.name, undefined)
    view = createViewSnapshot({ status: 'unavailable' })
    assert.equal(hand.pick([451, 307], 2), null)
})

test('the drag follows every stroke, pivot and return in either direction without inventing visits', () => {
    const field = createWitnessField()
    field.attend(recording(split), 12, split.length, 1)
    const { family, term, visits } = field.state
    const { walk } = family
    assert.equal(visits.length, 63)
    assert.equal(walk.steps.length, 219)
    assert.deepEqual(walk.steps.map(s => s.move), field.state.witness.sightings.filter(s => s.sweep || s.drew || s.nodeValue === 'jmp'))
    assert.ok(field.focusVisit(term, 2))
    const grip = { term, visitIndex: 2, visitCount: visits.length, walk, origin: walk.outward[2] }
    const at = i => {
        assert.ok(field.stepVisit(i - grip.origin, grip))
        const { lens, highlight } = projectWitnessView(field.state)
        assert.equal(lens.links, undefined)
        assert.equal(lens.frame, undefined)
        assert.deepEqual(lens.effects, [])
        assert.deepEqual(highlight.moves, [walk.steps[i].move])
        const cue = visitCue(highlight)
        const { kind, line, value, resume } = lens.action
        assert.equal(cue.measure.value, value)
        assert.equal(cue.measure.back, kind === 'back')
        const fork = family.members[field.state.visitIndex].children.length > 0
        assert.deepEqual(lens.tests.map(t => t.condition), kind === 'draw' ? [] : [fork])
        assert.equal(cue.segments.length, kind === 'draw' ? 1 : 0)
        assert.equal(cue.glides.length, kind === 'back' ? 1 : 0)
        assert.equal(cue.turns.length, kind === 'turn' ? 1 : 0)
        if (kind === 'turn') {
            assert.equal(cue.measure.turn, cue.turns[0])
            assert.equal(cue.anchors.length, 0)
            assert.equal(resume, null)
            assert.equal(cue.turns[0].axial.degrees, line === 6 ? -value : value)
            assert.equal(highlight.trail.at(-1), walk.steps[walk.outward[field.state.visitIndex]].move)
        }
        if (kind === 'back') {
            assert.equal(cue.heads.length, 0)
            assert.deepEqual(cue.anchors[0].position, walk.steps[i].move.endPosition)
        }
        assert.equal(field.state.visits, visits)
        return [field.state.visitIndex, line, Number(value), resume == null ? null : Number(resume)]
    }
    const fork = [
        [4, 2, 25/4, null],
        [4, 4, 31, null],
        [5, 2, 25/8, null],
        [5, 10, -25/8, 25/4],
        [4, 6, 57, null],
        [6, 2, 75/16, null],
        [6, 10, -75/16, 25/4],
        [4, 8, 26, null],
        [4, 10, -25/4, 25/2],
    ]
    for (const i of [...fork.keys(), ...[...fork.keys()].reverse()]) assert.deepEqual(at(8 + i), fork[i])
    assert.deepEqual(at(108), [1, 10, -50, 100])
    assert.deepEqual(at(109), [0, 6, 57, null])
    assert.deepEqual(at(110), [32, 2, 75, null])
    assert.deepEqual(at(218), [0, 10, -100, null])
    assert.ok(field.stepVisit(0, { ...grip, restore: true }))
    assert.equal(field.state.visitIndex, 2)
    assert.equal(projectWitnessView(field.state).lens.action, undefined)
    assert.equal(projectWitnessView(field.state).lens.links[0].line, 1)
})

function walkLights(state) {
    const lights = []
    for (const set of state.facet(cm.EditorView.decorations))
        set.between?.(0, state.doc.length, (from, _, d) => {
            const phase = d.spec.attributes?.['data-call-flow']
            if (phase) lights.push([state.doc.lineAt(from).number, phase])
        })
    return lights
}

test('resuming a true arm never wakes the whole block between two leaf calls', t => {
    const e = reading(t, split)
    e.rest(split.length)
    const { term, family, visits } = e.field.read()
    e.field.watch(term)
    const grip = { term, walk: family.walk, visitCount: visits.length, visitIndex: null, origin: -1 }
    for (const [delta, current, guard] of [
        [11, 2, null], [12, 10, false], [13, 6, true], [14, 2, null],
        [15, 10, false], [16, 8, true], [15, 10, false], [14, 2, null], [13, 6, true],
    ]) {
        assert.ok(e.field.stepVisit(delta, grip))
        const { state } = e.view
        const quiet = new Set()
        for (const set of state.facet(cm.EditorView.decorations))
            set.between?.(0, state.doc.length, (from, to, d) => {
                if (d.spec.class !== 'cm-sleeping-code') return
                for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) quiet.add(n)
            })
        assert.deepEqual([2, 4, 5, 6, 7, 8, 10].filter(line => !quiet.has(line)), [current])
        assert.equal(e.widgets().get(3)?.text ?? null, guard == null ? null : guard ? 'n = 1 · true' : 'n = 0 · false')
    }
})
test('a helper above the call moves the gutter, not the light at the call', t => {
    const source = 'def hinge x do\n  rt x\nend\n' + split.replace('rt 57', 'hinge 57')
    const e = reading(t, source)
    e.rest(source.length)
    const { term, family, visits } = e.field.read()
    e.field.watch(term)
    const grip = { term, walk: family.walk, visitCount: visits.length, visitIndex: null, origin: -1 }
    for (const [delta, line, phase, movement] of [
        [11, 8, 'in', 5], [12, 8, 'wait', 13], [13, 8, 'down', 2], [14, 10, 'in', 5],
        [13, 8, 'down', 2], [12, 8, 'wait', 13],
    ]) {
        assert.ok(e.field.stepVisit(delta, grip))
        assert.equal(e.see().lens.action.line, movement)
        assert.deepEqual(walkLights(e.view.state), [[line, phase]])
    }
})
test('the movement rail can stop on a return without changing the family of 63 visits', t => {
    const e = reading(t, split)
    e.rest(split.length)
    const { term, family, visits } = e.field.read()
    e.field.watch(term)
    const walk = family.walk
    assert.ok(e.field.stepVisit(12, { term, walk, visitCount: visits.length, visitIndex: null, origin: -1 }))
    const axis = e.axis()
    assert.equal(axis.count, '12/219')
    assert.equal(axis.label, 'Back')
    assert.equal(e.widgets().get(5).text, '25/4')
    assert.equal(e.widgets().get(5).ready, true)
    assert.equal(e.widgets().get(5).hook.target, 12)
    const light = () => walkLights(e.view.state)
    assert.deepEqual(light(), [[5, 'wait']])
    assert.equal(e.widgets().has(10), false)
    assert.ok(axis.seek(12))
    assert.equal(e.axis().label, 'Turn right')
    assert.equal(e.axis().reading.number, '25/4')
    assert.equal(e.widgets().get(5).text, '25/2')
    assert.equal(e.widgets().get(5).ready, false)
    assert.equal(e.see().lens.action.line, 6)
    assert.deepEqual(light(), [[5, 'down']])
    assert.ok(axis.seek(13))
    assert.equal(e.axis().label, 'Draw')
    assert.equal(e.see().lens.action.line, 2)
    assert.equal(e.field.read().visitIndex, 6)
    assert.equal(e.widgets().get(7).text, '25/4')
    assert.equal(e.widgets().get(7).hook.target, 15)
    assert.equal(e.widgets().get(7).ready, false)
    assert.deepEqual(light(), [[7, 'in']])
    assert.ok(axis.seek(14))
    assert.equal(e.widgets().get(7).ready, true)
    assert.deepEqual(light(), [[7, 'wait']])
    assert.ok(axis.seek(15))
    assert.deepEqual(light(), [[7, 'down']])
    assert.equal(e.axis().reading.number, '25/4')
    assert.ok(axis.seek(14))
    assert.equal(e.widgets().get(7).ready, true)
    assert.deepEqual(light(), [[7, 'wait']])
    assert.ok(axis.seek(13))
    assert.deepEqual(light(), [[7, 'in']])
    assert.ok(axis.seek(walk.steps.length - 1))
    assert.deepEqual(light(), [])
    assert.equal(e.field.read().visits, visits)
    assert.ok(e.field.selectVisit(walk.stroke(6).seq))
    assert.deepEqual(light(), [])
    assert.equal(e.axis().end, 62)
    assert.ok(e.field.stepVisit(12, { term, walk, visitCount: visits.length, visitIndex: null, origin: -1 }))
    assert.ok(e.field.watch(term))
    assert.equal(e.field.read().watching, false)
    assert.equal(e.axis(), null)
    assert.equal(axis.seek(9), false)
})

test('a skipped when has no verdict; the next call can take the same test with its own n', () => {
    const src = `def where n do
  when n  >  0 do
    fw n
  end
  when n<1 do
    rt 30
  end
end
where 3
where 0`
    const w = recording(src)
    const guards = w.sightings.filter(s => s.nodeType === 'When')
    assert.deepEqual(guards.map(g => g.condition), [true, undefined, false, true])
    assert.equal(guards[1].terms, null)
    const calls = w.sightings.filter(s => s.invocation)
    for (const [i, owner] of [[0, 0], [2, 1], [3, 1]]) {
        const read = guards[i].terms.find(t => t.write)
        assert.equal(read.write, calls[owner].writes[0])
        assert.equal(src.slice(read.from, read.to), 'n')
    }
})

test('a changed turn does not claim that the jump retraces the branch', () => {
    const src = split.replace('lt 26', 'lt 25')
    const { walk } = familyAt(recording(src), 1, src.indexOf('len')).family
    assert.equal(walk.steps.at(-1).kind, 'glide')
    assert.equal(walk.at(0, walk.steps.length - 1).cue.returning, false)
})

test('one instant is still 63 distinct calls, and two equal answers can point at different strokes', t => {
    const e = reading(t, twig)
    e.rest(twig.length)
    assert.ok(e.field.watch(e.field.read().term))
    const axis = e.axis()
    assert.equal(axis.end, 62)
    e.move({ phase: 'running' })
    assert.equal(e.ruler(), 'visits')
    assert.ok(axis.seek(17))
    const left = e.see()
    assert.ok(axis.seek(33))
    assert.equal(e.axis().reading.number, '39.68')
    assert.equal(left.lens.reading.number, e.axis().reading.number)
    assert.notEqual(left.highlight.moves[0], e.see().highlight.moves[0])
    assert.ok(e.field.pickWorldPoint(left.highlight.moves[0].endPosition, { maxDist: 0.001 }))
    assert.equal(e.axis().at, 17)
    e.field.clear()
    assert.equal(axis.seek(1), false)
})

test('two origins meet at 100 without sharing a single encounter or stroke', t => {
    const source = spiral + '\nspiral 200'
    const e = reading(t, source)
    e.rest(source.indexOf('len'))
    assert.equal(e.widgets().get(1).reading.number, '2 starts')
    assert.equal(e.widgets().get(8).text, '100 · 50 · 25 …')
    assert.equal(e.widgets().get(9).text, '200 · 100 · 50 …')
    assert.equal(e.field.read().visits.length, 11)
    const ink = () => e.field.read().family.ink.sightings
    e.rest(source.indexOf('100'))
    const first = new Set(ink())
    assert.equal(first.size, 5)
    assert.equal(e.field.read().values[0], 100)
    e.rest(source.indexOf('200'))
    assert.equal(ink().length, 6)
    assert.ok(ink().every(s => !first.has(s)))
    assert.equal(e.field.read().values[1], 100)
    assert.equal(e.field.selectVisit([...first][0].seq), false)
})

test('a helper can carry a binding back to its declaration without an extra visit', () => {
    const src = `def relay x do
  plant x
end
def plant len do
  fw len
  when len > 2 do
    relay len/2
  end
end
plant 8
plant 4`
    const w = recording(src)
    const first = familyAt(w, 10, src.indexOf('plant 8') + 6)
    const second = familyAt(w, 11, src.length)
    assert.deepEqual(first.values, [8, 4, 2])
    assert.deepEqual(second.values, [4, 2])
    assert.deepEqual(first.family.members[0].moves.map(s => s.nodeValue), ['fw', 'len > 2', 'relay', 'plant'])
    assert.notEqual(first.visits[1], second.visits[0])
})

test('a constant recursive call is a new origin, not a consequence of the enclosing value', () => {
    const src = `def grow len do
  fw len
  when len > 5 do
    grow 3
  end
end
grow 10`
    const w = recording(src)
    assert.deepEqual(familyAt(w, 7, src.length).values, [10])
    assert.deepEqual(familyAt(w, 1, src.indexOf('len')).values, [10, 3])
})

test('a loop inlet collects its own visits and excludes the equal value written afterwards', () => {
    const src = `def tile len do
  fw len
  rt 90
end
loop 4 do
  tile count+1
end
tile 4`
    const w = recording(src)
    assert.deepEqual(familyAt(w, 6, src.indexOf('count')).values, [1, 2, 3, 4])
    assert.deepEqual(familyAt(w, 8, src.length).values, [4])
})

test('unequal branches fan out in execution order without absorbing the neighbouring tree', () => {
    const src = `def fork v do
  fw v
  when v>2 do
    fork v/2
    fork v/3
  end
end
fork 6
fork 3`
    const w = recording(src)
    assert.deepEqual(familyAt(w, 8, src.indexOf('fork 6') + 5).values.map(Number), [6, 3, 1.5, 1, 2])
    assert.deepEqual(familyAt(w, 9, src.length).values.map(Number), [3, 1.5, 1])
})

test('routing through different helper slots reaches only the commands that consumed those slots', () => {
    const src = `def bead x y do
  fw x
  rt y
end
def send v do
  bead v*2 45
  bead 12 v
end
send 9`
    const field = createWitnessField()
    field.attend(recording(src), 9, src.length, 1)
    const { family } = field.state
    assert.deepEqual(family.members[0].moves.map(s => s.line), [6, 2, 7, 3])
    assert.equal(family.ink.sightings.length, 1)
    const { lens } = projectWitnessView(field.state)
    assert.deepEqual(lens.effects.map(r => [r.line, r.values]), [[6, [18]], [2, [18]], [7, [9]], [3, [9]]])
})

function dial(e) {
    const doc = { createElement(tag) {
        return {
            tagName: tag.toUpperCase(), ownerDocument: doc, dataset: {}, children: [],
            get lastElementChild() { return this.children.at(-1) },
            appendChild(child) {
                this.children.push(child)
                child.remove = () => this.children.splice(this.children.indexOf(child), 1)
                return child
            },
            setAttribute(name, value) { this[name] = value },
            setPointerCapture(id) { assert.equal(id, 3) },
        }
    } }
    e.view.dom = { ownerDocument: doc }
    const button = e.widgets().get(1).toDOM(e.view)
    const press = () => button.onpointerdown({ pointerId: 3, button: 0, clientX: 10 })
    const turn = dx => {
        button.onpointermove({ pointerId: 3, clientX: 10 + dx })
        e.widgets().get(1).updateDOM(button, e.view)
        return e.field.read().visitIndex
    }
    const release = () => {
        button.onpointerup({ type: 'pointerup', pointerId: 3 })
        button.onclick({ detail: 1 })
        e.widgets().get(1).updateDOM(button, e.view)
    }
    return { button, press, turn, release }
}

for (const [input, expression, pixels, expected] of [
    ['x', '100*sin(x)', 95, '100'],
    ['x', '(cos[x],sin[x])', 95, '(≈0, 1)'],
    ['t', 'mix(coral,indigo,t)', 94, '#b3367a'],
]) test(`the same dial explores ${expression} without a drawing, playback or edit`, t => {
    const source = `fn sample[${input}] ${expression}`
    const e = reading(t, source)
    e.rest(source.length, source.indexOf(expression))
    const { press, turn, release } = dial(e)
    press()
    turn(pixels)
    assert.equal(e.axis().number, expected)
    assert.equal(e.field.read().witness, null)
    release()
    assert.equal(e.axis().at, 0)
    assert.equal(e.view.state.doc.toString(), source)
})

test('rolling the ember borrows visits, tapping holds them, and a cancelled drag restores its starting point', t => {
    const e = reading(t, spiral)
    e.rest(spiral.indexOf('len'))
    const { button, press, turn, release } = dial(e)
    press()
    assert.equal(turn(9), 0)
    assert.equal(turn(50), 2)
    assert.equal(turn(9), 0)
    assert.equal(turn(-9), 4)
    release()
    assert.equal(e.field.read().visitIndex, null)
    assert.equal(e.axis(), null)
    press()
    release()
    press()
    assert.equal(turn(32), 1)
    release()
    assert.equal(e.axis().at, 1)
    press()
    assert.equal(turn(16), 1)
    assert.equal(e.axis().label, 'Draw')
    assert.equal(turn(32), 1)
    assert.equal(e.axis().label, 'Turn right')
    assert.equal(turn(51), 2)
    button.onpointercancel({ type: 'pointercancel', pointerId: 3 })
    assert.equal(e.axis().at, 1)
    assert.equal(e.view.state.doc.toString(), spiral)
    assert.equal(e.view.state.selection.main.head, spiral.indexOf('len'))
})

test('the ember keeps the input while each command shows the result of its own argument', t => {
    const source = `def petal len do
  fw len*2
  rt 90-len
  fw len+len
end
petal 25
petal 12`
    const e = reading(t, source)
    e.rest(source.indexOf('25'))
    assert.equal(e.widgets().get(2).text, '→ 50')
    assert.equal(e.widgets().get(3).text, '→ 65')
    assert.equal(e.widgets().get(4).text, '→ 50')
    assert.equal(e.widgets().get(6).reading.number, '25')
    e.rest(source.indexOf('len*') + 1)
    assert.equal(e.widgets().get(2).reading.number, '25 · 12')
    assert.equal(e.widgets().get(2).effect, '→ 50 · 24')
    e.field.watch(e.field.read().term)
    e.axis().seek(1)
    assert.equal(e.axis().reading.number, '12')
    assert.equal(e.widgets().get(2).effect, '→ 24')
    assert.equal(e.widgets().get(3).text, '→ 78')
    e.field.watch(e.field.read().term)
    e.rest(source.indexOf('fw') + 1)
    assert.equal(e.widgets().get(2).reading.number, '50 · 24')
    assert.equal(e.widgets().get(2).effect, undefined)
})

test('a repeated effect keeps its changing results and only reveals the latest completed one on time', t => {
    const source = 'def step len do\n loop 3 do\n  wait 0.1\n  fw len*count\n end\nend\nstep 25'
    const e = reading(t, source)
    e.rest(source.indexOf('len'))
    assert.equal(e.widgets().get(4).text, '→ 0 · 25 · 50')
    e.field.watch(e.field.read().term)
    e.move({ phase: 'running', tMs: 50 })
    assert.equal(e.widgets().has(4), false)
    e.move({ tMs: 100 })
    assert.equal(e.widgets().get(4).text, '→ 0')
    e.move({ tMs: 250 })
    assert.equal(e.widgets().get(4).text, '→ 25')
    e.move({ phase: 'paused', tMs: 50 })
    assert.equal(e.widgets().has(4), false)
    e.field.watch(e.field.read().term)
    e.move({ tMs: 300 })
    e.rest(source.indexOf('len*') + 1)
    assert.equal(e.widgets().get(4).reading.number, '25')
    assert.equal(e.widgets().get(4).effect, '→ 50')
})

test('figure-spawned def carries authored parameter terms, honors dragged choices during running playback, and invalidates cache on move', async t => {
    const { choicesKey } = await import('../../../assets/js/turtling/laws/hand_choices.js')
    const source = `###
* how speed works?

###
let X
let spid = X.x
def drawing fast do
  speed fast
  label fast 10
  fw 10000
end

let line = drawing round(spid)`
    const at = x => ({ v: 1, inputs: [{ route: { root: 'document', names: ['X'] }, action: { kind: 'translation', by: [x, 0, 0] } }] })
    let choices = at(100)
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const view = { hasFocus: true, dispatch(spec) { this.state = this.state.update(spec).state } }
    const play = {
        phase: 'running', key: 'run', admittedSource: source, authorized: true, alone: true, caughtUp: true,
        tMs: 500, canScrub: false, can: { hold: true }, choicesKey: choicesKey(choices),
    }
    const shell = createClearing({
        cm6: cm, turtle: null, viewOf: () => view, onVisitChange() {},
        readPlay: () => play, readChoices: () => choices,
    })
    t.after(() => shell.dispose())
    view.state = cm.EditorState.create({ doc: source, extensions: shell.extensions })
    const field = shell.faces.witness
    const rest = head => {
        view.dispatch({ selection: { anchor: head } })
        shell.onSelection(view.state.selection, false, "inspect")
        t.mock.timers.tick(500)
    }

    rest(source.indexOf('speed fast') + 10)
    assert.equal(field.read().term.label, 'fast')
    assert.equal(field.read().following, true)
    assert.equal(projectWitnessView(field.read()).lens.reading.number, '100')

    rest(source.indexOf('label fast') + 10)
    assert.equal(field.read().term.label, 'fast')
    assert.equal(projectWitnessView(field.read()).lens.reading.number, '100')

    rest(source.indexOf('fast'))
    assert.equal(field.read().term.label, 'fast')
    assert.equal(projectWitnessView(field.read()).lens.reading.number, '100')

    rest(source.indexOf('round(spid)') + 11)
    assert.equal(field.read().term.text, 'round(spid)')
    assert.equal(projectWitnessView(field.read()).lens.reading.number, '100')

    choices = at(250)
    play.choicesKey = choicesKey(choices)
    rest(source.indexOf('speed fast') + 10)
    assert.equal(projectWitnessView(field.read()).lens.reading.number, '250')
})

test('unbounded recursion falls through familyAt to bounded term inspection with cap while keeping familyAt fail-closed', t => {
    const source = `def tree len do
  fw len
  rt 90
  tree len+10
end
tree 10`
    const e = reading(t, source)
    e.rest(source.indexOf('fw len') + 6)
    assert.equal(e.field.read().term.text, 'len')
    assert.equal(e.field.read().visits.length, 360)
    assert.equal(e.field.read().witness.truncated, false)
    assert.equal(e.field.read().witness.experiment.extent, 'bounded')
    assert.equal(e.see().lens.truncated, true)
    assert.equal(e.see().lens.reading.number, '10 · 20 · 30 …')
    assert.equal(familyAt(e.field.read().witness, 1, source.indexOf('len')), null)

    e.rest(source.indexOf('tree len+10') + 11)
    assert.equal(e.field.read().term.text, 'len+10')
    assert.equal(e.field.read().visits.length, 360)
    assert.equal(e.see().lens.truncated, true)
    assert.equal(e.see().lens.reading.number, '20 · 30 · 40 …')

    e.rest(source.indexOf('tree len+10') + 6)
    assert.equal(e.field.read().term.text, 'len')
    assert.equal(e.see().lens.reading.number, '10 · 20 · 30 …')
})

test('dragging a free point invalidates active selection witness reuse across lines and inside the prior span', () => {
    const source = 'let X\nlet a = X.x\nlet b = a + 10\nfw b'
    const at = x => ({ v: 1, inputs: [{ route: { root: 'document', names: ['X'] }, action: { kind: 'translation', by: [x, 0, 0] } }] })
    let choices = at(50)
    const doc = cm.Text.of(source.split('\n'))
    const field = createWitnessField()
    const focus = createTermFocus({ readChoices: () => choices })
    const select = (snippet) => {
        const from = source.indexOf(snippet), to = from + snippet.length
        focus(field, doc, { from, to, head: to }, 1)
    }

    select('X.x')
    assert.equal(projectWitnessView(field.state).lens.reading.number, '50')

    choices = at(200)
    select('a + 10')
    assert.equal(projectWitnessView(field.state).lens.reading.number, '210')

    choices = at(300)
    const from = source.indexOf('a + 10')
    focus(field, doc, { from: from + 1, to: from + 1, head: from + 1 }, 1)
    assert.equal(field.state.phase, 'idle')
    select('a + 10')
    assert.equal(projectWitnessView(field.state).lens.reading.number, '310')
})
