// Late-evaluation of `random` in fn bodies — run with:
//   node --test test/js/execute/random_late_eval_test.mjs
//
// Regression guard for the scmutils-style numerical-tower distinction:
// `random` is a DEFERRED constant — it must re-sample at each point of use, never be
// folded into an fn body at definition time. Contextual snapshots (count, x, y, z, time)
// stay frozen at definition time.

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { drainEvents } from "../../../assets/js/turtling/executor.js"
import { ASTNode } from "../../../assets/js/turtling/ast.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

// AST helpers (mirror executor_test.mjs)
const call = (name, ...args) =>
    new ASTNode('Call', name, args.map(a => new ASTNode('Argument', String(a))))
const loop = (n, body) => new ASTNode('Loop', String(n), body)

function realDeps() {
    return { mathParser: new Parser(), mathEvaluator: new Evaluator() }
}

// Evaluate a 0-arity user constant by name through the real parse→run pipeline.
const draw = (deps, name) =>
    deps.mathEvaluator.run(deps.mathParser.parse(name), {})

describe("deferred constants (numerical tower)", () => {
    test("`random` re-samples per leaf — fn normal yields a real distribution, not ~0", () => {
        const deps = realDeps()
        const ast = [
            call("fn", "normal",
                "random+random+random+random+random+random+random+random-8*random")
        ]
        // Define `normal` (drains the fn definition; links userspace + constants).
        drainEvents(ast, deps)

        const N = 2000
        const samples = []
        for (let i = 0; i < N; i++) samples.push(draw(deps, "normal"))

        const mean = samples.reduce((a, b) => a + b, 0) / N
        const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / N
        const distinct = new Set(samples.map(s => s.toFixed(6))).size

        // The bug froze all 8 leaves to one draw → 8r - 8r = 0 (zero variance, 1 value).
        assert.ok(variance > 1, `expected non-zero variance (~6), got ${variance}`)
        assert.ok(Math.abs(mean) < 0.5, `expected mean near 0, got ${mean}`)
        assert.ok(distinct > N / 2, `expected many distinct draws, got ${distinct}`)
    })

    test("a helper cannot spend a deferred draw while defining a name", () => {
        for (const body of ["jitter[10]", "nested(10)", "round[10]", "twice(jitter[5])"]) {
            const deps = realDeps()
            let n = 0
            deps.mathEvaluator.constants.random = () => ++n / 10
            drainEvents(parseProgram(`fn jitter[v] v*random
fn nested[t] jitter[t]
fn twice[v] v+v
fn round[t] nested[t]
fn step ${body}`), deps)
            assert.equal(n, 0, body)
            assert.deepEqual([draw(deps, "step"), draw(deps, "step")], [1, 2], body)
            assert.equal(n, 2, body)
        }
    })

    test("a tuple recipe and a deferred tuple spend nothing until use", () => {
        const deps = realDeps()
        let draws = 0, reads = 0
        deps.mathEvaluator.constants.random = () => ++draws
        deps.mathEvaluator.resolveExternal = name => name === "A.x" ? ++reads : undefined
        drainEvents(parseProgram("fn later() [A.x,0,0]\nfn dice [random,0,0]"), deps)
        assert.deepEqual([reads, draws], [0, 0])
        for (const n of [1, 2]) {
            assert.equal(draw(deps, "later")[0], n)
            assert.equal(draw(deps, "dice")[0], n)
        }
    })

    test("a deferred body is not probed for either a live coordinate or a draw", () => {
        const deps = realDeps()
        let n = 0, reads = 0
        deps.mathEvaluator.constants.random = () => ++n
        deps.mathEvaluator.resolveExternal = name => name === "A.x" ? 10 * ++reads : undefined
        drainEvents(parseProgram("fn jitter[t] t+random\nfn step jitter[A.x]"), deps)
        assert.deepEqual([n, reads], [0, 0])
        assert.deepEqual([draw(deps, "step"), draw(deps, "step")], [11, 22])
    })

    test("a zero-argument call and a bare name demand the same deferred body", () => {
        const deps = realDeps()
        let n = 0
        deps.mathEvaluator.constants.random = () => ++n
        const events = drainEvents(parseProgram("fn step random\nfn next step()\nfw next\nfw step()"), deps)
        assert.equal(n, 2)
        assert.equal(events.filter(e => e.type === "path").at(-1).points.at(-1)[0], 3)
    })

    test("a parameter named random and a different arity do not prevent an ordinary snapshot", () => {
        const deps = realDeps()
        let x = 3
        deps.mathEvaluator.resolveExternal = name => name === "A.x" ? x : undefined
        drainEvents(parseProgram("fn scale[random] random*2\nfn scale[v,w] v+w+random\nfn bottled scale[A.x]"), deps)
        x = 20
        assert.equal(draw(deps, "bottled"), 6)
    })

    test("an interpolated draw is also deferred, not consumed by inspecting a string", () => {
        const deps = realDeps()
        let n = 0
        deps.mathEvaluator.constants.random = () => ++n
        drainEvents(parseProgram('fn offset[t] t+random\nfn label "p[offset(2)]"'), deps)
        assert.equal(n, 0)
        assert.equal(draw(deps, "label"), "p3")
        assert.equal(draw(deps, "label"), "p4")
    })
    test("snapshot constants (count) stay frozen at definition time", () => {
        const deps = realDeps()
        // Inside a loop, define `frozen = count` on the last iteration (count = 2),
        // then read it back. It must hold the definition-time value, not re-evaluate.
        const ast = [
            loop(3, [call("fn", "frozen", "count")])
        ]
        drainEvents(ast, deps)

        // count was 2 at the final definition; freezing means every read returns 2.
        assert.equal(draw(deps, "frozen"), 2)
    })

    test("a look (X.x) is bottled at fn, not a window", () => {
        const deps = realDeps()
        let x = 10
        deps.mathEvaluator.resolveExternal = (name) => name === "X.x" ? x : undefined
        drainEvents(parseProgram("fn last X.x"), deps)
        assert.equal(draw(deps, "last"), 10)
        x = 99
        assert.equal(draw(deps, "last"), 10, "last set down 10; later X.x is someone else's")
    })

    test("a recipe still looks live — only 0-arity bottles", () => {
        const deps = realDeps()
        let x = 10
        deps.mathEvaluator.resolveExternal = (name) => name === "X.x" ? x : undefined
        drainEvents(parseProgram("fn addx[n] n+X.x"), deps)
        assert.equal(draw(deps, "addx[0]"), 10)
        x = 99
        assert.equal(draw(deps, "addx[0]"), 99, "holes stay a recipe")
    })
})
