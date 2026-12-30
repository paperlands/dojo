// Explicit frame-stack witnesses for executor.js walkBody.
// Run: node --test test/js/turtling/executor_stack_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { execute, createActorState } from "../../../assets/js/turtling/executor.js"
import { makePath } from "../../../assets/js/turtling/geometry.js"

const makeDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })

function drain(src, opts = {}) {
    const state = opts.actorState || createActorState(opts)
    const deps = makeDeps()
    const events = []
    const gen = execute(parseProgram(src), deps, { ...opts, actorState: state })
    for (let r = gen.next(); !r.done; r = gen.next()) events.push(r.value)
    return { events, state }
}

describe("executor explicit frame stack witnesses", () => {
    test("(a) stop inside a nested loop restores state.loop/loopCounter/touch and outer loop finishes", () => {
        const src = [
            "loop 3 do",
            "  shout \"outer-before\" count",
            "  loop 5 do",
            "    shout \"inner\" count",
            "    when (count == 1) do",
            "      stop",
            "    end",
            "  end",
            "  shout \"outer-after\" count",
            "end",
        ].join("\n")

        const sentinelTouch = { screen: makePath([[[100, 100, 0], [100, 200, 0]]]), loop: {} }
        const state = createActorState({ loopCounter: 77 })
        state.touch = sentinelTouch

        const { events } = drain(src, { actorState: state })
        const shouts = events
            .filter((e) => e.type === "shout")
            .map((e) => `${e.name}:${e.payload}`)

        assert.deepEqual(shouts, [
            "outer-before:0", "inner:0", "inner:1", "outer-after:0",
            "outer-before:1", "inner:0", "inner:1", "outer-after:1",
            "outer-before:2", "inner:0", "inner:1", "outer-after:2",
        ], "inner stop closes only inner loop and restores outer loopCounter each iteration")

        assert.equal(state.loop, null, "state.loop restored after outer loop")
        assert.equal(state.loopCounter, 77, "state.loopCounter restored to pre-loop value")
        assert.equal(state.touch, sentinelTouch, "state.touch restored to pre-loop value")
        assert.equal(state.close, null, "state.close cleared")
    })

    test("(b) throw inside a nested loop body unwinds the entire stack and restores loop state", () => {
        const src = [
            "loop 4 do",
            "  loop 4 do",
            "    when (count == 2) do",
            "      nonExistentCommand 1",
            "    end",
            "  end",
            "end",
        ].join("\n")

        const sentinelTouch = { screen: makePath([[[100, 100, 0], [100, 200, 0]]]), loop: {} }
        const state = createActorState({ loopCounter: 42 })
        state.touch = sentinelTouch

        const gen = execute(parseProgram(src), makeDeps(), { actorState: state })
        let caught = null
        try {
            while (!gen.next().done) {}
        } catch (err) {
            caught = err
        }
        assert.ok(caught, "unknown command threw inside nested loop")
        assert.equal(state.loop, null, "state.loop unwound after throw")
        assert.equal(state.loopCounter, 42, "state.loopCounter restored after throw")
        assert.equal(state.touch, sentinelTouch, "state.touch restored after throw")
        assert.equal(state.close, null, "state.close clean after throw")
    })

    test("(b2) generator.return() mid-loop unwinds the stack cleanly via finally", () => {
        const src = [
            "loop 10 do",
            "  loop 10 do",
            "    fw 1",
            "    wait 1",
            "  end",
            "end",
        ].join("\n")

        const sentinelTouch = { screen: makePath([[[100, 100, 0], [100, 200, 0]]]), loop: {} }
        const state = createActorState({ loopCounter: 99 })
        state.touch = sentinelTouch

        const gen = execute(parseProgram(src), makeDeps(), { actorState: state })
        let yielded = null
        for (let i = 0; i < 50; i++) {
            const step = gen.next()
            if (step.done) break
            yielded = step.value
            if (yielded.type === "wait") break
        }
        assert.equal(yielded?.type, "wait")
        assert.notEqual(state.loop, null, "suspended inside nested loop")

        gen.return()
        assert.equal(state.loop, null, "state.loop restored on generator.return()")
        assert.equal(state.loopCounter, 99, "state.loopCounter restored on generator.return()")
        assert.equal(state.touch, sentinelTouch, "state.touch restored on generator.return()")
        assert.equal(state.close, null, "state.close clean on generator.return()")
    })

    test("(c) when matched resets per loop iteration, not per loop", () => {
        const src = [
            "loop 4 do",
            "  when (count == 0) do",
            "    shout \"branch\" \"zero\"",
            "  end",
            "  when (count == 1) do",
            "    shout \"branch\" \"one\"",
            "  end",
            "  when (count >= 2) do",
            "    shout \"branch\" \"many\"",
            "  end",
            "  when (1) do",
            "    shout \"branch\" \"fallback\"",
            "  end",
            "end",
        ].join("\n")

        const { events } = drain(src)
        const branches = events
            .filter((e) => e.type === "shout")
            .map((e) => e.payload)

        assert.deepEqual(branches, ["zero", "one", "many", "many"])
    })

    test("(d) golden yield sequence for one iteration (breath, notice, path, beat, wait, head)", () => {
        const src = [
            "loop 1 do",
            "  when (0/0) do",
            "    fw 99",
            "  end",
            "  fw 5",
            "  wait 0.25",
            "end",
        ].join("\n")

        const { events } = drain(src, { breathEvery: 2 })
        const summary = events.map((e) => {
            if (e.type === "breath") return { type: "breath" }
            if (e.type === "notice") return { type: "notice", kind: e.kind }
            if (e.type === "beat") return { type: "beat", time: e.time, lines: e.lines }
            if (e.type === "wait") return { type: "wait", duration: e.duration }
            if (e.type === "path") return { type: "path", points: e.points.length }
            if (e.type === "head") return { type: "head", position: e.position }
            return { type: e.type }
        })

        assert.deepEqual(summary, [
            { type: "breath" },
            { type: "notice", kind: "nan" },
            { type: "breath" },
            { type: "path", points: 2 },
            { type: "beat", time: 0, lines: [1, 2, 5] },
            { type: "wait", duration: 250 },
            { type: "head", position: [5, 0, 0] },
        ])
    })
})
