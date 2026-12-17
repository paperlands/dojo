// Parenthesised bare idents resolve through scope — run with:
//   node --test test/js/execute/paren_operand_scope_test.mjs
//
// Regression: `fw (stretch)` reported `Undefined variable: stretch` inside
// `def bar stretch do ... end`, while `fw stretch` worked. parseGroup erases
// the parens, so both spellings share one AST, but evaluateExprBody's fast
// path keys on raw source text (`scope[expr]`), which `"(stretch)"` misses.
// The childless-operand fallback then declared it an undeclared global instead
// of falling back to the scope the evaluator already had.

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { drainEvents } from "../../../assets/js/turtling/executor.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { evaluateExpr } from "../../../assets/js/turtling/expressions.js"

const realDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })

const shouts = (src) =>
    drainEvents(parseProgram(src), realDeps())
        .filter((e) => e.type === "shout")
        .map((e) => `${e.name}:${e.payload}`)

describe("paren-wrapped scope operands", () => {
    test("evaluateExpr reads a parenthesised scope binding", () => {
        const deps = realDeps()
        const scope = { stretch: 42 }
        assert.equal(evaluateExpr("stretch", scope, deps), 42)
        assert.equal(evaluateExpr("(stretch)", scope, deps), 42)
        assert.equal(evaluateExpr("(( stretch ))", scope, deps), 42)
    })

    test("scope wins over a same-named undeclared global", () => {
        const deps = realDeps()
        deps.mathEvaluator.resolveExternal = () => undefined
        assert.equal(evaluateExpr("(stretch)", { stretch: 7 }, deps), 7)
    })

    test("unknown parenthesised ident stays a hard failure", () => {
        const deps = realDeps()
        deps.mathEvaluator.resolveExternal = () => undefined
        assert.throws(() => evaluateExpr("(nowhere)", {}, deps), /Undefined variable: nowhere/)
    })

    test("def parameter reads the same with and without parens", () => {
        const bare = shouts(["def bar stretch do", '  shout "len" stretch', "end", "bar 42"].join("\n"))
        const parens = shouts(["def bar stretch do", '  shout "len" (stretch)', "end", "bar 42"].join("\n"))
        assert.deepEqual(parens, bare)
        assert.deepEqual(parens, ["len:42"])
    })

    test("nested def call keeps its argument readable", () => {
        const src = [
            "def bar stretch do",
            '  shout "len" (stretch)',
            "end",
            "def outer span do",
            "  bar (span * 2)",
            "end",
            "outer 5",
        ].join("\n")
        assert.deepEqual(shouts(src), ["len:10"])
    })
})
