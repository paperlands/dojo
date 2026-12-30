import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import * as real from '../../../priv/static/vendor/cm6.js'
import { createClearing } from '../../../assets/js/hooks/shell/clearing.js'
import { createPlayCues } from '../../../assets/js/hooks/shell/core-play-cues.js'
import { createSlotAudition } from '../../../assets/js/hooks/shell/slot-audition.js'
import { openSlotAt } from '../../../assets/js/turtling/forms.js'
import { viewMapping } from '../../../assets/js/turtling/laws/handle.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { buildWorld, drive } from '../laws/harness.mjs'

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

const CANVAS_RECT = Object.freeze({ left: 120, top: 60, width: 400, height: 300 })

function makeOrthoStage(canvas, rect = CANVAS_RECT) {
    const halfW = 200
    const halfH = 150
    return {
        canvas,
        contentRect: () => rect,
        unproject(clientX, clientY, r = rect) {
            if (!r.width || !r.height) return null
            const nx = ((clientX - r.left) / r.width) * 2 - 1
            const ny = -((clientY - r.top) / r.height) * 2 + 1
            if (nx < -1 || nx > 1 || ny < -1 || ny > 1) return null
            return { origin: [nx * halfW, ny * halfH, 200], direction: [0, 0, -1] }
        },
        project(world, r = rect) {
            const nx = world[0] / halfW
            const ny = world[1] / halfH
            return [r.left + ((nx + 1) * 0.5) * r.width, r.top + ((1 - ny) * 0.5) * r.height]
        },
        facing: () => [0, 0, -1],
        camera: { position: { x: 0, y: 0, z: 200 } },
    }
}

function worldToClient(worldX, worldY, rect = CANVAS_RECT) {
    const halfW = 200
    const halfH = 150
    const nx = worldX / halfW
    const ny = worldY / halfH
    return {
        x: rect.left + ((nx + 1) * 0.5) * rect.width,
        y: rect.top + ((1 - ny) * 0.5) * rect.height,
    }
}

function makeAuditionHarness(initialDoc, cursor = initialDoc.length, { bufferId: initBuffer = 'buf-a', admit = true, scheduleWorld } = {}) {
    let docText = initialDoc
    let bufferId = initBuffer
    const lines = docText.split('\n')
    const fields = []
    const keymaps = []
    const values = new Map()
    const dispatches = []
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
            dispatches.push(tr)
            if (tr?.changes) {
                docChanges.push(tr.changes)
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
        keymap: {
            of: (bindings) => {
                keymaps.push(bindings)
                return { kind: 'keymap', bindings }
            },
        },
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

    const canvasListeners = new Map()
    const canvas = {
        addEventListener(type, fn) {
            if (!canvasListeners.has(type)) canvasListeners.set(type, new Set())
            canvasListeners.get(type).add(fn)
        },
        removeEventListener(type, fn) {
            canvasListeners.get(type)?.delete(fn)
        },
        emit(type, event) {
            for (const fn of [...(canvasListeners.get(type) ?? [])]) fn(event)
        },
    }

    const frames = new Map()
    let nextRaf = 1
    const requestFrame = (fn) => {
        const id = nextRaf++
        frames.set(id, fn)
        return id
    }
    const cancelFrame = (id) => {
        frames.delete(id)
    }
    const flushFrames = () => {
        const queued = [...frames.entries()]
        frames.clear()
        for (const [, fn] of queued) fn()
    }

    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cues = new Map()
    let spatialAmbientReads = 0
    let admittedRecord = null
    const astByAddr = new Map()

    let revSeq = 0
    const admitDoc = (addr, code) => {
        const ast = parseProgram(code)
        astByAddr.set(addr, ast)
        const source = { docId: addr, sourceRev: ++revSeq }
        scheduler.hotSwapChild('live', {
            name: 'live',
            source,
            code: { ast, functions: null },
            style: { color: 'silver' },
        }, { fresh: true })
        drive(scheduler)
        admittedRecord = {
            addr,
            place: 'core',
            slot: 'live',
            code,
            source,
        }
    }
    if (admit) admitDoc(bufferId, docText)

    const stage = makeOrthoStage(canvas, CANVAS_RECT)
    const moonState = { grabbing: false, comparing: false }

    const turtle = {
        get scheduler() { return scheduler },
        stage,
        moonState,
        hasGpuCue: false,
        lastView: () => ({ status: 'ready', frame: 1 }),
        rayAtClient: (x, y) => viewMapping(null, stage).rayAt(x, y),
        activeAnchorPose: () => ({ position: [500, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }),
        spatialAmbient: () => {
            spatialAmbientReads += 1
            return { present: true, position: [999, 999, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }
        },
        ambientsSnapshot: () => [],
        liveBeings: () => [],
        onAmbientChange: () => () => {},
        setGhostPickHandler: () => () => {},
        setCue(key, cue) {
            if (cue) cues.set(key, cue)
            else cues.delete(key)
        },
    }

    let playCues = null
    const landings = []
    const clearing = createClearing({
        onCommitPreview: (id, shown) => landings.push({ id, ...shown }),
        scheduleWorld,
        cm6,
        turtle,
        viewOf: () => view,
        bufferIdOf: () => bufferId,
        onAuditionVisibilityChange: event => playCues?.onAttentionChange(event),
        requestFrame,
        cancelFrame,
    })

    let liveLineOverride = null

    playCues = createPlayCues({
        turtle,
        controls: { admitted: () => admittedRecord },
        treeOf: (addr) => astByAddr.get(addr) ?? null,
        readLiveDoc: () => {
            const line = liveLineOverride ?? state.doc.lineAt(state.selection.main.head).number
            return {
                id: bufferId,
                text: state.doc.toString(),
                selections: [{ line, endLine: line }],
            }
        },
        isLampSuppressed: admitted => clearing.faces.audition.suppressesLamp(admitted.addr),
        now: () => 100,
        reducedMotion: () => true,
    })

    const pressKey = (key) => {
        for (const bindings of keymaps) {
            const binding = bindings.find(entry => entry.key === key)
            if (binding?.run?.(view)) return true
        }
        return false
    }

    return {
        clearing,
        playCues,
        turtle,
        canvas,
        view,
        cues, landings,
        dispatches,
        docChanges,
        frames,
        flushFrames,
        admitDoc,
        pressKey,
        setLiveLine(line) { liveLineOverride = line },
        get spatialAmbientReads() { return spatialAmbientReads },
        setBuffer(nextId, nextDoc, nextCursor = nextDoc.length) {
            clearing.onBeforeBufferSwitch()
            bufferId = nextId
            setDocText(nextDoc)
            state.selection = { main: { from: nextCursor, to: nextCursor, head: nextCursor, anchor: nextCursor } }
            clearing.onBufferSwitch(nextId)
        },
        clientForRightTurn(deg, radius = 80, pivot = [100, 0, 0]) {
            const rad = (-deg * Math.PI) / 180
            return worldToClient(pivot[0] + radius * Math.cos(rad), pivot[1] + radius * Math.sin(rad))
        },
    }
}

describe('slot audition (Cut 3A + 3B)', () => {
    test('viewMapping unprojects offset canvas client coords with reframe and Turtle exposes rayAtClient', () => {
        const turtleSrc = readFileSync(new URL('../../../assets/js/turtling/turtle.js', import.meta.url), 'utf8')
        assert.match(turtleSrc, /rayAtClient\(clientX,\s*clientY\)\s*\{[\s\S]*?this\._view\(\)\?\.rayAt\?\.\(clientX,\s*clientY\)/)

        const fakeStage = makeOrthoStage({}, CANVAS_RECT)
        const reframe = { position: [15, -10, 0], rotation: Versor.raw(1, 0, 0, 0) }
        const mapping = viewMapping(reframe, fakeStage)
        const pt = worldToClient(115, -60, CANVAS_RECT)
        const ray = mapping.rayAt(pt.x, pt.y)
        assert.ok(ray)
        assert.ok(near3(ray.origin, [100, -50, 200], 1e-2), 'reframe must invert back into world space')
        assert.ok(near3(ray.direction, [0, 0, -1], 1e-6))
        assert.equal(mapping.rayAt(10, 10), null, 'coordinates outside offset canvas rect must return null')
    })

    test('catalyst loop 5 / fw 100 / rt | / end: 10 canvas samples -> 0 doc changes, exact 72 deg pentagon cue, Escape restores Lamp, real Tab and Enter bindings commit 1 edit', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor)

        h.setLiveLine(1)
        h.playCues.refreshLamp()
        assert.ok(h.cues.has('core-walk-lamp'), 'Lamp should be visible on the admitted loop before spatial audition')

        h.clearing.faces.spatial.refresh()
        const armed = h.clearing.faces.audition.read()
        assert.equal(armed.armed, true)
        assert.equal(armed.visible, false)
        assert.ok(near3(armed.entryPose.position, [100, 0, 0]), 'entry SE3 must come from first rt sighting (100,0,0), not terminal (500,0,0)')
        assert.deepEqual(armed.entryPose.rotation, { w: 1, x: 0, y: 0, z: 0 })

        h.canvas.emit('pointermove', { target: h.view.dom, clientX: 220, clientY: 180, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, false, 'pointermove over editor DOM must be ignored')

        for (let i = 1; i <= 10; i++) {
            const pt = h.clientForRightTurn(50 + i * 2.2)
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        }
        assert.equal(h.frames.size, 1, '10 rapid pointermoves must coalesce into a single rAF')
        h.flushFrames()

        assert.equal(h.docChanges.length, 0, '10 samples must produce zero CM6 document mutations')
        assert.equal(h.view.state.doc.toString(), src)
        assert.equal(h.spatialAmbientReads, 0, 'slot audition must never read shared spatialAmbient()')

        const aud = h.clearing.faces.audition.read()
        assert.equal(aud.visible, true)
        assert.equal(aud.lastText, '72')
        assert.equal(h.clearing.faces.proposal.read().proposal.ghostText, '72')
        assert.equal(h.clearing.faces.proposal.read().proposal.meta.mode, 'audition')

        const cue = h.cues.get('slot-audition')
        assert.ok(cue, 'slot-audition play cue must be published')
        assert.equal(cue.kind, 'slot-audition')
        assert.equal(cue.segments.length, 5, 'whole counterfactual pentagon must show all 5 sides')
        assert.ok(cue.removed.length >= 1, 'removed straight reference ink must be distinguished')
        const guide = cue.layers.find(layer => layer.kind === 'measure-layer')
        assert.equal(guide.measure.kind, 'heading')
        assert.equal(guide.measure.turn, cue.turns[0])
        assert.equal(cue.layers.some(l => ['anchor-layer', 'turn-layer'].includes(l.kind)), false)
        assert.deepEqual(cue.layers.at(-1).heads, [guide.measure.head])
        assert.ok(near3(guide.measure.head.position, [100, 0, 0]))
        assert.ok(near3(guide.measure.head.forward, cue.turns[0].end))
        const proposalInk = cue.layers.find(layer => layer.kind === 'stroke-layer' && layer.tone === 'wet')
        assert.equal(proposalInk.segments.length, 4, 'the shared first leg stays in the walk, not in the preview')
        assert.deepEqual(proposalInk.segments[0].from, [100,0,0])
        assert.equal(cue.turns.length, 5)
        assert.ok(near3(cue.anchors[0].position, [100, 0, 0]), 'pivot anchor must sit at entry SE3')
        assert.equal(h.cues.has('core-walk-lamp'), false, 'matching buffer Lamp must be suppressed while audition is visible')
        assert.equal(h.cues.has('proposal'), false, 'ordinary text-only Proposal must not double-publish a proposal cue')

        h.clearing.handleEscape(h.view.dom, { inEditor: true })
        assert.equal(h.clearing.faces.audition.read().armed, false)
        assert.equal(h.clearing.faces.audition.read().visible, false)
        assert.equal(h.cues.has('slot-audition'), false)
        assert.ok(h.cues.has('core-walk-lamp'), 'Escape must restore current Lamp via refreshLamp()')
        assert.equal(h.docChanges.length, 0)

        h.clearing.faces.spatial.refresh()
        const pt72 = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 0 })
        h.flushFrames()
        const pt45 = h.clientForRightTurn(45)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt45.x, clientY: pt45.y, buttons: 0 })
        assert.equal(h.frames.size, 1, 'unseen queued rAF sample pending')

        assert.equal(h.pressKey('Tab'), true, 'real Tab keymap binding must commit displayed audition sample')
        assert.equal(h.docChanges.length, 1, 'Tab accept must produce exactly one undoable CM6 edit')
        assert.equal(h.view.state.doc.toString(), 'loop 5 do\n  fw 100\n  rt 72\nend', 'Tab must commit displayed 72, never unseen queued 45')
        assert.equal(h.clearing.faces.audition.read().armed, false)
        assert.equal(h.cues.has('slot-audition'), false)

        const hEnter = makeAuditionHarness(src, cursor)
        hEnter.clearing.faces.spatial.refresh()
        hEnter.canvas.emit('pointermove', { target: hEnter.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 0 })
        hEnter.flushFrames()
        hEnter.canvas.emit('pointermove', { target: hEnter.canvas, clientX: pt45.x, clientY: pt45.y, buttons: 0 })
        assert.equal(hEnter.pressKey('Enter'), true, 'real Enter keymap binding must commit displayed audition sample in place')
        assert.equal(hEnter.docChanges.length, 1, 'Enter accept must produce exactly one undoable CM6 edit')
        assert.equal(hEnter.view.state.doc.toString(), 'loop 5 do\n  fw 100\n  rt 72\nend')
    })

    test('external Escape owners cause zero side effects on visible audition or its proposal', () => {
        const src = 'fw 100\nrt '
        const h = makeAuditionHarness(src, src.length)
        h.clearing.faces.spatial.refresh()
        h.clearing.faces.audition.sampleRay({ origin: [150, -50, 50], direction: [0, 0, -1] })
        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.clearing.faces.proposal.read().phase, 'proposed')

        const extInput = { tagName: 'INPUT', closest() { return this } }
        assert.equal(h.clearing.handleEscape(extInput), false)
        assert.equal(h.clearing.faces.audition.read().armed, true)
        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.clearing.faces.proposal.read().phase, 'proposed')

        h.turtle.moonState = { grabbing: true }
        assert.equal(h.clearing.handleEscape(h.view.dom, { inEditor: true }), false)
        assert.equal(h.clearing.faces.audition.read().visible, true)

        h.turtle.moonState = { comparing: true }
        assert.equal(h.clearing.handleEscape(null), false)
        assert.equal(h.clearing.faces.audition.read().visible, true)

        h.turtle.moonState = {}
        assert.equal(h.clearing.faces.proposal.handleTab(), true)
        assert.equal(h.view.state.doc.toString(), 'fw 100\nrt 45')
        h.clearing.dispose()
    })


    test('a zoom drops the displayed aim and queued ray but the next sample can use the new pivot', () => {
        const src = 'fw anchor.x\nrt '
        const h = makeAuditionHarness(src, src.length, { admit: false })
        const lens = n => ({ status: 'ready', width: 800, height: 600,
            worldToView: new Array(16).fill(0), projection: new Array(16).fill(n) })
        let shown = { status: 'unavailable' }, live = lens(1)
        const watchers = new Set()
        h.turtle.onViewFrame = fn => { watchers.add(fn); return () => watchers.delete(fn) }
        h.turtle.lastView = () => shown
        h.turtle.viewSnapshot = () => live
        h.turtle.ambientsSnapshot = () => [{ name: 'anchor', position: [(shown.projection?.[0] ?? 0)*50,0,0],
            rotation: Versor.raw(1,0,0,0) }]
        const sample = () => {
            const pt = worldToClient(120,-40)
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        }
        const aud = h.clearing.faces.audition
        h.clearing.faces.spatial.refresh()
        sample()
        h.flushFrames()
        assert.equal(aud.read().visible, false, 'a live stage cannot lend a missing displayed projection')
        shown = live
        sample()
        h.flushFrames()
        assert.equal(aud.read().entryPose.position[0], 50)
        assert.ok(aud.read().visible)
        sample()
        live = lens(2)
        assert.equal(aud.sampleRay({ origin: [130,0,10], direction: [0,0,-1] }), false)
        shown = live
        for (const fn of [...watchers]) fn({ view: shown })
        h.flushFrames()
        assert.equal(h.cues.has('slot-audition'), false)
        assert.equal(h.clearing.faces.proposal.read().phase, 'idle')
        sample()
        h.flushFrames()
        assert.ok(aud.read().visible)
        assert.equal(aud.read().entryPose.position[0], 100)
        h.clearing.dispose()
        assert.equal(watchers.size, 0)
    })
    test('a bare turn previews and commits the same audition, including its argument separator', () => {
        const src = 'loop 5 do\n  fw 100\n  rt\nend'
        const h = makeAuditionHarness(src, src.indexOf('rt') + 2)
        h.clearing.faces.spatial.refresh()
        const pt = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().lastText, ' 72')
        assert.equal(h.pressKey('Enter'), true)
        assert.equal(h.view.state.doc.toString(), 'loop 5 do\n  fw 100\n  rt 72\nend')
        assert.equal(h.docChanges.length, 1)
    })

    test('delayed rAF from session A cannot clobber session B rafId/pendingPoint or publish stale cues', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor)
        h.clearing.faces.spatial.refresh()

        const ptA = h.clientForRightTurn(45)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: ptA.x, clientY: ptA.y, buttons: 0 })
        const leakedA = [...h.frames.values()][0]
        assert.ok(typeof leakedA === 'function')

        h.clearing.faces.audition.retire()
        h.clearing.faces.spatial.refresh()
        const ptB = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: ptB.x, clientY: ptB.y, buttons: 0 })
        const callbackB = [...h.frames.values()][0]
        assert.ok(typeof callbackB === 'function')

        leakedA()
        callbackB()

        assert.equal(h.clearing.faces.audition.read().visible, true, 'session B must stay intact after leaked A runs')
        assert.equal(h.clearing.faces.audition.read().lastText, '72')
        assert.equal(h.cues.has('slot-audition'), true)

        h.setBuffer('buf-b', 'fw 10')
        leakedA()
        callbackB()
        assert.equal(h.cues.has('slot-audition'), false)
        assert.equal(h.clearing.faces.audition.read().visible, false)
    })

    test('armed-not-visible audition yields to foreign proposal, pointer drag, and Hand grab', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor)
        h.clearing.faces.spatial.refresh()

        const pt72 = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 1 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, false, 'pointermove during drag (buttons !== 0) must yield')

        h.turtle.moonState.grabbing = true
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, false, 'pointermove while Hand is grabbing must yield')
        h.turtle.moonState.grabbing = false

        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 0 })
        const queuedCanvasCb = [...h.frames.values()][0]
        assert.ok(typeof queuedCanvasCb === 'function')

        h.clearing.faces.proposal.propose({
            id: 'completion:test',
            kind: 'completion',
            anchor: { from: cursor, to: cursor },
            ghostText: '90',
            replacement: '90',
            cue: null,
            epochs: [],
            context: { docRevision: 0, selectionSignature: `${cursor}-${cursor}`, bufferId: 'buf-a' },
        })
        assert.equal(h.clearing.faces.audition.read().armed, false, 'foreign proposal must retire armed-not-visible audition')
        queuedCanvasCb()
        assert.equal(h.clearing.faces.proposal.read().proposal?.kind, 'completion', 'delayed canvas rAF must not hijack newer foreign proposal')
        assert.equal(h.cues.has('slot-audition'), false)
    })

    test('Lamp suppression only affects the matching buffer and never suppresses flash or another buffer', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor, { bufferId: 'buf-a', admit: false })
        h.admitDoc('buf-other', src)
        h.cues.set('core-change-flash', { kind: 'change-flash' })

        const otherPlayCues = createPlayCues({
            turtle: h.turtle,
            controls: {
                admitted: () => ({
                    addr: 'buf-other',
                    place: 'core',
                    slot: 'live',
                    code: src,
                    source: { docId: 'buf-other', sourceRev: 1 },
                }),
            },
            treeOf: () => parseProgram(src),
            readLiveDoc: () => ({ id: 'buf-other', text: src, selections: [{ line: 1, endLine: 1 }] }),
            key: 'other',
            isLampSuppressed: (admitted) => {
                const s = h.clearing.faces.audition.read()
                return s.visible === true && s.bufferId === admitted.addr
            },
            now: () => 100,
            reducedMotion: () => true,
        })
        otherPlayCues.refreshLamp()
        assert.ok(h.cues.has('other-walk-lamp'), 'other buffer Lamp should be visible')

        h.clearing.faces.spatial.refresh()
        const pt = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        otherPlayCues.refreshLamp()

        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.clearing.faces.audition.read().bufferId, 'buf-a')
        assert.equal(h.cues.has('other-walk-lamp'), true, 'non-matching buffer Lamp must not be suppressed')
        assert.equal(h.cues.has('core-change-flash'), true, 'change flash must never be suppressed')
        otherPlayCues.dispose()
    })

    test('stale, readOnly, moved-selection, or replacement-mismatched commits reject cleanly and proposal.clear retires audition', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor)
        h.clearing.faces.spatial.refresh()
        const pt = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()

        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.cues.has('slot-audition'), true)

        h.clearing.faces.proposal.clear()
        assert.equal(h.clearing.faces.audition.read().armed, false, 'proposal.clear must retire visible audition')
        assert.equal(h.cues.has('slot-audition'), false, 'proposal.clear must clear slot-audition cue')

        h.clearing.faces.spatial.refresh()
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        h.view.state.readOnly = true
        h.pressKey('Tab')
        assert.equal(h.docChanges.length, 0, 'readOnly commit must perform 0 CM6 edits')
        h.view.state.readOnly = false

        h.clearing.faces.spatial.refresh()
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        h.view.state.selection = { main: { from: cursor - 1, to: cursor, head: cursor, anchor: cursor - 1 } }
        h.pressKey('Tab')
        assert.equal(h.docChanges.length, 0, 'non-empty selection commit must perform 0 CM6 edits')
        h.view.state.selection = { main: { from: cursor, to: cursor, head: cursor, anchor: cursor } }

        h.clearing.faces.spatial.refresh()
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        h.view.state.doc.toString = () => 'loop 5 do\n  fw 999\n  rt \nend'
        h.pressKey('Tab')
        assert.equal(h.docChanges.length, 0, 'drifted doc commit must perform 0 CM6 edits')
        assert.equal(h.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(h.clearing.faces.audition.read().armed, false)
        assert.equal(h.cues.has('slot-audition'), false)

        const stage = makeOrthoStage({}, CANVAS_RECT)
        const aud = createSlotAudition({
            turtle: {
                rayAtClient: (x, y) => viewMapping(null, stage).rayAt(x, y),
                setCue() {},
            },
            proposalField: null,
            now: () => 100,
            reducedMotion: () => true,
        })
        const open = openSlotAt(src, cursor)
        const armed = aud.arm({ bufferId: 'buf-a', docRevision: 3, head: cursor, docText: src, open })
        assert.equal(armed.ok, true)
        assert.equal(aud.sampleClient(pt.x, pt.y), true)
        const validArgs = {
            bufferId: 'buf-a',
            docRevision: 3,
            from: cursor,
            to: cursor,
            docText: src,
            generation: aud.state.generation,
            expectedText: '',
            replacement: '72',
        }
        assert.equal(aud.validateCommit(validArgs), true)
        assert.equal(aud.validateCommit({ ...validArgs, bufferId: 'buf-b' }), false)
        assert.equal(aud.validateCommit({ ...validArgs, docRevision: 4 }), false)
        assert.equal(aud.validateCommit({ ...validArgs, generation: validArgs.generation + 1 }), false)
        assert.equal(aud.validateCommit({ ...validArgs, expectedText: '9' }), false)
        assert.equal(aud.validateCommit({ ...validArgs, from: cursor - 1 }), false)
        assert.equal(aud.validateCommit({ ...validArgs, docText: 'loop 5 do\n  fw 99\n  rt \nend' }), false)
        assert.equal(aud.validateCommit({ ...validArgs, replacement: '45' }), false)
        aud.dispose()
    })

    test('a reached primitive aims from its own entry pose regardless of nesting', () => {
        for (const body of [
            'fw 100\nrt ',
            'when 1 do\n  fw 100\n  rt \nend',
            'as B do\n  fw 100\n  rt \nend',
            'def leg() do\n  fw 100\n  rt \nend\nleg()',
            'def leg len do\n  fw len\n  rt \nend\nleg 100',
            'def leg len do\n  fw len\n  rt \nend\ndef walk do\n  when 1 do\n    leg 100\n  end\nend\nas B do\n  walk\nend',
        ]) {
            const cursor = body.indexOf('rt ') + 3
            const h = makeAuditionHarness(body, cursor, { admit: false })
            h.clearing.faces.spatial.refresh()
            const armed = h.clearing.faces.audition.read()
            assert.equal(armed.armed, true, body)
            assert.ok(near3(armed.entryPose.position, [100, 0, 0]), body)
            const pt = h.clientForRightTurn(72)
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
            h.flushFrames()
            assert.equal(h.clearing.faces.audition.read().lastText, '72', body)
            assert.equal(h.docChanges.length, 0)
            assert.equal(h.pressKey('Tab'), true, body)
            assert.equal(h.view.state.doc.toString(), body.replace('rt ', 'rt 72'), body)
            assert.equal(h.docChanges.length, 1)
            h.clearing.dispose()
        }
    })

    test('one source edit varies every visit, not just the one used for aiming', () => {
        const src = 'def leg len do\n  fw len\n  rt \nend\nloop 5 do\n  leg 100\nend'
        const h = makeAuditionHarness(src, src.indexOf('rt ') + 3)
        h.clearing.faces.spatial.refresh()
        const pt = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        const cue = h.cues.get('slot-audition')
        assert.equal(cue.turns.length, 5)
        assert.ok(near3(cue.anchors[0].position, [100, 0, 0]))
        assert.ok(near3(cue.segments.at(-1).to, [0, 0, 0]))
        assert.equal(h.docChanges.length, 0)
        assert.equal(h.pressKey('Enter'), true)
        assert.equal(h.view.state.doc.toString(), src.replace('rt ', 'rt 72'))
        assert.equal(h.docChanges.length, 1)
        h.clearing.dispose()
    })

    test('distance is the first leg; moving normal to it updates only the thread to the hand', () => {
        const src = 'loop 5 do\n  fw \nend'
        const h = makeAuditionHarness(src, src.indexOf('fw ') + 3)
        h.clearing.faces.spatial.refresh()
        const point = y => {
            const pt = worldToClient(35, y)
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
            h.flushFrames()
            const cue = h.cues.get('slot-audition')
            assert.equal(cue.segments.length, 5)
            assert.deepEqual(cue.layers.map(l => l.kind), ['stroke-layer', 'measure-layer', 'head-layer'])
            assert.ok(near3(cue.layers.at(-1).heads[0].position, [35, 0, 0]))
            return cue.layers.at(-2)
        }
        const first = point(20)
        assert.equal(first.measure.kind, 'distance')
        assert.ok(near3(first.measure.to, [35,0,0]))
        assert.ok(near3(first.aim.foot, [35,0,0]))
        assert.ok(near3(first.aim.hit, [35,20,0]))
        const proposal = h.clearing.faces.proposal.read().proposal
        const next = point(45)
        assert.equal(next.measure, first.measure)
        assert.equal(h.clearing.faces.proposal.read().proposal, proposal)
        assert.ok(near3(next.aim.hit, [35,45,0]))
        const thread = layer => {
            const point = ([x, y]) => [x, y]
            const lines = []
            layer.paint({
                now: 100, projectPoint: point, project: (a, b) => [point(a), point(b)],
                sink: { strokePolyline: (runs, _, opts) => { if (opts?.dash) lines.push(...runs) } },
            })
            return lines
        }
        const [[foot, tip]] = thread(next)
        assert.ok(Math.abs(foot[0] - 35) < 1e-6 && Math.abs(foot[1] - 5) < 1e-6)
        assert.ok(Math.abs(tip[1] - thread(first)[0][1][1] - 25) < 1e-6)
        assert.deepEqual(thread(point(2)), [], 'no thread when the pointer rests on the leg')
        assert.equal(h.docChanges.length, 0)
        h.clearing.dispose()
    })

    test('the same rule carries a distance through a rotated call in a different actor', () => {
        const src = 'def leg do\n  fw \nend\nfw 100\nrt 90\nas B do\n  leg\nend'
        const h = makeAuditionHarness(src, src.indexOf('fw ') + 3)
        h.clearing.faces.spatial.refresh()
        const { entryPose } = h.clearing.faces.audition.read()
        assert.ok(near3(entryPose.position, [100, 0, 0]))
        const pt = worldToClient(100, -35)
        h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().lastText, '35')
        assert.equal(h.pressKey('Tab'), true)
        assert.equal(h.landings.length, 1)
        assert.equal(h.landings[0].source, h.view.state.doc.toString())
        const held = h.landings[0].cue
        const guide = held.layers.find(l => l.kind === 'measure-layer')
        assert.equal(guide.aim, null)
        const accepted = held.yieldLight(300)
        assert.equal(accepted.layers.find(l => l.kind === 'measure-layer').aim, null)
        assert.deepEqual(accepted.layers.at(-1).heads, [guide.measure.head])
        assert.equal(accepted.layers.at(-1).envelope.intensity(300), held.envelope.intensity(300))
        assert.equal(h.view.state.doc.toString(), src.replace('fw ', 'fw 35'))
        h.clearing.dispose()
    })

    test('the chosen visit moves the pivot and invalidates the old sample, not the source', () => {
        const src = 'def leg len do\n  fw len\n  rt \nend\nleg 100\nleg 40'
        const h = makeAuditionHarness(src, src.indexOf('rt ') + 3)
        const { spatial, audition, witness } = h.clearing.faces
        const aim = (degrees, x) => {
            const pt = h.clientForRightTurn(degrees, 80, [x, 0, 0])
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        }
        spatial.refresh()
        witness.inspectSource(src.replace('leg 40', 'leg 60'), 3)
        witness.stepVisit(1)
        assert.equal(audition.read().entryPose.position[0], 100, 'another recording cannot move this aim')
        witness.inspectSource(src, 3)
        assert.equal(audition.read().entryPose.position[0], 100)
        aim(45, 100)
        h.flushFrames()
        assert.equal(audition.read().lastText, '45')
        aim(25, 100)
        assert.equal(witness.stepVisit(1), true)
        h.flushFrames()
        assert.equal(audition.read().entryPose.position[0], 140)
        assert.equal(audition.read().visible, false)
        assert.equal(audition.read().lastText, null)
        assert.equal(h.cues.has('slot-audition'), false)
        assert.equal(h.docChanges.length, 0)
        aim(72, 140)
        h.flushFrames()
        assert.equal(audition.read().lastText, '72')
        assert.equal(h.pressKey('Tab'), true)
        assert.equal(h.view.state.doc.toString(), src.replace('rt ', 'rt 72'))
        h.clearing.dispose()
    })

    test('no primitive visit means no aim, even when a surrounding block or a namesake definition ran', () => {
        for (const [doc, marker] of [
            ['loop 0 do\n  fw 100\n  rt \nend', 'rt '],
            ['when 0 do\n  fw 100\n  rt \nend', 'rt '],
            ['def leg() do\n  fw 100\n  rt \nend', 'rt '],
            ['def rt do\n  fw 100\nend\nrt ', '\nrt '],
            ['loop 5 do\n  fw 100\n  rt ', 'rt '],
        ]) {
            const h = makeAuditionHarness(doc, doc.indexOf(marker) + marker.length, { admit: false })
            h.clearing.faces.spatial.refresh()
            assert.equal(h.clearing.faces.audition.read().armed, false, `must refuse arming for: ${doc}`)
            assert.equal(h.clearing.faces.audition.read().entryPose, null)
            assert.equal(h.cues.has('slot-audition'), false)
        }
    })

    test('overflow candidate publishes available channels without reusing prior sample segments', () => {
        const src = 'loop 2049 do\n  fw 1\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const cues = new Map()
        const stage = makeOrthoStage({}, CANVAS_RECT)
        const aud = createSlotAudition({
            turtle: {
                rayAtClient: (x, y) => viewMapping(null, stage).rayAt(x, y),
                setCue(key, cue) { if (cue) cues.set(key, cue); else cues.delete(key) },
            },
            proposalField: null,
            caps: { maxCommands: 8192, maxTicks: 256 },
            now: () => 100,
            reducedMotion: () => true,
        })
        const open = openSlotAt(src, cursor)
        const armed = aud.arm({ bufferId: 'buf-ov', docRevision: 1, head: cursor, docText: src, open })
        assert.equal(armed.ok, true)
        assert.ok(near3(armed.entryPose.position, [1, 0, 0]))

        const rad = (-1 * Math.PI) / 180
        const pt = worldToClient(1 + 50 * Math.cos(rad), 50 * Math.sin(rad))
        const ok = aud.sampleClient(pt.x, pt.y)
        assert.equal(ok, true)

        const cue = cues.get('slot-audition')
        assert.ok(cue)
        assert.equal(cue.segmentsOverflow, true)
        assert.equal(cue.segments.length, 0)
        assert.equal(cue.removed.length, 0)
        assert.equal(cue.anchors.length, 1)
        assert.ok(near3(cue.anchors[0].position, [1, 0, 0]))
    })

    test('a live slot keeps keyboard focus through a canvas pan, but never borrows focus from another input', () => {
        const h = makeAuditionHarness('fw ')
        h.view.hasFocus = true
        h.clearing.faces.spatial.refresh()
        const press = (button = 0) => {
            let kept = false
            h.canvas.emit('mousedown', { button, preventDefault: () => { kept = true } })
            return kept
        }
        assert.equal(press(), true)
        assert.equal(press(2), false)
        h.view.hasFocus = false
        assert.equal(press(), false)
        h.view.hasFocus = true
        h.clearing.dispose()
        assert.equal(press(), false)
    })
    test('a pointer arriving before the first world reading keeps just its last position', () => {
        let project
        const h = makeAuditionHarness('rt ', 3, { scheduleWorld: job => { project = job } })
        h.clearing.faces.spatial.refresh()
        for (const degrees of [45, 72]) {
            const pt = h.clientForRightTurn(degrees, 80, [0, 0, 0])
            h.canvas.emit('pointermove', { target: h.canvas, clientX: pt.x, clientY: pt.y, buttons: 0 })
        }
        assert.equal(h.clearing.faces.audition.read().visible, false)
        project()
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().lastText, '72')
        h.clearing.dispose()
    })
    test('entry requires canvas target, but once sweeping stays live across overlays and retires on external pointerdown', () => {
        const src = 'loop 5 do\n  fw 100\n  rt \nend'
        const cursor = src.indexOf('rt ') + 3
        const h = makeAuditionHarness(src, cursor)
        const winListeners = new Map()
        const isCapture = (opts) => (typeof opts === 'boolean' ? opts : Boolean(opts?.capture))
        const win = {
            addEventListener(type, fn, opts = false) {
                const key = `${type}:${isCapture(opts)}`
                if (!winListeners.has(key)) winListeners.set(key, new Set())
                winListeners.get(key).add(fn)
            },
            removeEventListener(type, fn, opts = false) {
                winListeners.get(`${type}:${isCapture(opts)}`)?.delete(fn)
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
        h.canvas.ownerDocument = { defaultView: win }

        h.clearing.faces.spatial.refresh()
        assert.equal(h.clearing.faces.audition.read().armed, true)
        assert.equal(win.listenerCount(), 0, 'window sweep listeners must not attach before canvas entry')

        const pt72 = h.clientForRightTurn(72)
        h.canvas.emit('pointermove', { target: h.view.dom, clientX: pt72.x, clientY: pt72.y, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, false, 'non-canvas target must not start audition')

        const enterEvent = { target: h.canvas, clientX: pt72.x, clientY: pt72.y, buttons: 0 }
        h.canvas.emit('pointermove', enterEvent)
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.clearing.faces.audition.read().lastText, '72')
        assert.ok(win.listenerCount() > 0, 'window sweep listeners attach once audition is visible')

        const pt45 = h.clientForRightTurn(45)
        win.emit('pointermove', { target: h.view.dom, clientX: pt45.x, clientY: pt45.y, buttons: 0 })
        h.flushFrames()
        assert.equal(h.clearing.faces.audition.read().visible, true)
        assert.equal(h.clearing.faces.audition.read().lastText, '45', 'sweeping over editor/deck overlays must keep updating ray audition live')
        assert.equal(h.clearing.faces.proposal.read().proposal.ghostText, '45')

        win.emit('pointerdown', { target: h.view.dom, button: 0 }, true)
        assert.equal(h.clearing.faces.audition.read().armed, false, 'clicking UI outside canvas must retire audition cleanly')
        assert.equal(h.clearing.faces.audition.read().visible, false)
        assert.equal(h.cues.has('slot-audition'), false)
        assert.equal(h.clearing.faces.proposal.read().phase, 'idle')
        assert.equal(win.listenerCount(), 0, 'retire must detach all window sweep listeners')
    })

    test('literal ray auditions keep sample metadata without echoing a duplicate witnessLabel', () => {
        const turn = makeAuditionHarness('lt ')
        turn.clearing.faces.spatial.refresh()
        assert.equal(turn.clearing.faces.audition.sampleRay({ origin: [50, 50, 50], direction: [0, 0, -1] }), true)
        const turnProposal = turn.clearing.faces.proposal.read().proposal
        assert.equal(turnProposal.ghostText, '45')
        assert.equal(turnProposal.meta.sample, '→ 45°')
        assert.equal(turnProposal.meta.witnessLabel, undefined)

        const dist = makeAuditionHarness('fw ')
        dist.clearing.faces.spatial.refresh()
        assert.equal(dist.clearing.faces.audition.sampleRay({ origin: [80, 0, 50], direction: [0, 0, -1] }), true)
        const distProposal = dist.clearing.faces.proposal.read().proposal
        assert.equal(distProposal.ghostText, '80')
        assert.equal(distProposal.meta.sample, '→ 80')
        assert.equal(distProposal.meta.witnessLabel, undefined)
    })
})
