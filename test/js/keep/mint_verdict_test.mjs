import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { write, name } from "../../../assets/js/keep/entry.js"
import {
    originRoot,
    decideHand,
    decideNewHand,
    decideOrigin,
    decideSnapshot,
    mintErrorMessage,
} from "../../../assets/js/keep/mint-verdict.js"

const ROOT_A = "a".repeat(64)
const ROOT_B = "b".repeat(64)
const ORIGIN_A = write("snap", { title: "birth" }, { root: ROOT_A, ts: { t: 1, n: 0 } })
const WORK_A = name(ORIGIN_A)
const CHILD_A = write("snap", { title: "child" }, { root: ROOT_A, target: WORK_A, ts: { t: 2, n: 0 } })
const PROOF = { alg: "ES256", sig: "deadbeef" }

describe("originRoot — valid targetless origin predicate", () => {
    test("returns the root for a matching targetless origin entry", () => {
        assert.equal(originRoot(ORIGIN_A, WORK_A), ROOT_A)
    })

    test("returns null for a child, wrong work id, non-string, corrupt JSON, or empty root", () => {
        assert.equal(originRoot(CHILD_A, name(CHILD_A)), null)
        assert.equal(originRoot(ORIGIN_A, "wrong-work"), null)
        assert.equal(originRoot(null, WORK_A), null)
        assert.equal(originRoot(ORIGIN_A, null), null)
        assert.equal(originRoot(ORIGIN_A, ""), null)
        assert.equal(originRoot("not json", name("not json")), null)
        const emptyRoot = write("snap", { title: "empty" }, { root: "", ts: { t: 3, n: 0 } })
        assert.equal(originRoot(emptyRoot, name(emptyRoot)), null)
    })
})

describe("decideHand — signing readiness table", () => {
    test("signing unavailable refuses without offering a new hand", () => {
        const verdict = decideHand({ signing: "unavailable", root: ROOT_A })
        assert.equal(verdict.kind, "refuse")
        assert.equal(verdict.reason, "signing-unavailable")
        assert.match(verdict.message, /secure context/)
    })

    test("signing none offers a new hand with null expectedRoot", () => {
        const verdict = decideHand({ signing: "none", root: null })
        assert.equal(verdict.kind, "confirm-new-hand")
        assert.equal(verdict.reason, "none")
        assert.equal(verdict.expectedRoot, null)
        assert.match(verdict.prompt, /no signing hand/)
    })

    test("signing keyless offers a new hand carrying the existing root", () => {
        const verdict = decideHand({ signing: "keyless", root: ROOT_A })
        assert.equal(verdict.kind, "confirm-new-hand")
        assert.equal(verdict.reason, "keyless")
        assert.equal(verdict.expectedRoot, ROOT_A)
        assert.match(verdict.prompt, /key is missing/)
    })

    test("missing hand, unknown signing state, or ready-without-root refuses", () => {
        for (const hand of [null, undefined, {}, { signing: "ready", root: "" }, { signing: "ready", root: null }, { signing: "unknown", root: ROOT_A }]) {
            const verdict = decideHand(hand)
            assert.equal(verdict.kind, "refuse")
            assert.equal(verdict.reason, "no-hand")
        }
    })

    test("ready with a non-empty root proceeds", () => {
        assert.deepEqual(decideHand({ signing: "ready", root: ROOT_A }), {
            kind: "ready",
            root: ROOT_A,
        })
    })
})

describe("decideNewHand — explicit hand recovery verdicts", () => {
    test("stale-hand error refuses with retry guidance", () => {
        const verdict = decideNewHand({ error: { code: "stale-hand" } })
        assert.equal(verdict.kind, "refuse")
        assert.equal(verdict.reason, "stale-hand")
        assert.match(verdict.message, /hand changed/)
    })

    test("generic error refuses without preparing a stream", () => {
        const verdict = decideNewHand({ error: new Error("boom") })
        assert.equal(verdict.kind, "refuse")
        assert.equal(verdict.reason, "new-hand-failed")
        assert.match(verdict.message, /could not create a new hand/)
    })

    test("unchanged result restores the standing stream", () => {
        const verdict = decideNewHand({ seated: { changed: false, root: ROOT_A } })
        assert.deepEqual(verdict, {
            kind: "restored",
            root: ROOT_A,
            message: "hand available again — keep again",
        })
    })

    test("changed result prepares a new work under the new root", () => {
        const verdict = decideNewHand({ seated: { changed: true, root: ROOT_B } })
        assert.deepEqual(verdict, {
            kind: "prepare",
            root: ROOT_B,
            message: "new hand ready — keep again for the new work",
        })
    })
})

describe("decideOrigin — work continuation vs attributed fork", () => {
    test("absent workId starts a fresh work without origin inspection", () => {
        assert.deepEqual(decideOrigin({ workId: null, handRoot: ROOT_A }), {
            kind: "continue",
            workId: null,
        })
    })

    test("same-root proved origin continues the existing work", () => {
        assert.deepEqual(
            decideOrigin({ workId: WORK_A, handRoot: ROOT_A, origin: ORIGIN_A, proof: PROOF }),
            { kind: "continue", workId: WORK_A },
        )
    })

    test("missing, corrupt, or child origin requests a fork with invalid-origin reason", () => {
        for (const [origin, workId] of [
            [null, WORK_A],
            ["not json", name("not json")],
            [CHILD_A, name(CHILD_A)],
            [ORIGIN_A, "other-id"],
        ]) {
            const verdict = decideOrigin({ workId, handRoot: ROOT_A, origin, proof: PROOF })
            assert.equal(verdict.kind, "confirm-fork")
            assert.equal(verdict.reason, "invalid-origin")
        }
    })

    test("different-root origin requests a fork with foreign-origin reason", () => {
        const verdict = decideOrigin({ workId: WORK_A, handRoot: ROOT_B, origin: ORIGIN_A, proof: PROOF })
        assert.equal(verdict.kind, "confirm-fork")
        assert.equal(verdict.reason, "foreign-origin")
    })

    test("same-root unproven origin requests a fork with unproven-origin reason", () => {
        const verdict = decideOrigin({ workId: WORK_A, handRoot: ROOT_A, origin: ORIGIN_A, proof: null })
        assert.equal(verdict.kind, "confirm-fork")
        assert.equal(verdict.reason, "unproven-origin")
    })
})

describe("decideSnapshot — picture ownership and source convergence", () => {
    const claim = { id: "c1" }

    test("missing shot or non-string source refuses as missing-document", () => {
        for (const shot of [null, undefined, {}, { claim, body: null }, { claim, body: { source: 42 } }]) {
            const verdict = decideSnapshot({ shot, claim, source: "fw 1" })
            assert.equal(verdict.kind, "refuse")
            assert.equal(verdict.reason, "missing-document")
            assert.equal(verdict.message, "no picture — not kept")
        }
    })

    test("foreign claim or stale source refuses as snapshot-mismatch", () => {
        const foreign = decideSnapshot({
            shot: { claim: { id: "other" }, body: { source: "fw 1" }, path: "data:image/png;base64,AA==" },
            claim,
            source: "fw 1",
        })
        assert.equal(foreign.kind, "refuse")
        assert.equal(foreign.reason, "snapshot-mismatch")

        const stale = decideSnapshot({
            shot: { claim, body: { source: "fw 2" }, path: "data:image/png;base64,AA==" },
            claim,
            source: "fw 1",
        })
        assert.equal(stale.kind, "refuse")
        assert.equal(stale.reason, "snapshot-mismatch")
    })

    test("matching claim and source (including empty string) is mintable", () => {
        const doc = { source: "" }
        const verdict = decideSnapshot({
            shot: { claim, body: doc, path: "data:image/png;base64,AA==" },
            claim,
            source: "",
        })
        assert.deepEqual(verdict, {
            kind: "mint",
            document: doc,
            path: "data:image/png;base64,AA==",
        })
    })
})

describe("mintErrorMessage — mint failure copy", () => {
    test("maps needs-hand, stale-hand, QuotaExceededError, and fallback errors", () => {
        assert.equal(mintErrorMessage({ code: "needs-hand" }), "keep needs a hand — keep again")
        assert.equal(mintErrorMessage({ code: "stale-hand" }), "the hand changed — keep again")
        assert.equal(
            mintErrorMessage(new DOMException("full", "QuotaExceededError")),
            "storage is full — could not keep",
        )
        assert.equal(mintErrorMessage(new Error("io")), "keep not confirmed — try again")
        assert.equal(mintErrorMessage(null), "keep not confirmed — try again")
    })
})
