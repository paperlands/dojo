import { test } from "node:test"
import assert from "node:assert/strict"
import { createProposalGhostText } from "../../../assets/js/editor/proposal-ghost-text.js"
import { createProposalField } from "../../../assets/js/hooks/shell/proposal-field-bind.js"
import { createCuePick } from "../../../assets/js/turtling/cue_pick.js"
import { polylineEpoch } from "../../../assets/js/turtling/epoch.js"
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
            return {
                range(from, to) { return { kind: "mark", from, to, ...spec } },
            }
        },
        widget(spec) {
            return {
                range(pos) { return { kind: "widget", pos, ...spec } },
            }
        },
        set(items) { return { kind: "set", items } },
    }
    const StateField = {
        define(config) { return { kind: "field", config } },
    }
    const EditorView = {
        decorations: {
            compute(deps, fn) { return { kind: "decorations", deps, fn } },
        },
    }
    const keymap = {
        of(bindings) { return { kind: "keymap", bindings } },
    }
    return { Decoration, EditorView, StateEffect, StateField, WidgetType, keymap }
}

function makeFakeView(extension, docText = "fw 50\n") {
    const field = extension.find(e => e?.kind === "field")
    const km = extension.find(e => e?.kind === "keymap")
    let value = field.config.create()
    let dispatchCount = 0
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
        doc: { length: docText.length, toString: () => docText },
        field(f) { return f === field ? value : undefined },
    }
    const view = {
        dom,
        contentDOM,
        destroyed: false,
        state,
        get dispatchCount() { return dispatchCount },
        dispatch(tr) {
            dispatchCount += 1
            value = field.config.update(value, { effects: Array.isArray(tr.effects) ? tr.effects : [tr.effects] })
        },
        decorations() {
            return field.config.provide(field).fn(state)
        },
        press(key) {
            const entry = km.bindings.find(b => b.key === key)
            return entry ? entry.run(view) : false
        },
    }
    return view
}

function proposalBench() {
    let scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const commits = []
    const exhaled = []
    const cues = new Map()
    const cueWatchers = new Set()
    let setCueRevisions = 0

    const cuePick = createCuePick({
        pickTime: (_pt, _radius, filter) => {
            const tracks = scheduler.ghosts.sampleSpan(0, 1000)
            for (const track of tracks) {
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
        get scheduler() { return scheduler },
        setCue(key, cue = null) {
            if (cue == null) {
                if (!cues.delete(key)) return
            } else {
                if (cues.get(key) === cue) return
                cues.set(key, cue)
            }
            setCueRevisions += 1
            for (const fn of [...cueWatchers]) fn(key, cue)
        },
        setGhostPickHandler(voice, handler, opts) {
            return cuePick.setHandler(voice, handler, opts)
        },
    }

    const cm6 = makeFakeCm6()
    let field = null
    const ghostText = createProposalGhostText(cm6, {
        onTab: () => field?.handleTab() === true,
        onEscape: () => field?.exhale() === true,
    })
    const view = makeFakeView(ghostText.extension, "fw 50\n")

    field = createProposalField({
        turtle,
        viewOf: () => view,
        ghostText,
        onCommitEdit: edit => commits.push(edit),
        onExhaled: p => exhaled.push(p),
        now: () => 1000,
        reducedMotion: () => false,
    })

    return {
        turtle,
        cues,
        get setCueRevisions() { return setCueRevisions },
        watchCue(fn) {
            cueWatchers.add(fn)
            return () => cueWatchers.delete(fn)
        },
        proposalCue() { return cues.get("proposal") ?? null },
        get scheduler() { return scheduler },
        swapScheduler(next) { scheduler = next },
        cuePick,
        view,
        ghostText,
        field,
        commits,
        exhaled,
    }
}

test("proposeCandidate evaluates Slice B tail, publishes native proposal cue (turns + segments + heads) + CM6 ghost text, and never commits on bare canvas click", () => {
    const b = proposalBench()
    const pastClicks = []

    b.scheduler.ghosts.add({
        epoch: polylineEpoch([[50, 0, 0], [50, 15, 0]], { t0Sec: 0, durationSec: 1 }),
        voice: "peer",
        group: "peer:Ada",
        pick: "inspect",
        mode: "detached",
        meta: { addr: "Ada", line: 2 },
    })
    b.scheduler.ghosts.add({
        epoch: polylineEpoch([[50, 0, 0], [50, 15, 0]], { t0Sec: 0, durationSec: 1 }),
        voice: "past",
        group: "pause-baseline",
        pick: "scrub",
        mode: "detached",
    })
    b.cuePick.setMoonScrubHandler(tMs => pastClicks.push(tMs))

    const code = "fw 50\nlt 90\nfw 15"
    const res = b.field.proposeCandidate(
        code,
        { focus: { line: 2, endLine: 3 } },
        {
            id: "prop-1",
            kind: "tail",
            ghostText: "lt 90\nfw 15", replacement: "lt 90\nfw 15",
            anchor: { from: 6, to: 6 },
            context: { docRevision: 1, selectionSignature: "6-6", peerAddr: "Ada", drafting: false },
        },
    )

    assert.equal(res.ok, true)
    assert.equal(res.result.status, "ready")
    assert.equal(b.field.state.phase, "proposed")
    assert.equal(b.scheduler.ghosts.hasGroup("proposal"), false, "proposals render via native cue system, not GhostLedger")

    const cue = b.proposalCue()
    assert.ok(cue)
    assert.equal(cue.kind, "proposal")
    assert.equal(cue.tone, "continuation")
    assert.equal(cue.stale, false)
    assert.equal(cue.turns.length, 1, "focused lt 90 turn is preserved alongside fw 15 stroke")
    assert.equal(cue.segments.length, 1)
    assert.equal(cue.heads.length, 1)

    const decos = b.view.decorations()
    assert.equal(decos.items.length, 1)
    const widgetEl = decos.items[0].widget.toDOM(b.view)
    assert.equal(widgetEl.dataset.stale, "false")
    assert.equal(widgetEl.dataset.digest, res.result.basis.digest)
    assert.equal(widgetEl.textContent, "lt 90\nfw 15")

    const down = b.cuePick.pointerDown([50, 8], { pointerId: 1 })
    assert.equal(down.hit.voice, "past", "the decorative peer track and proposal leave the canvas gesture alone")
    assert.equal(b.cuePick.pointerUp(1, {}), true, "the paused seek keeps its release")
    assert.equal(b.commits.length, 0, "bare canvas click must never silently commit a proposal")
    assert.equal(pastClicks.length, 1)
    assert.equal(b.field.state.phase, "proposed")

    assert.equal(b.field.handleTab(), true, "explicit accept kindles the proposal")
    assert.equal(b.commits.length, 1)
    assert.equal(b.commits[0].source, "tab")
    assert.equal(b.commits[0].replacement, "lt 90\nfw 15")
    assert.deepEqual(b.commits[0].anchor, { from: 6, to: 6 })
    assert.equal(b.field.state.phase, "idle")
    assert.equal(b.proposalCue(), null)
    assert.equal(b.ghostText.read(b.view), null)

    b.field.dispose()
})

test("Tab kindles when proposed, refuses when stale or idle, softens stale cue to ghost tone, and preserves digest cue", () => {
    const b = proposalBench()
    assert.equal(b.view.press("Tab"), false, "idle Tab must not be stolen")

    const res = b.field.proposeCandidate(
        "fw 20",
        {},
        {
            id: "prop-stale",
            kind: "tail",
            ghostText: "fw 20", replacement: "fw 20",
            anchor: { from: 0, to: 0 },
            context: { docRevision: 4, selectionSignature: "0-0" },
        },
    )
    assert.equal(res.ok, true)
    assert.equal(b.proposalCue()?.tone, "continuation")

    assert.equal(b.field.onContextChange({ docRevision: 5 }), true)
    assert.equal(b.field.state.phase, "stale")
    assert.equal(b.field.state.computedDigest, res.result.basis.digest)
    assert.equal(b.proposalCue()?.stale, true)
    assert.equal(b.proposalCue()?.tone, "ghost")

    const decos = b.view.decorations()
    const widgetEl = decos.items[0].widget.toDOM(b.view)
    assert.equal(widgetEl.dataset.stale, "true")
    assert.ok(widgetEl.textContent.includes(`as of ${res.result.basis.digest.slice(0, 8)}`))

    assert.equal(b.view.press("Tab"), false, "stale proposal must refuse Tab kindle")
    const clickStale = b.cuePick.pointerDown([10, 0], { pointerId: 1 })
    assert.equal(clickStale.claimed, false, "stale cue cannot be clicked to kindle")
    assert.equal(b.commits.length, 0)

    const fresh = b.field.proposeCandidate(
        "fw 30",
        {},
        {
            id: "prop-fresh",
            kind: "tail",
            ghostText: "fw 30", replacement: "fw 30",
            anchor: { from: 0, to: 0 },
            context: { docRevision: 5, selectionSignature: "0-0" },
        },
    )
    assert.equal(fresh.ok, true)
    assert.equal(b.view.press("Tab"), true)
    assert.equal(b.commits.length, 1)
    assert.equal(b.commits[0].source, "tab")
    assert.equal(b.commits[0].replacement, "fw 30")
    assert.equal(b.field.state.phase, "idle")

    b.field.dispose()
})

test("exhale dismisses proposed and stale proposals, fades cue gently, clears ghost text, and fires onExhaled", () => {
    const b = proposalBench()
    assert.equal(b.field.exhale(), false, "idle exhale is a no-op")

    b.field.proposeCandidate(
        "fw 25",
        {},
        {
            id: "prop-esc",
            kind: "tail",
            ghostText: "fw 25",
            anchor: { from: 0, to: 0 },
            context: { docRevision: 1 },
        },
    )
    assert.equal(b.proposalCue()?.segments.length, 1)

    assert.equal(b.view.press("Escape"), true)
    assert.equal(b.field.state.phase, "idle")
    const exhalingCue = b.proposalCue()
    assert.equal(exhalingCue?.segments.length ?? 0, 0, "active target clears on exhale while fade envelope runs")
    assert.equal(exhalingCue?.active(1000), true)
    assert.equal(exhalingCue?.active(5000), false)
    assert.equal(b.ghostText.read(b.view), null)
    assert.equal(b.exhaled.length, 1)
    assert.equal(b.exhaled[0].id, "prop-esc")

    b.field.proposeCandidate(
        "fw 35",
        {},
        {
            id: "prop-stale-esc",
            kind: "tail",
            ghostText: "fw 35",
            anchor: { from: 0, to: 0 },
            context: { docRevision: 1 },
        },
    )
    b.field.onContextChange({ docRevision: 2 })
    assert.equal(b.field.state.phase, "stale")
    assert.equal(b.field.exhale(), true)
    assert.equal(b.field.state.phase, "idle")
    assert.equal(b.exhaled.length, 2)
    assert.equal(b.exhaled[1].id, "prop-stale-esc")

    b.field.dispose()
    assert.equal(b.proposalCue(), null)
})

test("refresh has zero churn, scheduler swap keeps live proposal cue, and refused candidates stay clean", () => {
    const b = proposalBench()

    const bad = b.field.proposeCandidate("fw random", {}, { id: "bad", ghostText: "fw random", anchor: { from: 0, to: 0 } })
    assert.equal(bad.ok, false)
    assert.equal(bad.result.status, "unavailable")
    assert.equal(bad.result.reason, "nondeterministic-random")
    assert.equal(b.field.state.phase, "idle")
    assert.equal(b.proposalCue(), null)

    b.field.proposeCandidate("fw 10", {}, { id: "p1", ghostText: "fw 10", anchor: { from: 0, to: 0 } })
    assert.ok(b.proposalCue())
    const rev = b.setCueRevisions
    b.field.refresh()
    b.field.refresh()
    assert.equal(b.setCueRevisions, rev, "settled refresh must not churn turtle.setCue")

    const s2 = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    b.swapScheduler(s2)
    b.field.refresh()
    assert.ok(b.proposalCue(), "proposal cue lives on turtle cue surface across scheduler swaps")

    b.field.dispose()
    assert.equal(b.proposalCue(), null)
})

test("createProposalGhostText degrades cleanly when CM6 APIs are absent", () => {
    const fallback = createProposalGhostText()
    assert.deepEqual(fallback.extension, [])
    assert.equal(fallback.read(null), null)
    assert.doesNotThrow(() => fallback.paint(null, null))
})

test("replacement proposals mark [from, to) + place widget at to, and equal paint skips CM6 dispatch", () => {
    const b = proposalBench()
    const res = b.field.proposeCandidate(
        "fw 80",
        {},
        {
            id: "rep-1",
            kind: "peer-fork",
            ghostText: "fw 80",
            anchor: { from: 0, to: 5 },
            context: { docRevision: 1 },
        },
    )
    assert.equal(res.ok, true)
    const decos = b.view.decorations()
    assert.equal(decos.items.length, 2)
    assert.equal(decos.items[0].kind, "mark")
    assert.equal(decos.items[0].from, 0)
    assert.equal(decos.items[0].to, 5)
    assert.equal(decos.items[0].class, "cm-proposal-replace")
    assert.equal(decos.items[1].kind, "widget")
    assert.equal(decos.items[1].pos, 5)

    const dispatches = b.view.dispatchCount
    b.ghostText.paint(b.view, b.ghostText.read(b.view))
    assert.equal(b.view.dispatchCount, dispatches, "re-painting an identical spec must not dispatch a CM6 transaction")
    b.field.dispose()
})

test("re-entrant propose inside onCommitEdit survives because cleanup runs strictly before commitEdit", () => {
    let chained = false
    const cues = new Map()
    const cm6 = makeFakeCm6()
    let field = null
    const ghostText = createProposalGhostText(cm6, {
        onTab: () => field?.handleTab() === true,
        onEscape: () => field?.exhale() === true,
    })
    const view = makeFakeView(ghostText.extension, "fw 50\n")
    field = createProposalField({
        turtle: {
            setCue(key, cue) {
                if (cue == null) cues.delete(key)
                else cues.set(key, cue)
            },
        },
        viewOf: () => view,
        ghostText,
        onCommitEdit: () => {
            if (chained) return
            chained = true
            field.proposeCandidate("fw 90", {}, { id: "chained-2", ghostText: "fw 90", anchor: { from: 0, to: 0 } })
        },
    })

    field.proposeCandidate("fw 10", {}, { id: "first-1", ghostText: "fw 10", replacement: "fw 10", anchor: { from: 0, to: 0 } })
    assert.equal(view.press("Tab"), true)
    assert.equal(chained, true)
    assert.equal(field.state.phase, "proposed")
    assert.equal(field.state.proposal.id, "chained-2")
    assert.ok(cues.get("proposal"))
    assert.equal(ghostText.read(view)?.ghostText, "fw 90")
    field.dispose()
})

test("a new proposal in the same slot replaces the cue; refresh restores it without restarting", () => {
    const b = proposalBench()
    const cue1 = { segments: [{ from: [0, 0, 0], to: [10, 0, 0] }], glides: [], turns: [], heads: [] }
    const cue2 = { segments: [{ from: [0, 0, 0], to: [0, 25, 0] }], glides: [], turns: [], heads: [] }

    assert.equal(b.field.propose({ id: "cue-only", cue: cue1 }), true)
    assert.deepEqual(b.proposalCue().segments[0].to, [10, 0, 0])

    assert.equal(b.field.propose({ id: "cue-only", cue: cue2 }), true)
    const replacement = b.proposalCue()
    assert.deepEqual(replacement.segments[0].to, [0, 25, 0], "same id and null digest must not reuse the old cue")

    b.cues.clear()
    assert.equal(b.proposalCue(), null)
    b.field.refresh()
    assert.equal(b.proposalCue(), replacement)
    assert.ok(b.proposalCue(), "refresh restores live cue if externally cleared")
    b.field.dispose()
})

test("re-entrant propose and dispose inside setCue abort obsolete continuations cleanly", () => {
    const b = proposalBench()
    const cue1 = { segments: [{ from: [0, 0, 0], to: [10, 0, 0] }], glides: [], turns: [], heads: [] }
    const cue2 = { segments: [{ from: [0, 0, 0], to: [33, 0, 0] }], glides: [], turns: [], heads: [] }

    let hijacked = false
    const stopHijack = b.watchCue(() => {
        if (hijacked) return
        hijacked = true
        b.field.propose({ id: "p3-inner", ghostText: "fw 33", anchor: { from: 0, to: 0 }, cue: cue2 })
    })
    b.field.propose({ id: "p2-outer", ghostText: "fw 22", anchor: { from: 0, to: 0 }, cue: cue1 })
    stopHijack()
    assert.equal(hijacked, true)
    assert.equal(b.field.state.proposal.id, "p3-inner", "re-entrant propose during syncView wins")
    assert.deepEqual(b.proposalCue().segments[0].to, [33, 0, 0])
    assert.equal(b.ghostText.read(b.view)?.ghostText, "fw 33", "obsolete outer continuation must not overwrite CM6 ghost text")

    let disposedInWatch = false
    const stopDispose = b.watchCue(() => {
        if (disposedInWatch) return
        disposedInWatch = true
        b.field.dispose()
    })
    b.field.propose({ id: "p4-after-dispose", ghostText: "fw 44", anchor: { from: 0, to: 0 }, cue: cue1 })
    stopDispose()
    assert.equal(disposedInWatch, true)
    assert.equal(b.field.state.phase, "idle")
    assert.equal(b.proposalCue(), null, "no cue may remain after dispose during syncView")
    assert.equal(b.ghostText.read(b.view), null, "no CM6 ghost text may paint after dispose during syncView")
})

test("synchronous refresh() inside setCue watcher during proposeCandidate never recurses or churns", () => {
    const b = proposalBench()
    let watchCalls = 0
    const stopWatch = b.watchCue(() => {
        watchCalls += 1
        b.field.refresh()
    })
    const res = b.field.proposeCandidate(
        "fw 30",
        {},
        { id: "p-reentrant-refresh", kind: "completion", ghostText: " 30", anchor: { from: 2, to: 2 } },
    )
    stopWatch()
    assert.equal(res.ok, true)
    assert.equal(watchCalls, 1, "re-entrant refresh during syncView must not clear and re-publish")
    assert.ok(b.proposalCue())
    assert.equal(b.ghostText.read(b.view)?.ghostText, " 30")
    b.field.dispose()
})
