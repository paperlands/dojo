import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { commands, formatArgs } from "../../../assets/js/terminal/operations.js"

const fakeView = (initial, head = initial.length) => {
    let text = initial
    let cursor = head
    let focused = 0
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
            return { doc: doc(), sliceDoc: (a, b) => text.slice(a, b), selection: { main: { head: cursor, from: cursor, to: cursor } } }
        },
        dispatch(tr) {
            if (tr?.changes) {
                const { from, to, insert } = tr.changes
                text = text.slice(0, from) + insert + text.slice(to)
                cursor = from + insert.length
            }
            if (typeof tr?.selection?.head === "number") {
                cursor = tr.selection.head
            }
        },
        focus() {
            focused++
        },
    }
    return { view, read: () => text, head: () => cursor, focused: () => focused }
}

const cm6 = {
    EditorSelection: { cursor: (head) => ({ head }) },
    EditorView: { scrollIntoView: () => ({}) },
    undo: (view) => { view._undone = (view._undone ?? 0) + 1; return true },
}

describe("formatArgs", () => {
    test("ordinary commands stay space-separated and keep numeric zero", () => {
        assert.equal(formatArgs([50], "fw"), " 50")
        assert.equal(formatArgs([0, 0], "goto"), " 0 0")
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

    test("blank lines and empty buffers receive commands in place without orphan newlines and refocus editor", () => {
        globalThis.requestAnimationFrame = () => 0

        const empty = fakeView("")
        commands.cmd(empty.view, { command: "fw", args: [50], batch: false }, cm6)
        assert.equal(empty.read(), "fw 50")
        assert.equal(empty.head(), 5)
        assert.equal(empty.focused(), 1)

        const second = fakeView("fw 50")
        commands.cmd(second.view, { command: "rt", args: [30], batch: false }, cm6)
        assert.equal(second.read(), "fw 50\nrt 30")
        assert.equal(second.focused(), 1)

        const insideLoop = fakeView("loop 4 do\n  \nend", "loop 4 do\n  ".length)
        commands.cmd(insideLoop.view, { command: "fw", args: [50], batch: false }, cm6)
        assert.equal(insideLoop.read(), "loop 4 do\n  fw 50\nend")
        assert.equal(insideLoop.head(), "loop 4 do\n  fw 50".length)
        assert.equal(insideLoop.focused(), 1)

        const emptyPrelude = fakeView("")
        commands.cmd(emptyPrelude.view, { command: "let", args: ["A", "distance", "=", 50], batch: false }, cm6)
        assert.equal(emptyPrelude.read(), "let A\nlet A.distance=50")
        assert.equal(emptyPrelude.focused(), 1)

        const undone = fakeView("fw 50")
        assert.equal(commands.undo(undone.view, {}, cm6), true)
        assert.equal(undone.view._undone, 1)
        assert.equal(undone.focused(), 1)
    })
})
