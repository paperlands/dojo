import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as cm6 from '../../../priv/static/vendor/cm6.js'
import { createInstrumentSession, createSlotInstrumentHost } from '../../../assets/js/editor/slot-instrument.js'
import {
    matchColorSite,
    scanColorTokens,
    extractDocumentColors,
    createInkTrayModel,
    createInkTrayInstrument,
} from '../../../assets/js/editor/ink-tray.js'
import { resolveClearingEscapeOwner } from '../../../assets/js/hooks/shell/clearing.js'
import { PAINT_BOX, parseColor } from '../../../assets/js/turtling/color_ink.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

describe('slot instrument headless session', () => {
    test('a blank slot gets its inline drop only when the audition is kept', () => {
        let panel
        const instrument = {
            ...createInkTrayInstrument(),
            createPanel(api) { panel = api; return { dom: {} } },
        }
        const host = createSlotInstrumentHost(cm6, { instruments: [instrument] })
        const view = {
            state: cm6.EditorState.create({ doc: 'color \ncolor crimson', extensions: host.extension }),
            dispatch(spec) { this.state = this.state.update(spec).state },
        }
        const marks = () => view.state.facet(cm6.EditorView.decorations).reduce((n, ranges) => n + ranges.size, 0)
        const tooltip = () => view.state.facet(cm6.showTooltip)[0]

        assert.equal(host.openAt(view, 6), true)
        tooltip().create(view)
        assert.equal(marks(), 1)
        panel.audition('cobalt')
        assert.equal(view.state.doc.line(1).text, 'color cobalt')
        assert.equal(tooltip().pos, 6)
        assert.equal(marks(), 1)
        host.refreshDecorations(view)
        assert.equal(marks(), 1)

        panel.commit('cobalt')
        assert.equal(view.state.doc.line(1).text, 'color cobalt')
        assert.equal(host.isOpen(view), false)
        assert.equal(marks(), 2)
    })
    test('audition skips history, exhale restores baseline, and commit produces one undo step', () => {
        const session = createInstrumentSession()
        session.open('ink-tray', { from: 6, to: 11, initialText: 'coral' })

        const a1 = session.audition('indigo')
        assert.equal(a1.addToHistory, false)
        assert.deepEqual(a1.changes, { from: 6, to: 11, insert: 'indigo' })

        const a2 = session.audition('emerald')
        assert.equal(a2.addToHistory, false)
        assert.deepEqual(a2.changes, { from: 6, to: 12, insert: 'emerald' })

        const ex = session.exhale()
        assert.equal(ex.addToHistory, false)
        assert.deepEqual(ex.changes, { from: 6, to: 13, insert: 'coral' })
        assert.equal(session.active, true)

        session.audition('gold')
        const done = session.commit('gold')
        assert.deepEqual(done.revert, { from: 6, to: 10, insert: 'coral' })
        assert.deepEqual(done.commit, { from: 6, to: 11, insert: 'gold', anchor: 10 })
        assert.equal(session.active, false)
    })

    test('cancel reverts auditioned text and closes session', () => {
        const session = createInstrumentSession()
        session.open('ink-tray', { from: 6, to: 6, initialText: '' })
        session.audition('violet')
        const rev = session.cancel()
        assert.equal(rev.addToHistory, false)
        assert.deepEqual(rev.changes, { from: 6, to: 12, insert: '' })
        assert.equal(session.active, false)
    })
})

describe('ink tray matching and document scanning', () => {
    test('computed prisms take the inks actually seen on successive visits', () => {
        const doc = 'loop 3 do\n  color count / 24\nend'
        const { witness } = evaluateCandidate(doc, { witness: true })
        const cm6 = { WidgetType: class {}, Decoration: { widget: spec => spec } }
        const [prism] = createInkTrayInstrument().decorations(doc, { cm6, witness })
        assert.deepEqual(prism.decoration.widget.witnessColors.map(c => c.css),
            witness.sightings.filter(s => s.line === 2).map(s => parseColor(s.color).css))
        assert.equal(prism.decoration.widget.witnessColors.length, 3)
    })
    test('auto-opens on empty color hole and prefix, yields on math expressions', () => {
        const openHole = matchColorSite('color ', 6, { explicit: false })
        assert.ok(openHole)
        assert.equal(openHole.isHole, true)
        assert.equal(openHole.from, 6)
        assert.equal(openHole.anchor, openHole.from)

        const seed = PAINT_BOX[0].name.slice(0, 2)
        const prefix = matchColorSite(`color ${seed}`, 6 + seed.length, { explicit: false })
        assert.ok(prefix)
        assert.equal(prefix.prefix, seed)
        assert.equal(prefix.from, 6)
        assert.equal(prefix.to, 6 + seed.length)

        assert.equal(matchColorSite('color count / ', 14, { explicit: false }), null)
        assert.equal(matchColorSite('color mix(', 10, { explicit: false }), null)
        assert.equal(matchColorSite('# color ', 8, { explicit: false }), null)
    })

    test('explicit open matches existing color commands, constructors, mix, and quoted hex anywhere', () => {
        const literal = matchColorSite('color coral', 8, { explicit: true })
        assert.ok(literal)
        assert.equal(literal.initialText, 'coral')

        const fnCall = matchColorSite('let c = rgb(255, 80, 40)', 12, { explicit: true })
        assert.ok(fnCall)
        assert.equal(fnCall.initialText, 'rgb(255, 80, 40)')
        assert.equal(fnCall.modeHint, 'mix')

        const mixCall = matchColorSite('let s = mix(coral, indigo, 0.35)', 14, { explicit: true })
        assert.ok(mixCall)
        assert.equal(mixCall.mix.aLabel, 'coral')
        assert.equal(mixCall.mix.bLabel, 'indigo')
        assert.equal(mixCall.mix.t, 0.35)

        const hexCall = matchColorSite("let h = '#ff5500'", 10, { explicit: true })
        assert.ok(hexCall)
        assert.equal(hexCall.initialText, "'#ff5500'")
    })

    test('scanColorTokens separates static literals from computed expressions and extracts unique doc colors', () => {
        const doc = [
            'color coral',
            'fw 20',
            'let s = mix(coral, indigo, 0.35)',
            'color count / 24',
            'color coral',
            'color rgb(16, 185, 129)',
        ].join('\n')

        const tokens = scanColorTokens(doc)
        assert.equal(tokens.filter((t) => t.kind === 'literal').length, 4)
        assert.equal(tokens.filter((t) => t.kind === 'computed').length, 1)
        assert.equal(tokens.find((t) => t.kind === 'computed').text, 'count / 24')

        const docColors = extractDocumentColors(doc, 6)
        assert.equal(docColors.length, 3)
        assert.equal(docColors[0].label, 'coral')
    })
})

describe('ink tray model', () => {
    test('releasing a well returns to the ink and notation already at the hand', () => {
        const model = createInkTrayModel(matchColorSite('color cobalt', 9, { explicit: true }))
        const wash = model.setAlpha(0.51)
        const before = { rgba: model.rgba, oklch: model.oklch, selected: model.selectedInk(), voice: model.voice }
        const release = model.captureInk()
        assert.equal(model.selectInk({ name: 'coral' }), 'coral')

        release()

        assert.equal(model.currentCode(), wash)
        assert.deepEqual({ rgba: model.rgba, oklch: model.oklch, selected: model.selectedInk(), voice: model.voice }, before)
    })
    test('water and companion bands show exactly the wash selected', () => {
        const model = createInkTrayModel(matchColorSite('color ink', 9, { explicit: true }))
        model.setAlpha(0.51)
        const live = model.wadaBand().find(band => band.isLive)
        assert.equal(parseColor(live.css).a, 0.5)
        const complement = model.wadaBand().find(band => band.offset === 180)
        model.setHue(complement.angle)
        assert.equal(model.rgba.css, complement.css)
    })

    test('an indented wash replaces its argument, not the margin or next line', () => {
        const doc = 'loop 4 do\n  color cobalt\nend'
        const token = scanColorTokens(doc)[0]
        const site = matchColorSite(doc, doc.indexOf('cobalt'), { explicit: true })
        for (const { from, to } of [token, site]) assert.equal(doc.slice(from, to), 'cobalt')
    })
    test('2D grid navigation, two-pot stirring, OKLCH mix, harmony angles, and linked voices', () => {
        const model = createInkTrayModel(matchColorSite('color ', 6))
        const first = model.selectedInk()
        const right = model.moveGrid(1, 0)
        assert.notEqual(right.name, first.name)
        const down = model.moveGrid(0, 1)
        assert.notEqual(down.name, right.name)

        const mixed = model.startStir({ name: 'coral', hex: '#f97066' }, { name: 'indigo', hex: '#6366f1' }, 0.35)
        assert.equal(mixed, 'mix(coral, indigo, 0.35)')

        const snappedMid = model.setStirT(0.51)
        assert.equal(snappedMid, 'mix(coral, indigo, 0.5)')

        model.setMode('mix')
        const oklchCode = model.setHue(180)
        assert.match(oklchCode, /^oklch\(/)

        model.setHarmony('triad')
        assert.deepEqual(model.harmonyAngles(), [300, 60])

        const liveRgb = { r: model.rgba.r, g: model.rgba.g, b: model.rgba.b }
        const asRgb = model.setVoice('rgb')
        const asVec = model.setVoice('vec')
        assert.deepEqual(
            [parseColor(asRgb).r, parseColor(asRgb).g, parseColor(asRgb).b],
            [liveRgb.r, liveRgb.g, liveRgb.b],
        )
        assert.equal(asVec, `[${liveRgb.r}, ${liveRgb.g}, ${liveRgb.b}]`)

        const halfAlpha = model.setAlpha(0.51)
        assert.equal(halfAlpha, `[${liveRgb.r}, ${liveRgb.g}, ${liveRgb.b}, 0.5]`)
    })
})

describe('clearing escape priority with instrument', () => {
    test('instrument sits strictly below hand-grab and above completion/snippet/proposal/witness', () => {
        assert.equal(
            resolveClearingEscapeOwner({ isHandGrabbing: true, instrumentActive: true, completionActive: true }),
            'hand-grab',
        )
        assert.equal(
            resolveClearingEscapeOwner({ instrumentActive: true, completionActive: true, proposalPhase: 'proposed' }),
            'instrument',
        )
        assert.equal(
            resolveClearingEscapeOwner({ instrumentActive: false, completionActive: true, proposalPhase: 'proposed' }),
            'completion',
        )
    })
})
