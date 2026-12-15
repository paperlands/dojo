import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { commands, formatArgs } from "../../../assets/js/terminal/operations.js"

const fakeView = (initial) => {
    let text = initial
    const lines = () => text.split("\n")
    const fromOf = (n) => lines().slice(0, n - 1).reduce((sum, line) => sum + line.length + 1, 0)
    const doc = () => ({
        toString: () => text,
        line: (n) => {
            const row = lines()[n - 1] ?? ""
            const from = fromOf(n)
            return { text: row, from, to: from + row.length }
        },
        lineAt: (offset) => {
            const rows = lines()
            let from = 0
            for (let i = 0; i < rows.length; i++) {
                const to = from + rows[i].length
                if (offset <= to || i === rows.length - 1) {
                    return { number: i + 1, text: rows[i], from, to }
                }
                from = to + 1
            }
            return { number: 1, text: "", from: 0, to: 0 }
        },
        sliceDoc: (a, b) => text.slice(a, b),
    })
    const view = {
        get state() {
            return { doc: doc(), sliceDoc: (a, b) => text.slice(a, b), selection: { main: { head: text.length, from: text.length, to: text.length } } }
        },
        dispatch(tr) {
            if (tr?.changes) {
                const { from, to, insert } = tr.changes
                text = text.slice(0, from) + insert + text.slice(to)
            }
        },
    }
    return { view, read: () => text }
}

const cm6 = { EditorSelection: { cursor: () => ({}) }, EditorView: { scrollIntoView: () => ({}) } }

describe("formatArgs", () => {
    test("ordinary commands stay space-separated", () => {
        assert.equal(formatArgs([50], "fw"), " 50")
        assert.equal(formatArgs(["red"], "beColour"), " red")
    })

    test("let births the place, then writes the law", () => {
        assert.equal(formatArgs(["A", "distance", "=", 50], "let"), "let A\nlet A.distance=50")
        assert.equal(formatArgs(["B", "x", "=", 0], "let"), "let B\nlet B.x=0")
        assert.equal(formatArgs(["A", "tilt", "<=", 45], "let"), "let A\nlet A.tilt<=45")
    })

    test("a prelude form introduces its binding only when the document lacks it", () => {
        globalThis.requestAnimationFrame = () => 0
        const fresh = fakeView("fw 1")
        commands.cmd(fresh.view, { command: "trace", args: ["A"], batch: false }, cm6)
        assert.equal(fresh.read(), "fw 1\nlet A\ntrace A")

        const existing = fakeView("let A\nfw 1")
        commands.cmd(existing.view, { command: "trace", args: ["A"], batch: false }, cm6)
        assert.equal(existing.read(), "let A\nfw 1\ntrace A")

        const law = fakeView("fw 1")
        commands.cmd(law.view, { command: "let", args: ["A", "distance", "=", 50], batch: false }, cm6)
        assert.equal(law.read(), "fw 1\nlet A\nlet A.distance=50")

        const lawExisting = fakeView("let A\nfw 1")
        commands.cmd(lawExisting.view, { command: "let", args: ["A", "x", "=", 0], batch: false }, cm6)
        assert.equal(lawExisting.read(), "let A\nfw 1\nlet A.x=0")
    })
})
