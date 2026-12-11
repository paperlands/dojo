import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import * as real from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { buildWorld } from '../laws/harness.mjs'

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

function makeWatchHarness(initialDoc, cursor = 0) {
    let docText = initialDoc
    let bufferId = 'buf-watch'
    const lines = docText.split('\n')
    const fields = []
    const values = new Map()
    const docChanges = []

    const lineInfo = (n) => {
        let offset = 0
        for (let i = 1; i < n; i++) offset += lines[i - 1].length + 1
        return { number: n, from: offset, to: offset + lines[n - 1].length, text: lines[n - 1] }
    }
    const lineAt = (pos) => {
        let offset = 0
        for (let i = 1; i <= lines.length; i++) {
            const end = offset + lines[i - 1].length
            if (pos <= end || i === lines.length) return { ...lineInfo(i), from: offset, to: end }
            offset = end + 1
        }
        return lineInfo(1)
    }

    const state = {
        readOnly: false,
        doc: {
            length: docText.length,
            lines: lines.length,
            line: lineInfo,
            lineAt,
            toString: () => docText,
        },
        selection: { main: { from: cursor, to: cursor, head: cursor, anchor: cursor } },
        field(f) { return values.get(f) },
    }

    const setDocText = (text) => {
        docText = text
        const nextLines = text.split('\n')
        lines.length = 0
        lines.push(...nextLines)
        state.doc = {
            length: text.length,
            lines: nextLines.length,
            line: lineInfo,
            lineAt,
            toString: () => text,
        }
    }

    let clearing = null
    const dom = {
        ownerDocument: {
            createElement(tag) { return { tag, className: '', dataset: {}, textContent: '' } },
        },
        contains(el) { return el === this },
        closest(sel) { return sel === '.cm-editor' ? this : null },
    }

    const view = {
        dom,
        contentDOM: dom,
        state,
        destroyed: false,
        dispatch(tr) {
            let changeSet = null
            if (tr?.changes) {
                const prevText = state.doc.toString()
                const specs = Array.isArray(tr.changes) ? tr.changes : [tr.changes]
                const cmSpecs = specs.map(c => ({ from: c.from ?? 0, to: c.to ?? (c.from ?? 0), insert: c.insert ?? '' }))
                changeSet = real.EditorState.create({ doc: prevText }).update({ changes: cmSpecs }).changes
                docChanges.push(tr.changes)
                let text = prevText
                for (const change of [...specs].sort((a, b) => b.from - a.from)) {
                    const from = change.from ?? 0
                    const to = change.to ?? from
                    text = text.slice(0, from) + (change.insert ?? '') + text.slice(to)
                }
                setDocText(text)
            }
            if (tr?.selection) {
                const anchor = tr.selection.anchor ?? 0
                const head = tr.selection.head ?? anchor
                state.selection = { main: { from: Math.min(anchor, head), to: Math.max(anchor, head), head, anchor } }
            }
            const effects = tr?.effects == null ? [] : (Array.isArray(tr.effects) ? tr.effects : [tr.effects])
            for (const field of fields) values.set(field, field.config.update(values.get(field), { effects }))
            if (changeSet && clearing) {
                clearing.onDoc({ text: state.doc.toString(), changes: changeSet })
            }
        },
    }

    class WidgetType { eq() { return false } toDOM() { return null } }
    const StateEffect = {
        define() {
            const tag = Symbol('effect')
            return { of(value) { return { value, is(o) { return o?._tag === tag }, _tag: tag } }, _tag: tag }
        },
    }
    const Decoration = {
        none: { kind: 'none', items: [] },
        mark(spec) { return { range(from, to) { return { kind: 'mark', from, to, ...spec } } } },
        widget(spec) { return { range(pos) { return { kind: 'widget', pos, ...spec } } } },
        set(items) { return { kind: 'set', items } },
    }
    const StateField = {
        define(config) {
            const field = { kind: 'field', config }
            fields.push(field)
            values.set(field, config.create(state))
            return field
        },
    }
    const EditorView = class FakeEditorView {
        static decorations = {
            compute: (deps, fn) => ({ kind: 'decorations', deps, fn }),
            from: (field) => ({ kind: 'decorations', field, fn: (s) => s.field(field) }),
        }
        static updateListener = { of: (fn) => ({ listener: fn }) }
    }
    const cm6 = {
        ...real,
        EditorView,
        Decoration,
        StateEffect,
        StateField,
        WidgetType,
        keymap: { of: (bindings) => ({ kind: 'keymap', bindings }) },
        autocompletion: () => ({ kind: 'autocompletion' }),
        completionStatus: () => null,
        selectedCompletion: () => null,
        moveCompletionSelection: () => () => true,
        acceptCompletion: () => true,
        closeCompletion: () => true,
        startCompletion: () => true,
        hasNextSnippetField: () => false,
        hasPrevSnippetField: () => false,
        nextSnippetField: () => false,
        prevSnippetField: () => false,
        clearSnippet: () => false,
    }

    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cues = new Map()
    const turtle = {
        get scheduler() { return scheduler },
        ambientsSnapshot: () => [],
        liveBeings: () => [],
        onAmbientChange: () => () => {},
        setGhostPickHandler: () => () => {},
        setCue(key, cue) {
            if (cue) cues.set(key, cue)
            else cues.delete(key)
        },
    }

    clearing = createClearing({
        cm6,
        turtle,
        viewOf: () => view,
        bufferIdOf: () => bufferId,
    })

    const applyEdit = (from, to, insert) => {
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } })
    }

    const selectRange = (from, to) => {
        state.selection = { main: { from, to, head: to, anchor: from } }
        clearing.onSelection(state.selection)
    }

    return { clearing, view, cues, docChanges, applyEdit, selectRange }
}

describe('occurrence watch + explicit literal lever (Cut 3C)', () => {
    test('acceptance gate: pick side 3 -> type a * b -> insert line above -> audition 4->6 (100->150, 0 writes) -> Escape restores authored -> accept changes only 4', () => {
        const src = [
            'let a = 4',
            'let b = 25',
            'loop 4 do',
            '  fw 100',
            '  rt 90',
            'end',
        ].join('\n')
        const h = makeWatchHarness(src)

        const held = h.clearing.faces.watch.holdWorldPoint([50, -100, 0], { maxDist: 10 })
        assert.equal(held.ok, true)
        assert.ok(near(held.reference.chordLength, 100))
        assert.ok(near3(held.reference.endPosition, [0, -100, 0]))
        assert.equal(src.slice(held.sourceRange.from, held.sourceRange.to), '100')
        assert.equal(h.view.state.selection.main.from, held.sourceRange.from)
        assert.equal(h.view.state.selection.main.to, held.sourceRange.to)
        assert.equal(h.docChanges.length, 0)
        assert.ok(h.cues.has('occurrence-watch'))

        const lineageId = held.lineageId

        h.selectRange(0, 0)
        assert.equal(h.clearing.faces.watch.read().lineageId, lineageId, 'caret movement must never hijack held occurrence')

        const { from: argFrom, to: argTo } = held.sourceRange
        h.applyEdit(argFrom, argTo, 'a * b')
        const afterExpr = h.clearing.faces.watch.read()
        assert.equal(afterExpr.status, 'active')
        assert.equal(afterExpr.lineageId, lineageId)
        assert.ok(near(afterExpr.current.chordLength, 100))
        assert.ok(near3(afterExpr.current.endPosition, [0, -100, 0]))
        assert.ok(near(afterExpr.comparison.endDisplacement, 0))
        assert.equal(h.view.state.doc.toString().slice(afterExpr.sourceRange.from, afterExpr.sourceRange.to), 'a * b')

        const loopPos = h.view.state.doc.toString().indexOf('loop 4 do')
        h.applyEdit(loopPos, loopPos, '# shifted\n')
        const afterShift = h.clearing.faces.watch.read()
        assert.equal(afterShift.status, 'active')
        assert.equal(afterShift.lineageId, lineageId)
        assert.ok(near(afterShift.current.chordLength, 100))
        assert.equal(h.view.state.doc.toString().slice(afterShift.sourceRange.from, afterShift.sourceRange.to), 'a * b')

        const editsBeforeAudition = h.docChanges.length
        const curDoc = h.view.state.doc.toString()
        const fourPos = curDoc.indexOf('4')
        h.selectRange(fourPos, fourPos + 1)

        const armed = h.clearing.faces.watch.armLiteralLever()
        assert.equal(armed.ok, true)
        assert.equal(armed.originalText, '4')
        assert.equal(armed.originalValue, 4)

        const aud5 = h.clearing.faces.watch.auditionLiteral(5)
        assert.equal(aud5.ok, true)
        assert.equal(aud5.readout.fromLength, 100)
        assert.equal(aud5.readout.toLength, 125)

        const aud6 = h.clearing.faces.watch.auditionLiteral(6)
        assert.equal(aud6.ok, true)
        assert.equal(aud6.readout.status, 'ready')
        assert.equal(aud6.readout.fromLength, 100)
        assert.equal(aud6.readout.toLength, 150)
        assert.equal(aud6.readout.lengthDelta, 50)
        assert.equal(aud6.readout.endDisplacement, 50)
        assert.equal(aud6.readout.label, '100 → 150')
        assert.equal(h.docChanges.length, editsBeforeAudition, 'lever audition must produce zero CM6 writes')
        assert.equal(h.view.state.doc.toString(), curDoc)

        const escaped = h.clearing.handleEscape(h.view.dom, { inEditor: true })
        assert.equal(escaped, true)
        assert.equal(h.clearing.faces.watch.read().lever, null, 'Escape must cancel lever audition')
        assert.equal(h.clearing.faces.watch.read().status, 'active', 'Escape must keep held watch at authored answer')
        assert.ok(near(h.clearing.faces.watch.read().current.chordLength, 100))
        assert.equal(h.docChanges.length, editsBeforeAudition, 'Escape must produce zero CM6 writes')

        h.selectRange(fourPos, fourPos + 1)
        assert.equal(h.clearing.faces.watch.armLiteralLever().ok, true)
        assert.equal(h.clearing.faces.watch.auditionLiteral(6).readout.toLength, 150)

        const committed = h.clearing.faces.watch.commitLever()
        assert.equal(committed, true)
        assert.equal(h.docChanges.length, editsBeforeAudition + 1, 'accept must produce exactly one CM6 edit')
        const finalDoc = h.view.state.doc.toString()
        assert.ok(finalDoc.startsWith('let a = 6\n'), 'only literal 4 must change to 6')
        assert.ok(finalDoc.includes('  fw a * b\n'), 'dependency a * b must stay completely intact')
        const afterCommit = h.clearing.faces.watch.read()
        assert.equal(afterCommit.status, 'active')
        assert.equal(afterCommit.lineageId, lineageId)
        assert.ok(near(afterCommit.current.chordLength, 150))
        assert.ok(near(afterCommit.reference.chordLength, 100), 'original reference stays preserved')
    })

    test('ambiguous pick, non-root pick, parse gap, compound edit, and bad literal selection stay honest without fabricating readings', () => {
        const overlapDoc = 'loop 2 do\n  fw 100\n  rt 180\nend'
        const hOverlap = makeWatchHarness(overlapDoc)
        const ambig = hOverlap.clearing.faces.watch.holdWorldPoint([50, 0, 0], { maxDist: 10 })
        assert.equal(ambig.ok, false)
        assert.equal(ambig.reason, 'ambiguous')
        assert.equal(hOverlap.clearing.faces.watch.read().active, false)

        const defDoc = 'def leg() do\n  fw 100\nend\nleg()'
        const hDef = makeWatchHarness(defDoc)
        const nonRoot = hDef.clearing.faces.watch.holdWorldPoint([50, 0, 0], { maxDist: 10 })
        assert.equal(nonRoot.ok, false)
        assert.equal(nonRoot.reason, 'non-root-occurrence')

        const baseDoc = 'let a4 = 4\nloop 4 do\n  fw 100\n  rt 90\nend'
        const h = makeWatchHarness(baseDoc)
        const held = h.clearing.faces.watch.holdWorldPoint([50, -100, 0], { maxDist: 10 })
        assert.equal(held.ok, true)

        const gluedFour = baseDoc.indexOf('a4') + 1
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: gluedFour, to: gluedFour + 1 }).ok, false, 'glued digit in identifier must be rejected')
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: 0, to: 3 }).ok, false, 'keyword must be rejected')

        const endIdx = baseDoc.lastIndexOf('end')
        h.applyEdit(endIdx, endIdx + 3, '')
        const duringGap = h.clearing.faces.watch.read()
        assert.equal(duringGap.status, 'pending', 'parse gap must keep reference and mark pending')
        assert.ok(near(duringGap.reference.chordLength, 100))
        assert.equal(duringGap.current, null)
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: baseDoc.indexOf('= 4') + 2, to: baseDoc.indexOf('= 4') + 3 }).ok, false)

        const curLen = h.view.state.doc.toString().length
        h.applyEdit(curLen, curLen, 'end')
        const recovered = h.clearing.faces.watch.read()
        assert.equal(recovered.status, 'active', 'closing parse gap must recover lineage')
        assert.equal(recovered.lineageId, held.lineageId)
        assert.ok(near(recovered.current.chordLength, 100))

        const d = h.view.state.doc.toString()
        h.view.dispatch({
            changes: [
                { from: 0, to: 0, insert: '# a\n' },
                { from: d.length, to: d.length, insert: '\n# b' },
            ],
        })
        const afterCompound = h.clearing.faces.watch.read()
        assert.equal(afterCompound.status, 'unsupported')
        assert.equal(afterCompound.reason, 'compound-edit')
        assert.ok(near(afterCompound.reference.chordLength, 100), 'compound edit must keep labeled reference')
        assert.equal(afterCompound.current, null, 'compound edit must not fabricate a fresh reading')
    })

    test('readOnly editor or doc drift rejects commitLever with zero CM6 mutations', () => {
        const src = 'let a = 4\nlet b = 25\nloop 4 do\n  fw a * b\n  rt 90\nend'
        const h = makeWatchHarness(src)
        assert.equal(h.clearing.faces.watch.holdWorldPoint([50, -100, 0], { maxDist: 10 }).ok, true)
        const fourPos = src.indexOf('4')
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: fourPos, to: fourPos + 1 }).ok, true)
        assert.equal(h.clearing.faces.watch.auditionLiteral(6).ok, true)

        h.view.state.readOnly = true
        assert.equal(h.clearing.faces.watch.commitLever(), false)
        assert.equal(h.docChanges.length, 0)
        h.view.state.readOnly = false

        h.view.state.doc.toString = () => src.replace('25', '30')
        assert.equal(h.clearing.faces.watch.commitLever(), false)
        assert.equal(h.docChanges.length, 0)
    })

    test('non-drawing jmp pick, comment/compound let digits, re-arm stage repaint, NaN/div-by-zero commit revocation, and lever generation token', () => {
        const jmpDoc = 'fw 20\njmp 80'
        const hJmp = makeWatchHarness(jmpDoc)
        const emptyAir = hJmp.clearing.faces.watch.holdWorldPoint([70, 0, 0], { maxDist: 10 })
        assert.equal(emptyAir.ok, false)
        assert.equal(emptyAir.reason, 'no-drawn-ink')

        const src = '# try 9\nlet a = 4\nlet b = 25\nlet c = 4 + 1\nloop 4 do\n  fw a * b\n  rt 90\nend'
        const h = makeWatchHarness(src)
        assert.equal(h.clearing.faces.watch.holdWorldPoint([50, -100, 0], { maxDist: 10 }).ok, true)

        const commentNine = src.indexOf('9')
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: commentNine, to: commentNine + 1 }).reason, 'not-let-numeric-literal')
        const compoundFour = src.indexOf('4 + 1')
        assert.equal(h.clearing.faces.watch.armLiteralLever({ from: compoundFour, to: compoundFour + 1 }).reason, 'not-let-numeric-literal')

        const aFour = src.indexOf('let a = 4') + 'let a = '.length
        const bTwentyFive = src.indexOf('let b = 25') + 'let b = '.length
        const armA = h.clearing.faces.watch.armLiteralLever({ from: aFour, to: aFour + 1 })
        assert.equal(armA.ok, true)
        assert.equal(h.clearing.faces.watch.auditionLiteral(6, { generation: armA.generation }).ok, true)
        assert.ok(h.cues.get('occurrence-watch').segments.length > 0, 'candidate preview draws walk segments')

        const armB = h.clearing.faces.watch.armLiteralLever({ from: bTwentyFive, to: bTwentyFive + 2 })
        assert.equal(armB.ok, true)
        assert.equal(h.cues.get('occurrence-watch').segments.length, 0, 're-arming another range must repaint authored cue without stale preview')
        assert.equal(h.clearing.faces.watch.auditionLiteral(30, { generation: armA.generation }).reason, 'stale-lever')
        assert.equal(h.clearing.faces.watch.commitLever({ generation: armA.generation }), false)

        assert.equal(h.clearing.faces.watch.auditionLiteral(30, { generation: armB.generation }).ok, true)
        const nanRes = h.clearing.faces.watch.auditionLiteral(Number.NaN, { generation: armB.generation })
        assert.equal(nanRes.ok, false)
        assert.equal(nanRes.reason, 'invalid-literal')
        assert.equal(h.clearing.faces.watch.commitLever({ generation: armB.generation }), false, 'invalid sample must revoke commit eligibility')

        const divDoc = 'let n = 1\nfw 100 / n'
        const hDiv = makeWatchHarness(divDoc)
        assert.equal(hDiv.clearing.faces.watch.holdWorldPoint([50, 0, 0], { maxDist: 10 }).ok, true)
        const onePos = divDoc.indexOf('1')
        const armN = hDiv.clearing.faces.watch.armLiteralLever({ from: onePos, to: onePos + 1 })
        assert.equal(armN.ok, true)
        const divZero = hDiv.clearing.faces.watch.auditionLiteral(0, { generation: armN.generation })
        assert.equal(divZero.ok, false)
        assert.equal(divZero.reason, 'no-captured-occurrence')
        assert.equal(hDiv.clearing.faces.watch.commitLever({ generation: armN.generation }), false, 'no-captured-occurrence candidate must not remain commit-eligible')
    })
})
