// Annotations: fork and head labels are resolved from column data, never by
// scanning the rail after paint.
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { name, write } from "../../../assets/js/keep/entry.js"
import { installDom, makeEl } from "./dom-shim.mjs"

const ROOT = "r".repeat(64)
const WORK = "w".repeat(64)

function snap(tag, { t = 1 } = {}) {
    const body = { source_id: name(tag), diagnostics: [], buffer_id: null }
    return write("snap", body, { root: ROOT, target: WORK, ts: { t, n: 0 } })
}

function column(key, sky, water = null) {
    return { key, sky, water, trunk: false, meet: false }
}

let uninstall
let paint
let annotate

beforeEach(async () => {
    uninstall = installDom()
    ;({ paint, annotate } = await import("../../../assets/js/river/paint.js"))
})

afterEach(() => uninstall())

describe("annotate: ids resolve against the column that carries the bytes", () => {
    test("fork lands on the sky lane, heads on the column", () => {
        const base = snap("base")
        const head = snap("head")
        const peer = snap("peer")
        const columns = [column("base:" + name(base), base), column("cmp:0", head, peer)]

        const marks = annotate(columns, {
            fork: { id: name(base), label: "forked from base" },
            head: { id: name(head), label: "you" },
            peerHead: { id: name(peer), label: "@wren" },
        })

        assert.deepEqual(marks.get(`base:${name(base)}`), {
            fork: "true",
            forkLabel: "forked from base",
        })
        assert.deepEqual(marks.get("cmp:0"), {
            head: "core",
            label: "you",
            peerHead: "peer",
            peerLabel: "@wren",
        })
    })

    test("nothing marked → no rows; a peer id never marks a sky seat", () => {
        const base = snap("base")
        const head = snap("head")
        const peer = snap("peer")
        const columns = [column("theirs", null, peer), column("mine", head)]

        assert.equal(annotate(columns, {}).size, 0)
        assert.equal(annotate(columns, { fork: { id: name(peer) } }).size, 0)
        assert.equal(annotate(columns, { head: { id: name(peer) } }).size, 0)
        assert.equal(annotate(columns, { peerHead: { id: name(head) } }).size, 0)
    })

    test("the base column and the head column may be the same one", () => {
        const base = snap("base")
        const marks = annotate([column(`base:${name(base)}`, base)], {
            fork: { id: name(base), label: "fork" },
            head: { id: name(base), label: "you" },
        })

        assert.deepEqual(marks.get(`base:${name(base)}`), {
            fork: "true",
            forkLabel: "fork",
            head: "core",
            label: "you",
        })
    })
})

describe("paint: annotations travel with the columns and are cleared when they move", () => {
    const noFace = () => null
    const shared = () => false

    test("a fork mark on the sky seat is removed when the fork moves", () => {
        const rail = makeEl()
        const base = snap("base")
        const head = snap("head")
        const other = snap("other")
        const first = [column(`cmp:0:${name(head)}`, head), column(`base:${name(base)}`, base)]
        paint(rail, first, {
            kept: shared,
            faceOf: noFace,
            fork: { id: name(head), label: "fork" },
        })

        const seat = rail.querySelector(`[data-id="${name(head)}"]`)
        assert.equal(seat.dataset.fork, "true")
        assert.equal(seat.dataset.forkLabel, "fork")

        const moved = [column(`cmp:0:${name(head)}`, head), column(`base:${name(other)}`, other)]
        paint(rail, moved, {
            kept: shared,
            faceOf: noFace,
            fork: { id: name(other), label: "fork" },
        })

        assert.equal(seat.dataset.fork, undefined)
        assert.equal(seat.dataset.forkLabel, undefined)
    })

    test("head labels appear and disappear with the lane they belong to", () => {
        const rail = makeEl()
        const head = snap("head")
        const peer = snap("peer")
        const alone = [column("cmp:0", head, peer)]
        paint(rail, alone, {
            kept: shared,
            faceOf: noFace,
            head: { id: name(head), label: "you" },
            peerHead: { id: name(peer), label: "@wren" },
        })

        const col = rail.children[0]
        assert.equal(col.dataset.head, "core")
        assert.equal(col.dataset.label, "you")
        assert.equal(col.dataset.peerHead, "peer")
        assert.equal(col.dataset.peerLabel, "@wren")

        paint(rail, [column("cmp:0", head, peer)], { kept: shared, faceOf: noFace })

        assert.equal(col.dataset.head, undefined)
        assert.equal(col.dataset.label, undefined)
        assert.equal(col.dataset.peerHead, undefined)
        assert.equal(col.dataset.peerLabel, undefined)
    })
})
