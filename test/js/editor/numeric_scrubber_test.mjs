import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
    createDeltaScrubSession,
    createScrubSession,
    extractCommandContext,
    findNumericOperandAt,
    findScrubTargetAt,
    formatScrubValue,
    resolveScrubSpec,
} from '../../../assets/js/editor/numeric-scrubber.js'
import { createNumberScrubExtension } from '../../../assets/js/editor/number-scrub-extension.js'
import { createClearing, resolveClearingEscapeOwner } from '../../../assets/js/hooks/shell/clearing.js'
import { createViewPlug } from '../../../assets/js/turtling/plugs/view_plug.js'
import { createPointerPlug } from '../../../assets/js/turtling/plugs/pointer_plug.js'
import { createViewSnapshot } from '../../../assets/js/turtling/view_snapshot.js'
import { Matrix4 } from '../../../assets/js/utils/three-entry.js'
import { buildWorld } from '../laws/harness.mjs'

describe('numeric-scrubber — declared command table & anchor-locked relative drag', () => {
    test('declared command specs stay stationary regardless of current magnitude', () => {
        const small = resolveScrubSpec('0.5', 'wait')
        const large = resolveScrubSpec('5', 'wait')
        assert.equal(small, large)
        assert.equal(small.step, 0.1)
        assert.equal(small.min, 0)
        assert.equal(resolveScrubSpec('90', 'rt').step, 1)
        assert.equal(resolveScrubSpec('1', 'loop').min, 1)
    })

    test('unrecognized contexts fall back to literal decimal precision', () => {
        assert.equal(resolveScrubSpec('42', null).step, 1)
        assert.equal(resolveScrubSpec('0.5', null).step, 0.1)
        assert.equal(resolveScrubSpec('0.25', null).step, 0.01)
    })

    test('extractCommandContext identifies known commands and ignores bindings', () => {
        assert.equal(extractCommandContext('  wait 0.5', 7), 'wait')
        assert.equal(extractCommandContext('fw 100', 3), 'fw')
        assert.equal(extractCommandContext('let k = 0.25', 8), null)
        assert.equal(extractCommandContext('spiral 0.5 120', 7), null)
    })

    test('wait 0.5 clamps lower bound at 0, positions thumb honestly, and steps cleanly by 0.1', () => {
        const s = createScrubSession('0.5', 'wait')
        const start = s.read()
        assert.equal(start.min, 0)
        assert.equal(start.max, 2.5)
        assert.equal(start.minLabel, '0')
        assert.equal(start.maxLabel, '2.5')
        assert.ok(Math.abs(start.fraction - 0.2) < 1e-6)

        const atZero = s.scrub(0)
        assert.equal(atZero.text, '0')
        const atMid = s.scrub(0.5)
        assert.equal(atMid.text, '1.3')
        const atTop = s.scrub(1)
        assert.equal(atTop.text, '2.5')
    })

    test('anchor-locked recenter shifts the window cleanly on drag end', () => {
        const s = createScrubSession('10', 'fw')
        assert.equal(s.read().min, -90)
        assert.equal(s.read().max, 110)
        assert.equal(s.read().fraction, 0.5)

        const moved = s.scrub(1)
        assert.equal(moved.text, '110')

        const recentered = s.recenter()
        assert.equal(recentered.anchor, 110)
        assert.equal(recentered.min, 10)
        assert.equal(recentered.max, 210)
        assert.equal(recentered.fraction, 0.5)
    })

    test('formatScrubValue avoids floating-point noise and negative zero', () => {
        assert.equal(formatScrubValue(-0, 1), '0')
        assert.equal(formatScrubValue(0.30000000000000004, 1), '0.3')
        assert.equal(formatScrubValue(1.5, 2), '1.5')
        assert.equal(formatScrubValue(2.0, 2), '2')
    })
})

describe('numeric-scrubber — DaVinci operand detection, anchor magnet & bound variables', () => {
    test('findNumericOperandAt matches any numeric operand in commands and expressions', () => {
        const fw = findNumericOperandAt('fw 50', 4)
        assert.deepEqual({ from: fw.from, to: fw.to, text: fw.text, commandName: fw.commandName }, {
            from: 3, to: 5, text: '50', commandName: 'fw',
        })

        const negCmd = findNumericOperandAt('rt -45', 4)
        assert.deepEqual({ from: negCmd.from, to: negCmd.to, text: negCmd.text, commandName: negCmd.commandName }, {
            from: 3, to: 6, text: '-45', commandName: 'rt',
        })

        const sinArg = findNumericOperandAt('fw sin(30)', 8)
        assert.deepEqual({ from: sinArg.from, to: sinArg.to, text: sinArg.text, commandName: sinArg.commandName }, {
            from: 7, to: 9, text: '30', commandName: null,
        })

        const modA = findNumericOperandAt('let r = mod(9, -3)', 12)
        const modB = findNumericOperandAt('let r = mod(9, -3)', 16)
        assert.equal(modA.text, '9')
        assert.equal(modA.commandName, null)
        assert.equal(modB.text, '-3')
        assert.equal(modB.commandName, null)

        const scale = findNumericOperandAt('fw size * 0.72', 12)
        assert.equal(scale.text, '0.72')
        assert.equal(scale.commandName, null)

        const pt = findNumericOperandAt('goto [-10, 20.5]', 7)
        const pt2 = findNumericOperandAt('goto [-10, 20.5]', 12)
        assert.equal(pt.text, '-10')
        assert.equal(pt2.text, '20.5')
    })

    test('findNumericOperandAt distinguishes binary subtraction from unary minus', () => {
        const spaced = findNumericOperandAt('let y = size - 1', 15)
        assert.equal(spaced.text, '1')

        const tight = findNumericOperandAt('let y = size-1', 13)
        assert.equal(tight.text, '1')

        const numSub = findNumericOperandAt('fw 10-5', 6)
        assert.equal(numSub.text, '5')

        const unaryMul = findNumericOperandAt('let y = x * -2', 13)
        assert.equal(unaryMul.text, '-2')

        const unaryParen = findNumericOperandAt('fw sin(-30)', 9)
        assert.equal(unaryParen.text, '-30')
    })

    test('findNumericOperandAt skips strings, comments, prose, and identifier digits', () => {
        assert.equal(findNumericOperandAt("say 'fw 50'", 9), null)
        assert.equal(findNumericOperandAt('say "sin(30)"', 10), null)
        assert.equal(findNumericOperandAt('fw 50 # move 100', 14), null)
        assert.equal(findNumericOperandAt('# 42', 3), null)
        const meadow = '###\n* Phase 1\nwalk 50 steps forward\n```\nfw 60\n```\n###'
        assert.equal(findNumericOperandAt(meadow, meadow.indexOf('1')), null)
        assert.equal(findNumericOperandAt(meadow, meadow.indexOf('50')), null)
        assert.equal(findNumericOperandAt(meadow, meadow.indexOf('60'))?.text, '60')
        assert.equal(findNumericOperandAt('let a1 = 42', 5), null)
        assert.equal(findNumericOperandAt('let a1 = 42', 10)?.text, '42')
    })

    test('createDeltaScrubSession supports unbounded drag, Shift fine, Alt coarse, bounds, and reset', () => {
        const fw = createDeltaScrubSession('50', 'fw')
        assert.equal(fw.scrubBy(40).text, '60')
        assert.equal(fw.scrubBy(40, { coarse: true }).text, '160')
        assert.equal(fw.scrubBy(0, { fine: true }).text, '160')
        assert.equal(fw.scrubBy(8, { fine: true }).text, '160.2')
        assert.equal(fw.reset(), '50')
        assert.equal(fw.read().changed, false)

        const decimalOnFw = createDeltaScrubSession('12.5', 'fw')
        assert.equal(decimalOnFw.scrubBy(5).text, '12.6')

        const wait = createDeltaScrubSession('0.5', 'wait')
        assert.equal(wait.scrubBy(-500).text, '0')
        assert.equal(wait.scrubBy(10).text, '0.1', 'clamped raw value must reverse immediately with no dead zone')

        const loop = createDeltaScrubSession('5', 'loop')
        assert.equal(loop.scrubBy(-200).text, '1')
        assert.equal(loop.scrubBy(14).text, '2')
    })

    test('createDeltaScrubSession applies magnetic detent when returning across anchor and bypasses in fine mode', () => {
        const s = createDeltaScrubSession('50', 'fw')
        const out = s.scrubBy(20)
        assert.equal(out.text, '55')
        assert.equal(out.magnetized, false)

        const caught = s.scrubBy(-24)
        assert.equal(caught.text, '50', 'crossing back over anchor latches onto home')
        assert.equal(caught.magnetized, true)

        const stillCaught = s.scrubBy(-4)
        assert.equal(stillCaught.text, '50', 'within 12px magnet hold stays snapped home')
        assert.equal(stillCaught.magnetized, true)

        const escaped = s.scrubBy(-8)
        assert.equal(escaped.magnetized, false, 'exceeding 12px unlatches smoothly')
        assert.equal(escaped.text, '49')

        const fineBack = s.scrubBy(4, { fine: true })
        assert.equal(fineBack.magnetized, false, 'Shift fine scrub bypasses anchor magnet')
    })

    test('findScrubTargetAt resolves in-scope bound variables and respects scoping/shadowing', () => {
        const doc = 'let angle = 30\nrt angle\nlet k = 3\nlet r = mod(9, k)'
        const angleUse = doc.lastIndexOf('angle')
        const hitAngle = findScrubTargetAt(doc, angleUse + 2)
        assert.deepEqual(
            {
                kind: hitAngle.kind,
                varName: hitAngle.varName,
                text: hitAngle.text,
                commandName: hitAngle.commandName,
                handle: doc.slice(hitAngle.handleFrom, hitAngle.handleTo),
                target: doc.slice(hitAngle.from, hitAngle.to),
            },
            {
                kind: 'variable',
                varName: 'angle',
                text: '30',
                commandName: 'rt',
                handle: 'angle',
                target: '30',
            },
        )

        const kUse = doc.lastIndexOf('k')
        const hitK = findScrubTargetAt(doc, kUse)
        assert.equal(hitK.kind, 'variable')
        assert.equal(hitK.text, '3')
        assert.equal(hitK.commandName, null)

        const lhsHit = findScrubTargetAt(doc, doc.indexOf('angle') + 1)
        assert.equal(lhsHit.kind, 'variable')
        assert.equal(lhsHit.text, '30')

        const closedSibling = 'def foo do\n  let s = 10\nend\nfw s'
        assert.equal(findScrubTargetAt(closedSibling, closedSibling.lastIndexOf('s')), null)

        const paramShadow = 'let s = 10\ndef box s do\n  fw s\nend'
        assert.equal(findScrubTargetAt(paramShadow, paramShadow.lastIndexOf('s')), null)

        const formulaShadow = 'let s = 10\nlet s = s + 2\nfw s'
        assert.equal(findScrubTargetAt(formulaShadow, formulaShadow.lastIndexOf('s')), null)
        assert.equal(findScrubTargetAt(formulaShadow, formulaShadow.indexOf('s + 2'))?.text, '10')

        const dotted = 'let x = 20\nfw mouse.x'
        assert.equal(findScrubTargetAt(dotted, dotted.lastIndexOf('x')), null)
    })
})

function makeScrubEditorHarness(initialDoc, {
    onTap = null,
    tokenBox = { left: 30, right: 60, top: 10, bottom: 26 },
    posAtCoords = null,
} = {}) {
    let docText = initialDoc
    let clock = 1000
    const dispatches = []
    const winListeners = new Map()
    const rootClasses = new Set()
    let capturedPointer = null
    let releasedPointer = null
    let focused = false
    let handlers = null
    let fieldValue = null
    let fieldConfig = null

    const frames = new Map()
    let frameId = 0, cue = null
    const win = {
        innerWidth: 200,
        document: {
            createElement: () => ({ style: {}, setAttribute() {}, remove() { cue = null } }),
            body: { appendChild(el) { cue = el } },
        },
        get cue() { return cue },
        requestAnimationFrame(fn) {
            frames.set(++frameId, fn)
            return frameId
        },
        cancelAnimationFrame(id) { frames.delete(id) },
        get pending() { return frames.size },
        tick(ms) {
            for (let i = 0; i < ms; i += 16) {
                clock += 16
                for (const [id, fn] of [...frames]) {
                    frames.delete(id)
                    fn(clock)
                }
            }
        },
        addEventListener(type, fn, capture = false) {
            const key = `${type}:${Boolean(capture)}`
            if (!winListeners.has(key)) winListeners.set(key, new Set())
            winListeners.get(key).add(fn)
        },
        removeEventListener(type, fn, capture = false) {
            winListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn)
        },
        emit(type, event, capture = false) {
            for (const fn of [...(winListeners.get(`${type}:${Boolean(capture)}`) ?? [])]) fn(event)
        },
        listenerCount() {
            let n = 0
            for (const set of winListeners.values()) n += set.size
            return n
        },
    }

    const dom = {
        ownerDocument: {
            defaultView: win,
            documentElement: {
                classList: {
                    add(c) { rootClasses.add(c) },
                    remove(c) { rootClasses.delete(c) },
                    has(c) { return rootClasses.has(c) },
                },
            },
        },
        attributes: new Set(),
        toggleAttribute(name, on) {
            if (on) this.attributes.add(name)
            else this.attributes.delete(name)
        },
        setPointerCapture(id) { capturedPointer = id },
        releasePointerCapture(id) { releasedPointer = id },
    }

    const StateEffect = {
        define() {
            const tag = Symbol('effect')
            return { of(value) { return { value, is(o) { return o?._tag === tag }, _tag: tag } }, _tag: tag }
        },
    }
    class WidgetType {}
    const Decoration = {
        none: { kind: 'none', items: [] },
        mark(spec) { return { range(from, to) { return { kind: 'mark', from, to, ...spec } } } },
        replace(spec) { return { range(from, to) { return { kind: 'replace', from, to, ...spec } } } },
        widget(spec) { return { range(pos) { return { kind: 'widget', from: pos, to: pos, ...spec } } } },
        set(items) {
            for (let i = 1; i < items.length; i++) {
                assert.ok(items[i - 1].from <= items[i].from, 'Decoration.set ranges must be sorted ascending')
            }
            return { kind: 'set', items }
        },
    }
    const StateField = {
        define(config) {
            fieldConfig = config
            fieldValue = config.create()
            return { kind: 'field', config }
        },
    }
    const Transaction = {
        addToHistory: {
            of(value) { return { annotation: 'addToHistory', value } },
        },
    }
    const EditorView = {
        decorations: { from: (field) => ({ kind: 'decorations', field }) },
        domEventHandlers: (h) => {
            handlers = h
            return { kind: 'domEventHandlers', h }
        },
    }

    const view = {
        dom,
        destroyed: false,
        state: {
            readOnly: false,
            get doc() {
                return {
                    length: docText.length,
                    toString: () => docText,
                }
            },
            selection: { main: { from: 0, to: 0, head: 0, anchor: 0 } },
        },
        focus() { focused = true },
        posAtCoords(coords) {
            if (typeof posAtCoords === 'function') return posAtCoords(coords, docText)
            if (coords.x < tokenBox.left) return 0
            if (coords.x > tokenBox.right) return docText.length
            return Math.min(docText.length, Math.max(0, Math.round((coords.x - tokenBox.left) / 10) + docText.indexOf('5')))
        },
        coordsAtPos() {
            return tokenBox
        },
        dispatch(tr) {
            dispatches.push(tr)
            let docChanged = false
            if (tr?.changes) {
                const { from, to, insert } = tr.changes
                docText = docText.slice(0, from) + insert + docText.slice(to)
                docChanged = true
            }
            if (tr?.selection) {
                const anchor = tr.selection.anchor
                const head = tr.selection.head ?? anchor
                view.state.selection = { main: { from: Math.min(anchor, head), to: Math.max(anchor, head), anchor, head } }
            }
            const effects = tr?.effects == null ? [] : (Array.isArray(tr.effects) ? tr.effects : [tr.effects])
            if (fieldConfig) fieldValue = fieldConfig.update(fieldValue, { effects, docChanged })
        },
    }

    const starts = []
    const changes = []
    const ends = []
    const scrubber = createNumberScrubExtension(
        { EditorView, StateEffect, StateField, Decoration, WidgetType, Transaction },
        {
            onTap,
            onScrubStart: (payload) => starts.push(payload),
            onScrubChange: (payload) => changes.push(payload),
            onScrubEnd: (info) => ends.push(info),
            now: () => clock,
        },
    )

    return {
        scrubber,
        view,
        win,
        handlers,
        dispatches,
        starts,
        changes,
        ends,
        rootClasses,
        advanceClock(ms) { clock += ms },
        get doc() { return docText },
        get decor() { return fieldValue },
        get capturedPointer() { return capturedPointer },
        get releasedPointer() { return releasedPointer },
        get focused() { return focused },
    }
}

describe('number-scrub-extension — DaVinci inline drag lifecycle', () => {
    test('drag previews via inline ghost widget without mutating doc, captures on view.dom, and commits once on pointerup', () => {
        const h = makeScrubEditorHarness('fw 50')
        let prevented = false

        h.handlers.pointermove({ clientX: 80, clientY: 18, buttons: 0 }, h.view)
        assert.equal(h.decor.kind, 'none', 'hovering blank margin outside token box must not activate scrub hover')

        h.handlers.pointermove({ clientX: 40, clientY: 18, buttons: 0 }, h.view)
        assert.equal(h.decor.items[0].class, 'cm-number-scrub-hover')

        const handled = h.handlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 7,
            target: { setPointerCapture() { throw new Error('must capture on stable view.dom') } },
            preventDefault() { prevented = true },
        }, h.view)
        assert.equal(handled, true)
        assert.equal(prevented, true)
        assert.equal(h.scrubber.isScrubbing(), false, 'sub-threshold press is not scrubbing yet')
        assert.equal(h.view.dom.attributes.has('data-number-scrubbing'), false)
        assert.equal(h.focused, false)

        h.win.emit('pointermove', { clientX: 60, clientY: 18, shiftKey: false, altKey: false })
        assert.equal(h.scrubber.isScrubbing(), true)
        assert.equal(h.focused, true, 'the hand takes the foreground before release')
        assert.equal(h.capturedPointer, 7)
        assert.equal(h.rootClasses.has('cm-number-scrubbing-active'), true)
        assert.equal(h.view.dom.attributes.has('data-number-scrubbing'), true)
        assert.equal(h.starts.length, 1)
        assert.equal(h.starts[0].initialDoc, 'fw 50')
        assert.equal(h.doc, 'fw 50', 'document must stay untouched while dragging')
        assert.equal(h.decor.items[0].kind, 'replace')
        assert.equal(h.decor.items[0].widget.text, '55')
        assert.equal(h.changes.at(-1).candidateDoc, 'fw 55')

        h.win.emit('pointermove', { clientX: 68, clientY: 90, shiftKey: true, altKey: false })
        assert.equal(h.doc, 'fw 50')
        assert.equal(h.decor.items[0].widget.text, '55.2', 'pointer moving outside editor / vertically must stay live with Shift fine precision')
        assert.equal(h.changes.at(-1).candidateDoc, 'fw 55.2')
        assert.equal(h.dispatches.filter(d => d.changes).length, 0, 'zero document dispatches during ghost scrub')

        h.win.emit('pointerup', { type: 'pointerup' })
        assert.equal(h.scrubber.isScrubbing(), false)
        assert.equal(h.doc, 'fw 55.2')
        assert.equal(h.rootClasses.has('cm-number-scrubbing-active'), false)
        assert.equal(h.view.dom.attributes.has('data-number-scrubbing'), false)
        assert.equal(h.releasedPointer, 7)
        assert.equal(h.win.listenerCount(), 0)
        assert.equal(h.ends.length, 1)
        assert.equal(h.ends[0].committed, true)
        assert.equal(h.ends[0].reverted, false)

        const commits = h.dispatches.filter(d => d.changes)
        assert.equal(commits.length, 1, 'entire scrub must commit as one atomic edit on pointerup')
        assert.equal(commits[0].userEvent, 'input.scrub')
        assert.deepEqual(commits[0].changes, { from: 3, to: 5, insert: '55.2' })
    })

    function holdAt(x, doc = 'fw 50') {
        const h = makeScrubEditorHarness(doc, { posAtCoords: () => doc.length - 1 })
        h.handlers.pointerdown({ pointerId: 7, button: 0, clientX: 40, clientY: 18, preventDefault() {} }, h.view)
        h.win.emit('pointermove', { pointerId: 7, clientX: x, clientY: 18 })
        return h
    }

    test('hold left beyond the available pixels, then brake inside the edge and commit once', () => {
        const h = holdAt(0)
        const { win, changes } = h
        assert.match(win.cue.className, /left/)
        win.tick(144)
        assert.equal(changes.at(-1).value, 40)
        win.tick(640)
        const low = changes.at(-1).value
        assert.ok(low < 25)
        assert.equal(h.doc, 'fw 50')
        win.emit('pointermove', { pointerId: 7, clientX: 8, clientY: 18 })
        win.tick(800)
        assert.equal(changes.at(-1).value, low + 2)
        assert.equal(win.pending, 0)
        assert.equal(win.cue, null)
        win.emit('pointerup', { pointerId: 7 })
        assert.equal(h.doc, `fw ${low + 2}`)
        assert.equal(h.dispatches.filter(d => d.changes).length, 1)
    })

    test('right hold responds to modifier keys without pointer motion and releases the displayed sample', () => {
        const h = holdAt(199)
        const { win, changes } = h
        assert.match(win.cue.className, /right/)
        const first = changes.at(-1).value
        win.emit('keydown', { key: 'Shift', shiftKey: true }, true)
        win.tick(800)
        const fine = changes.at(-1)
        assert.ok(fine.value > first && fine.value < first + 5)
        h.scrubber.present(fine.edit, true)
        win.emit('keyup', { key: 'Shift', shiftKey: false }, true)
        win.tick(320)
        assert.ok(changes.at(-1).value > fine.value + 10)
        win.emit('pointerup', { pointerId: 7 })
        assert.equal(h.doc, fine.candidateDoc)
        assert.equal(win.pending, 0)
        assert.equal(win.cue, null)
        assert.equal(win.listenerCount(), 0)
    })

    test('edge hold stops at a command bound and cannot survive cancellation', () => {
        const loop = holdAt(0, 'loop 5')
        loop.win.tick(800)
        assert.equal(loop.changes.at(-1).value, 1)
        assert.equal(loop.win.pending, 0)
        assert.equal(loop.win.cue, null)
        loop.win.emit('pointerup', {})
        for (const reason of ['blur', 'pointercancel', 'Escape', 'dispose']) {
            const h = holdAt(0)
            h.win.tick(480)
            assert.equal(h.view.dom.attributes.has('data-number-scrubbing'), true)
            if (reason === 'dispose') h.scrubber.dispose()
            else if (reason === 'Escape') h.win.emit('keydown', {
                key: 'Escape', preventDefault() {}, stopPropagation() {},
            }, true)
            else h.win.emit(reason, {})
            assert.equal(h.view.dom.attributes.has('data-number-scrubbing'), false, reason)
            assert.equal(h.doc, 'fw 50')
            assert.equal(h.win.pending, 0)
            assert.equal(h.win.cue, null)
            assert.equal(h.win.listenerCount(), 0)
        }
    })
    test('the observed value belongs to the displayed edit, never the source or the next gesture', () => {
        const source = 'speed 50\nfw beacon.x'
        const h = makeScrubEditorHarness(source, { posAtCoords: () => 6 })
        h.handlers.pointerdown({ pointerId: 7, button: 0, clientX: 40, clientY: 18, preventDefault() {} }, h.view)
        h.win.emit('pointermove', { pointerId: 7, clientX: 70, clientY: 18 })
        const { edit } = h.changes.at(-1)
        h.scrubber.present(edit, true, { at: source.length, value: 104 })
        const observation = h.decor.items.at(-1)
        assert.equal(observation.kind, 'widget')
        assert.equal(observation.from, source.length)
        assert.equal(observation.widget.text, '104')
        assert.equal(h.doc, source)
        h.win.emit('pointermove', { pointerId: 7, clientX: 100, clientY: 18 })
        assert.equal(h.decor.items.at(-1).widget.text, '104')
        h.scrubber.present(h.changes.at(-1).edit, true)
        assert.equal(h.decor.items.length, 1)
        h.win.emit('pointercancel', {})
        assert.equal(h.doc, source)
        assert.equal(h.decor.items.length, 0)
    })
    test('the inline number and release follow the displayed sample, not a queued movement', () => {
        const h = makeScrubEditorHarness('fw 50')
        h.handlers.pointerdown({ pointerId: 7, button: 0, clientX: 40, clientY: 18, preventDefault() {} }, h.view)
        const move = x => h.win.emit('pointermove', { pointerId: 7, clientX: x, clientY: 18 })
        move(60)
        h.scrubber.present(h.changes.at(-1).edit, true)
        move(80)
        const middle = h.changes.at(-1).edit
        move(100)
        assert.equal(h.decor.items[0].widget.text, '55')
        h.scrubber.present(middle, true)
        assert.equal(h.decor.items[0].widget.text, '60')
        assert.equal(h.doc, 'fw 50')
        h.win.emit('pointerup', { pointerId: 7 })
        assert.equal(h.doc, 'fw 60')
        h.scrubber.present(h.changes.at(-1).edit, true)
        assert.equal(h.doc, 'fw 60')
    })

    test('dragging a bound variable previews inline on let binding + handle readout, magnetizes home, and commits once', () => {
        const doc = 'let angle = 90\nrt angle'
        const h = makeScrubEditorHarness(doc, {
            posAtCoords: (_coords, curDoc) => curDoc.lastIndexOf('angle') + 2,
        })

        h.handlers.pointermove({ clientX: 40, clientY: 18, buttons: 0 }, h.view)
        assert.equal(h.decor.items.length, 2)
        assert.equal(h.decor.items[0].class, 'cm-number-scrub-link')
        assert.equal(doc.slice(h.decor.items[0].from, h.decor.items[0].to), '90')
        assert.equal(h.decor.items[1].class, 'cm-number-scrub-hover')
        assert.equal(doc.slice(h.decor.items[1].from, h.decor.items[1].to), 'angle')

        h.handlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 9,
            target: h.view.dom,
            preventDefault() {},
        }, h.view)

        h.win.emit('pointermove', { clientX: 80, clientY: 18, shiftKey: false, altKey: false })
        assert.equal(h.doc, doc, 'bound variable scrub keeps doc untouched mid-drag')
        assert.equal(h.changes.at(-1).candidateDoc, 'let angle = 100\nrt angle')
        assert.equal(h.decor.items.length, 3)
        assert.equal(h.decor.items[0].kind, 'replace')
        assert.equal(h.decor.items[0].widget.text, '100')
        assert.equal(doc.slice(h.decor.items[1].from, h.decor.items[1].to), 'angle')
        assert.equal(h.decor.items[2].kind, 'widget')
        assert.equal(h.decor.items[2].widget.text, '100')

        h.win.emit('pointermove', { clientX: 36, clientY: 18, shiftKey: false, altKey: false })
        assert.equal(h.changes.at(-1).candidateDoc, doc)
        assert.equal(h.changes.at(-1).changed, false)
        assert.equal(h.decor.items[0].widget.magnetized, true, 'returning home activates magnetic cue on ghost widget')

        h.win.emit('pointermove', { clientX: 96, clientY: 18, shiftKey: false, altKey: false })
        h.win.emit('pointerup', { type: 'pointerup' })
        assert.equal(h.doc, 'let angle = 101\nrt angle')
        const last = h.changes.at(-1)
        assert.equal(last.edit.fromSnapshot, h.changes[0].edit.fromSnapshot)
        assert.equal(last.edit.expectedText, '90')
        assert.equal(last.edit.toSnapshot.source, h.doc)
        assert.equal(h.dispatches.find(d => d.changes).changes, last.edit.change)
        assert.equal(h.view.state.selection.main.anchor, h.doc.length, 'caret stays on dragged variable handle instead of jumping to let line')
        assert.equal(h.dispatches.filter(d => d.changes).length, 1)
    })

    test('a second pointer cannot replace, move, cancel or commit the held edit', () => {
        const h = makeScrubEditorHarness('fw 50')
        const press = pointerId => h.handlers.pointerdown({
            pointerId, button: 0, clientX: 40, clientY: 18, preventDefault() {},
        }, h.view)
        press(5)
        h.win.emit('pointermove', { pointerId: 5, clientX: 80 })
        assert.equal(press(98), false)
        for (const type of ['pointermove', 'pointercancel', 'pointerup']) {
            h.win.emit(type, { pointerId: 98, clientX: 100 })
        }
        assert.equal(h.doc, 'fw 50')
        assert.equal(h.changes.length, 1)
        h.win.emit('pointerup', { pointerId: 5 })
        assert.equal(h.doc, 'fw 60')
    })
    test('only a mouse tap asks at the scrub handle, never a drag or a cancelled press', () => {
        for (const kind of ['tap', 'drag', 'cancel', 'touch']) {
            const taps = []
            const h = makeScrubEditorHarness('fw 50', { onTap: (_, head) => taps.push(head) })
            const event = { button:0, pointerId:1, pointerType:kind === 'touch' ? 'touch' : 'mouse',
                clientX:40, clientY:18, preventDefault() {} }
            h.handlers.pointerdown(event, h.view)
            assert.equal(h.scrubber.pressed(), true)
            if (kind === 'drag') h.win.emit('pointermove', { ...event, clientX:70 })
            h.win.emit(kind === 'cancel' ? 'pointercancel' : 'pointerup', event)
            assert.equal(h.scrubber.pressed(), false)
            assert.deepEqual(taps, kind === 'tap' ? [4] : [], kind)
        }
    })
    test('single click places caret and double tap selects token for typing', () => {
        const h = makeScrubEditorHarness('fw 50')

        h.handlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 1,
            target: h.view.dom,
            preventDefault() {},
        }, h.view)
        h.win.emit('pointerup', { type: 'pointerup' })
        assert.equal(h.scrubber.isScrubbing(), false)
        assert.equal(h.starts.length, 0)
        assert.equal(h.focused, true)
        assert.equal(h.view.state.selection.main.anchor, 4)

        h.advanceClock(120)
        h.handlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 2,
            target: h.view.dom,
            preventDefault() {},
        }, h.view)
        assert.equal(h.view.state.selection.main.from, 3)
        assert.equal(h.view.state.selection.main.to, 5)
        assert.equal(h.win.listenerCount(), 0)
    })

    test('Escape during drag drops ghost with zero doc mutations and escape owner prioritizes active scrub', () => {
        assert.equal(
            resolveClearingEscapeOwner({ scrubActive: true, instrumentActive: true, completionActive: true }),
            'scrub',
        )
        const h = makeScrubEditorHarness('fw 50')
        h.handlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 3,
            target: h.view.dom,
            preventDefault() {},
        }, h.view)
        h.win.emit('pointermove', { clientX: 80, clientY: 18, shiftKey: false, altKey: false })
        assert.equal(h.doc, 'fw 50')
        assert.equal(h.changes.at(-1).candidateDoc, 'fw 60')

        let stopped = false
        h.win.emit('keydown', {
            key: 'Escape',
            preventDefault() {},
            stopPropagation() { stopped = true },
        }, true)
        assert.equal(stopped, true)
        assert.equal(h.scrubber.isScrubbing(), false)
        assert.equal(h.doc, 'fw 50')
        assert.equal(h.win.listenerCount(), 0)
        assert.equal(h.dispatches.filter(d => d.changes).length, 0)
        assert.equal(h.ends.length, 1)
        assert.equal(h.ends[0].committed, false)
        assert.equal(h.ends[0].reverted, true)
    })

    test('clearing coalesces scrub previews to one animation frame, publishes wet ink, clears on magnet home and release', () => {
        const cueEvents = []
        const activeCues = new Map()
        const world = buildWorld()
        const host = {
            mountAmbient: world.ambients.mount,
            arena: { add() {}, on() {} },
            onViewFrame() {},
            viewSnapshot: () => createViewSnapshot({
                status: 'ready', width: 800, height: 600,
                worldToView: new Matrix4(), projection: new Matrix4(),
            }),
        }
        createViewPlug()(host)
        createPointerPlug()(host)
        const turtle = {
            setCue(key, cue) {
                cueEvents.push({ key, cue })
                if (cue == null) activeCues.delete(key)
                else activeCues.set(key, cue)
            },
            ambientsSnapshot: world.ambients.snapshot,
            moonState: { grabbing: false, comparing: false },
        }

        const frames = new Map()
        let nextFrameId = 1
        const requestFrame = (fn) => {
            const id = nextFrameId++
            frames.set(id, fn)
            return id
        }
        const cancelFrame = (id) => frames.delete(id)
        const flushFrames = () => {
            for (const [id, fn] of [...frames.entries()]) {
                frames.delete(id)
                fn()
            }
        }

        let docText = 'fw 50\nrt 90\nfw 50'
        let cursor = 4
        let docChanges = 0
        const winListeners = new Map()
        const win = {
            addEventListener(type, fn, capture = false) {
                const key = `${type}:${Boolean(capture)}`
                if (!winListeners.has(key)) winListeners.set(key, new Set())
                winListeners.get(key).add(fn)
            },
            removeEventListener(type, fn, capture = false) {
                winListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn)
            },
            emit(type, event, capture = false) {
                for (const fn of [...(winListeners.get(`${type}:${Boolean(capture)}`) ?? [])]) fn(event)
            },
        }

        let scrubHandlers = null
        class WidgetType {}
        const StateEffect = {
            define() {
                const tag = Symbol('effect')
                return { of(value) { return { value, is(o) { return o?._tag === tag }, _tag: tag } }, _tag: tag }
            },
        }
        const Decoration = {
            none: { kind: 'none', items: [] },
            mark(spec) { return { range(from, to) { return { kind: 'mark', from, to, ...spec } } } },
            replace(spec) { return { range(from, to) { return { kind: 'replace', from, to, ...spec } } } },
            widget(spec) { return { range(pos) { return { kind: 'widget', from: pos, to: pos, ...spec } } } },
            set(items) { return { kind: 'set', items } },
        }
        const StateField = { define(config) { return { kind: 'field', config } } }
        const EditorView = {
            decorations: { from: (field) => ({ kind: 'decorations', field }) },
            domEventHandlers: (h) => {
                if (h.pointermove && h.pointerdown && !scrubHandlers) scrubHandlers = h
                return { kind: 'domEventHandlers', h }
            },
        }

        const view = {
            dom: {
                ownerDocument: { defaultView: win, documentElement: { classList: { add() {}, remove() {} } } },
                setPointerCapture() {},
                releasePointerCapture() {},
            },
            destroyed: false,
            state: {
                readOnly: false,
                field() { return null },
                get doc() { return { length: docText.length, toString: () => docText } },
                selection: { main: { from: 0, to: 0, head: 0, anchor: 0 } },
            },
            focus() {},
            posAtCoords() { return cursor },
            coordsAtPos() { return { left: 30, right: 60, top: 10, bottom: 26 } },
            dispatch(tr) {
                if (tr?.changes) {
                    const { from, to, insert } = tr.changes
                    docText = docText.slice(0, from) + insert + docText.slice(to)
                    docChanges += 1
                    clearing.onDoc({ text: docText, local: true })
                }
            },
        }

        let clock = 0
        const landings = []
        const clearing = createClearing({
            onCommitPreview: (id, shown) => landings.push({ id, ...shown }),
            nowMs: () => clock += 10,
            bufferIdOf: () => 'slot-a',
            cm6: { EditorView, StateEffect, StateField, Decoration, WidgetType },
            turtle,
            viewOf: () => view,
            requestFrame,
            cancelFrame,
        })

        const start = () => scrubHandlers.pointerdown({
            button: 0,
            clientX: 40,
            clientY: 18,
            pointerId: 5,
            target: view.dom,
            preventDefault() {},
        }, view)
        start()
        win.emit('pointermove', { clientX: 60, clientY: 18, shiftKey: false, altKey: false })
        win.emit('pointermove', { clientX: 80, clientY: 18, shiftKey: false, altKey: false })

        assert.equal(clearing.faces.scrub.isActive(), true)
        assert.equal(docChanges, 0, 'doc must not mutate while dragging')
        assert.equal(frames.size, 1, 'multiple pointermove ticks coalesce into one scheduled frame')
        assert.equal(cueEvents.filter(e => e.key === 'number-scrub').length, 0)

        flushFrames()
        const scrubCue = activeCues.get('number-scrub')
        assert.ok(scrubCue, 'flushed frame publishes candidate cue on number-scrub channel')
        assert.equal(scrubCue.kind, 'proposal')
        assert.equal(scrubCue.tone, 'wet')
        const guide = cue => cue.layers.find(layer => layer.kind === 'measure-layer')?.measure
        assert.equal(guide(scrubCue).kind, 'distance')
        assert.equal(guide(scrubCue).to[0], 60)
        assert.ok(scrubCue.segments.length >= 2)
        const firstSeg = scrubCue.segments[0]
        const segLen = Math.hypot(
            firstSeg.to[0] - firstSeg.from[0],
            firstSeg.to[1] - firstSeg.from[1],
            firstSeg.to[2] - firstSeg.from[2],
        )
        assert.ok(Math.abs(segLen - 60) < 1e-3, 'candidate cue reflects scrubbed length 60')

        win.emit('pointermove', { clientX: 36, clientY: 18, shiftKey: false, altKey: false })
        flushFrames()
        assert.equal(activeCues.has('number-scrub'), false, 'magnetizing back home clears scrub cue cleanly')

        win.emit('pointermove', { clientX: 100, clientY: 18, shiftKey: false, altKey: false })
        flushFrames()
        const held = activeCues.get('number-scrub')
        assert.ok(held)

        win.emit('pointerup', { type: 'pointerup' })
        assert.equal(clearing.faces.scrub.isActive(), false)
        assert.equal(docChanges, 1, 'releasing commits exactly once')
        assert.ok(docText.startsWith('fw 62\n') || docText.startsWith('fw 63\n') || docText.startsWith('fw 65\n'))
        assert.equal(activeCues.has('number-scrub'), false, 'scrub end clears candidate cue')
        assert.equal(landings.length, 1)
        assert.equal(landings[0].source, docText)
        assert.equal(landings[0].id, 'slot-a')
        assert.equal(landings[0].cue, held, 'the displayed reading survives synchronous document publication')

        docText = 'loop 5 do\n  fw 100\n  rt 90\nend'
        cursor = docText.indexOf('90') + 1
        const aim = x => win.emit('pointermove', { clientX: x, clientY: 18, shiftKey: false, altKey: false })
        start()
        aim(-32)
        flushFrames()
        const pentagon = activeCues.get('number-scrub')
        assert.equal(pentagon.segments.length, 5)
        assert.deepEqual(pentagon.anchors[0].position, [100,0,0])
        assert.equal(guide(pentagon).kind, 'heading')
        assert.deepEqual(guide(pentagon).from, pentagon.anchors[0].position)
        assert.equal(clearing.faces.audition.suppressesLamp('slot-a'), true)
        assert.equal(clearing.faces.audition.suppressesLamp('slot-b'), false)
        const proposed = pentagon.layers.find(l => l.tone === 'wet' && l.kind === 'stroke-layer')
        assert.equal(proposed.segments.length, 4, 'first leg is unchanged')
        assert.ok(pentagon.removed.length > 0)
        assert.ok(pentagon.coverage.changed)
        assert.ok(pentagon.pose.turned)
        assert.equal(pentagon.turns.length, 5)
        assert.ok(Math.abs(pentagon.turns[0].angleRad + 72 * Math.PI / 180) < 1e-8)
        assert.ok(Math.hypot(...pentagon.pose.after.position) < 1e-8)
        assert.equal(docChanges, 1)
        aim(-36)
        flushFrames()
        assert.deepEqual(activeCues.get('number-scrub').pose.before, pentagon.pose.before)
        view.state.readOnly = true
        win.emit('pointerup', { type: 'pointerup' })
        assert.equal(docChanges, 1, 'write permission was revoked')
        assert.equal(landings.length, 1)
        assert.equal(activeCues.has('number-scrub'), false)
        view.state.readOnly = false

        start()
        aim(-32)
        turtle.moonState.grabbing = true
        flushFrames()
        assert.equal(activeCues.has('number-scrub'), false)
        win.emit('pointerup', { type: 'pointerup' })
        assert.equal(docChanges, 1, 'the hand took over before the queued sample')
        turtle.moonState.grabbing = false

        start()
        aim(-32)
        flushFrames()
        assert.deepEqual(activeCues.get('number-scrub').coverage, pentagon.coverage)
        win.emit('pointerup', { type: 'pointerup' })
        assert.equal(docChanges, 2)
        assert.equal(docText, 'loop 5 do\n  fw 100\n  rt 72\nend')
        assert.equal(landings.length, 2)
        assert.equal(landings[1].source, docText)
        assert.deepEqual(landings[1].cue.coverage, pentagon.coverage)
        assert.equal(activeCues.has('number-scrub'), false)
        assert.equal(clearing.faces.audition.suppressesLamp('slot-a'), false)
        for (const held of [false, true]) {
            const before = docText
            start()
            if (held) aim(84)
            for (const next of ['fw 1', before]) {
                docText = next
                clearing.onDoc({ text: next, local: false })
            }
            aim(120)
            flushFrames()
            win.emit('pointerup', { pointerId: 5 })
            assert.equal(docChanges, 2, 'restoring the bytes cannot revive an old gesture')
            assert.equal(activeCues.has('number-scrub'), false)
        }
        docText = 'def name size do\n  fw size\n  rt 30\n  name size+5\nend\nname 150'
        cursor = docText.lastIndexOf('150') + 1
        const ghost = () => activeCues.get('number-scrub')
        start()
        aim(80)
        flushFrames()
        const first = ghost()
        assert.ok(first.segments.length > 0 && first.segments.length < 360)
        assert.equal(first.partial, true)
        assert.deepEqual(first.layers.map(l => l.kind), ['stroke-layer'], 'no fan of turns during the first frame')
        assert.equal(guide(first), undefined)
        assert.equal(first.segments[0].to[0], 160)
        assert.equal(frames.size, 1)
        aim(120)
        flushFrames()
        assert.equal(ghost().segments[0].to[0], 170)
        assert.equal(ghost().segments.length, first.segments.length)
        for (let i = 0; frames.size && i < 10; i++) flushFrames()
        assert.equal(frames.size, 0)
        assert.equal(ghost().segments.length, 360)
        assert.equal(ghost().partial, true)
        assert.equal(ghost().stale, false)
        assert.equal(ghost().coverage, null)
        assert.equal(ghost().pose, null)
        assert.equal(ghost().passage, null, 'a bounded drawing cannot cross release')
        assert.equal(docChanges, 2)
        aim(80)
        flushFrames()
        const late = [...frames.values()][0]
        win.emit('pointerup', { type: 'pointerup' })
        assert.equal(docChanges, 3)
        assert.ok(docText.endsWith('name 160'))
        assert.equal(frames.size, 0)
        late()
        assert.equal(ghost(), undefined)
        clearing.dispose()
    })
})


