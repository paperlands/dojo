import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import * as real from '../../../priv/static/vendor/cm6.js'
import { createClearing, resolveClearingEscapeOwner } from '../../../assets/js/hooks/shell/clearing.js'
import { divide } from '../../../assets/js/turtling/mafs/number.js'
import { buildWorld } from '../laws/harness.mjs'

const makeHarness = (docText = 'fw', cursor = docText.length, scheduleWorld) => {
    const listeners = []
    const keymaps = []
    const fields = []
    const values = new Map()
    const lines = docText.split('\n')
    const harness = {
        status: null,
        selected: null,
        options: [],
        source: null,
        closed: false,
        accepted: null,
        snippet: null,
        dispatches: [],
    }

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

    const contentDOM = {
        tagName: 'DIV',
        isContentEditable: true,
        closest(sel) { return sel === '.cm-editor' ? dom : null },
    }
    const dom = {
        ownerDocument: {
            createElement(tag) { return { tag, className: '', dataset: {}, textContent: '' } },
        },
        contains(el) { return el === this || el === contentDOM },
        closest(sel) { return sel === '.cm-editor' ? this : null },
    }

    const setDocText = (text) => {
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

    const view = {
        dom,
        contentDOM,
        state,
        destroyed: false,
        dispatch(tr) {
            harness.dispatches.push(tr)
            if (tr?.changes) {
                const specs = Array.isArray(tr.changes) ? tr.changes : [tr.changes]
                let text = state.doc.toString()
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
        },
        decorations() {
            const items = []
            for (const field of fields) {
                const provide = field.config.provide?.(field)
                const result = provide?.fn?.(state)
                if (result?.items) items.push(...result.items)
            }
            return { items }
        },
        notify() {
            for (const fn of listeners) {
                fn({ state, docChanged: false, selectionSet: false, view })
            }
        },
    }

    class WidgetType {
        eq() { return false }
        toDOM() { return null }
    }
    const StateEffect = {
        define() {
            const tag = Symbol('effect')
            return {
                of(value) { return { value, is(other) { return other?._tag === tag }, _tag: tag } },
                _tag: tag,
            }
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
            from: (field) => ({ kind: 'decorations', field, fn: (state) => state.field(field) }),
        }
        static updateListener = {
            of(fn) {
                listeners.push(fn)
                return { listener: fn }
            },
        }
    }
    const keymap = {
        of(bindings) {
            keymaps.push(bindings)
            return { kind: 'keymap', bindings }
        },
    }

    const cm6 = {
        ...real,
        EditorView,
        Decoration,
        StateEffect,
        StateField,
        WidgetType,
        keymap,
        snippetCompletion: real.snippetCompletion,
        autocompletion(config) {
            harness.source = config.override[0]
            return { kind: 'autocompletion', config }
        },
        completionStatus() { return harness.status },
        selectedCompletion() { return harness.selected },
        moveCompletionSelection() { return () => true },
        acceptCompletion() {
            harness.accepted = harness.selected?.label ?? null
            if (harness.accepted === 'arc' || harness.accepted === 'loop') {
                harness.snippet = { field: 1, next: true, prev: false }
            }
            harness.status = null
            harness.selected = null
            view.notify()
            return true
        },
        closeCompletion() {
            harness.closed = true
            harness.status = null
            harness.selected = null
            view.notify()
            return true
        },
        startCompletion() {
            harness.status = 'active'
            harness.selected = harness.options[0] ?? null
            view.notify()
            return true
        },
        hasNextSnippetField() { return harness.snippet?.next === true },
        hasPrevSnippetField() { return harness.snippet?.prev === true },
        nextSnippetField() { harness.snippet = { field: 2, next: false, prev: true }; return true },
        prevSnippetField() { harness.snippet = { field: 1, next: true, prev: false }; return true },
        clearSnippet() { harness.snippet = null; return true },
    }

    let scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    let pointerState = false
    let beings = []
    const pointerListeners = new Set()
    const identityPose = () => ({ position: [0, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } })
    const cues = new Map()
    const pointerSnapshot = () => ({
        name: 'pointer',
        detail: 'ambient pointer',
        spatial: true,
        present: Boolean(pointerState),
        position: pointerState?.position ?? null,
        rotation: pointerState?.rotation ?? null,
        delegate: pointerState?.engaged?.name ?? (typeof pointerState?.engaged === 'string' ? pointerState.engaged : null),
        extra: pointerState?.extra ?? null,
        facetMeta: [],
    })
    const turtle = {
        get scheduler() { return scheduler },
        setGhostPickHandler() { return () => {} },
        ambientsSnapshot: () => [pointerSnapshot()],
        spatialAmbient: () => (pointerState ? pointerSnapshot() : null),
        onAmbientChange(fn) {
            pointerListeners.add(fn)
            return () => pointerListeners.delete(fn)
        },
        activeAnchorPose: () => identityPose(),
        liveBeings: () => beings,
        setCue(key, cue) {
            if (cue) cues.set(key, cue)
            else cues.delete(key)
        },
    }
    let bufferId = 'buffer-a'
    const clearing = createClearing({
        cm6,
        turtle,
        viewOf: () => view,
        bufferIdOf: () => bufferId,
        scheduleWorld,
    })

    harness.cm6 = cm6
    harness.view = view
    harness.clearing = clearing
    harness.turtle = turtle
    harness.scheduler = scheduler
    harness.ghosts = () => [...cues.values()]
    harness.runSource = (text, pos = text.length, explicit = false) => {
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
        state.selection = { main: { from: pos, to: pos, head: pos, anchor: pos } }
        const result = harness.source({ state, pos, explicit })
        harness.options = result?.options ?? []
        return result
    }
    harness.select = (label) => {
        const option = harness.options.find(entry => entry.label === label)
        if (!option) throw new Error(`missing option ${label}`)
        harness.status = 'active'
        harness.selected = option
        view.notify()
        return option
    }
    harness.clearSelection = () => {
        harness.status = null
        harness.selected = null
        view.notify()
    }
    harness.widgetText = () => {
        const item = view.decorations().items.find(entry => entry.kind === 'widget')
        return item?.widget?.toDOM?.(view)?.textContent ?? null
    }
    harness.widgetNode = () => {
        const item = view.decorations().items.find(entry => entry.kind === 'widget')
        return item?.widget?.toDOM?.(view) ?? null
    }
    harness.setBuffer = (next) => { bufferId = next }
    harness.setPointer = (next) => {
        pointerState = next
        for (const fn of [...pointerListeners]) fn(next)
    }
    harness.setBeings = (next) => { beings = next }
    harness.ambientWatchers = () => pointerListeners.size
    harness.onDoc = () => clearing.onDoc()
    harness.moveCaret = (head) => {
        state.selection = { main: { from: head, to: head, head, anchor: head } }
        clearing.onSelection(state.selection)
    }
    harness.pressKey = (key) => {
        for (const bindings of keymaps) {
            const binding = bindings.find(entry => entry.key === key)
            if (binding && binding.run(view) === true) return true
        }
        return false
    }
    return harness
}

describe('clearing completion arbitration', () => {
    test('escape owner order is hand-grab > completion > snippet > proposal > witness', () => {
        assert.equal(resolveClearingEscapeOwner({
            isHandGrabbing: true,
            completionActive: true,
            snippetActive: true,
            proposalPhase: 'proposed',
            witnessPhase: 'active',
        }), 'hand-grab')
        assert.equal(resolveClearingEscapeOwner({
            completionActive: true,
            snippetActive: true,
            proposalPhase: 'proposed',
            witnessPhase: 'active',
        }), 'completion')
        assert.equal(resolveClearingEscapeOwner({
            snippetActive: true,
            leverActive: true,
            proposalPhase: 'proposed',
            witnessPhase: 'active',
        }), 'snippet')
        assert.equal(resolveClearingEscapeOwner({
            leverActive: true,
            proposalPhase: 'proposed',
            witnessPhase: 'active',
        }), 'lever')
        assert.equal(resolveClearingEscapeOwner({
            proposalPhase: 'proposed',
            witnessPhase: 'active',
        }), 'proposal')
        assert.equal(resolveClearingEscapeOwner({ witnessPhase: 'active', auditionArmed: true }), 'witness')
        assert.equal(resolveClearingEscapeOwner({ auditionArmed: true }), 'audition')
    })

    test('editing publishes text first; only the current trial may add a canvas reading', () => {
        const jobs = []
        const enqueue = run => {
            const job = { run, cancelled: false }
            jobs.push(job)
            return () => { job.cancelled = true }
        }
        const h = makeHarness('rt', 2, enqueue)
        h.onDoc()
        assert.equal(h.widgetText(), ' 30')
        assert.equal(h.clearing.faces.proposal.read().proposal.candidateDoc, null)
        assert.equal(h.pressKey('Tab'), true)
        assert.equal(h.view.state.doc.toString(), 'rt 30')
        assert.equal(jobs[0].cancelled, true)
        jobs[0].run()
        assert.equal(h.clearing.faces.proposal.read().phase, 'idle')

        h.runSource('f')
        h.select('fw')
        const before = jobs.at(-1)
        assert.ok(h.widgetText().includes('w 50'))
        assert.equal(h.clearing.faces.proposal.handleTab(), false)
        h.runSource('r')
        h.select('rt')
        assert.equal(before.cancelled, true)
        before.run()
        const read = () => h.clearing.faces.proposal.read().proposal
        assert.equal(read().meta.completionLabel, 'rt')
        assert.equal(read().candidateDoc, null)
        jobs.at(-1).run()
        assert.equal(read().candidateDoc, 'rt 30')
        h.runSource('f')
        h.select('fw')
        h.clearing.onBeforeBufferSwitch()
        jobs.at(-1).run()
        assert.equal(read(), null)
        h.clearing.dispose()
    })

    test('Space and Tab open exactly the same optional slot in one edit', () => {
        for (const key of ['Space', 'Tab']) {
            const h = makeHarness('def petal do', 9)
            assert.equal(h.pressKey(key), true)
            assert.equal(h.view.state.doc.toString(), 'def petal  do')
            assert.equal(h.view.state.selection.main.head, 10)
            assert.equal(h.dispatches.filter(tr => tr.changes).length, 1)
            h.clearing.dispose()
        }
    })

    test('fw preview publishes a completion proposal, ghost text, and moonlight', () => {
        const harness = makeHarness('f', 1)
        const result = harness.runSource('f', 1)
        assert.ok(result.options.some(option => option.label === 'fw'))
        harness.select('fw')
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.kind, 'completion')
        assert.equal(proposal.anchor.from, 1)
        assert.equal(proposal.ghostText, 'w 50')
        assert.equal(proposal.meta.caption, 'distance')
        assert.ok(harness.ghosts().length > 0)
        assert.equal(harness.widgetText(), 'w 50')
        harness.clearing.dispose()
    })

    test('an exact turn shows one inline offer and both keys commit it regardless of popup timing', () => {
        const prefix = 'fw 50\n'
        const doc = `${prefix}rt`
        for (const key of ['Tab', 'Enter']) {
            for (const status of [null, 'pending', 'active']) {
                const harness = makeHarness(`${prefix}r`)
                const partial = harness.runSource(`${prefix}r`)
                harness.select('rt')
                assert.equal(harness.runSource(doc), null)
                assert.equal(partial.filter, false)
                const obsolete = partial.options.find(o => o.label === 'rt')
                obsolete.apply(harness.view, obsolete, partial.from, partial.to)
                assert.equal(harness.dispatches.filter(tr => tr.changes).length, 0)
                harness.status = status
                harness.onDoc()
                assert.equal(harness.widgetText(), ' 30')
                assert.equal(harness.clearing.faces.proposal.read().proposal.kind, 'spatial')
                assert.equal(harness.view.state.doc.toString(), doc)

                assert.equal(harness.pressKey(key), true)
                assert.equal(harness.view.state.doc.toString(), `${doc} 30`)
                assert.equal(harness.view.state.selection.main.head, doc.length + 3)
                assert.equal(harness.dispatches.filter(tr => tr.changes).length, 1)
                assert.equal(harness.pressKey('Tab'), true)
                assert.equal(harness.view.state.doc.toString(), `${doc} 30`)
                assert.equal(harness.pressKey('Enter'), false)
                harness.clearing.dispose()
            }
        }
    })

    test('fast Tab accepts the exact verb before any preview is painted', () => {
        const harness = makeHarness('fw 50\nrt')
        harness.setPointer({ present: true, position: [0, 20, 0] })
        assert.equal(harness.widgetText(), null)
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'fw 50\nrt 30')
        harness.clearing.dispose()
    })

    test('arc preview keeps the completion kind and full multi-line candidate', () => {
        const harness = makeHarness('ar', 2)
        harness.runSource('ar', 2)
        harness.select('arc')
        const state = harness.clearing.faces.proposal.read()
        assert.equal(state.proposal.kind, 'completion')
        assert.ok(harness.ghosts().length > 0)
        harness.clearing.dispose()
    })

    test('sin readout appears inline in the ghost text', () => {
        const harness = makeHarness('fw s', 4)
        harness.runSource('fw s', 4)
        harness.select('sin')
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.meta.readout, '→ 0.5')
        assert.equal(proposal.meta.witnessLabel, '→ 0.5')
        assert.ok(harness.widgetText().includes('⟨→ 0.5⟩'))
        assert.ok(harness.ghosts().length > 0)
        harness.clearing.dispose()
    })

    test('half-typed active line falls back to a blanked baseline witness', () => {
        const doc = 'let size = 48\nfw s'
        const harness = makeHarness(doc, doc.length)
        const result = harness.runSource(doc, doc.length, true)
        const size = result.options.find(option => option.label === 'size')
        assert.ok(size)
        assert.ok(size.detail.includes('= 48'))
        harness.select('size')
        assert.ok(harness.widgetText().includes('⟨= 48⟩'))
        harness.clearing.dispose()
    })

    test('explicit expression and condition witnesses join exact dynamic scope without leaking across defs or beings', () => {
        const namesake = 'let len = 20\ndef petal len do\n  fw len\nend\nfw l\npetal 7'
        const atOuter = namesake.indexOf('fw l\n') + 4
        const outerHarness = makeHarness(namesake, atOuter)
        const outerResult = outerHarness.runSource(namesake, atOuter, true)
        const outerLen = outerResult.options.find(o => o.label === 'len')
        assert.ok(outerLen?.detail.includes('= 20'))
        outerHarness.clearing.dispose()

        const afterBeing = 'as bird do\n  let secret = 42\n  fw secret\nend\nfw '
        const beingHarness = makeHarness(afterBeing, afterBeing.length)
        const beingResult = beingHarness.runSource(afterBeing, afterBeing.length, true)
        assert.equal(beingResult.options.find(o => o.label === 'secret'), undefined)
        beingHarness.clearing.dispose()

        const multiDef = 'def petal len do\n  let step = 10\n  fw \nend\npetal 7\npetal 13'
        const atDefBody = multiDef.indexOf('fw \n') + 3
        const multiHarness = makeHarness(multiDef, atDefBody)
        const multiResult = multiHarness.runSource(multiDef, atDefBody, true)
        assert.ok(multiResult.options.find(o => o.label === 'step')?.detail.includes('= 10'))
        const multiLen = multiResult.options.find(o => o.label === 'len')
        assert.ok(multiLen)
        assert.ok(!multiLen.detail.includes('='))
        multiHarness.clearing.dispose()

        const condDoc = 'let size = 40\ndef petal size do\n  fw size\nend\nwhen  do\n  \nend\npetal 7'
        const atCond = condDoc.indexOf('when  do') + 5
        const condHarness = makeHarness(condDoc, atCond)
        const condResult = condHarness.runSource(condDoc, atCond, true)
        const threshold = condResult.options.find(o => o.label === 'size > 10')
        assert.ok(threshold?.detail.includes('= true'))
        condHarness.clearing.dispose()

        const literateDoc = ['###', '```', 'let len = 20', 'def petal len do', '  fw len', 'end', 'fw ', 'petal 7', '```', '###'].join('\n')
        const atCell = literateDoc.indexOf('fw \n') + 3
        const litHarness = makeHarness(literateDoc, atCell)
        const litResult = litHarness.runSource(literateDoc, atCell, true)
        assert.ok(litResult.options.find(o => o.label === 'len')?.detail.includes('= 20'))
        litHarness.clearing.dispose()

        const selfRhs = 'let secret = 48\nfw secret'
        const atRhs = selfRhs.indexOf('48')
        const rhsHarness = makeHarness(selfRhs, atRhs)
        const rhsResult = rhsHarness.runSource(selfRhs, atRhs, true)
        assert.equal(rhsResult.options.find(o => o.label === 'secret'), undefined)
        rhsHarness.clearing.dispose()

        const bigHarness = makeHarness('let size = 48\nfw s', 18)
        bigHarness.setPointer({ position: [1, 2, 3], rotation: { w: 1, x: 0, y: 0, z: 0 }, extra: { n: 1n, third: divide(1, 3) } })
        const bigResult = bigHarness.runSource('let size = 48\nfw s', 18, true)
        assert.ok(bigResult.options.find(o => o.label === 'size')?.detail.includes('= 48'))
        bigHarness.clearing.dispose()
    })

    test('switching completion choice before rAF retires prior idle trial and queued rAF never overwrites a peer proposal', () => {
        const prevRaf = globalThis.requestAnimationFrame
        const prevCancel = globalThis.cancelAnimationFrame
        let nextId = 1
        const frames = new Map()
        globalThis.requestAnimationFrame = fn => {
            const id = nextId++
            frames.set(id, fn)
            return id
        }
        globalThis.cancelAnimationFrame = id => frames.delete(id)
        const flushRaf = () => {
            for (const [id, fn] of [...frames]) {
                frames.delete(id)
                fn()
            }
        }
        try {
            const jobs = []
            const enqueue = run => {
                const job = { run, cancelled: false }
                jobs.push(job)
                return () => { job.cancelled = true }
            }
            const harness = makeHarness('f', 1, enqueue)
            harness.runSource('f', 1)
            harness.select('fw')
            flushRaf()
            assert.equal(harness.clearing.faces.proposal.read().proposal?.meta?.completionLabel, 'fw')
            assert.equal(jobs.length, 1)

            harness.select('faceto')
            assert.equal(jobs[0].cancelled, true)
            assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
            jobs[0].run()
            assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
            assert.equal(harness.ghosts().length, 0)

            flushRaf()
            assert.equal(harness.clearing.faces.proposal.read().proposal?.meta?.completionLabel, 'faceto')
            harness.clearing.dispose()

            const peerHarness = makeHarness('f', 1, enqueue)
            peerHarness.runSource('f', 1)
            peerHarness.select('fw')
            assert.equal(frames.size, 1)
            peerHarness.clearing.faces.proposal.propose({
                id: 'peer-before-raf',
                kind: 'tail',
                ghostText: 'fw 1',
                anchor: { from: 0, to: 0 },
                replacement: 'fw 1',
                epochs: [],
                context: { docRevision: 0, selectionSignature: '1-1' },
            })
            flushRaf()
            assert.equal(peerHarness.clearing.faces.proposal.read().proposal?.id, 'peer-before-raf')
            peerHarness.clearing.dispose()
        } finally {
            globalThis.requestAnimationFrame = prevRaf
            globalThis.cancelAnimationFrame = prevCancel
        }
    })

    test('onPreviewClear leaves an unrelated peer proposal standing', () => {
        const harness = makeHarness('f', 1)
        harness.runSource('f', 1)
        harness.select('fw')
        harness.clearing.faces.proposal.propose({
            id: 'peer-1',
            kind: 'tail',
            ghostText: 'fw 1',
            anchor: { from: 0, to: 0 },
            replacement: 'fw 1',
            epochs: [],
            context: { docRevision: 0, selectionSignature: '0-0' },
        })
        harness.clearSelection()
        assert.equal(harness.clearing.faces.proposal.read().phase, 'proposed')
        assert.equal(harness.clearing.faces.proposal.read().proposal.id, 'peer-1')
        harness.clearing.dispose()
    })

    test('buffer switch closes outgoing completion and retires stale context', () => {
        const harness = makeHarness('f', 1)
        harness.runSource('f', 1)
        harness.select('fw')
        assert.ok(harness.ghosts().length > 0)
        harness.clearing.onBeforeBufferSwitch()
        assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(harness.ghosts().length, 0)
        assert.equal(harness.view.decorations().items.length, 0)

        harness.clearing.faces.proposal.propose({
            id: 'completion:old:0',
            kind: 'completion',
            ghostText: ' 50',
            anchor: { from: 0, to: 0 },
            replacement: null,
            epochs: [],
            context: { docRevision: 0, selectionSignature: '0-0', bufferId: 'buffer-a' },
        })
        harness.clearing.onBufferSwitch('buffer-b')
        assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(harness.view.decorations().items.length, 0)
        harness.clearing.onBufferSwitch('buffer-c')
        assert.equal(harness.view.decorations().items.length, 0)
        assert.equal(harness.ghosts().length, 0)
    })

    test('literate meadow notebooks still emit moonlight via witness fallback', () => {
        const doc = ['###', '```', 'fw s', '```', '###'].join('\n')
        const cursor = doc.indexOf('fw s') + 4
        const harness = makeHarness(doc, cursor)
        harness.runSource(doc, cursor)
        harness.select('sin')
        const state = harness.clearing.faces.proposal.read()
        assert.equal(state.proposal.kind, 'completion')
        assert.ok(harness.ghosts().length > 0)
        harness.clearing.dispose()
    })

    test('spatial ghost opens on an empty argument hole and Tab and Enter both commit in place', () => {
        const harness = makeHarness('fw ', 3)
        harness.onDoc()
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.kind, 'spatial')
        assert.equal(proposal.ghostText, '50')
        assert.equal(proposal.meta.caption, 'distance')
        assert.equal(proposal.replacement, '50')
        assert.equal(proposal.meta.mode, 'default')
        assert.equal(proposal.meta.advance, 'stay')
        assert.equal(proposal.meta.witnessLabel, undefined)
        assert.ok(harness.ghosts().length > 0)
        assert.equal(harness.clearing.faces.proposal.handleTab(), true)
        const tabChange = harness.dispatches.at(-1)?.changes
        assert.deepEqual(tabChange, { from: 3, to: 3, insert: '50' })
        harness.clearing.dispose()

        const enterHarness = makeHarness('fw ', 3)
        enterHarness.onDoc()
        assert.equal(enterHarness.clearing.faces.proposal.handleEnter(), true)
        const enterChange = enterHarness.dispatches.at(-1)?.changes
        assert.deepEqual(enterChange, { from: 3, to: 3, insert: '50' })
        assert.equal(enterHarness.status, null)
        enterHarness.clearing.dispose()
    })

    test('loop header slot offers 5 and Enter confirms before a second Enter opens the body', () => {
        const harness = makeHarness('loop  do\n  \nend', 5)
        harness.onDoc()
        assert.equal(harness.clearing.faces.proposal.read().proposal, null)
        assert.equal(harness.pressKey('Enter'), true)
        const dispatch = harness.dispatches.at(-1)
        assert.deepEqual(dispatch.changes, { from: 5, to: 5, insert: '5' })
        assert.deepEqual(dispatch.selection, { anchor: 6 })
        assert.equal(harness.pressKey('Enter'), true)
        assert.deepEqual(harness.dispatches.at(-1).selection, { anchor: 12 })
        assert.equal(harness.status, 'active')
        harness.clearing.dispose()
    })

    test('Tab and Enter walk required slots without leaving the line', () => {
        for (const key of ['Tab', 'Enter']) {
            const harness = makeHarness('label')
            harness.onDoc()
            assert.equal(harness.widgetText(), " 'Hello'")
            assert.equal(harness.pressKey(key), true)
            assert.equal(harness.view.state.doc.toString(), "label 'Hello' ")
            assert.equal(harness.widgetText(), '10')
            assert.equal(harness.pressKey(key), true)
            assert.equal(harness.view.state.doc.toString(), "label 'Hello' 10")
            assert.equal(harness.dispatches.filter(tr => tr.changes).length, 2)
            harness.clearing.dispose()
        }
    })

    test('Enter after user-typed block header count jumps cleanly into empty indented body without splitting do', () => {
        const harness = makeHarness('loop 8 do\n  \nend', 6)
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), 'loop 8 do\n  \nend')
        assert.equal(harness.view.state.selection.main.head, 12)
        assert.equal(harness.status, 'active')
        harness.clearing.dispose()
    })

    test('Enter on a populated block header opens a fresh body line above the work already there', () => {
        const harness = makeHarness('loop 8 do\n  fw 50\nend', 9)
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), 'loop 8 do\n  \n  fw 50\nend')
        assert.equal(harness.view.state.selection.main.head, 12)
        harness.clearing.dispose()
    })

    test('pointer movement repaints spatial ghosts, and identical quantized poses are deduped', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({ present: true, position: [10, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        harness.onDoc()
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.kind, 'spatial')
        assert.equal(proposal.ghostText, '50')
        assert.equal(proposal.meta.mode, 'default')
        assert.ok(harness.ghosts().length > 0)
        assert.equal(harness.widgetNode().dataset.armed, 'false')

        assert.equal(harness.pressKey('Tab'), true)
        const armed = harness.clearing.faces.proposal.read().proposal
        assert.equal(armed.ghostText, '10')
        assert.equal(armed.meta.mode, 'pointer')
        assert.equal(armed.meta.pointerArmed, true)
        assert.equal(harness.widgetNode().dataset.armed, 'true')

        const held = harness.clearing.faces.proposal.read()
        assert.equal(harness.clearing.faces.spatial.refresh(), false)
        assert.equal(harness.clearing.faces.proposal.read(), held)
        harness.clearing.dispose()
    })

    test('engaged being morphs the spatial ghost to A.distance with a readout', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({
            present: true,
            position: [50, 0, 0],
            rotation: { w: 1, x: 0, y: 0, z: 0 },
            engaged: { name: 'A' },
        })
        harness.onDoc()
        assert.equal(harness.pressKey('Tab'), true)
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.ghostText, 'A.distance')
        assert.equal(proposal.meta.readout, undefined)
        assert.equal(proposal.meta.witnessLabel, '→ 50')
        assert.equal(proposal.meta.mode, 'engaged')
        assert.equal(proposal.meta.engagedName, 'A')
        harness.clearing.dispose()
    })

    test('pointerleave falls back to rhythm without a stale engaged ghost', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({
            present: true,
            position: [50, 0, 0],
            rotation: { w: 1, x: 0, y: 0, z: 0 },
            engaged: { name: 'A' },
        })
        harness.onDoc()
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.clearing.faces.proposal.read().proposal.ghostText, 'A.distance')
        harness.setPointer(false)
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.ghostText, '50')
        assert.equal(proposal.meta.mode, 'default')
        harness.clearing.dispose()
    })

    test('Escape exhales a spatial ghost and holds until the document moves', () => {
        const harness = makeHarness('fw ', 3)
        harness.onDoc()
        assert.equal(harness.clearing.faces.proposal.read().proposal.kind, 'spatial')
        assert.equal(harness.clearing.handleEscape(harness.view.contentDOM, { inEditor: true }), true)
        assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')

        harness.moveCaret(3)
        assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
        harness.view.dispatch({ changes: { from: 0, to: 3, insert: 'fw ' } })
        harness.onDoc()
        assert.equal(harness.clearing.faces.proposal.read().proposal.kind, 'spatial')
        harness.clearing.dispose()
    })

    test('completion popup and peer proposals keep spatial ghosts from clobbering them', () => {
        const popup = makeHarness('fw ', 3)
        popup.runSource('fw ', 3, true)
        popup.select('sin')
        const completion = popup.clearing.faces.proposal.read().proposal
        popup.clearing.faces.spatial.refresh()
        assert.equal(popup.clearing.faces.proposal.read().proposal, completion)
        popup.clearing.dispose()

        const peer = makeHarness('fw ', 3)
        peer.clearing.faces.proposal.propose({
            id: 'peer-spatial-guard',
            kind: 'tail',
            ghostText: 'fw 1',
            anchor: { from: 0, to: 0 },
            replacement: 'fw 1',
            epochs: [],
            context: { docRevision: 0, selectionSignature: '0-0' },
        })
        peer.clearing.faces.spatial.refresh()
        assert.equal(peer.clearing.faces.proposal.read().proposal.id, 'peer-spatial-guard')
        peer.clearing.dispose()
    })

    test('autocomplete surfaces pointer and pointer facets from live pointer state', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({ present: true, position: [12, 34, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        const expression = harness.runSource('fw ', 3, true)
        const pointer = expression.options.find(option => option.label === 'pointer')
        assert.ok(pointer)
        assert.ok(pointer.detail.includes('= [12, 34]'))
        assert.ok(pointer.detail.includes('ambient pointer'))

        const facet = harness.runSource('pointer.', 8)
        const present = facet.options.find(option => option.label === 'present')
        assert.ok(present.detail.includes('= true'))
        const position = facet.options.find(option => option.label === 'position')
        assert.ok(position.detail.includes('= [12, 34]'))
        harness.clearing.dispose()
    })

    test('ambient watcher attaches only at open slots and detaches on exhale, commit, or idle caret', () => {
        const harness = makeHarness('fw ', 3)
        assert.equal(harness.ambientWatchers(), 0)
        harness.onDoc()
        assert.equal(harness.ambientWatchers(), 1)

        assert.equal(harness.clearing.handleEscape(harness.view.contentDOM, { inEditor: true }), true)
        assert.equal(harness.ambientWatchers(), 0)

        harness.view.dispatch({ changes: { from: 0, to: 3, insert: 'fw ' } })
        harness.onDoc()
        assert.equal(harness.ambientWatchers(), 1)
        harness.moveCaret(2)
        assert.equal(harness.ambientWatchers(), 0)

        harness.moveCaret(3)
        assert.equal(harness.ambientWatchers(), 1)
        assert.equal(harness.clearing.faces.proposal.handleTab(), true)
        assert.equal(harness.ambientWatchers(), 0)
        harness.clearing.dispose()
    })

    test('two close pointer positions can give visibly different answers', () => {
        const doc = 'def go(step) do\n  fw step\n  fw st\nend\ngo pointer.x*1000'
        const pos = doc.lastIndexOf('fw st') + 5
        const h = makeHarness(doc, pos)
        for (const x of [1.01, 1.04, 1.01]) {
            h.setPointer({ present: true, position: [x,0,0], rotation: { w:1, x:0, y:0, z:0 } })
            const step = h.runSource(doc, pos, true).options.find(opt => opt.label === 'step')
            assert.ok(step.detail.includes('= ' + x * 1000), step.detail)
        }
        h.clearing.dispose()
    })
    test('witness cache invalidates when ambient position moves', () => {
        const doc = 'def go(step) do\n  fw step\n  fw st\nend\ngo pointer.distance'
        const cursor = doc.lastIndexOf('fw st') + 5
        const harness = makeHarness(doc, cursor)
        harness.setPointer({ present: true, position: [10, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        const first = harness.runSource(doc, cursor, true)
        const s1 = first.options.find(option => option.label === 'step')
        assert.ok(s1)
        assert.ok(s1.detail.includes('= 10'))

        harness.setPointer({ present: true, position: [42, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        const second = harness.runSource(doc, cursor, true)
        const s2 = second.options.find(option => option.label === 'step')
        assert.ok(s2)
        assert.ok(s2.detail.includes('= 42'))
        harness.clearing.dispose()
    })

    test('a fast key before the branch menu paints keeps the first choice without splitting do', () => {
        for (const [command, first] of [['when', 'pointer.present'], ['loop', '5']]) {
            for (const key of ['Tab', 'Enter']) {
                const harness = makeHarness(command + '  do\n  \nend', command.length + 1)
                harness.status = 'pending'
                harness.onDoc()
                assert.equal(harness.widgetText(), null, 'a branch must not also offer its unrelated form seed')
                assert.equal(harness.pressKey(key), true)
                assert.equal(harness.view.state.doc.toString(), command + ' ' + first + ' do\n  \nend')
                harness.clearing.dispose()
            }
        }
    })

    test('Space opens a branching control; a comparison selects only the editable threshold', () => {
        for (const command of ['loop', 'when']) {
            const harness = makeHarness(command)
            assert.equal(harness.pressKey('Space'), true)
            assert.equal(harness.view.state.doc.toString(), command + '  do\n  \nend')
            assert.equal(harness.view.state.selection.main.head, command.length + 1)
            assert.equal(harness.status, 'active')
            harness.clearing.dispose()
        }
        const doc = 'let size = 40\nwhen  do\n  \nend'
        const at = doc.indexOf('when ') + 5
        const harness = makeHarness(doc, at)
        const result = harness.runSource(doc, at, true)
        const option = harness.select('size > 10')
        assert.equal(option.detail, '= true')
        option.apply(harness.view, option, result.from, result.to)
        harness.clearSelection()
        const text = harness.view.state.doc.toString()
        const { from, to } = harness.view.state.selection.main
        assert.equal(text.slice(from, to), '10')
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.selection.main.head, text.indexOf('\nend'))
        harness.clearing.dispose()
    })

    test('Space after a named control opens its frame immediately, with the name selected', () => {
        for (const command of ['def', 'as']) {
            for (const status of [null, 'pending', 'active']) {
                const harness = makeHarness(command)
                if (status === 'active') {
                    harness.runSource(command)
                    harness.select(command)
                } else harness.status = status
                assert.equal(harness.pressKey('Space'), true)
                const doc = harness.view.state.doc.toString()
                assert.equal(doc, command + ' name do\n  \nend')
                const { from, to } = harness.view.state.selection.main
                assert.equal(doc.slice(from, to), 'name')
                assert.equal(harness.pressKey('Enter'), true)
                assert.equal(harness.view.state.selection.main.head, doc.indexOf('\nend'))
                harness.clearing.dispose()
            }
        }
    })

    test('Space after a freehand name opens the same property gap, preserving nesting and existing ends', () => {
        for (const [doc, expected] of [
            ['def spiral', 'def spiral  do\n  \nend'],
            ['def spiral\n  fw 50\nend', 'def spiral  do\n  fw 50\nend'],
            ['loop 3 do\n  def spiral\nend', 'loop 3 do\n  def spiral  do\n    \n  end\nend'],
        ]) {
            const head = doc.indexOf('spiral') + 6
            const harness = makeHarness(doc, head)
            assert.equal(harness.pressKey('Space'), true)
            assert.equal(harness.view.state.doc.toString(), expected)
            assert.equal(harness.view.state.selection.main.head, head + 1)
            const menu = harness.runSource(expected, head + 1)
            assert.deepEqual(menu.options.slice(0, 3).map(o => o.label), ['len', 'angle', 'step'])
            harness.clearing.dispose()
        }
    })

    test('Space is ordinary in prose, after a complete header, and outside a frame', () => {
        for (const line of ['###\ndef|', '# def|', 'def spiral do|', 'as moon sky|', 'fw|']) {
            const harness = makeHarness(line.replace('|', ''), line.indexOf('|'))
            assert.equal(harness.pressKey('Space'), false)
            harness.clearing.dispose()
        }
    })
    test('Tab on an invitation opens the property gap like Space, Enter declines, and rapid Space Tab keeps just one', () => {
        const doc = 'def petal do\n  \nend'
        const harness = makeHarness(doc, 9)
        harness.runSource(doc, 9)
        assert.equal(harness.options.length, 0)
        assert.equal(harness.widgetText(), null)
        assert.equal(harness.pressKey('Tab'), true)
        const gap = 'def petal  do\n  \nend'
        assert.equal(harness.view.state.doc.toString(), gap)
        assert.equal(harness.view.state.selection.main.head, 10)
        assert.equal(harness.status, 'active')
        const menu = harness.runSource(gap, 10)
        assert.deepEqual(menu.options.slice(0, 3).map(o => o.label), ['len', 'angle', 'step'])
        harness.clearing.dispose()

        const decline = makeHarness(doc, 9)
        assert.equal(decline.runSource(doc, 9), null)
        assert.equal(decline.pressKey('Enter'), true)
        assert.equal(decline.view.state.doc.toString(), doc)
        assert.equal(decline.view.state.selection.main.head, 15)
        decline.clearing.dispose()

        const fast = makeHarness('def petal  do\n  \nend', 10)
        fast.status = 'pending'
        assert.equal(fast.pressKey('Tab'), true)
        assert.equal(fast.view.state.doc.toString(), 'def petal len do\n  \nend')
        assert.equal(fast.view.state.selection.main.head, 13)
        assert.equal(fast.widgetText(), null)
        fast.clearing.dispose()

        const fastInvite = makeHarness('def petal do\n  \nend', 9)
        fastInvite.status = 'pending'
        assert.equal(fastInvite.pressKey('Tab'), true)
        assert.equal(fastInvite.view.state.doc.toString(), 'def petal  do\n  \nend')
        assert.equal(fastInvite.view.state.selection.main.head, 10)
        assert.equal(fastInvite.status, 'active')
        fastInvite.clearing.dispose()
    })

    test('Enter and Tab select the highlighted def variable in the opened gap', () => {
        for (const key of ['Enter', 'Tab']) {
            for (const snippet of [true, false]) {
                const doc = 'def petal  do\n  \nend'
                const harness = makeHarness(doc, 10)
                if (snippet) harness.snippet = { next: true }
                const result = harness.runSource(doc, 10)
                const len = harness.select('len')
                harness.cm6.acceptCompletion = () => {
                    len.apply(harness.view, len, result.from, result.to)
                    harness.status = null
                    harness.selected = null
                    harness.view.notify()
                    return true
                }
                assert.equal(harness.pressKey(key), true)
                assert.equal(harness.view.state.doc.toString(), 'def petal len do\n  \nend')
                assert.equal(harness.view.state.selection.main.head, 13)
                harness.clearing.dispose()
            }
            const fast = makeHarness('def petal  do\n  \nend', 10)
            fast.status = 'pending'
            assert.equal(fast.pressKey(key), true)
            assert.equal(fast.view.state.doc.toString(), 'def petal len do\n  \nend')
            assert.equal(fast.view.state.selection.main.head, 13)
            fast.clearing.dispose()
        }
    })

    test('typing inside a def, as, or when gap filters its choices instead of dropping them', () => {
        const def = makeHarness('def petal l do\n  \nend', 11)
        assert.deepEqual(def.runSource('def petal l do\n  \nend', 11).options.map(o => o.label), ['len'])
        def.clearing.dispose()

        const asGap = makeHarness('as moon s do\n  \nend', 9)
        asGap.setBeings([{ name: 'moon' }, { name: 'sky' }])
        assert.deepEqual(asGap.runSource('as moon s do\n  \nend', 9).options.map(o => o.label), ['sky'])
        asGap.clearing.dispose()

        const whenGap = makeHarness('when "ping" m do\n  \nend', 13)
        assert.deepEqual(whenGap.runSource('when "ping" m do\n  \nend', 13).options.map(o => o.label), ['msg'])
        whenGap.clearing.dispose()
    })

    test('sheet choices use canvas preview without ghost text; Enter selects the highlighted sheet', () => {
        const doc = 'as moon  do\n  fw 50\nend'
        const harness = makeHarness(doc, 8)
        const result = harness.runSource(doc, 8)
        const world = harness.select('world')
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.kind, 'completion')
        assert.equal(proposal.meta.completionLabel, 'world')
        assert.equal(proposal.cue.segments.length, 1)
        assert.equal(harness.widgetText(), null)
        assert.equal(harness.view.state.doc.toString(), doc)
        harness.cm6.acceptCompletion = () => {
            world.apply(harness.view, world, result.from, result.to)
            harness.status = null
            harness.selected = null
            harness.view.notify()
            return true
        }
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), 'as moon world do\n  fw 50\nend')
        assert.equal(harness.view.state.selection.main.head, 13)
        harness.clearing.dispose()
    })

    test('a typed sheet or message name does not compete with expression completions', () => {
        const harness = makeHarness()
        for (const prefix of ['as moon si', 'when "ping" si']) {
            assert.equal(harness.runSource(prefix + ' do\n  \nend', prefix.length), null)
        }
        harness.clearing.dispose()
    })
    test('an invitation never inserts a value, a matching gap confirms, and an unmatched header crosses', () => {
        for (const [before, tab, enter] of [
            ['def petal', 'def petal ', null],
            ['as moon', 'as moon ', null],
            ['when "hello"', 'when "hello" ', null],
            ['def petal ', 'def petal len', 'def petal len'],
            ['def petal siz', 'def petal size', 'def petal size'],
            ['def petal size s', 'def petal size step', 'def petal size step'],
            ['def petal size', null, null],
            ['def petal anything', null, null],
        ]) {
            for (const [key, edit] of [['Tab', tab], ['Enter', enter]]) {
                for (const status of [null, 'pending', 'active']) {
                    const suffix = ' do\n  \nend'
                    const doc = before + suffix
                    const h = makeHarness(doc, before.length)
                    h.snippet = { next: true }
                    if (status === 'active') {
                        const result = h.runSource(doc, before.length)
                        if (result) h.select(result.options[0].label)
                        h.cm6.acceptCompletion = () => {
                            h.selected.apply(h.view, h.selected, result.from, result.to)
                            return true
                        }
                    }
                    h.status = status
                    h.onDoc()
                    assert.equal(h.widgetText(), null)
                    assert.equal(h.pressKey(key), true)
                    assert.equal(h.view.state.doc.toString(), edit ? edit + suffix : doc, [key, before, status].join(':'))
                    assert.equal(h.view.state.selection.main.head, edit?.length ?? doc.indexOf('\nend'))
                    h.clearing.dispose()
                }
            }
        }
    })

    test('inside def body, spatial ghosts elevate matching enclosing def parameters over rhythm and defaults', () => {
        const doc = 'def petal size angle do\n  fw \nend'
        const fwHead = doc.indexOf('fw ') + 3
        const harness = makeHarness(doc, fwHead)
        harness.onDoc()
        const fwProp = harness.clearing.faces.proposal.read().proposal
        assert.equal(fwProp.ghostText, 'size')
        assert.equal(fwProp.meta.mode, 'param')
        harness.clearing.dispose()

        const rtDoc = 'def petal size angle do\n  rt \nend'
        const rtHead = rtDoc.indexOf('rt ') + 3
        const rtHarness = makeHarness(rtDoc, rtHead)
        rtHarness.onDoc()
        const rtProp = rtHarness.clearing.faces.proposal.read().proposal
        assert.equal(rtProp.ghostText, 'angle')
        assert.equal(rtProp.meta.mode, 'param')
        rtHarness.clearing.dispose()
    })

    test('accepting a verb autofills its previewed arguments while branching forms open discovery strips', () => {
        const harness = makeHarness('f', 1)
        const result = harness.runSource('f', 1)
        const opt = harness.select('fw')
        harness.cm6.acceptCompletion = () => {
            opt.apply(harness.view, opt, result.from, result.to)
            harness.status = null
            harness.selected = null
            harness.view.notify()
            return true
        }
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'fw 50')
        assert.equal(harness.view.state.selection.main.head, 5)
        harness.clearing.dispose()

        const letHarness = makeHarness('le', 2)
        const letRes = letHarness.runSource('le', 2)
        const letOpt = letHarness.select('let')
        letHarness.cm6.acceptCompletion = () => {
            letHarness.status = null
            letHarness.selected = null
            letOpt.apply(letHarness.view, letOpt, letRes.from, letRes.to)
            letHarness.view.notify()
            return true
        }
        assert.equal(letHarness.pressKey('Tab'), true)
        assert.equal(letHarness.view.state.doc.toString(), 'let ')
        assert.equal(letHarness.status, 'active')
        letHarness.clearing.dispose()
    })

    test('freehand spatial verb slot arms the live pointer on Tab and commits pointer distance', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({ present: true, position: [10, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        harness.onDoc()
        assert.equal(harness.pressKey('Tab'), true)
        const proposal = harness.clearing.faces.proposal.read().proposal
        assert.equal(proposal.ghostText, '10')
        assert.equal(proposal.meta.pointerArmed, true)
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'fw 10')
        harness.clearing.dispose()
    })

    test('composed expression previews keep inline ghost succinct while evaluating composed 3D cues', () => {
        const mul = makeHarness('fw 100 * s', 10)
        mul.runSource('fw 100 * s', 10)
        mul.select('sin')
        const mulProp = mul.clearing.faces.proposal.read().proposal
        assert.equal(mulProp.ghostText, 'in(30)')
        assert.equal(mulProp.meta.readout, null)
        assert.equal(mulProp.meta.witnessLabel, undefined)
        assert.ok(!mul.widgetText().includes('⟨'))
        assert.ok(Math.abs(mulProp.cue.segments[0].to[0] - 50) < 1e-3)
        mul.clearing.dispose()

        const nested = makeHarness('fw sin(m)', 8)
        nested.runSource('fw sin(m)', 8)
        nested.select('mod')
        const nestedProp = nested.clearing.faces.proposal.read().proposal
        assert.equal(nestedProp.ghostText, 'od(10, 3)')
        assert.equal(nestedProp.meta.readout, null)
        assert.equal(nestedProp.meta.witnessLabel, undefined)
        assert.ok(nestedProp.cue.segments.length === 1)
        nested.clearing.dispose()
    })

    test('an unfinished binding invites a value without overwriting the name or claiming a law', () => {
        for (const prefix of ['let r = ', 'let r=', 'let side =']) {
            const h = makeHarness(prefix, prefix.length)
            h.onDoc()
            const p = h.clearing.faces.proposal.read().proposal
            assert.equal(p.ghostText.trim(), '50')
            assert.equal(p.meta.caption, 'value')
            assert.equal(p.meta.optional, false)
            assert.equal(h.pressKey('Tab'), true)
            assert.equal(h.view.state.doc.toString(), prefix.trimEnd() + ' 50')
            h.clearing.dispose()
        }
    })
    test('let being optional continuation is declined cleanly on Enter and accepted on Tab', () => {
        const declined = makeHarness('let A', 5)
        declined.onDoc()
        const p = declined.clearing.faces.proposal.read().proposal
        assert.equal(p.ghostText, '.distance = 50')
        assert.equal(p.meta.optional, true)
        assert.equal(declined.pressKey('Enter'), false)
        assert.equal(declined.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(declined.view.state.doc.toString(), 'let A')
        declined.clearing.dispose()

        const accepted = makeHarness('let A', 5)
        accepted.onDoc()
        assert.equal(accepted.pressKey('Tab'), true)
        assert.equal(accepted.view.state.doc.toString(), 'let A.distance = 50')
        accepted.clearing.dispose()
    })

    test('accepting a loop branching chip with Enter confirms before jumping into the body', () => {
        const harness = makeHarness('loop  do\n  \nend', 5)
        const result = harness.runSource('loop  do\n  \nend', 5)
        const opt = harness.select('forever')
        harness.cm6.acceptCompletion = () => {
            harness.status = null
            harness.selected = null
            opt.apply(harness.view, opt, result.from, result.to)
            harness.view.notify()
            return true
        }
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), 'loop forever do\n  \nend')
        assert.equal(harness.view.state.selection.main.head, 12)
        assert.equal(harness.pressKey('Enter'), true)
        assert.equal(harness.view.state.selection.main.head, 18)
        assert.equal(harness.status, 'active')
        harness.clearing.dispose()
    })

    test('spatial slot ghosts publish native Paperlang cues for goto, jmpto, faceto slots, and as-frames', () => {
        const gotoDoc = 'fw 50\ngoto '
        const gotoHarness = makeHarness(gotoDoc, gotoDoc.length)
        gotoHarness.setPointer({ present: true, position: [30, -40, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        gotoHarness.onDoc()
        assert.equal(gotoHarness.pressKey('Tab'), true)
        const gotoCue = gotoHarness.clearing.faces.proposal.read().proposal?.cue
        assert.ok(gotoCue, 'goto emits a native cue')
        assert.equal(gotoCue.segments.length, 1, 'goto draws a pen-down stroke')
        assert.equal(gotoCue.glides.length, 0)
        assert.equal(gotoCue.heads.length, 1)
        assert.ok(Math.abs(gotoCue.heads[0].position[0] - 30) < 1e-3 && Math.abs(gotoCue.heads[0].position[1] + 40) < 1e-3)
        assert.ok(Math.abs(gotoCue.heads[0].forward[0] - 1) < 1e-3 && Math.abs(gotoCue.heads[0].forward[1]) < 1e-3,
            'goto terminal head preserves the turtle heading instead of rotating toward travel vector')
        gotoHarness.clearing.dispose()

        const jmptoDoc = 'fw 50\njmpto '
        const jmptoHarness = makeHarness(jmptoDoc, jmptoDoc.length)
        jmptoHarness.setPointer({ present: true, position: [30, -40, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        jmptoHarness.onDoc()
        assert.equal(jmptoHarness.pressKey('Tab'), true)
        const jmptoCue = jmptoHarness.clearing.faces.proposal.read().proposal?.cue
        assert.ok(jmptoCue, 'jmpto emits a native cue')
        assert.equal(jmptoCue.segments.length, 0, 'jmpto draws no pen-down stroke')
        assert.equal(jmptoCue.glides.length, 1, 'jmpto renders as a dashed glide')
        jmptoHarness.clearing.dispose()

        const facetoSlot0Doc = 'fw 50\nfaceto '
        const faceto0 = makeHarness(facetoSlot0Doc, facetoSlot0Doc.length)
        faceto0.setPointer({ present: true, position: [50, 40, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        faceto0.onDoc()
        assert.equal(faceto0.pressKey('Tab'), true)
        const f0Cue = faceto0.clearing.faces.proposal.read().proposal?.cue
        assert.ok(f0Cue, 'faceto slot 0 emits a native cue')
        assert.equal(f0Cue.segments.length, 0, 'faceto never emits a fake stroke')
        assert.equal(f0Cue.turns.length, 1, 'faceto slot 0 emits a turn guide')
        assert.ok(Math.abs(f0Cue.turns[0].end[1] - 1) < 1e-3, 'faceto slot 0 aims at the pointer')
        faceto0.clearing.dispose()

        const facetoSlot1Doc = 'fw 50\nfaceto 50 '
        const faceto1 = makeHarness(facetoSlot1Doc, facetoSlot1Doc.length)
        faceto1.setPointer({ present: true, position: [50, -40, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        faceto1.onDoc()
        assert.equal(faceto1.pressKey('Tab'), true)
        const f1Cue = faceto1.clearing.faces.proposal.read().proposal?.cue
        assert.ok(f1Cue, 'faceto slot 1 emits a native cue')
        assert.equal(f1Cue.segments.length, 0, 'faceto slot 1 never emits a fake stroke')
        assert.equal(f1Cue.turns.length, 1, 'faceto slot 1 emits a real turn guide from the partial line')
        assert.ok(Math.abs(f1Cue.turns[0].end[1] + 1) < 1e-3, 'faceto slot 1 aims toward [50, -40]')
        faceto1.clearing.dispose()

        const nestedDoc = 'as B do\n  fw 20\n  goto \nend'
        const nestedCursor = nestedDoc.indexOf('goto ') + 5
        const nestedHarness = makeHarness(nestedDoc, nestedCursor)
        nestedHarness.setPointer({ present: true, position: [40, 30, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        nestedHarness.onDoc()
        assert.equal(nestedHarness.pressKey('Tab'), true)
        const nestedCue = nestedHarness.clearing.faces.proposal.read().proposal?.cue
        assert.ok(nestedCue, 'nested as-frame goto emits a native cue')
        assert.equal(nestedCue.segments.length, 1)
        assert.ok(Math.abs(nestedCue.segments[0].from[0] - 20) < 1e-3, 'segment originates from B pose after fw 20')
        assert.ok(Math.abs(nestedCue.segments[0].to[0] - 40) < 1e-3 && Math.abs(nestedCue.segments[0].to[1] - 30) < 1e-3)
        nestedHarness.clearing.dispose()
    })

    test('def autofills its frame cleanly and freehand def header never arms target glyph even with live canvas pointer', () => {
        const harness = makeHarness('def', 3)
        harness.setPointer({ present: true, position: [30, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        const result = harness.runSource('def', 3)
        const opt = harness.select('def')
        harness.cm6.acceptCompletion = () => {
            opt.apply(harness.view, opt, result.from, result.to)
            harness.status = null
            harness.selected = null
            harness.view.notify()
            return true
        }
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'def name do\n  \nend')
        assert.equal(harness.clearing.faces.proposal.read().phase, 'idle')
        harness.clearing.dispose()

        const freehand = makeHarness('def  do\n  \nend', 4)
        freehand.setPointer({ present: true, position: [30, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        freehand.onDoc()
        const first = freehand.clearing.faces.proposal.read().proposal
        assert.equal(first.ghostText, 'name')
        assert.equal(first.meta.pointerArmed, undefined)
        assert.equal(freehand.widgetNode().dataset.armed, 'false')
        assert.equal(freehand.pressKey('Tab'), true)
        assert.equal(freehand.view.state.doc.toString(), 'def name do\n  \nend')
        freehand.onDoc()
        assert.equal(freehand.clearing.faces.proposal.read().proposal, null)
        freehand.clearing.dispose()
    })

    test('typing def name do pairs end on Tab and Enter without mutating do, and jumps on already-closed blocks', () => {
        const enterHarness = makeHarness('def name do', 11)
        assert.equal(enterHarness.runSource('def name do', 11), null)
        enterHarness.onDoc()
        const pairProp = enterHarness.clearing.faces.proposal.read().proposal
        assert.equal(pairProp.ghostText, ' … end')
        assert.equal(pairProp.meta.mode, 'block-pair')
        assert.equal(pairProp.meta.pointerArmed, undefined)
        assert.equal(enterHarness.pressKey('Enter'), true)
        assert.equal(enterHarness.view.state.doc.toString(), 'def name do\n  \nend')
        assert.equal(enterHarness.view.state.selection.main.head, 14)
        assert.equal(enterHarness.status, 'active')
        enterHarness.clearing.dispose()

        const tabHarness = makeHarness('def name do', 11)
        tabHarness.onDoc()
        assert.equal(tabHarness.pressKey('Tab'), true)
        assert.equal(tabHarness.view.state.doc.toString(), 'def name do\n  \nend')
        assert.equal(tabHarness.view.state.selection.main.head, 14)
        assert.equal(tabHarness.status, 'active')
        tabHarness.clearing.dispose()

        const closed = makeHarness('def name do\n  \nend', 11)
        closed.onDoc()
        assert.equal(closed.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(closed.pressKey('Tab'), true)
        assert.equal(closed.view.state.doc.toString(), 'def name do\n  \nend')
        assert.equal(closed.view.state.selection.main.head, 14)
        closed.clearing.dispose()
    })

    test('inside def body, Tab on param commits without target glyph and unrelated numeric slots keep numeric defaults', () => {
        const doc = 'def petal size do\n  fw \nend'
        const fwHead = doc.indexOf('fw ') + 3
        const harness = makeHarness(doc, fwHead)
        harness.setPointer({ present: true, position: [30, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 }, engaged: null })
        harness.onDoc()
        const prop = harness.clearing.faces.proposal.read().proposal
        assert.equal(prop.ghostText, 'size')
        assert.equal(prop.meta.mode, 'param')
        assert.equal(prop.meta.pointerArmed, undefined)
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'def petal size do\n  fw size\nend')
        harness.clearing.dispose()

        const rtDoc = 'def petal size do\n  rt \nend'
        const rtHead = rtDoc.indexOf('rt ') + 3
        const rtHarness = makeHarness(rtDoc, rtHead)
        rtHarness.onDoc()
        const rtProp = rtHarness.clearing.faces.proposal.read().proposal
        assert.equal(rtProp.ghostText, '30')
        assert.equal(rtProp.meta.caption, 'angle °')
        assert.equal(rtProp.meta.mode, 'default')
        rtHarness.clearing.dispose()

        const xDoc = 'def poly x do\n  fw \nend'
        const xHead = xDoc.indexOf('fw ') + 3
        const xHarness = makeHarness(xDoc, xHead)
        xHarness.onDoc()
        assert.equal(xHarness.clearing.faces.proposal.read().proposal.ghostText, '50')
        xHarness.clearing.dispose()
    })

    test('pointer over editor zone does not arm canvas targeting, and Tab on completed block header jumps into body', () => {
        const harness = makeHarness('fw ', 3)
        harness.setPointer({
            present: true,
            position: [10, 0, 0],
            rotation: { w: 1, x: 0, y: 0, z: 0 },
            engaged: null,
            extra: { zone: 'editor' },
        })
        harness.onDoc()
        assert.equal(harness.pressKey('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'fw 50')
        harness.clearing.dispose()

        const header = makeHarness('loop 8 do\n  \nend', 6)
        assert.equal(header.pressKey('Tab'), true)
        assert.equal(header.view.state.doc.toString(), 'loop 8 do\n  \nend')
        assert.equal(header.view.state.selection.main.head, 12)
        assert.equal(header.status, 'active')
        header.clearing.dispose()
    })

    test('refreshAmbients re-entry during publishTrial yields to the newer ambient proposal instead of clobbering it', () => {
        const jobs = []
        const enqueue = (fn) => {
            let cancelled = false
            jobs.push({
                run() { if (!cancelled) fn() },
            })
            return () => { cancelled = true }
        }
        const h = makeHarness('jmpto ', 6, enqueue)
        const rot = { x: 0, y: 0, z: 0, w: 1 }
        h.setPointer({ position: [32, 0, 0], rotation: rot, extra: { zone: 'canvas' } })
        h.onDoc()
        assert.equal(h.pressKey('Tab'), true)

        let dirty = true
        h.turtle.refreshAmbients = () => {
            if (dirty) {
                dirty = false
                h.setPointer({ position: [75, 0, 0], rotation: rot, extra: { zone: 'canvas' } })
            }
            return h.turtle.ambientsSnapshot()
        }

        jobs.at(-1).run()
        jobs.at(-1).run()
        assert.equal(h.clearing.faces.proposal.handleTab(), true)
        assert.equal(h.view.state.doc.toString(), 'jmpto [75, 0]')
        h.clearing.dispose()
    })

})

