import { test } from "node:test"
import assert from "node:assert/strict"
import { createWitnessLens } from "../../../assets/js/editor/witness-lens.js"
import { createWitnessField } from "../../../assets/js/hooks/shell/witness-field-bind.js"
import { createProposalGhostText } from "../../../assets/js/editor/proposal-ghost-text.js"
import { createProposalField } from "../../../assets/js/hooks/shell/proposal-field-bind.js"
import { createCuePick } from "../../../assets/js/turtling/cue_pick.js"
import { buildWorld } from "../laws/harness.mjs"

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
                return { tag, className: "", dataset: {}, textContent: "" }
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
    const turtle = {
        scheduler,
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

    const ghost1 = scheduler.ghosts.sampleSpan(0, 1000).filter(t => t.group === "witness")
    assert.equal(ghost1.length, 1)
    assert.equal(ghost1[0].voice, "hold")
    assert.equal(ghost1[0].pick, null, "witness highlight must never be pickable or interfere with cue_pick")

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
    assert.equal(scheduler.ghosts.hasGroup("witness"), false)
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
    let scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const turtle = { get scheduler() { return scheduler } }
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
    assert.equal(scheduler.ghosts.hasGroup("witness"), false, "stale witness clears 3D highlight")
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
        ghostText: "fw 20",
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

test("onMoonChange repairs ghost residency without falsely staling text-only proposals or zero-visit witnesses", async () => {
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
    assert.equal(s1.ghosts.hasGroup("witness"), true)

    const revBefore = s1.ghosts.revision
    clearing.onMoonChange()
    assert.equal(s1.ghosts.revision, revBefore, "settled onMoonChange must not churn resident ghosts")

    const s2 = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    scheduler = s2
    clearing.onMoonChange()
    assert.equal(clearing.faces.proposal.read().phase, "proposed", "scheduler swap keeps proposal cue alive without falsely staling proposal")
    assert.equal(clearing.faces.witness.read().phase, "active", "scheduler swap repairs residency without falsely staling witness")
    assert.ok(cues.get("proposal"))
    assert.equal(s1.ghosts.hasGroup("witness"), false)
    assert.equal(s2.ghosts.hasGroup("witness"), true)

    clearing.dispose()
    assert.equal(cues.get("proposal") ?? null, null)
})

test("witness binder fences re-entrant clear/dispose during revealLine and ghost sync without obsolete state emission", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const view = makeFakeView(lens.extension, RECURSIVE_TREE)
    const states = []
    let wf = null
    let clearOnReveal = false

    wf = createWitnessField({
        turtle: { scheduler },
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
    assert.equal(scheduler.ghosts.hasGroup("witness"), false)
    assert.equal(lens.read(view), null)
    assert.deepEqual(states, ["active", "idle"], "obsolete active state must not re-emit after re-entrant clear inside onRevealLine")

    let disposedInWatch = false
    const stopWatch = scheduler.ghosts.watch(() => {
        if (disposedInWatch) return
        disposedInWatch = true
        wf.dispose()
    })
    assert.equal(wf.inspectSource(RECURSIVE_TREE, 3).ok, true)
    stopWatch()
    assert.equal(disposedInWatch, true)
    assert.equal(wf.state.phase, "idle")
    assert.equal(scheduler.ghosts.hasGroup("witness"), false, "dispose during ghost sync must leave zero resident ghosts")
    assert.equal(lens.read(view), null, "dispose during ghost sync must not paint lens afterward")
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

test("synchronous refresh() inside ghosts.watch during inspectSource never recurses or churns", () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const cm6 = makeFakeCm6()
    const lens = createWitnessLens(cm6)
    const view = makeFakeView(lens.extension, "fw 20\n")
    const wf = createWitnessField({ turtle: { scheduler }, viewOf: () => view, witnessLens: lens })

    let watchCalls = 0
    const stopWatch = scheduler.ghosts.watch(() => {
        watchCalls += 1
        wf.refresh()
    })
    const res = wf.inspectSource("fw 20\n", 1, { docRevision: 1 })
    stopWatch()
    assert.equal(res.ok, true)
    assert.equal(watchCalls, 1, "re-entrant refresh during syncView must not clear and re-publish")
    assert.equal(scheduler.ghosts.hasGroup("witness"), true)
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

