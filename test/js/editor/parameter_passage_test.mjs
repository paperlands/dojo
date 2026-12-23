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
    const settle = () => t.mock.timers.tick(200)
    const start = flake.lastIndexOf('100')
    rest(start)
    assert.equal(witness.read().phase, 'idle')
    rest(1)
    settle()
    assert.equal(witness.read().phase, 'idle')
    rest(start, true)
    settle()
    assert.equal(witness.read().phase, 'idle')
    rest(start)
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
    rest(flake.indexOf('len') + 1)
    settle()
    assert.equal(witness.read().family.members.length, 40)
    pick.onDown(hit)
    assert.equal(witness.read().visitIndex, null)
    rest(flake.indexOf('fw len') + 4)
    settle()
    assert.equal(witness.read().term.label, 'len')
    play = { phase: 'running' }
    shell.onPlay()
    assert.equal(witness.read().phase, 'idle')
    play = null
    rest(start)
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

function reading(t, source) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const view = { hasFocus: true, dispatch(spec) { this.state = this.state.update(spec).state } }
    const play = { phase: 'idle', key: 'run', admittedSource: source, authorized: true, caughtUp: true,
        tMs: 0, canScrub: true, scrubTo() { assert.fail('inspection must not seek') } }
    const shell = createClearing({ cm6: cm, viewOf: () => view, onVisitChange() {}, readPlay: () => play })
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
                    if (spec.widget) byLine.set(spec.widget.line, spec.widget)
                })
            return byLine
        },
        ruler: () => projectAttention({ axis: axis(), play }).ruler,
        rest(head, anchor = head, edited = false) {
            view.dispatch({ selection: { anchor, head } })
            shell.onSelection(view.state.selection, edited)
            t.mock.timers.tick(180)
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
test('rest never echoes a bare literal or invents a value for an unvisited call', t => {
    const source = 'fw 10\nwhen 1>2 do\n  fw mod(10, 3)\nend'
    const e = reading(t, source)
    for (const head of [5, source.indexOf(')') + 1]) {
        e.rest(head)
        assert.equal(e.field.read().phase, 'idle')
    }
})
test('a family has no first answer until stepped; releasing the ember restores the whole recording', t => {
    const e = reading(t, spiral)
    e.rest(spiral.indexOf('len'))
    const { term, visits, values, witness } = e.field.read()
    const whole = () => {
        assert.equal(e.field.read().visitIndex, null)
        assert.equal(e.field.read().selectedSighting, null)
        assert.equal(e.widgets().get(1).reading.number, '100 · 50 · 25 …')
        assert.equal(e.widgets().get(2).text, '→ 100 · 50 · 25 …')
        assert.equal(e.widgets().get(5).text, '→ 50 · 25 · 25/2 …')
        assert.equal(e.see().highlight.moves.filter(row => row.drew).length, 5)
        assert.ok(visitCue(e.see().highlight))
    }
    whole()
    assert.equal(e.axis(), null)
    assert.ok(e.field.watch(term))
    whole()
    const axis = e.axis()
    assert.equal(axis.count, '5 visits')
    assert.equal(axis.canSeekVisit, false)
    assert.ok(axis.seek(0))
    assert.equal(e.field.read().selectedSighting, visits[0])
    assert.equal(e.widgets().get(1).reading.number, '100')
    assert.equal(e.widgets().get(5).text, '→ 50')
    assert.equal(e.see().highlight.moves.filter(row => row.drew).length, 1)
    assert.ok(axis.seek(2))
    assert.equal(e.widgets().get(1).reading.number, '25')
    assert.equal(e.widgets().get(5).text, '→ 25/2')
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
    assert.deepEqual(first.family.members[0].moves.map(s => s.nodeValue), ['fw', 'relay', 'plant'])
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
    assert.equal(turn(32), 3)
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
