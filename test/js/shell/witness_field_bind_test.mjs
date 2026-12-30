import { test } from "node:test"
import assert from "node:assert/strict"
import { createWitnessLens } from "../../../assets/js/editor/witness-lens.js"
import { createWitnessField } from "../../../assets/js/hooks/shell/witness-field-bind.js"
import { createProposalGhostText } from "../../../assets/js/editor/proposal-ghost-text.js"
import { createProposalField } from "../../../assets/js/hooks/shell/proposal-field-bind.js"
import { createCuePick } from "../../../assets/js/turtling/cue_pick.js"
import { buildWorld } from "../laws/harness.mjs"
import { evaluateCandidate } from "../../../assets/js/turtling/detached_eval.js"
import { projectWitnessView } from "../../../assets/js/editor/witness-field.js"
import { termInspection } from "../../../assets/js/editor/term-focus.js"

function makeFakeCm6() {
    class WidgetType {
        eq() { return false }
        toDOM() { return null }
    }
    const StateEffect = {
        define() {
            const tag = Symbol("effect")
            return {
                of(value) {
                    return {
                        value,
                        is(other) { return other?._tag === this._tag },
                        _tag: tag,
                    }
                },
                _tag: tag,
            }
        },
    }
    const Decoration = {
        none: { kind: "none", items: [] },
        line(spec) {
            return { range(pos) { return { kind: "line", pos, ...spec } } }
        },
        mark(spec) {
            return { range(from, to) { return { kind: "mark", from, to, ...spec } } }
        },
        widget(spec) {
            return { range(pos) { return { kind: "widget", pos, ...spec } } }
        },
        set(items) { return { kind: "set", items } },
    }
    const StateField = { define(config) { return { kind: "field", config } } }
    const EditorView = { decorations: { compute(deps, fn) { return { kind: "decorations", deps, fn } } } }
    const keymap = { of(bindings) { return { kind: "keymap", bindings } } }
    return { Decoration, EditorView, StateEffect, StateField, WidgetType, keymap }
}

function makeFakeView(extension, docText) {
    const fields = extension.filter(e => e?.kind === "field")
    const kms = extension.filter(e => e?.kind === "keymap")
    const values = new Map(fields.map(f => [f, f.config.create()]))
    let dispatchCount = 0
    const lines = docText.split("\n")
    const lineInfo = n => {
        let offset = 0
        for (let i = 1; i < n; i++) offset += lines[i - 1].length + 1
        return { number: n, from: offset, to: offset + lines[n - 1].length, text: lines[n - 1] }
    }
    const lineAt = pos => {
        let offset = 0
        for (let i = 1; i <= lines.length; i++) {
            const end = offset + lines[i - 1].length
            if (pos <= end || i === lines.length) return { number: i, from: offset, to: end, text: lines[i - 1] }
            offset = end + 1
        }
        return lineInfo(1)
    }
    const contentDOM = {
        tagName: "DIV",
        isContentEditable: true,
        closest(sel) { return sel === ".cm-editor" ? dom : null },
    }
    const dom = {
        ownerDocument: {
            createElement(tag) {
                const attrs = new Map()
                return {
                    tag,
                    className: "",
                    dataset: {},
                    textContent: "",
                    isConnected: true,
                    setAttribute(k, v) { attrs.set(k, String(v)) },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
                }
            },
        },
        contains(el) { return el === this || el === contentDOM },
        closest(sel) { return sel === ".cm-editor" ? this : null },
    }
    const state = {
        doc: {
            length: docText.length,
            lines: lines.length,
            line: lineInfo,
            lineAt,
            toString: () => docText,
        },
        field(f) { return values.has(f) ? values.get(f) : undefined },
    }
    const view = {
        dom,
        contentDOM,
        destroyed: false,
        state,
        get dispatchCount() { return dispatchCount },
        dispatch(tr) {
            dispatchCount += 1
            const effects = tr.effects == null ? [] : (Array.isArray(tr.effects) ? tr.effects : [tr.effects])
            for (const f of fields) values.set(f, f.config.update(values.get(f), { effects }))
        },
        decorations() {
            return { items: fields.flatMap(f => f.config.provide(f).fn(state)?.items ?? []) }
        },
        press(key) {
            for (const km of kms) {
                const entry = km?.bindings?.find(b => b.key === key)
                if (entry) return entry.run(view)
            }
            return false
        },
    }
    return view
}


const RECURSIVE_TREE = [
    "def branch(size) do",
    "  when size >= 10 do",
    "    fw size",
    "    lt 90",
    "    branch(size / 2)",
    "  end",
    "end",
    "branch(40)",
].join("\n")

test("Code->Drawing ladder steps recursion depth + live vars across CM6 lens without hidden Alt chords or bare-click proposal commits", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const reveals = []
    const commits = []
    const cuePick = createCuePick({
        pickTime: (_pt, _radius, filter) => {
            for (const track of scheduler.ghosts.sampleSpan(0, 1000)) {
                const candidate = {
                    ghostId: track.id,
                    tMs: track.samples?.[0]?.tMs ?? 0,
                    voice: track.voice,
                    pick: track.pick,
                    group: track.group,
                    meta: track.meta,
                }
                if (!filter || filter(candidate)) return candidate
            }
            return null
        },
        hasGhosts: () => scheduler.ghosts.size > 0,
        isHeld: () => true,
        isHandGrabbing: () => false,
        setGhostHover: () => {},
    })
    const cues = new Map()
    const turtle = {
        scheduler,
        setCue(key, cue) { cues.set(key, cue) },
        setGhostPickHandler(voice, handler, opts) { return cuePick.setHandler(voice, handler, opts) },
    }

    const cm6 = makeFakeCm6()
    let wf = null
    const lens = createWitnessLens(cm6, {
        onInspect: () => wf?.inspectSource(RECURSIVE_TREE, 3, { docRevision: 1 }).ok === true,
        onStep: delta => wf?.stepVisit(delta) === true,
    })
    const view = makeFakeView(lens.extension, RECURSIVE_TREE)
    wf = createWitnessField({
        turtle,
        viewOf: () => view,
        witnessLens: lens,
        onRevealLine: info => reveals.push(info),
    })

    assert.equal(view.press("Alt-i"), false, "witness lens must not install hidden Alt-i chord")
    assert.equal(view.press("Alt-]"), false, "witness lens must not install hidden Alt-] chord")
    assert.equal(view.press("Alt-["), false, "witness lens must not install hidden Alt-[ chord")
    assert.equal(wf.inspectSource(RECURSIVE_TREE, 3).ok, true)
    assert.equal(wf.state.phase, "active")
    assert.equal(wf.state.visits.length, 3)

    assert.deepEqual(cues.get("witness").segments, [{ from: [0, 0, 0], to: [40, 0, 0] }])
    assert.equal(scheduler.ghosts.size, 0, "inspection must not add a second pick target")

    const w1 = view.decorations().items[0].widget.toDOM(view)
    assert.equal(w1.dataset.stale, "false")
    assert.ok(w1.textContent.includes("[1/3]"))
    assert.ok(w1.textContent.includes("depth 1"))
    assert.ok(w1.textContent.includes("size = 40"))
    assert.ok(w1.textContent.includes("depth 1..3"))

    const propField = createProposalField({
        turtle,
        onCommitEdit: edit => commits.push(edit),
    })
    propField.proposeCandidate("fw 40", {}, { id: "p-win", ghostText: "fw 40", anchor: { from: 0, to: 0 } })
    const click = cuePick.pointerDown([20, 0], { pointerId: 1 })
    assert.equal(click.claimed, false, "bare canvas click on potential ghost must not mutate code")
    assert.equal(commits.length, 0, "pointing at canvas must never silently commit a proposal")
    propField.dispose()

    assert.equal(wf.stepVisit(1), true)
    const w2 = view.decorations().items[0].widget.toDOM(view)
    assert.ok(w2.textContent.includes("[2/3]"))
    assert.ok(w2.textContent.includes("depth 2"))
    assert.ok(w2.textContent.includes("size = 20"))

    assert.equal(wf.stepVisit(1), true)
    const w3 = view.decorations().items[0].widget.toDOM(view)
    assert.ok(w3.textContent.includes("[3/3]"))
    assert.ok(w3.textContent.includes("depth 3"))
    assert.ok(w3.textContent.includes("size = 10"))

    wf.dispose()
    assert.equal(cues.get("witness"), null)
    assert.equal(lens.read(view), null)
})

test("Drawing->Code pickWorldPoint jumps to exact recursive twig and cycles geometric ties on repeated loops", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const reveals = []
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const view = makeFakeView(lens.extension, RECURSIVE_TREE)
    const wf = createWitnessField({
        turtle: { scheduler },
        viewOf: () => view,
        witnessLens: lens,
        onRevealLine: info => reveals.push(info),
    })

    wf.inspectSource(RECURSIVE_TREE, 8, { docRevision: 1 })
    assert.equal(wf.state.line, 8)

    assert.equal(wf.pickWorldPoint([35, 20, 0], { maxDist: 1 }), true)
    assert.equal(wf.state.line, 3)
    assert.equal(wf.state.selectedSighting.callDepth, 3)
    assert.equal(wf.state.selectedSighting.vars.size, 10)
    assert.equal(reveals.length, 1)
    assert.equal(reveals[0].line, 3)

    const repeated = ["loop 2 do", "  fw 20", "  fw -20", "end"].join("\n")
    const view2 = makeFakeView(lens.extension, repeated)
    const wf2 = createWitnessField({
        turtle: { scheduler },
        viewOf: () => view2,
        witnessLens: lens,
    })
    assert.equal(wf2.inspectSource(repeated, 1, { docRevision: 1 }).ok, true)
    assert.equal(wf2.pickWorldPoint([10, 0, 0], { maxDist: 0.5 }), true)
    const firstSeq = wf2.state.selectedSighting.seq
    assert.ok(wf2.state.tieSeqs.length >= 2)
    assert.ok(view2.decorations().items[0].widget.toDOM(view2).textContent.includes("ties"))

    assert.equal(wf2.pickWorldPoint([10, 0, 0], { maxDist: 0.5 }), true)
    assert.notEqual(wf2.state.selectedSighting.seq, firstSeq, "repeated pick cycles geometric ties")

    wf.dispose()
    wf2.dispose()
})

test("basis drift and doc drift strip live values in both binder and lens independently, and identical paint skips CM6 dispatch", () => {
    let cue
    const turtle = { setCue(_, next) { cue = next } }
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const view = makeFakeView(lens.extension, RECURSIVE_TREE)
    const wf = createWitnessField({ turtle, viewOf: () => view, witnessLens: lens })

    const res = wf.inspectSource(RECURSIVE_TREE, 3, { docRevision: 1 })
    assert.equal(res.ok, true)
    const dispatches = view.dispatchCount
    lens.paint(view, lens.read(view))
    assert.equal(view.dispatchCount, dispatches, "identical lens paint must not dispatch a CM6 transaction")

    assert.equal(wf.onContextChange({ docRevision: 2 }), true)
    assert.equal(wf.state.phase, "stale")
    assert.equal(cue, null, "stale witness clears 3D highlight")
    const staleDom = view.decorations().items[0].widget.toDOM(view)
    assert.equal(staleDom.dataset.stale, "true")
    assert.ok(staleDom.textContent.includes(`as of ${res.result.basis.digest.slice(0, 8)}`))
    assert.equal(staleDom.textContent.includes("size = 40"), false, "stale lens must never display ungrounded live values")
    assert.equal(wf.stepVisit(1), false)
    assert.equal(wf.pickWorldPoint([35, 20, 0]), false)

    lens.paint(view, {
        line: 3,
        visitIndex: 0,
        visitCount: 1,
        label: "size = 999",
        basisDigest: "aaaa1111bbbb2222",
        liveBasisDigest: "cccc3333dddd4444",
        stale: false,
    })
    const mismatchDom = view.decorations().items[0].widget.toDOM(view)
    assert.equal(mismatchDom.dataset.stale, "true", "lens independently refuses mismatched liveBasisDigest")
    assert.equal(mismatchDom.textContent.includes("999"), false)

    wf.dispose()
    const fallback = createWitnessLens()
    assert.deepEqual(fallback.extension, [])
    assert.equal(fallback.read(null), null)
})

test("ProposalField inherits Taproot B witness intelligence on fresh proposals and strips it when stale", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    const ghostText = createProposalGhostText(cm6)
    const view = makeFakeView(ghostText.extension, RECURSIVE_TREE)
    const field = createProposalField({
        turtle: { scheduler },
        viewOf: () => view,
        ghostText,
    })

    const res = field.proposeCandidate(
        RECURSIVE_TREE,
        { focus: { line: 3, endLine: 3 }, witness: true },
        {
            id: "prop-intel",
            kind: "peer-fork",
            ghostText: "fw size",
            anchor: { from: 0, to: 0 },
            context: { docRevision: 1 },
        },
    )
    assert.equal(res.ok, true)
    assert.ok(res.result.witness)
    const freshEl = view.decorations().items[0].widget.toDOM(view)
    assert.equal(freshEl.dataset.stale, "false")
    assert.ok(freshEl.textContent.includes("depth 1"))
    assert.ok(freshEl.textContent.includes("size = 40"))
    assert.ok(freshEl.textContent.includes("3 visits"))

    field.onContextChange({ docRevision: 2 })
    const staleEl = view.decorations().items[0].widget.toDOM(view)
    assert.equal(staleEl.dataset.stale, "true")
    assert.equal(staleEl.textContent.includes("size = 40"), false, "stale proposal strips live witness values")
    assert.ok(staleEl.textContent.includes(`as of ${res.result.basis.digest.slice(0, 8)}`))

    field.dispose()
})

test("revealLine re-entrancy preserves tieSeqs, zero-ghost witness picks via cue_pick, and overlapping witness sighting inspects without committing live potential", async () => {
    const { createClearing, resolveClearingEscapeOwner } = await import("../../../assets/js/hooks/shell/clearing.js")
    const { nearestSightingProjected } = await import("../../../assets/js/turtling/witness.js")

    assert.equal(resolveClearingEscapeOwner({ isHandGrabbing: true, inEditor: true, proposalPhase: "proposed", witnessPhase: "active" }), "hand-grab")
    assert.equal(resolveClearingEscapeOwner({ target: { tagName: "INPUT" }, proposalPhase: "proposed", witnessPhase: "active" }), "editor-input")
    assert.equal(resolveClearingEscapeOwner({ isMoonlightHeld: true, proposalPhase: "proposed", witnessPhase: "active" }), "moonlight")
    assert.equal(resolveClearingEscapeOwner({ isMoonlightHeld: true, inEditor: true, proposalPhase: "proposed", witnessPhase: "active" }), "proposal")
    assert.equal(resolveClearingEscapeOwner({ proposalPhase: "proposed", witnessPhase: "active" }), "proposal")
    assert.equal(resolveClearingEscapeOwner({ proposalPhase: "idle", witnessPhase: "active" }), "witness")
    assert.equal(resolveClearingEscapeOwner({ proposalPhase: "idle", witnessPhase: "idle" }), null)

    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    const cuePick = createCuePick({
        pickTime: (_pt, _radius, filter) => {
            for (const track of scheduler.ghosts.sampleSpan(0, 1000)) {
                const candidate = {
                    ghostId: track.id,
                    tMs: track.samples?.[0]?.tMs ?? 0,
                    voice: track.voice,
                    pick: track.pick,
                    group: track.group,
                    meta: track.meta,
                }
                if (!filter || filter(candidate)) return candidate
            }
            return null
        },
        hasGhosts: () => scheduler.ghosts.size > 0,
        isHeld: () => true,
        isHandGrabbing: () => false,
        setGhostHover: () => {},
    })
    const turtle = {
        scheduler,
        moonState: { comparing: false, grabbing: false },
        setGhostPickHandler(voice, handler, opts) { return cuePick.setHandler(voice, handler, opts) },
        lastView: () => ({
            project: ([x, y]) => [x * 2, y * 2],
        }),
    }

    const repeated = ["loop 2 do", "  fw 20", "  fw -20", "end", ""].join("\n")
    let view = null
    const docChanges = []
    const clearing = createClearing({ cm6, turtle, viewOf: () => view })
    view = makeFakeView(clearing.extensions, repeated)
    const origDispatch = view.dispatch
    view.dispatch = tr => {
        if (tr.changes) docChanges.push(tr.changes)
        origDispatch(tr)
        if (tr.selection) {
            const head = tr.selection.anchor
            clearing.onSelection({ main: { from: head, to: head, head } })
        }
    }

    const inspected = clearing.faces.witness.inspectSource(repeated, 5)
    assert.equal(inspected.ok, true)
    assert.equal(clearing.faces.witness.read().selectedSighting, null)
    assert.equal(scheduler.ghosts.size, 0, "inspecting a blank line with no sightings leaves zero ghosts in GhostLedger")

    assert.equal(nearestSightingProjected({ ...inspected.result.witness, basisDigest: "" }, [20, 0], p => p), null)
    assert.equal(nearestSightingProjected(inspected.result.witness, [20, 0], () => null), null)

    const hoverZero = cuePick.hover([20, 0], { type: "pointermove", button: -1 })
    assert.equal(hoverZero.cursor, "pointer", "witness sighting hovers via cue_pick even with zero ghosts in GhostLedger")

    const downZero = cuePick.pointerDown([20, 0], { pointerId: 1, button: 0 })
    assert.equal(downZero.claimed, true, "witness sighting picks via cue_pick even with zero ghosts in GhostLedger")
    const firstSeq = clearing.faces.witness.read().selectedSighting.seq
    const firstTies = clearing.faces.witness.read().tieSeqs
    assert.equal(clearing.faces.witness.read().line, 2)
    assert.ok(firstTies.length >= 2, "re-entrant onSelection during revealLine must not clobber tieSeqs")

    assert.equal(cuePick.pointerDown([20, 0], { pointerId: 2, button: 0 }).claimed, true)
    assert.notEqual(clearing.faces.witness.read().selectedSighting.seq, firstSeq, "second canvas click cycles geometric ties")

    const seqBeforeOverlap = clearing.faces.witness.read().selectedSighting.seq
    clearing.faces.proposal.proposeCandidate(repeated, {}, {
        id: "p-overlap",
        kind: "peer-fork",
        ghostText: "fw 20", replacement: "fw 20",
        anchor: { from: 0, to: 0 },
        context: { docRevision: 0 },
    })
    assert.equal(clearing.faces.proposal.read().phase, "proposed")
    const overlapDown = cuePick.pointerDown([20, 0], { pointerId: 3, button: 0 })
    assert.equal(overlapDown.claimed, true)
    assert.notEqual(
        clearing.faces.witness.read().selectedSighting.seq,
        seqBeforeOverlap,
        "overlapping witness sighting inspects the sighting under a live potential proposal",
    )
    assert.equal(docChanges.length, 0, "overlapping witness click must NEVER edit the document")
    assert.equal(clearing.faces.proposal.read().phase, "proposed", "live proposal stays uncommitted on witness inspection click")

    assert.equal(view.press("Tab"), true, "explicit Tab still commits the live proposal")
    assert.equal(docChanges.length, 1)
    assert.equal(clearing.faces.proposal.read().phase, "idle")

    clearing.faces.proposal.proposeCandidate(repeated, {}, {
        id: "p-esc-ladder",
        kind: "peer-fork",
        ghostText: "fw 20",
        anchor: { from: 0, to: 0 },
        context: { docRevision: 0 },
    })
    assert.equal(clearing.handleEscape(null), true, "first Escape exhales proposal")
    assert.equal(clearing.faces.proposal.read().phase, "idle")
    assert.equal(clearing.faces.witness.read().phase, "active", "witness stays open until second Escape")

    assert.equal(clearing.handleEscape(null), true, "second Escape dismisses witness")
    assert.equal(clearing.faces.witness.read().phase, "idle")
    assert.equal(clearing.handleEscape(null), false)

    clearing.dispose()
    assert.equal(cuePick.pointerDown([20, 0], { pointerId: 4, button: 0 }).claimed, false, "dispose unregisters witness pick handler")
})

test("Escape event-path truth table: owned hand grab cancels first, otherwise focus scope arbitrates without deadlock", async () => {
    const { createClearing } = await import("../../../assets/js/hooks/shell/clearing.js")
    const { isEditingTarget } = await import("../../../assets/js/editor/focus.js")

    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    let grabsCancelled = 0
    let comparisonsReverted = 0
    const moonState = { comparing: true, grabbing: false }
    const turtle = {
        scheduler,
        moonState,
    }

    let view = null
    const clearing = createClearing({ cm6, turtle, viewOf: () => view })
    view = makeFakeView(clearing.extensions, RECURSIVE_TREE)

    function dispatchEscape(target) {
        const event = {
            key: "Escape",
            target,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true },
        }
        // 1. turtle.js capture listener on window
        if (moonState.grabbing) {
            event.preventDefault()
            moonState.grabbing = false
            grabsCancelled += 1
        } else if (moonState.comparing && !event.defaultPrevented && !isEditingTarget(event.target)) {
            event.preventDefault()
            moonState.comparing = false
            comparisonsReverted += 1
        }
        // 2. CodeMirror 6 keymap when focus is inside the editor
        if (!event.defaultPrevented && view.dom.contains(event.target)) {
            if (view.press("Escape")) event.preventDefault()
        }
        // 3. inner.js bubble listener on window
        if (!event.defaultPrevented) {
            if (clearing.handleEscape(event.target)) event.preventDefault()
        }
        return event
    }

    // Row 1 & 2: CM6 focused, comparison held, proposal + witness open, no grab
    assert.equal(clearing.faces.witness.inspectSource(RECURSIVE_TREE, 3).ok, true)
    assert.equal(clearing.faces.proposal.proposeCandidate(RECURSIVE_TREE, {}, {
        id: "esc-p1",
        kind: "tail",
        ghostText: "fw 10",
        anchor: { from: 0, to: 0 },
        context: { docRevision: 0 },
    }).ok, true)

    const e1 = dispatchEscape(view.contentDOM)
    assert.equal(e1.defaultPrevented, true, "Row 1: CM6 Escape with held comparison must dismiss proposal instead of deadlocking")
    assert.equal(clearing.faces.proposal.read().phase, "idle")
    assert.equal(clearing.faces.witness.read().phase, "active", "Row 1: witness stays open on first Escape")
    assert.equal(moonState.comparing, true, "Row 1: comparison stays held")
    assert.equal(comparisonsReverted, 0)

    const e2 = dispatchEscape(view.contentDOM)
    assert.equal(e2.defaultPrevented, true, "Row 2: CM6 Escape with held comparison must dismiss witness instead of deadlocking")
    assert.equal(clearing.faces.witness.read().phase, "idle")
    assert.equal(moonState.comparing, true, "Row 2: comparison stays held")
    assert.equal(comparisonsReverted, 0)

    // Row 3: Pointer captured by hand grab, focus now in CM6
    assert.equal(clearing.faces.witness.inspectSource(RECURSIVE_TREE, 3).ok, true)
    assert.equal(clearing.faces.proposal.proposeCandidate(RECURSIVE_TREE, {}, {
        id: "esc-p2",
        kind: "tail",
        ghostText: "fw 10",
        anchor: { from: 0, to: 0 },
        context: { docRevision: 0 },
    }).ok, true)
    moonState.grabbing = true

    const e3 = dispatchEscape(view.contentDOM)
    assert.equal(e3.defaultPrevented, true)
    assert.equal(grabsCancelled, 1, "Row 3: owned hand grab cancels once")
    assert.equal(moonState.grabbing, false)
    assert.equal(clearing.faces.proposal.read().phase, "proposed", "Row 3: editor proposal stays intact")
    assert.equal(clearing.faces.witness.read().phase, "active", "Row 3: editor witness stays intact")

    // Row 4: Unrelated <input> focused, no grab
    const foreignInput = { tagName: "INPUT", isContentEditable: false, closest: () => null }
    const e4 = dispatchEscape(foreignInput)
    assert.equal(e4.defaultPrevented, false, "Row 4: unrelated <input> keeps Escape")
    assert.equal(clearing.faces.proposal.read().phase, "proposed")
    assert.equal(clearing.faces.witness.read().phase, "active")
    assert.equal(comparisonsReverted, 0)

    // Sanity row: canvas focused, comparison held, no grab -> turtle reverts comparison once
    const canvas = { tagName: "CANVAS", isContentEditable: false, closest: () => null }
    const e5 = dispatchEscape(canvas)
    assert.equal(e5.defaultPrevented, true)
    assert.equal(comparisonsReverted, 1)
    assert.equal(moonState.comparing, false)
    assert.equal(clearing.faces.proposal.read().phase, "proposed")
    assert.equal(clearing.faces.witness.read().phase, "active")

    clearing.dispose()
})

test("moon changes restore the same cues without requiring a ghost or a captured visit", async () => {
    const { createClearing } = await import("../../../assets/js/hooks/shell/clearing.js")

    let scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cues = new Map()
    const turtle = {
        get scheduler() { return scheduler },
        moonState: { comparing: false, grabbing: false },
        setCue(key, cue = null) {
            if (cue == null) cues.delete(key)
            else cues.set(key, cue)
        },
    }
    const cm6 = makeFakeCm6()
    let view = null
    const clearing = createClearing({ cm6, turtle, viewOf: () => view })
    const doc = `${RECURSIVE_TREE}\n`
    view = makeFakeView(clearing.extensions, doc)

    // 1. Text-only proposal (epochs: []) is never resident in cues and must stay proposed across onMoonChange.
    assert.equal(clearing.faces.proposal.propose({
        id: "text-only",
        kind: "tail",
        ghostText: "let x = 1",
        anchor: { from: 0, to: 0 },
        epochs: [],
        basis: { digest: "digest-text-only" },
        context: { docRevision: 0 },
    }), true)
    assert.equal(clearing.faces.witness.inspectSource(doc, 9).ok, true)
    assert.equal(clearing.faces.witness.read().selectedSighting, null)

    clearing.onMoonChange()
    assert.equal(clearing.faces.proposal.read().phase, "proposed", "text-only proposal must never be falsely staled by onMoonChange")
    assert.equal(clearing.faces.witness.read().phase, "active", "zero-visit witness must stay active across onMoonChange")

    // 2. Live 3D proposal cue + active witness with sighting survive scheduler swap without staling.
    assert.equal(clearing.faces.proposal.proposeCandidate(RECURSIVE_TREE, {}, {
        id: "geom-prop",
        kind: "tail",
        ghostText: "fw 40",
        anchor: { from: 0, to: 0 },
        context: { docRevision: 0 },
    }).ok, true)
    assert.equal(clearing.faces.witness.inspectSource(RECURSIVE_TREE, 3).ok, true)
    const s1 = scheduler
    assert.ok(cues.get("proposal"))
    const witness = cues.get("witness")
    assert.ok(witness)
    assert.equal(s1.ghosts.size, 0)
    clearing.onMoonChange()
    assert.equal(cues.get("witness"), witness, "a settled cue must not request a new render")

    const s2 = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    cues.clear()
    scheduler = s2
    clearing.onMoonChange()
    assert.equal(clearing.faces.proposal.read().phase, "proposed", "scheduler swap keeps proposal cue alive without falsely staling proposal")
    assert.equal(clearing.faces.witness.read().phase, "active", "scheduler swap repairs residency without falsely staling witness")
    assert.ok(cues.get("proposal"))
    assert.equal(s1.ghosts.hasGroup("witness"), false)
    assert.equal(s2.ghosts.hasGroup("witness"), false)
    assert.equal(cues.get("witness"), witness)

    clearing.dispose()
    assert.equal(cues.size, 0)
})

test("witness binder fences re-entrant clear during reveal and disposal during cue publication", () => {
    let cue, disposeOnPaint = false
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const view = makeFakeView(lens.extension, RECURSIVE_TREE)
    const states = []
    let wf = null
    let clearOnReveal = false

    wf = createWitnessField({
        turtle: { setCue(_, next) {
            cue = next
            if (disposeOnPaint && cue) wf.dispose()
        } },
        viewOf: () => view,
        witnessLens: lens,
        onRevealLine: () => {
            if (clearOnReveal) wf.clear()
        },
        onStateChange: next => states.push(next.phase),
    })

    assert.equal(wf.inspectSource(RECURSIVE_TREE, 8).ok, true)
    clearOnReveal = true
    assert.equal(wf.pickWorldPoint([35, 20, 0], { maxDist: 1 }), true)
    assert.equal(wf.state.phase, "idle")
    assert.equal(cue, null)
    assert.equal(lens.read(view), null)
    assert.deepEqual(states, ["active", "idle"], "obsolete active state must not re-emit after re-entrant clear inside onRevealLine")

    disposeOnPaint = true
    assert.equal(wf.inspectSource(RECURSIVE_TREE, 3).ok, true)
    assert.equal(wf.state.phase, "idle")
    assert.equal(cue, null)
    assert.equal(lens.read(view), null)
    assert.deepEqual(states, ["active", "idle"])
})

test("clearing witness pick projects each sighting once per click and lens surfaces capture completeness honestly", async () => {
    const { createClearing } = await import("../../../assets/js/hooks/shell/clearing.js")
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cuePick = createCuePick({
        pickTime: () => null,
        hasGhosts: () => scheduler.ghosts.size > 0,
        isHeld: () => true,
        isHandGrabbing: () => false,
        setGhostHover: () => {},
    })

    let projectCalls = 0
    const turtle = {
        scheduler,
        moonState: { comparing: false, grabbing: false },
        lastView: () => ({
            project: world => {
                projectCalls += 1
                return [world[0], world[1]]
            },
        }),
        setGhostPickHandler: (voice, handler, opts) => cuePick.setHandler(voice, handler, opts),
    }

    const cm6 = makeFakeCm6()
    let view = null
    const clearing = createClearing({ cm6, turtle, viewOf: () => view })
    const prog = ["loop 2 do", "  fw 20", "  fw -20", "end", ""].join("\n")
    view = makeFakeView(clearing.extensions, prog)

    const inspected = clearing.faces.witness.inspectSource(prog, 5)
    assert.equal(inspected.ok, true)
    const sightingsCount = inspected.result.witness.sightings.length
    assert.ok(sightingsCount >= 4)

    const zeroDom = view.decorations().items[0].widget.toDOM(view)
    assert.equal(zeroDom.textContent.trim(), "no captured visits")

    projectCalls = 0
    const down = cuePick.pointerDown([20, 0], { pointerId: 1, button: 0 })
    assert.equal(down.claimed, true)
    assert.ok(
        projectCalls <= sightingsCount * 2,
        `single run-qualified pick must project at most start+end once per sighting (${projectCalls} <= ${sightingsCount * 2})`,
    )
    const firstSeq = clearing.faces.witness.read().selectedSighting.seq
    assert.ok(clearing.faces.witness.read().tieSeqs.length >= 2)

    const capped = clearing.faces.witness.inspectSource(prog, 5, { evalOpts: { witness: { maxSightings: 1 } } })
    assert.equal(capped.ok, true)
    assert.equal(capped.result.witness.truncated, true)
    const cappedZeroDom = view.decorations().items[0].widget.toDOM(view)
    assert.equal(cappedZeroDom.textContent.trim(), "no captured visits · cap")
    assert.equal(cappedZeroDom.dataset.truncated, "true")

    const lens = createWitnessLens(cm6)
    const lensView = makeFakeView(lens.extension, "fw 10\n")
    const baseSpec = {
        line: 1,
        visitIndex: 0,
        visitCount: 2,
        label: "x = 1",
        basisDigest: "digest-1",
        liveBasisDigest: "digest-1",
        stale: false,
        truncated: false,
        omittedCount: 0,
    }
    lens.paint(lensView, baseSpec)
    const d0 = lensView.dispatchCount
    lens.paint(lensView, { ...baseSpec })
    assert.equal(lensView.dispatchCount, d0, "identical completeness metadata skips CM6 dispatch")

    lens.paint(lensView, { ...baseSpec, omittedCount: 2 })
    assert.equal(lensView.dispatchCount, d0 + 1, "changed omittedCount triggers repaint")
    const omitWidget = lensView.decorations().items[0].widget
    const omitDom = omitWidget.toDOM(lensView)
    assert.ok(omitDom.textContent.includes("+2 omitted"))
    assert.equal(omitDom.dataset.omittedCount, "2")

    lens.paint(lensView, { ...baseSpec, omittedCount: 2, truncated: true })
    assert.equal(lensView.dispatchCount, d0 + 2, "changed truncated triggers repaint")
    const capWidget = lensView.decorations().items[0].widget
    assert.equal(omitWidget.eq(capWidget), false, "WidgetType.eq detects truncated change")
    const capDom = capWidget.toDOM(lensView)
    assert.ok(capDom.textContent.includes("+2 omitted"))
    assert.ok(capDom.textContent.includes("cap"))
    assert.equal(capDom.dataset.truncated, "true")

    assert.equal(typeof firstSeq, "number")
    clearing.dispose()
})

test("refresh during cue publication does not recurse; suppression withdraws both views", () => {
    const lens = createWitnessLens(makeFakeCm6())
    const view = makeFakeView(lens.extension, "fw 20\n")
    let suppressed = false
    const cues = []
    const wf = createWitnessField({
        turtle: { setCue(_, cue) {
            cues.push(cue)
            wf.refresh()
        } },
        isSuppressed: () => suppressed,
        viewOf: () => view,
        witnessLens: lens,
    })
    assert.equal(wf.inspectSource("fw 20\n", 1).ok, true)
    assert.equal(cues.length, 1)
    assert.ok(cues[0])
    assert.ok(lens.read(view))
    suppressed = true
    wf.refresh()
    assert.equal(cues.at(-1), null)
    assert.equal(lens.read(view), null)
    suppressed = false
    wf.refresh()
    assert.ok(cues.at(-1))
    assert.ok(lens.read(view))
    wf.dispose()
})

test("Witness Lens projects live color swatches per loop iteration for mix(coral, indigo, count / 3) and strips them when stale", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const prog = [
        "loop 3 do",
        "  let dusk = mix(coral, indigo, count / 3)",
        "  color dusk",
        "  fw 20",
        "end",
    ].join("\n")
    const view = makeFakeView(lens.extension, prog)
    view.dom.ownerDocument = {
        createTextNode(text) { return { nodeType: 3, textContent: text } },
        createElement(tag) {
            const el = {
                tag,
                className: "",
                dataset: {},
                style: {},
                title: "",
                textContent: "",
                children: [],
                appendChild(child) {
                    el.children.push(child)
                    el.textContent += child.textContent ?? ""
                    return child
                },
            }
            return el
        },
    }
    const wf = createWitnessField({ turtle: { scheduler }, viewOf: () => view, witnessLens: lens })

    const res = wf.inspectSource(prog, 4, { docRevision: 1 })
    assert.equal(res.ok, true)
    const firstSpec = lens.read(view)
    assert.equal(firstSpec.swatches.length, 1)
    assert.equal(firstSpec.swatches[0].name, "dusk")
    const firstDom = view.decorations().items[0].widget.toDOM(view)
    const firstDots = firstDom.children.filter(c => c.className === "cm-witness-swatch")
    assert.equal(firstDots.length, 1)
    const firstColor = firstDots[0].dataset.swatchColor

    assert.equal(wf.stepVisit(1), true)
    const secondDom = view.decorations().items[0].widget.toDOM(view)
    const secondDots = secondDom.children.filter(c => c.className === "cm-witness-swatch")
    assert.equal(secondDots.length, 1)
    assert.notEqual(secondDots[0].dataset.swatchColor, firstColor, "stepping loop visits updates the witnessed color bead")

    wf.onContextChange({ docRevision: 2 })
    assert.deepEqual(lens.read(view).swatches, [], "stale witness strips live color swatches")
    wf.dispose()
})

const makeDoc = () => ({
    createTextNode(text) { return { nodeType: 3, textContent: text } },
    createElement(tag) {
        const attrs = new Map()
        const el = {
            tag, isConnected: true, className: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, title: "", textContent: "", children: [],
            setAttribute(k, v) { attrs.set(k, v) },
            getAttribute(k) { return attrs.get(k) ?? null },
            appendChild(child) { el.children.push(child); el.textContent += child.textContent ?? ""; return child },
        }
        return el
    },
})

test("a repeated wait shows time instead of echoing its duration, without losing watch or scrub", () => {
    for (const [duration, text = duration] of [
        ["1/2"], ["1/2", "1"], ["1/2", "2"], ["0.5"], ["delay"], ["1/4 + 1/4"],
    ]) {
        const src = `let delay = 1/2\nloop 3 do\n  wait ${duration}\nend`
        const from = src.indexOf(text, src.indexOf("wait ") + 5)
        const term = { from, to: from + text.length, text }
        let watched
        const lens = createWitnessLens(makeFakeCm6(), { watch: t => { watched = t }, roll: delta => wf.stepVisit(delta) })
        const view = makeFakeView(lens.extension, src)
        view.dom.ownerDocument = makeDoc()
        const wf = createWitnessField({ viewOf: () => view, witnessLens: lens })
        assert.ok(wf.inspectSource(src, 3, { term, evalOpts: termInspection }).ok)
        wf.stepVisit(1)
        const items = view.decorations().items
        const button = items.find(i => i.widget?.reading).widget.toDOM(view)
        const tether = items.find(i => i.widget?.tether)
        if (duration === "1/2" || duration === "0.5") {
            assert.equal(tether, undefined)
            assert.deepEqual(button.children.map(c => c.textContent), ["0.5s → 1s"])
            assert.match(button.getAttribute("aria-label"), /0.5s → 1s/)
            assert.match(button.title, /drag or scroll through visits/)
            assert.equal(typeof button.onwheel, "function")
            button.onclick()
            assert.equal(watched.text, text)
            wf.watch(watched)
            const pinned = view.decorations().items.find(i => i.widget?.reading).widget.toDOM(view)
            assert.deepEqual(pinned.children.map(c => c.textContent), ["0.5s → 1s"])
            const interval = () => view.decorations().items.find(i => i.widget?.reading).widget.toDOM(view)
            pinned.setPointerCapture = () => {}
            pinned.onpointerdown({ button: 0, pointerId: 1, clientX: 0, timeStamp: 0, target: pinned.children[0] })
            pinned.onpointermove({ pointerId: 1, clientX: 18, timeStamp: 100 })
            pinned.onpointerup({ type: "pointerup", pointerId: 1, timeStamp: 220 })
            assert.equal(interval().children[0].textContent, "1s → 1.5s")
            interval().onwheel({ deltaY: -100, timeStamp: 240, preventDefault() {}, stopPropagation() {} })
            assert.equal(interval().children[0].textContent, "0.5s → 1s")
        } else {
            assert.equal(button.children[0].className, "cm-witness-reel")
            assert.equal(button.children[0].children[1].textContent, "1/2")
            assert.equal(tether.widget.toDOM(view).textContent, "0.5s → 1s")
        }
        wf.dispose()
    }
})

test("Wait Tether surfaces D011 blocked waits, jumps to waking line, dissolves when unblocked, and shows declarative settlements", () => {
    const cm6 = makeFakeCm6()
    let wf
    const lens = createWitnessLens(cm6, { jumpVisit: (seq, witness) => wf.selectVisit(seq, { direct: true, witness }) })
    const blockedProg = [
        "as stem2 do",
        "  rt beacon.heading",
        "  fw 30",
        "end",
        "as beacon do",
        "  rt 45",
        "  fw 20",
        "end",
    ].join("\n")
    const view = makeFakeView(lens.extension, blockedProg)
    view.dom.ownerDocument = makeDoc()
    const revealed = []
    wf = createWitnessField({
        viewOf: () => view,
        witnessLens: lens,
        onRevealLine: (line) => revealed.push(line),
    })

    // 1. D011 blocked facet read produces clickable Wait Tether + data-call-flow="wait"
    assert.equal(wf.inspectSource(blockedProg, 2, { docRevision: 1 }).ok, true)
    const spec1 = lens.read(view)
    assert.equal(spec1.waitTether?.kind, "blocked")
    assert.equal(spec1.waitTether?.targetName, "beacon")
    assert.equal(spec1.waitTether?.targetLine, 7)
    const items1 = view.decorations().items
    assert.ok(items1.some(i => i.attributes?.["data-call-flow"] === "wait"), "blocked line gets waiting ember")
    const tetherEl = items1.find(i => i.widget?.tether === spec1.waitTether).widget.toDOM(view)
    assert.equal(tetherEl.tag, "button")
    assert.equal(tetherEl.dataset.source, "beacon")
    assert.equal(tetherEl.title, "Waited for beacon (line 7). Jump to waking line")

    // Clicking the Wait Tether jumps directly to beacon's waking line (line 7)
    tetherEl.onclick()
    assert.equal(wf.state.line, 7)
    assert.equal(revealed.at(-1)?.line, 7)

    // 2. When beacon runs first (no D011 block), the Wait Tether dissolves cleanly
    const unblockedProg = [
        "as beacon do",
        "  rt 45",
        "  fw 20",
        "end",
        "as stem2 do",
        "  rt beacon.heading",
        "  fw 30",
        "end",
    ].join("\n")
    assert.equal(wf.inspectSource(unblockedProg, 6, { docRevision: 2 }).ok, true)
    assert.equal(lens.read(view).waitTether, null, "unblocked read dissolves Wait Tether")

    // 3. Crossing-world declarative Law + live Declaration + timed wait/motion intervals
    const crossProg = [
        "let A",
        "jmpto 30 0",
        "let B",
        "let distance(A, B) = 30",
        "let m = A.x + B.x",
        "as A do",
        "  speed 50",
        "  fw 25",
        "end",
        "as watch do",
        "  wait 0.5",
        "  fw B.x",
        "end",
    ].join("\n")
    const view2 = makeFakeView(lens.extension, crossProg)
    view2.dom.ownerDocument = makeDoc()
    const wf2 = createWitnessField({ viewOf: () => view2, witnessLens: lens })

    // Law line -> holds · distance(A, B) = 30
    assert.equal(wf2.inspectSource(crossProg, 4, { docRevision: 3 }).ok, true)
    assert.equal(lens.read(view2).settlement?.text, "holds · distance(A, B) = 30")
    const lawDom = view2.decorations().items[0].widget.toDOM(view2)
    assert.match(lawDom.textContent, /holds · distance\(A, B\) = 30/)

    // Reactive Declaration line -> live · m (initially 30)
    assert.equal(wf2.focusLine(5), true)
    assert.equal(lens.read(view2).settlement?.text, "live · m (initially 30)")

    // Timed wait line -> 0s → 0.5s + data-call-flow="wait"
    assert.equal(wf2.focusLine(11), true)
    const waitSpec = lens.read(view2)
    assert.equal(waitSpec.waitTether?.kind, "wait")
    assert.equal(waitSpec.waitTether?.startMs, 0)
    assert.equal(waitSpec.waitTether?.wakeMs, 500)
    const waitItems = view2.decorations().items
    assert.ok(waitItems.some(i => i.attributes?.["data-call-flow"] === "wait"))
    const waitEl = waitItems.find(i => i.widget?.tether === waitSpec.waitTether).widget.toDOM(view2)
    assert.equal(waitEl.textContent, "0s → 0.5s")
    assert.equal(waitEl.children.length, 0)

    // Timed motion line -> 0s → 0.5s without waiting ember
    assert.equal(wf2.focusLine(8), true)
    const moveSpec = lens.read(view2)
    assert.equal(moveSpec.waitTether?.kind, "motion")
    const moveItems = view2.decorations().items
    assert.ok(!moveItems.some(i => i.attributes?.["data-call-flow"] === "wait"))
    const moveEl = moveItems.find(i => i.widget?.tether === moveSpec.waitTether).widget.toDOM(view2)
    assert.equal(moveEl.textContent, "0s → 0.5s")

    wf.dispose()
    wf2.dispose()
})

test("a spark follows the read in a moving actor, not its last completed step or final head", () => {
    const src = `as beacon do
  speed 100
  fw 279
end
as seeker do
  loop 3 do
    wait 0.5
    label beacon.x
  end
end`
    const from = src.indexOf("beacon.x")
    const term = { from, to: from + 8, text: "beacon.x" }
    let cue
    const wf = createWitnessField({ turtle: { setCue: (_, next) => { cue = next } } })
    assert.ok(wf.inspectSource(src, 8, { term, evalOpts: termInspection }).ok)
    wf.stepVisit(1)
    const selected = wf.state.visitIndex
    const check = i => {
        const n = i + 1
        assert.deepEqual(cue.spark, {
            position: [50 * n, 0, 0], atMs: n * 500,
            pose: { forward: [1, 0, 0], up: [0, 0, 1], size: 10 },
        })
        assert.ok(cue.layers.some(l => l.measure?.kind === "spark"))
    }
    check(selected)
    wf.previewVisit(wf.state.term, 0)
    check(0)
    wf.previewVisit(wf.state.term, 2)
    check(2)
    wf.previewVisit(wf.state.term, null)
    check(selected)
    assert.equal(wf.state.visitIndex, selected)
    wf.dispose()
})
test("following a sampled value stays at the declaration without changing the selected visit", () => {
    const src = `as seeker do
  loop 20 do
    jmp 30
    wait 1/24
    label beacon.x
  end
end
as beacon do
  hd
  loop 20 do
    jmp 10
    wait 1/24
    fw 100
  end
end`
    const from = src.indexOf("beacon.x")
    const term = { from, to: from + 8, text: "beacon.x" }
    const cm = makeFakeCm6()
    let revealed
    cm.EditorView.scrollIntoView = pos => { revealed = pos }
    const lens = createWitnessLens(cm, { jumpVisit: () => assert.fail("a sampled value is not a wake jump") })
    const view = makeFakeView(lens.extension, src)
    const wf = createWitnessField({ viewOf: () => view, witnessLens: lens })
    assert.equal(wf.inspectSource(src, 5, { term, evalOpts: termInspection }).ok, true)
    for (let i = 0; i < 20; i++) {
        if (i) assert.equal(wf.stepVisit(1), true)
        const { run, waitTether: spark } = lens.read(view)
        assert.equal(run, null)
        assert.equal(spark.kind, "source")
        assert.equal(spark.targetLine, 8)
        assert.equal(spark.observed, 10 + i * 110)
        assert.equal(spark.waitMs, undefined)
        const origin = wf.state.witness.sightings[spark.targetSeq]
        assert.equal(origin.line, spark.targetLine)
        assert.ok(origin.seq < wf.state.visits[i].seq)
    }
    const tetherEl = view.decorations().items.find(i => i.widget?.tether).widget.toDOM(view)
    assert.equal(tetherEl.dataset.source, "beacon")
    assert.equal(tetherEl.getAttribute("aria-label"), "From beacon (line 8). Show observed value")
    const source = view.decorations().items.find(i => i.widget?.line === 8).widget.toDOM(view)
    assert.equal(source.tag, "span")
    assert.equal(source.onclick, undefined)
    assert.equal(source.getAttribute("aria-label"), "beacon.x = 2100")
    assert.equal(source.textContent, "2100")
    let focused = false
    view.dom.querySelector = selector => selector === ".cm-observed" && { focus() { focused = true } }
    const before = wf.state
    tetherEl.onclick()
    assert.equal(wf.state, before)
    assert.equal(revealed, view.state.doc.line(8).to)
    assert.equal(focused, true)
    assert.equal(wf.state.line, 5)
    assert.equal(wf.state.visitIndex, 19)
    const combined = src.replace("label beacon.x", "label (beacon.x + 1)")
    const constant = combined.indexOf("1)")
    const other = createWitnessField()
    other.inspectSource(combined, 5, {
        term: { from: constant, to: constant + 1, text: "1" }, evalOpts: termInspection,
    })
    const { lens: reading } = projectWitnessView(other.state)
    assert.equal(other.state.values[0], 1)
    assert.equal(reading.waitTether, null)
    other.dispose()
    wf.dispose()
})
test("Wait Tether and declarative settlement hold across wake/motion split, launch fallback, lexical actors, loop jump, preview guard, and law replacement", () => {
    const cm6 = makeFakeCm6()
    const makeDoc = () => ({
        createTextNode(text) { return { nodeType: 3, textContent: text } },
        createElement(tag) {
            const attrs = new Map()
            const el = {
                tag, isConnected: true, className: "", dataset: {}, style: {}, title: "", textContent: "", children: [],
                ownerDocument: this,
                setAttribute(k, v) { attrs.set(k, v) },
                getAttribute(k) { return attrs.get(k) ?? null },
                appendChild(child) { el.children.push(child); el.textContent += child.textContent ?? ""; return child },
            }
            return el
        },
    })
    let wf
    const lens = createWitnessLens(cm6, { jumpVisit: (seq, witness) => wf.selectVisit(seq, { direct: true, witness }) })
    const makeHost = (src) => {
        const view = makeFakeView(lens.extension, src)
        view.dom.ownerDocument = makeDoc()
        wf = createWitnessField({ viewOf: () => view, witnessLens: lens })
        return { view, wf }
    }

    // 1. Read wake at 0ms separated from 1350ms subsequent motion; never jumps to later 150ms fw
    const wakeMotionProg = [
        "as seeker do",
        "  speed 100",
        "  fw beacon.heading",
        "end",
        "as beacon do",
        "  rt 45",
        "  wait 0.15",
        "  fw 30",
        "end",
    ].join("\n")
    {
        const { view, wf: f } = makeHost(wakeMotionProg)
        assert.equal(f.inspectSource(wakeMotionProg, 3, { docRevision: 1 }).ok, true)
        const tether = lens.read(view).waitTether
        assert.equal(tether?.kind, "blocked")
        assert.equal(tether?.targetName, "beacon")
        assert.equal(tether?.targetLine, 6)
        assert.equal(tether?.wakeMs, 0)
        assert.equal(tether?.waitMs, 0)
        f.dispose()
    }

    // 2. Launch-token fallback when blocker yields before emitting an owned statement (even under nested parent + subsequent motion)
    const launchFallbackProg = [
        "as other do",
        "  as seeker do",
        "    speed 100",
        "    fw beacon.heading",
        "  end",
        "  as beacon do",
        "    wait 0.25",
        "    rt 30",
        "  end",
        "end",
    ].join("\n")
    {
        const { view, wf: f } = makeHost(launchFallbackProg)
        assert.equal(f.inspectSource(launchFallbackProg, 4, { docRevision: 2 }).ok, true)
        const tether = lens.read(view).waitTether
        assert.equal(tether?.kind, "blocked")
        assert.equal(tether?.targetName, "beacon")
        assert.equal(tether?.targetLine, 6)
        assert.equal(Number.isInteger(tether?.targetSeq), true)
        assert.equal(tether?.wakeMs, 0)
        assert.equal(tether?.waitMs, 0)
        f.dispose()
    }

    // 3. Same-name lexical actors stay distinct (beacon · 1 line 5, never beacon · 2 line 9)
    const lexicalProg = [
        "as seeker do",
        "  fw beacon.x",
        "end",
        "as beacon do",
        "  fw 20",
        "end",
        "as other do",
        "  as beacon do",
        "    fw 33",
        "  end",
        "end",
    ].join("\n")
    {
        const { view, wf: f } = makeHost(lexicalProg)
        assert.equal(f.inspectSource(lexicalProg, 2, { docRevision: 3 }).ok, true)
        const tether = lens.read(view).waitTether
        assert.equal(tether?.targetName, "beacon · 1")
        assert.equal(tether?.targetLine, 5)
        f.dispose()
    }

    // 4. Direct jump to a Loop sighting lands on the exact Loop row and releases watching/following/term, and stale witness jumps are refused
    const loopJumpProg = [
        "as seeker do",
        "  rt beacon.heading",
        "end",
        "as beacon do",
        "  loop 2 do",
        "    wait 0.5",
        "    lt 90",
        "  end",
        "end",
    ].join("\n")
    {
        const { view, wf: f } = makeHost(loopJumpProg)
        assert.equal(f.inspectSource(loopJumpProg, 2, { docRevision: 4, terms: true }).ok, true)
        const tether = lens.read(view).waitTether
        assert.equal(tether?.targetLine, 5)
        assert.equal(Number.isInteger(tether?.targetSeq), true)
        const foreignWitness = { sightings: [], basisDigest: "foreign" }
        assert.equal(f.selectVisit(tether.targetSeq, { direct: true, witness: foreignWitness }), false)
        assert.equal(f.state.line, 2)
        const tetherEl = view.decorations().items.find(i => i.widget?.tether).widget.toDOM(view)
        assert.equal(tetherEl.tag, "button")
        tetherEl.onclick()
        assert.equal(f.state.line, 5)
        assert.equal(f.state.selectedSighting?.seq, tether.targetSeq)
        assert.equal(f.state.selectedSighting?.atMs, 0)
        assert.equal(f.state.watching, false)
        assert.equal(f.state.following, false)
        assert.equal(f.state.term, null)
        f.dispose()
    }

    // 5. Preview scrub renders Wait Tether as non-interactive span (no cross-witness click)
    {
        const scrubProg = [
            "as seeker do",
            "  fw beacon.heading + 10",
            "end",
            "as beacon do",
            "  rt 45",
            "end",
        ].join("\n")
        const candidateProg = scrubProg.replace("10", "25")
        const { view, wf: f } = makeHost(scrubProg)
        const termFrom = scrubProg.indexOf("beacon.heading + 10")
        const term = { from: termFrom, to: termFrom + "beacon.heading + 10".length, line: 2, label: "beacon.heading + 10" }
        assert.equal(f.inspectSource(scrubProg, 2, { docRevision: 5, evalOpts: { witness: { terms: true } }, term }).ok, true)
        const committed = f.state
        const candidateRes = evaluateCandidate(candidateProg, { witness: { terms: true } })
        const previewView = projectWitnessView(committed, {
            values: [160],
            ghost: committed.values,
            preview: true,
            scrub: {
                witness: candidateRes.witness,
                visits: candidateRes.witness.sightings.filter(s => s.line === 2),
            },
        })
        assert.equal(previewView.lens.waitTether?.kind, "blocked")
        assert.equal(previewView.lens.waitTether?.interactive, false)
        assert.equal(previewView.lens.waitTether?.witness, null)
        lens.paint(view, previewView.lens)
        const tetherEl = view.decorations().items.find(i => i.widget?.tether).widget.toDOM(view)
        assert.equal(tetherEl.tag, "span")
        assert.equal(tetherEl.onclick, undefined)
        const before = f.state
        tetherEl.onclick?.()
        assert.equal(f.state, before)
        f.dispose()
    }

    // 6. Declarative settlements: fixed vs live-initial bindings, replaced vs active laws, coordinate axes, and facing target
    {
        const settleProg = [
            "let a = 10",
            "let A",
            "let B",
            "let m = A.x",
            "let distance(A, B) = 30",
            "let distance(A, B) = 40",
            "let A.x = 40",
            "let A.y = 20",
            "let A.facing = B",
            "as A do",
            "  fw 25",
            "end",
            "fw m",
        ].join("\n")
        const { view, wf: f } = makeHost(settleProg)
        assert.equal(f.inspectSource(settleProg, 1, { docRevision: 6 }).ok, true)
        assert.equal(lens.read(view).settlement?.text, "a = 10")
        assert.equal(lens.read(view).settlement?.live, false)

        assert.equal(f.focusLine(4), true)
        assert.equal(lens.read(view).settlement?.text, "live · m (initially 0)")
        assert.equal(lens.read(view).settlement?.live, true)

        assert.equal(f.focusLine(5), true)
        assert.equal(lens.read(view).settlement?.text, "replaced · distance(A, B) = 30")
        assert.equal(lens.read(view).settlement?.status, "replaced")

        assert.equal(f.focusLine(6), true)
        assert.equal(lens.read(view).settlement?.text, "holds · distance(A, B) = 40")
        assert.equal(lens.read(view).settlement?.status, "holds")

        assert.equal(f.focusLine(7), true)
        assert.equal(lens.read(view).settlement?.text, "holds · A.x = 40")

        assert.equal(f.focusLine(8), true)
        assert.equal(lens.read(view).settlement?.text, "holds · A.y = 20")

        assert.equal(f.focusLine(9), true)
        assert.equal(lens.read(view).settlement?.text, "holds · A.facing = B")
        f.dispose()
    }
})
