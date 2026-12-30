// Phase 1 witness — lossless reading: no character may vanish, and delimiters
// keep their kind. Expected answers are language rules, not implementation output.
// Run: node --test test/js/notation/reader_fidelity_test.mjs
//
// Preserved (green) witnesses guard the corpus: `( )` groups, `[ ]` CONSTRUCTS
// (the singleton included), a suffix `f[…]` after a name still calls, `2(x)` still
// multiplies, dotted names stay whole. The deliberate change: brackets carry their
// own job, so the comma is a plain separator. (id:notation-array-growth)

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { Lexer } from "../../../assets/js/turtling/mafs/lexer.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const lex = (s) => new Lexer().tokenize(s)
const types = (s) => lex(s).map((t) => t.type)
const ev = (s) => new Evaluator().run(new Parser().parse(s), {})

describe("lossless reading — an unsupported glyph is refused where it occurs", () => {
    test("unsupported ink does not silently vanish", () => {
        assert.throws(() => lex("2$+3"), /Unknown token: \$ at position 1/)
        assert.throws(() => lex(".5+1"), /Unknown token: \. at position 0/)
        assert.throws(() => lex("."), /Unknown token: \. at position 0/)
        assert.throws(() => lex("2?"), /Unknown token: \? at position 1/)
    })

    test("the old silent answers are gone", () => {
        assert.throws(() => ev("2$+3"))
        assert.throws(() => ev(".5+1"))
    })

    test("well-formed ink is untouched", () => {
        assert.deepEqual(types("9.7e-7"), ["NUMBER"])
        assert.deepEqual(types("mice1.x"), ["IDENTIFIER"])
        assert.deepEqual(types("mod(7, 3)"), ["IDENTIFIER", "LPAREN", "NUMBER", "COMMA", "NUMBER", "RPAREN"])
        assert.deepEqual(types("2x"), ["NUMBER", "OPERATOR", "IDENTIFIER"])
    })
})

describe("delimiters keep their kind — a pair must match", () => {
    test("a mismatched pair is refused, naming both glyphs", () => {
        assert.throws(() => ev("(2]"), /Mismatched delimiters/)
        assert.throws(() => ev("[2)"), /Mismatched delimiters/)
        assert.throws(() => ev("(2+3]"), /Mismatched delimiters/)
    })

    test("an unclosed group is a located refusal", () => {
        assert.throws(() => ev("(2"), /Missing closing/)
        assert.throws(() => ev("[2"), /Missing closing/)
    })

    test("two components without a comma name the missing separator", () => {
        assert.throws(() => ev("(0 0)"), /A comma separates coordinates/)
        assert.throws(() => ev("[1 2 3]"), /A comma separates components/)
        assert.throws(() => ev("mod(7 3)"), /A comma separates arguments/)
    })

    test("whitespace is juxtaposition, not separation — the comma is not smuggled in", () => {
        assert.deepEqual(ev("[2 pi]"), [2 * Math.PI])
        assert.throws(() => ev("2 3"), /Unexpected token: 3/)
    })

    test("a closer with no opener says which one is missing", () => {
        assert.throws(() => ev("10)"), /Nothing to close: '\)' has no opening '\('/)
        assert.throws(() => ev("10]"), /Nothing to close: '\]' has no opening '\['/)
        assert.throws(() => ev("]"), /Nothing to close/)
    })

    test("a matched pair reads — `( )` groups, `[ ]` constructs", () => {
        assert.equal(ev("(2)"), 2)
        assert.deepEqual(ev("[2]"), [2])
        assert.equal(ev("(2+3)"), 5)
        assert.deepEqual(ev("[2+3]"), [5])
        assert.equal(ev("mod((1+1), 2)"), 0)
    })

    test("an empty pair is refused by kind — nothing to group, nothing to construct", () => {
        assert.throws(() => ev("()"), /An empty grouping has nothing to group/)
        assert.throws(() => ev("( )"), /An empty grouping has nothing to group/)
        assert.throws(() => ev("[]"), /An empty vector literal has no components/)
        assert.throws(() => ev("[ ]"), /An empty vector literal has no components/)
    })

    test("empty parens after a name are still an argument list, not a group", () => {
        assert.throws(() => ev("nope()"), /Unknown function: nope with 0 arguments/)
        assert.throws(() => ev("pi()"), /Unknown function: pi with 0 arguments/)
    })
})

describe("the codex corpus still reads (preserved, green)", () => {
    test("a suffix bracket still calls; a paren still groups", () => {
        // The ROUTE is what is under test: a bracket call and a paren call are the same
        // call, down to the bit. (waves.org uses sin[x]. `sin[30] === 0.5` held only
        // because the old rounding gate cleaned the trig residue; the display is where
        // a learner reads 0.5 now. numerics:format)
        assert.equal(ev("sin[30]"), ev("sin(30)"))
        assert.ok(Math.abs(ev("sin[30]") - 0.5) < 1e-15)
        assert.equal(ev("mod((3 + 1), 4)"), 0) // the whirlpool's rule shape, grouped
    })

    test("juxtaposition still multiplies", () => {
        assert.equal(ev("2(3)"), 6)
        assert.equal(ev("(2)(3)"), 6)
        assert.deepEqual(ev("2*[3]"), [6])   // the bracket constructs, then scales
    })

    test("a bracket constructs; the comma is a separator", () => {
        assert.deepEqual(ev("[1,2]"), [1, 2])
        assert.deepEqual(ev("[1, 2, 3]"), [1, 2, 3])
        assert.deepEqual(ev("[1+2, 4]"), [3, 4])
        assert.deepEqual(ev("[[1,2],[3,4]]"), [[1, 2], [3, 4]])
        // Application is untouched: a suffix bracket is still a call.
        assert.equal(ev("sin[30]"), ev("sin(30)"))
    })
})
