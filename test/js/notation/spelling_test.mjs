// A name takes its argument list without a space — run with:
//   node --test test/js/notation/spelling_test.mjs
//
// The spelling was carrying grammar it never earned: `fw(10)` was one chunk and
// became the command NAME, so the child was told `Function fw(10) not defined`.
// A clinging bracket is now the argument list; a spaced bracket stays one
// grouped value; a comma at a chunk edge is a separator. `def bar(a, b)` names
// two parameters where it used to name a function "bar(a," plus a parameter
// "b)" — silently.

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { parseProgram, readArguments } from "../../../assets/js/turtling/parse.js"
import { drainEvents } from "../../../assets/js/turtling/executor.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const deps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })
const first = (src) => parseProgram(src)[0]
const argValues = (src) => (first(src).children ?? []).map((arg) => arg.value)
const params = (src) => first(src).meta.args.map((arg) => arg.value)
const points = (src) => drainEvents(parseProgram(src), deps())
    .filter((event) => event.type === "path").map((event) => event.points)

describe("a name takes its argument list without a space", () => {
    test("a clinging bracket is the argument list, not part of the name", () => {
        assert.equal(first("fw(10)").value, "fw")
        assert.deepEqual(argValues("fw(10)"), ["10"])
        assert.deepEqual(argValues("fw[10]"), ["10"])
        assert.deepEqual(argValues("speed(120)"), ["120"])
    })

    test("a spaced bracket is one grouped value", () => {
        assert.deepEqual(argValues("fw (10)"), ["(10)"])
        assert.deepEqual(argValues("jmpto (0, -80)"), ["(0, -80)"])
    })

    test("commas inside the list separate arguments", () => {
        assert.deepEqual(argValues("jmpto(0, -80)"), ["0", "-80"])
        assert.deepEqual(argValues("jmpto[0,-80]"), ["0", "-80"])
        assert.deepEqual(argValues('shout("hi") 1'), ['"hi"', "1"])
        assert.deepEqual(argValues("fw(1+2)"), ["1+2"])
    })

    test("the walk is the same as the spaced spelling", () => {
        assert.deepEqual(points("fw(10)"), points("fw 10"))
        assert.deepEqual(points("fw[10]"), points("fw 10"))
        assert.deepEqual(points("fw(1+2)"), points("fw 3"))
        assert.deepEqual(points("jmpto(0, -80)"), points("jmpto 0 -80"))
        assert.deepEqual(points("jmpto[0,-80]"), points("jmpto 0 -80"))
        assert.deepEqual(points("rt(90)\nfw 1"), points("rt 90\nfw 1"))
    })

    test("a block keyword reads its head through the bracket", () => {
        assert.deepEqual(points("loop(3) do\n  fw 1\nend"), points("loop 3 do\n  fw 1\nend"))
        assert.deepEqual(points("for(3) do\n  fw 1\nend"), points("for 3 do\n  fw 1\nend"))
        assert.equal(first("when(count == 1) do\nend").type, "When")
        assert.equal(first("as(child) do\nend").value, "child")
    })

    test("a signature reads its bracket: name and parameters", () => {
        assert.equal(first("def bar(a, b) do\nend").value, "bar")
        assert.deepEqual(params("def bar(a, b) do\nend"), ["a", "b"])
        assert.deepEqual(params("def bar stretch do\nend"), ["stretch"])
        assert.deepEqual(params("draw(c) do\nend"), [])

        assert.deepEqual(points("def pair(a, b) do\n  fw (a + b)\nend\npair(1, 2)"),
            points("def pair a b do\n  fw (a + b)\nend\npair 1 2"))
    })

    test("a parameter that is not a name is refused as one", () => {
        assert.equal(first("def bar(1) do\nend").type, "Error")
        assert.match(first("def bar(1) do\nend").meta.expected, /a parameter name/)
    })
})

describe("a comma between arguments is a separator", () => {
    test("a comma at a chunk edge never reaches the expression", () => {
        assert.deepEqual(readArguments("jmpto 0, -80"), ["jmpto", "0", "-80"])
        assert.deepEqual(readArguments("fw 10,,"), ["fw", "10"])
        assert.deepEqual(readArguments("mod 7, 3"), ["mod", "7", "3"])
    })

    test("a comma inside quotes stays text", () => {
        assert.deepEqual(readArguments('shout "a,b", 1'), ["shout", '"a,b"', "1"])
    })

    test("the comma spelling walks where the space spelling walks", () => {
        assert.deepEqual(points("jmpto 0, -80"), points("jmpto 0 -80"))
        assert.deepEqual(points("fw 10,"), points("fw 10"))
    })

    test("two arguments to a one-argument command still refuse, by count", () => {
        assert.throws(() => drainEvents(parseProgram("fw(10) 20"), deps()), /takes 1 argument/)
    })
})
