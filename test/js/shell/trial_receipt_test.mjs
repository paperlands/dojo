import test from 'node:test'
import assert from 'node:assert/strict'
import * as cm6 from '../../../priv/static/vendor/cm6.js'
import { createWitnessLens } from '../../../assets/js/editor/witness-lens.js'
import { createVisitComparison } from '../../../assets/js/editor/visit-comparison.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { createTermFocus, recordTerms } from '../../../assets/js/editor/term-focus.js'
import { resolveTrialReceipt } from '../../../assets/js/editor/trial-receipt.js'

const PROG = [
    'as beacon do',
    '  fw 400',
    'end',
    'as decoy do',
    '  fw 400',
    'end',
    'as seeker do',
    '  label beacon.x',
    '  label decoy.x',
    'end',
].join('\n')

function styleStore() {
    const props = new Map()
    return {
        setProperty(k, v) { props.set(k, v) },
        removeProperty(k) { props.delete(k) },
        getPropertyValue(k) { return props.get(k) ?? '' },
    }
}

function makeHost(source, { reducedMotion = false, now = () => 0 } = {}) {
    const prevMatchMedia = globalThis.matchMedia
    globalThis.matchMedia = () => ({ matches: reducedMotion })
    const style = styleStore()
    const doc = {
        defaultView: { matchMedia: () => ({ matches: reducedMotion }) },
        createElement(tag) {
            return {
                tagName: tag.toUpperCase(),
                ownerDocument: doc,
                dataset: {},
                children: [],
                attrs: {},
                style: styleStore(),
                setAttribute(k, v) { this.attrs[k] = v },
                appendChild(child) { this.children.push(child); return child },
            }
        },
    }
    const lens = createWitnessLens(cm6, { watch: () => {} })
    const cues = new Map()
    const comparison = createVisitComparison()
    const focus = createTermFocus()
    let view = null
    const field = createWitnessField({
        turtle: { setCue(k, v) { cues.set(k, v) } },
        viewOf: () => view,
        witnessLens: lens,
        comparison,
        now,
    })
    let state = cm6.EditorState.create({ doc: source, extensions: [lens.extension] })
    view = {
        get state() { return state },
        destroyed: false,
        dom: { ownerDocument: doc, style },
        dispatch(spec) { state = state.update(spec).state },
    }
    const decors = () => {
        const out = []
        for (const provider of state.facet(cm6.EditorView.decorations)) {
            const set = typeof provider === 'function' ? provider(view) : provider
            const iter = set.iter()
            while (iter.value) {
                out.push({ from: iter.from, to: iter.to, spec: iter.value.spec })
                iter.next()
            }
        }
        return out
    }
    const scrubChange = (needle, insert) => {
        const from = source.indexOf(needle)
        const change = { from, to: from + needle.length, insert }
        const changes = state.changes(change)
        const candidate = changes.apply(state.doc).toString()
        return { change, changes, candidate }
    }
    const cleanup = () => {
        field.dispose()
        globalThis.matchMedia = prevMatchMedia
    }
    return { view, field, lens, comparison, focus, cues, style, decors, scrubChange, cleanup }
}

const receiverOf = cue => cue?.layers?.find(layer => layer.measure?.kind === 'spark')?.measure?.receiver ?? null

test('Entry B: watched label beacon.x receives one borrowed trial receipt, lit present only, decoy dark, highlight stays null', t => {
    let clock = 100
    const host = makeHost(PROG, { now: () => clock })
    t.after(host.cleanup)

    const w0 = recordTerms(PROG)
    const from = PROG.indexOf('beacon.x')
    const term = { from, to: from + 'beacon.x'.length, text: 'beacon.x' }
    assert.equal(host.field.inspectWitness(w0, 8, 1, term), true)
    assert.equal(host.field.watch(term), true)

    const s1 = host.scrubChange('400', '410')
    host.comparison.preview(s1.candidate, undefined, s1.changes, s1.change)
    host.field.refresh()

    const projected = projectWitnessView(host.field.state, host.comparison.read(host.field.state))
    assert.equal(projected.highlight, null, 'accepted highlight stays null in preview')
    assert.equal(projected.lens.waitTether?.kind, 'source')
    assert.equal(projected.lens.waitTether?.interactive, false)
    assert.equal(projected.lens.waitTether?.witness, null)
    assert.equal(projected.lens.receipt?.role, 'watched')
    assert.equal(projected.lens.receipt?.value, 410)
    assert.equal(projected.lens.reading.old, '', 'watched remote recipient drops duplicate old comparison')
    assert.equal(projected.lens.reading.join, '')
    assert.equal(projected.lens.reading.number, '410')

    const cue = host.cues.get('witness')
    assert.ok(cue?.spark, 'canvas spark flows from sampled source pose')
    assert.deepEqual(cue.spark.position, [410, 0, 0])
    assert.equal(cue.segments.length, 0, 'no accepted ink segments in preview')
    assert.equal(cue.labelTarget, null, 'no accepted label target moved in preview')

    const recv1 = receiverOf(cue)
    assert.equal(recv1?.age(), 0)
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '0')

    clock = 190
    const s2 = host.scrubChange('400', '420')
    host.comparison.preview(s2.candidate, undefined, s2.changes, s2.change)
    host.field.refresh()
    const recv2 = receiverOf(host.cues.get('witness'))
    assert.equal(recv2?.age(), 90, 'uninterrupted scrub advances single clock without resetting')
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '90')

    clock = 400
    host.field.paintReceipt()
    assert.equal(recv2?.age(), 135, 'clock holds steady warm edge while scrubbing')
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '135')

    const same = host.scrubChange('400', '400')
    host.comparison.preview(same.candidate, undefined, same.changes, same.change)
    host.field.refresh()
    assert.equal(host.cues.get('witness'), null, 'unchanged value clears immediately')
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '')
    assert.equal(recv2?.age(), null, 'withdrawn receiver closure goes inert')

    host.comparison.preview(null)
    host.field.refresh()
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '')
})

test('Entry A: scrubbing 400->410 at borrowed origin suppresses line 2 lens, lights only label beacon.x, leaves decoy dark, withdraws cleanly', t => {
    let clock = 50
    const host = makeHost(PROG, { now: () => clock })
    t.after(host.cleanup)

    const w0 = recordTerms(PROG)
    const from = PROG.indexOf('400')
    const term = { from, to: from + 3, text: '400', origin: true }
    assert.equal(host.field.attend(w0, 2, from + 3, 1, term), true)
    host.comparison.select(host.field.state, host.view.state.doc, true)

    const s1 = host.scrubChange('400', '410')
    host.comparison.preview(s1.candidate, undefined, s1.changes, s1.change)
    host.field.refresh()

    const projected = projectWitnessView(host.field.state, host.comparison.read(host.field.state))
    assert.equal(projected.highlight, null, 'accepted highlight stays null')
    assert.equal(projected.lens.receipt?.role, 'arrival')
    assert.equal(projected.lens.receipt?.arrivals.length, 1)
    assert.equal(projected.lens.receipt?.line, 8)
    assert.equal(projected.lens.receipt?.text, 'beacon.x')
    assert.equal(projected.lens.receipt?.value, 410)

    const items = host.decors()
    const line2To = host.view.state.doc.line(2).to
    assert.equal(items.some(i => i.spec.widget && i.from === line2To), false, 'borrowed origin adds zero widgets on line 2 during arrival')
    const beaconFrom = PROG.indexOf('beacon.x')
    const decoyFrom = PROG.indexOf('decoy.x')
    const termMarks = items.filter(i => i.spec.class === 'cm-witness-term')
    assert.equal(termMarks.some(m => m.from === beaconFrom && m.to === beaconFrom + 'beacon.x'.length), true)
    assert.equal(termMarks.some(m => m.from === decoyFrom), false, 'same-valued decoy never lights')
    assert.equal(termMarks.some(m => m.from === from), false, 'borrowed origin does not mark origin token')

    const observed = items.filter(i => i.spec.widget?.receipt === true)
    assert.equal(observed.length, 1)
    assert.equal(observed[0].spec.widget.line, 8)
    assert.equal(observed[0].spec.widget.text, '410')
    const el = observed[0].spec.widget.toDOM(host.view)
    assert.equal(el.tagName, 'SPAN')
    assert.equal(el.className, 'cm-observed')
    assert.equal(el.dataset.receipt, 'true')
    assert.equal(el.dataset.fit, undefined)
    assert.equal(el.onclick, undefined)

    const narrowEl = observed[0].spec.widget.toDOM({
        ...host.view,
        defaultCharacterWidth: 9,
        contentDOM: { getBoundingClientRect: () => ({ left: 0, width: 120 }) },
        coordsAtPos: () => ({ right: 100 }),
    })
    assert.equal(narrowEl.dataset.receipt, 'true')
    assert.equal(narrowEl.dataset.fit, 'false', 'narrow width yields passive numeric echo without removing accessibility')
    assert.equal(narrowEl.attrs.role, 'note')
    assert.equal(narrowEl.attrs['aria-label'], 'beacon.x = 410')

    const cue = host.cues.get('witness')
    assert.ok(cue?.spark)
    assert.deepEqual(cue.spark.position, [410, 0, 0])
    assert.equal(cue.segments.length, 0)

    const back = host.scrubChange('400', '400')
    host.comparison.preview(back.candidate, undefined, back.changes, back.change)
    host.field.refresh()
    assert.equal(host.decors().some(i => i.spec.widget && i.from === line2To), false, 'borrowed origin stays quiet on line 2 when returning to baseline')
    assert.equal(host.decors().some(i => i.spec.widget?.receipt === true), false)
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '')

    host.comparison.preview(null)
    host.field.refresh()
    assert.equal(host.decors().some(i => i.spec.widget?.receipt === true), false)
    assert.equal(host.style.getPropertyValue('--witness-receipt-age'), '')
    assert.equal(host.cues.get('witness')?.spark ?? null, null)
})

test('local comparison preserved, reduced motion holds steady, and truncated runs fail closed', t => {
    const localProg = [
        'as beacon do',
        '  rt 45',
        'end',
        'as seeker do',
        '  fw beacon.heading + 10',
        'end',
    ].join('\n')
    const localHost = makeHost(localProg)
    t.after(localHost.cleanup)
    const lw0 = recordTerms(localProg)
    const lFrom = localProg.indexOf('beacon.heading + 10')
    const lTerm = { from: lFrom, to: lFrom + 'beacon.heading + 10'.length, text: 'beacon.heading + 10' }
    localHost.field.inspectWitness(lw0, 5, 1, lTerm)
    localHost.field.watch(lTerm)
    const ls = localHost.scrubChange('10', '25')
    localHost.comparison.preview(ls.candidate, undefined, ls.changes, ls.change)
    const localView = projectWitnessView(localHost.field.state, localHost.comparison.read(localHost.field.state))
    assert.equal(localView.lens.receipt, null, 'local edit inside watched expression is not a remote receipt')
    assert.equal(localView.lens.reading.old, '145', 'ordinary local old -> new comparison preserved')
    assert.equal(localView.lens.reading.number, '160')

    const reducedHost = makeHost(PROG, { reducedMotion: true, now: () => 0 })
    t.after(reducedHost.cleanup)
    const w0 = recordTerms(PROG)
    const from = PROG.indexOf('beacon.x')
    const term = { from, to: from + 'beacon.x'.length, text: 'beacon.x' }
    reducedHost.field.inspectWitness(w0, 8, 1, term)
    reducedHost.field.watch(term)
    const rs = reducedHost.scrubChange('400', '410')
    reducedHost.comparison.preview(rs.candidate, undefined, rs.changes, rs.change)
    reducedHost.field.refresh()
    assert.equal(reducedHost.style.getPropertyValue('--witness-receipt-age'), '135', 'reduced motion starts steady warm')
    assert.equal(receiverOf(reducedHost.cues.get('witness'))?.age(), 135)

    const w1 = recordTerms(PROG.replace('400', '410'))
    const scrub = { from: PROG.indexOf('400'), to: PROG.indexOf('400') + 3, insert: '410' }
    assert.equal(resolveTrialReceipt({ baseline: { ...w0, truncated: true }, trial: w1, scrub }), null)
    assert.equal(resolveTrialReceipt({ baseline: w0, trial: { ...w1, truncated: true }, scrub }), null)
})

test('Slice 2 fan-out: enclosing arguments light once per slot, x-x cancels silently, decoy stays dark, sparks deduplicate by source observation', t => {
    const fanProg = [
        'as beacon do',
        '  rt 45',
        '  fw 400',
        'end',
        'as decoy do',
        '  rt 45',
        '  fw 400',
        'end',
        'label beacon.x',
        'label beacon.x + 10',
        'label beacon.x + beacon.x',
        'label beacon.x - beacon.x',
        'label beacon.y',
        'label decoy.x',
    ].join('\n')
    const host = makeHost(fanProg, { now: () => 10 })
    t.after(host.cleanup)

    const w0 = recordTerms(fanProg)
    const from = fanProg.indexOf('400')
    const term = { from, to: from + 3, text: '400', origin: true }
    assert.equal(host.field.attend(w0, 3, from + 3, 1, term), true)
    host.comparison.select(host.field.state, host.view.state.doc, true)

    const s1 = host.scrubChange('400', '410')
    host.comparison.preview(s1.candidate, undefined, s1.changes, s1.change)
    host.field.refresh()

    const projected = projectWitnessView(host.field.state, host.comparison.read(host.field.state))
    assert.equal(projected.highlight, null)
    const receipt = projected.lens.receipt
    assert.equal(receipt?.role, 'arrival')
    assert.deepEqual(
        receipt.arrivals.map(a => [a.line, a.text]),
        [
            [9, 'beacon.x'],
            [10, 'beacon.x + 10'],
            [11, 'beacon.x + beacon.x'],
            [13, 'beacon.y'],
        ],
        'every changed enclosing argument lights once; x-x and decoy stay silent',
    )
    assert.equal(receipt.sparks.length, 1, 'different readers and facets of one proved source observation share one spark')

    const items = host.decors()
    const observed = items.filter(i => i.spec.widget?.receipt === true)
    assert.deepEqual(observed.map(o => o.spec.widget.line), [9, 10, 11, 13])
    const termMarks = items.filter(i => i.spec.class === 'cm-witness-term')
    assert.deepEqual(
        termMarks.map(m => fanProg.slice(m.from, m.to)),
        ['beacon.x', 'beacon.x + 10', 'beacon.x + beacon.x', 'beacon.y'],
        'enclosing argument is underlined, never inner beacon.x alone beside a transformed sum',
    )

    const cue = host.cues.get('witness')
    assert.equal(cue.layers.filter(l => l.measure?.kind === 'spark').length, 1, 'canvas paints one spark layer')
    assert.equal(cue.segments.length, 0)

    const cancelOnly = [
        'as beacon do',
        '  fw 400',
        'end',
        'label beacon.x - beacon.x',
    ].join('\n')
    const c0 = recordTerms(cancelOnly)
    const c1 = recordTerms(cancelOnly.replace('400', '410'))
    const cScrub = { from: cancelOnly.indexOf('400'), to: cancelOnly.indexOf('400') + 3, insert: '410' }
    assert.equal(resolveTrialReceipt({ baseline: c0, trial: c1, scrub: cScrub }), null, 'cancelled x-x emits no arrival and no spark')

    const bxFrom = cancelOnly.indexOf('beacon.x')
    const bxTerm = { from: bxFrom, to: bxFrom + 'beacon.x'.length, text: 'beacon.x' }
    const bRow = c0.sightings.find(s => s.line === 4)
    const aRow = c1.sightings.find(s => s.line === 4)
    const watchedInner = resolveTrialReceipt({
        baseline: c0, trial: c1, scrub: cScrub,
        watched: { beforeRow: bRow, afterRow: aRow, beforeTerm: bxTerm, afterTerm: bxTerm },
    })
    assert.equal(watchedInner?.role, 'watched', 'explicitly watched inner beacon.x still reports its own value')
    assert.equal(watchedInner?.value, 410)
})

test('exact origin provenance gate rejects non-origin later steps, timing shifts, repeated visits on one line, and unchanged redirection', () => {
    const laterStep = [
        'as beacon do',
        '  fw 400',
        '  fw 10',
        'end',
        'label beacon.x',
    ].join('\n')
    const l0 = recordTerms(laterStep)
    const l1 = recordTerms(laterStep.replace('400', '410'))
    const lScrub = { from: laterStep.indexOf('400'), to: laterStep.indexOf('400') + 3, insert: '410' }
    assert.equal(resolveTrialReceipt({ baseline: l0, trial: l1, scrub: lScrub }), null, 'later same-owner step without carry edge fails closed')

    const timingShift = [
        'as beacon do',
        '  speed 100',
        '  wait 0.2',
        '  wait 0.1',
        '  fw 279',
        'end',
        'as seeker do',
        '  wait 1.3',
        '  label beacon.x',
        'end',
    ].join('\n')
    const t0 = recordTerms(timingShift)
    const t1 = recordTerms(timingShift.replace('0.2', '0.5'))
    assert.notEqual(
        t0.sightings.find(s => s.line === 9)?.terms?.[0]?.value,
        t1.sightings.find(s => s.line === 9)?.terms?.[0]?.value,
        'timing shift genuinely changes beacon.x value',
    )
    const tScrub = { from: timingShift.indexOf('0.2'), to: timingShift.indexOf('0.2') + 3, insert: '0.5' }
    assert.equal(resolveTrialReceipt({ baseline: t0, trial: t1, scrub: tScrub }), null, 'timing shift fails closed even when value changes')

    const loopLine = [
        'as beacon do',
        '  fw 400',
        'end',
        'loop 2 do',
        '  label beacon.x',
        'end',
    ].join('\n')
    const r0 = recordTerms(loopLine)
    const r1 = recordTerms(loopLine.replace('400', '410'))
    const rScrub = { from: loopLine.indexOf('400'), to: loopLine.indexOf('400') + 3, insert: '410' }
    assert.equal(resolveTrialReceipt({ baseline: r0, trial: r1, scrub: rScrub }), null, 'repeated visits on one line never conflate')

    const unchanged = [
        'as beacon do',
        '  fw 400',
        'end',
        'label beacon.x',
    ].join('\n')
    const u0 = recordTerms(unchanged)
    const uScrub = { from: unchanged.indexOf('400'), to: unchanged.indexOf('400') + 3, insert: '400' }
    assert.equal(resolveTrialReceipt({ baseline: u0, trial: u0, scrub: uScrub }), null, 'unchanged value stays quiet')
})
