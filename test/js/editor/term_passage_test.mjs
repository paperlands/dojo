import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createWitnessLens } from '../../../assets/js/editor/witness-lens.js'
import { enclosingTermStep, isGroupingAlias, nextEnclosingTerm } from '../../../assets/js/editor/term-passage.js'
import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { sightingsAtLine } from '../../../assets/js/turtling/witness.js'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}`, import.meta.url), 'utf8')

function fakeDocument() {
    const doc = { createElement: tag => ({
        tagName: tag.toUpperCase(), ownerDocument: doc, type: '', className: '', title: '', textContent: '',
        dataset: {}, children: [], isConnected: true, style: { setProperty() {}, removeProperty() {} },
        get firstElementChild() { return this.children[0] ?? null },
        get lastElementChild() { return this.children.at(-1) ?? null },
        appendChild(c) { c.parentElement = this; this.children.push(c); return c },
        remove() { const i = this.parentElement?.children.indexOf(this) ?? -1; if (i >= 0) this.parentElement.children.splice(i, 1); this.isConnected = false },
        setAttribute() {},
    }) }
    return doc
}

function decosOf(state) {
    const widgets = [], marks = []
    for (const set of state.facet(cm.EditorView.decorations))
        set.between?.(0, state.doc.length, (from, to, { spec }) => {
            if (spec.widget) widgets.push({ side: spec.side ?? 0, widget: spec.widget })
            if (spec.class) marks.push({ from, to, class: spec.class })
        })
    return { widgets, marks }
}

function harness(t, source, playOverrides = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let focused = 0
    const view = {
        hasFocus: true, destroyed: false, dom: { ownerDocument: fakeDocument() }, focus() { focused += 1 },
        dispatch(spec) {
            const before = this.state.selection.main
            this.state = this.state.update(spec).state
            const after = this.state.selection.main
            if (after.from !== before.from || after.to !== before.to) shell.onSelection(this.state.selection, false)
        },
    }
    const play = { phase: 'idle', key: 'run', admittedSource: source, authorized: true, caughtUp: true, tMs: 0, canScrub: true, scrubTo() { assert.fail('no seek') }, ...playOverrides }
    const shell = createClearing({ cm6: cm, turtle: { setCue() {}, clearCue() {} }, viewOf: () => view, onVisitChange() {}, readPlay: () => play })
    t.after(() => shell.dispose())
    view.state = cm.EditorState.create({ doc: source, extensions: shell.extensions })
    const lensAt = line => decosOf(view.state).widgets.find(w => w.widget.reading && w.widget.line === line)?.widget
    const select = (from, to) => { view.state = view.state.update({ selection: { anchor: from, head: to } }).state; shell.onSelection(view.state.selection, false) }
    const rest = pos => { select(pos, pos); t.mock.timers.tick(500) }
    return { view, field: shell.faces.witness, lensAt, select, rest, focusCount: () => focused }
}

const climb = (row, doc, from, len) => {
    let term = { from, to: from + len, text: doc.sliceString(from, from + len) }
    const steps = []
    for (let next; (next = nextEnclosingTerm(row, term, doc)); term = next) steps.push(next)
    return steps
}

test('click sequence climbs fw (a-b)/2 inside one .cm-witness-group with target preview', t => {
    const src = 'fn a 10\nfn b 4\nfw (a-b)/2'
    const h = harness(t, src)
    h.rest(src.indexOf('a-b'))
    const g1 = h.lensAt(3).toDOM(h.view)
    assert.equal(g1.className, 'cm-witness-group')
    assert.deepEqual(g1.children.map(c => c.className), ['cm-witness-lens', 'cm-term-step'])
    assert.equal(g1.children[0].children.some(c => c.className === 'cm-witness-effect'), false)
    assert.equal(g1.children[1].textContent, '→ 6')
    g1.children[1].onpointerenter({ pointerType: 'mouse' })
    const [mark] = decosOf(h.view.state).marks.filter(m => m.class === 'cm-term-step-target')
    assert.equal(src.slice(mark.from, mark.to), 'a-b')
    g1.children[1].onpointerleave()
    assert.equal(decosOf(h.view.state).marks.filter(m => m.class === 'cm-term-step-target').length, 0)
    g1.children[1].onclick({ detail: 1 })
    assert.equal(h.field.read().term.text, 'a-b')
    const btn2 = h.lensAt(3).toDOM(h.view).children[1]
    assert.equal(btn2.textContent, '→ 3')
    btn2.onclick({ detail: 0 })
    assert.equal(h.focusCount(), 1)
    assert.equal(h.field.read().term.text, '(a-b)/2')
    assert.equal(h.lensAt(3).toDOM(h.view).className, 'cm-witness-lens')
})

test('single-owner run hides redundant · run while stepping and restores it at whole expression', t => {
    const src = 'as beacon do\n  jmpto 140 80\nend\nas seeker do\n  jmpto -80 -80\n  wait 2\n  fw (beacon.x-seeker.x)/2\nend'
    const h = harness(t, src, { phase: 'finished', tMs: 3000 })
    h.rest(src.indexOf('beacon.x') + 2)
    const g1 = h.lensAt(7).toDOM(h.view)
    assert.equal(g1.className, 'cm-witness-group')
    assert.equal(g1.children[1].textContent, '→ 220')
    g1.children[1].onclick({ detail: 1 })
    const g2 = h.lensAt(7).toDOM(h.view)
    assert.equal(g2.children.length, 2)
    assert.equal(g2.children[0].children.some(c => c.className === 'cm-witness-binding'), false)
    assert.equal(g2.children[1].textContent, '→ 110')
    g2.children[1].onclick({ detail: 1 })
    const dom3 = h.lensAt(7).toDOM(h.view)
    assert.equal(dom3.className, 'cm-witness-lens')
    assert.equal(dom3.children.find(c => c.className === 'cm-witness-binding')?.textContent, ' · seeker')
})

test('multi-visit run preserves button identity on updateDOM and suppresses pinned watches', t => {
    const src = 'def hop(a, b) do\n  fw (a-b)/2\nend\nas beacon do\n  hop(10, 4)\nend\nas seeker do\n  hop(20, 6)\nend'
    const h = harness(t, src)
    const at = src.indexOf('a-b')
    h.select(at, at + 1)
    const g0 = h.lensAt(2).toDOM(h.view)
    assert.deepEqual(g0.children.map(c => c.className), ['cm-witness-lens', 'cm-term-step', 'cm-witness-binding'])
    assert.equal(g0.children[2].textContent, ' · beacon')
    const lensButton = g0.firstElementChild
    const stepButton = g0.children[1]
    h.field.stepVisit(1)
    const w1 = h.lensAt(2)
    assert.equal(w1.updateDOM(g0, h.view), true)
    assert.equal(g0.firstElementChild, lensButton)
    assert.equal(g0.children[1], stepButton, 'the next operation keeps keyboard focus across visits')
    assert.equal(g0.children[1].textContent, '→ 14')
    assert.equal(g0.children[2].textContent, ' · seeker')
    w1.destroy(g0)
    h.field.watch(h.field.read().term)
    assert.equal(h.lensAt(2).step, null)
})

test('pure climbs cover grouping aliases, torus-knot duplicates, mirror-loom, and hoist line bounds', () => {
    for (const [src, expected] of [
        ['fn a 10\nfn b 4\nfw ((a-b))/2', ['a-b', '((a-b))/2']],
        ['fn a 10\nfn b 4\nfw ([a-b])/2', ['a-b', '([a-b])/2']],
        ['fn a 10\nfn b 1\nfw sqrt[a-b]', ['a-b', 'sqrt[a-b]']],
    ]) {
        const doc = cm.Text.of(src.split('\n')), line = doc.line(doc.lines)
        assert.deepEqual(climb(sightingsAtLine(recordTerms(src), doc.lines)[0], doc, line.from + line.text.indexOf('a'), 1).map(s => s.text), expected)
    }
    assert.equal(isGroupingAlias(cm.Text.of(['fw sqrt[a-b]']), { from: 8, to: 11 }, { from: 3, to: 12 }), false)
    const tSrc = rung('torus-knot.plang'), tDoc = cm.Text.of(tSrc.split('\n')), tLine = tDoc.line(11), tRow = sightingsAtLine(recordTerms(tSrc), 11)[0]
    const q1 = tLine.from + tLine.text.indexOf('q*t'), q2 = tLine.from + tLine.text.indexOf('q*t', tLine.text.indexOf('q*t') + 1)
    const s1 = climb(tRow, tDoc, q1, 1), s2 = climb(tRow, tDoc, q2, 1)
    assert.equal(s1.at(-1).text, '(R + r*cos(q*t))*cos(p*t)')
    assert.equal(s2.at(-1).text, '(R + r*cos(q*t))*sin(p*t)')
    assert.notEqual(s1[0].from, s2[0].from)
    const mSrc = rung('mirror-loom.plang'), mDoc = cm.Text.of(mSrc.split('\n')), mLine = mDoc.line(32)
    assert.deepEqual(climb(sightingsAtLine(recordTerms(mSrc), 32)[0], mDoc, mLine.from + mLine.text.indexOf('x-p.x'), 1).map(s => s.text),
        ['x-p.x', '(x-p.x)^2', '(x-p.x)^2+(y-p.y)^2', 'sqrt((x-p.x)^2+(y-p.y)^2)', '(1-first)*sqrt((x-p.x)^2+(y-p.y)^2)', 'z+(1-first)*sqrt((x-p.x)^2+(y-p.y)^2)'])
    const dSrc = rung('differential-hoist.plang'), dDoc = cm.Text.of(dSrc.split('\n')), dLine = dDoc.line(19), dRow = sightingsAtLine(recordTerms(dSrc), 19)[0]
    for (const t of dRow.terms ?? []) {
        if (t.from < dLine.from || t.to > dLine.to) continue
        const step = nextEnclosingTerm(dRow, { from: t.from, to: t.to, text: dDoc.sliceString(t.from, t.to) }, dDoc)
        if (step) assert.ok(step.from >= dLine.from && step.to <= dLine.to && !step.text.includes('\n'))
    }
})

test('stale, watching, digest, doc drift, probe suppression, confirmed following, and tether order', () => {
    const src = 'fn a 10\nfn b 4\nfw (a-b)/2', row = sightingsAtLine(recordTerms(src), 3)[0], doc = cm.Text.of(src.split('\n')), aFrom = src.indexOf('a-b')
    const term = Object.freeze({ from: aFrom, to: aFrom + 1, text: 'a' }), dispatches = []
    const lens = createWitnessLens(cm, { watch() {}, transfer() { assert.fail('no transfer') } })
    const view = { destroyed: false, dom: { ownerDocument: fakeDocument() }, state: cm.EditorState.create({ doc: src, extensions: lens.extension }), dispatch(tr) { dispatches.push(tr); this.state = this.state.update(tr).state } }
    const base = { line: 3, visitIndex: 0, visitCount: 1, basisDigest: 'd1', stale: false, term, reading: { number: '10' }, observation: { kind: 'recorded', sighting: row }, effects: [], waitTether: { kind: 'source', line: 3, targetName: 'a', targetLine: 1, targetSeq: 1, interactive: false } }
    lens.paint(view, base)
    const { widgets } = decosOf(view.state)
    const lensEntry = widgets.find(x => x.widget.reading), tetherEntry = widgets.find(x => x.widget.tether)
    assert.ok(lensEntry.side < tetherEntry.side)
    const btn = lensEntry.widget.toDOM(view).children[1]
    const guards = [
        () => { btn.isConnected = false }, () => { btn.isConnected = true; lens.paint(view, { ...base, stale: true }) },
        () => lens.paint(view, { ...base, watching: true }), () => lens.paint(view, { ...base, basisDigest: 'd2' }),
        () => { lens.paint(view, base); view.state = view.state.update({ changes: { from: aFrom, to: aFrom + 1, insert: 'z' } }).state },
    ]
    for (const mutate of guards) { mutate(); const n = dispatches.length; btn.onclick({ detail: 1 }); assert.equal(dispatches.length, n) }
    assert.equal(enclosingTermStep({ ...base, following: true, watching: false }, doc)?.text, 'a-b')
    for (const off of [{ watching: true }, { following: true, watching: true }, { reading: { number: '10', preview: true } }, { reading: { number: '10', holding: true } }, { reading: { number: '10', old: '8', join: ' → ' } }, { visitIndex: null, observation: { kind: 'overview', sighting: null }, probe: { observation: { sighting: row } } }])
        assert.equal(enclosingTermStep({ ...base, ...off }, doc), null)
})
