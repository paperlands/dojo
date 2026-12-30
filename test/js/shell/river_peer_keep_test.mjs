// Unified peer reconciliation in river.js: seeOuterShell, peerKeep, outerSelect,
// and outerClose share one addr-keyed rule routed through lifecycle.js and the
// selection() fence, so arrival order between live weather and durable keeps
// stops mattering.

import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
import { createSelectionIntent } from "../../../assets/js/hooks/shell/selection-intent.js"

const source = readFileSync(new URL("../../../assets/js/hooks/shell/river.js", import.meta.url), "utf8")

const start = source.indexOf("    function reconcilePeer(next) {")
assert.ok(start >= 0, "reconcilePeer must exist in river.js")
const end = source.indexOf("\n    const wheel = mountWheel(", start)
assert.ok(end > start, "peer handlers slice boundary must hold")
const handlerSource = source.slice(start, end)

const PRESENT = "present"

function fixture(initial = {}) {
    const calls = { paintFocus: 0, setFocus: [], refolds: [] }
    const intent = initial.intent ?? null
    const scope = {
        PRESENT,
        peer: initial.peer ?? null,
        focus: initial.focus ?? "core",
        forkBase: initial.forkBase ?? null,
        lineHead: initial.lineHead ?? null,
        at: initial.at ?? { key: PRESENT, id: null },
        lanes: initial.lanes ?? { core: new Set(), peer: new Set() },
        selection: () => intent,
        paintFocus: () => { calls.paintFocus += 1 },
        setFocus: (next) => {
            calls.setFocus.push(next)
            if (next === scope.focus) return
            scope.focus = next
            scope.paintFocus()
        },
        refold: (opts) => { calls.refolds.push(opts ? { ...opts } : null) },
    }
    const ctx = createContext(scope)
    runInContext(handlerSource, ctx)
    return {
        scope,
        calls,
        seeOuterShell: (payload) => runInContext("onSeeOuterShell", ctx)(payload),
        peerKeep: (payload) => runInContext("onPeerKeep", ctx)(payload),
        outerSelect: (payload) => runInContext("onOuterSelect", ctx)(payload),
        outerClose: (payload) => runInContext("onOuterClose", ctx)(payload),
    }
}

test("river routes all outer/peer events through lifecycle.js with no raw window phx listeners", () => {
    assert.match(
        source,
        /export const river = \{\s*events:\s*\["seeOuterShell", "outerSelect", "outerClose", "peerKeep"\],/,
    )
    assert.match(source, /if \(name === "seeOuterShell"\) selection\(\)\?\.arrive\(name, payload\)/)
    assert.doesNotMatch(source, /bindOuter|addEventListener\("phx:/)
    assert.match(
        source,
        /seeOuterShell:\s*onSeeOuterShell,\s*outerSelect:\s*onOuterSelect,\s*outerClose:\s*onOuterClose,\s*peerKeep:\s*onPeerKeep,/,
    )
})

test("seeOuterShell for a new subject resets walk and rests at PRESENT; same subject merges in place", () => {
    const f = fixture()
    const w1 = "w".repeat(64)
    const b1 = "b".repeat(64)
    const b2 = "d".repeat(64)

    f.seeOuterShell({
        addr: "class:shell:PaperLand:alice",
        origin_name: "Alice",
        work_id: w1,
        base_id: b1,
    })

    assert.deepEqual({ ...f.scope.peer }, {
        addr: "class:shell:PaperLand:alice",
        name: "Alice",
        work: w1,
        base: b1,
    })
    assert.equal(f.scope.focus, "peer")
    assert.equal(f.calls.paintFocus, 1)
    assert.deepEqual(f.calls.refolds, [{ rest: PRESENT }])

    // Child walks into past history and hovers their own core lane.
    f.scope.forkBase = b1
    f.scope.lineHead = "h".repeat(64)
    f.scope.at = { key: "cmp:0:old", id: "old" }
    f.scope.focus = "core"

    // Another live hatch arrives for the SAME peer — must NOT yank seat or steal focus.
    f.seeOuterShell({
        addr: "class:shell:PaperLand:alice",
        origin_name: "Alice",
        work_id: w1,
        base_id: b2,
    })

    assert.equal(f.scope.peer.base, b2)
    assert.equal(f.scope.forkBase, b1, "same-subject news keeps forkBase for compareFold")
    assert.equal(f.scope.lineHead, "h".repeat(64), "same-subject news keeps lineHead")
    assert.deepEqual(f.scope.at, { key: "cmp:0:old", id: "old" }, "same-subject news keeps child's seat")
    assert.equal(f.scope.focus, "core", "same-subject news does not steal focus")
    assert.deepEqual(f.calls.refolds, [{ rest: PRESENT }, null])
})

test("same-subject seeOuterShell returns focus to core when peer drops work", () => {
    const f = fixture({
        peer: {
            addr: "class:shell:PaperLand:alice",
            name: "Alice",
            work: "w".repeat(64),
            base: "b".repeat(64),
        },
        focus: "peer",
    })

    f.seeOuterShell({
        addr: "class:shell:PaperLand:alice",
        origin_name: "Alice",
        work_id: null,
        base_id: null,
    })

    assert.equal(f.scope.peer.work, null)
    assert.equal(f.scope.focus, "core", "focus returns to core when peer water disappears")
    assert.deepEqual(f.calls.setFocus, ["core"])
    assert.deepEqual(f.calls.refolds, [null])
})

test("matching peerKeep updates work/name without overwriting base or stealing focus", () => {
    const base = "b".repeat(64)
    const f = fixture({
        peer: {
            addr: "class:shell:PaperLand:alice",
            name: "Alice",
            work: "w".repeat(64),
            base,
        },
        focus: "core",
    })

    f.peerKeep({
        addr: "class:shell:PaperLand:alice",
        root: "r".repeat(64),
        work: "w".repeat(64),
        id: "c".repeat(64),
        name: "Alice Prime",
    })

    assert.equal(f.scope.peer.base, base, "peerKeep never overwrites local editing base with commit id")
    assert.equal(f.scope.peer.name, "Alice Prime")
    assert.equal(f.scope.focus, "core", "existing compare focus is preserved")
    assert.equal(f.calls.paintFocus, 0)
    assert.deepEqual(f.calls.refolds, [null])
})

test("first keep for a previously workless peer promotes focus via setFocus regardless of arrival order", () => {
    const origin = "1".repeat(64)
    const initial = () => ({
        peer: {
            addr: "class:shell:PaperLand:alice",
            name: "Alice",
            work: null,
            base: null,
        },
        focus: "core",
        at: { key: "kept:2", id: "k2" },
    })

    // Order A: peerKeep arrives before seeOuterShell
    const a = fixture(initial())
    a.peerKeep({ addr: "class:shell:PaperLand:alice", work: origin, id: origin, name: "Alice" })
    a.seeOuterShell({ addr: "class:shell:PaperLand:alice", origin_name: "Alice", work_id: origin, base_id: origin })

    // Order B: seeOuterShell arrives before peerKeep
    const b = fixture(initial())
    b.seeOuterShell({ addr: "class:shell:PaperLand:alice", origin_name: "Alice", work_id: origin, base_id: origin })
    b.peerKeep({ addr: "class:shell:PaperLand:alice", work: origin, id: origin, name: "Alice" })

    assert.deepEqual({ ...a.scope.peer }, { ...b.scope.peer })
    assert.equal(a.scope.focus, "peer")
    assert.equal(b.scope.focus, "peer")
    assert.deepEqual(a.calls.setFocus, ["peer"])
    assert.deepEqual(b.calls.setFocus, ["peer"])
    assert.deepEqual(a.scope.at, { key: "kept:2", id: "k2" })
    assert.deepEqual(b.scope.at, { key: "kept:2", id: "k2" })
    assert.deepEqual(a.calls.refolds, [null, null])
    assert.deepEqual(b.calls.refolds, [null, null])
})

test("peerKeep ignores inactive peer, mismatched addr, or missing payload and preserves fields on non-strings", () => {
    const idle = fixture({ peer: null })
    idle.peerKeep({ addr: "class:shell:PaperLand:alice", work: "1".repeat(64), id: "1".repeat(64) })
    assert.equal(idle.calls.refolds.length, 0)

    const work = "w".repeat(64)
    const base = "b".repeat(64)
    const f = fixture({
        peer: { addr: "class:shell:PaperLand:alice", name: "Alice", work, base },
        focus: "peer",
    })
    f.peerKeep({ addr: "class:shell:PaperLand:bob", work: "9".repeat(64), id: "9".repeat(64) })
    f.peerKeep(null)
    assert.equal(f.calls.refolds.length, 0)

    f.peerKeep({ addr: "class:shell:PaperLand:alice", work: undefined, id: 123, name: "" })
    assert.deepEqual({ ...f.scope.peer }, {
        addr: "class:shell:PaperLand:alice",
        name: "Alice",
        work,
        base,
    })
    assert.deepEqual(f.calls.refolds, [null])
})

test("selection fence blocks stale seeOuterShell and stale server outerClose; malformed outerSelect is ignored", () => {
    const intent = createSelectionIntent()
    const f = fixture({ intent })

    // User selects Charlie locally (request pending).
    const selectCharlie = { addr: "class:shell:PaperLand:charlie", view: "watch", draft_live: true, follow_peer: true }
    const token = intent.open(selectCharlie)
    assert.ok(token)

    // A stale seeOuterShell for Alice arrives while Charlie is pending.
    const staleAlice = { addr: "class:shell:PaperLand:alice", origin_name: "Alice", work_id: "w".repeat(64), base_id: null }
    intent.arrive("seeOuterShell", staleAlice)
    f.seeOuterShell(staleAlice)
    assert.equal(f.scope.peer, null, "stale seeOuterShell cannot hijack river")

    // Install Charlie locally; a stale server outerClose while pending must not drop Charlie.
    const charlieDoc = { addr: "class:shell:PaperLand:charlie", origin_name: "Charlie", work_id: "w".repeat(64), base_id: null }
    assert.equal(intent.install(token, charlieDoc), true)
    f.seeOuterShell(charlieDoc)
    assert.equal(f.scope.peer?.addr, "class:shell:PaperLand:charlie")

    f.outerClose({})
    assert.equal(f.scope.peer?.addr, "class:shell:PaperLand:charlie", "stale server close ignored while pending")

    // Malformed outerSelect cannot drop peer.
    f.outerSelect({})
    assert.equal(f.scope.peer?.addr, "class:shell:PaperLand:charlie")

    // Local close clears peer and lanes.
    f.scope.lanes = { core: new Set(["a"]), peer: new Set(["b"]) }
    f.outerClose({ local: true })
    assert.equal(f.scope.peer, null)
    assert.equal(f.scope.focus, "core")
    assert.equal(f.scope.lanes.core.size, 0)
    assert.equal(f.scope.lanes.peer.size, 0)
})
