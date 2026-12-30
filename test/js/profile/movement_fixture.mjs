import assert from "node:assert/strict"
import { createScheduler, metaRoot } from "../../../assets/js/turtling/scheduler.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

function buildScheduler() {
    return createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
        execOpts: { color: "#e77808" },   // PRODUCT defaults: breathEvery stays 512
        onShout: () => {},
    })
}

function drainAll(scheduler) {
    let drained = 0
    for (const ambient of scheduler.registry.values()) {
        if (ambient === scheduler.root) continue
        drained += ambient.channel.drain().length
    }
    return drained
}

const find = (frame, name) => {
    if (frame.name === name) return frame
    for (const child of frame.children.values()) {
        const hit = find(child, name)
        if (hit) return hit
    }
    return null
}

// One monotonic clock per world; never restarted, so a `wait` resumes exactly once.
function tick(scheduler, state, count = 1) {
    const times = []
    for (let i = 0; i < count; i++) {
        state.now += 1000
        const t0 = performance.now()
        scheduler.tick(state.now)
        times.push(performance.now() - t0)
        drainAll(scheduler)
        scheduler.readouts.drain()
    }
    return times
}

function seat(source, { maxTicks = 8000 } = {}) {
    const scheduler = buildScheduler()
    scheduler.hotSwapChild("buf", {
        name: "world", code: { ast: parseProgram(source), functions: null },
        style: { color: "#e77808" }, env: null,
    })
    const state = { now: 0 }
    for (let i = 0; i < maxTicks; i++) {
        const [progress] = [scheduler.tick(state.now += 1000)]
        drainAll(scheduler)
        scheduler.readouts.drain()
        if (scheduler.done || !progress) break
    }
    return { scheduler, host: scheduler.root.children.get("buf"), state }
}

// A fixture is a claim about the world. Check it before timing anything.
function expectFixture({ scheduler, host }, { laws, settled, participants }) {
    assert.deepEqual(scheduler.errors, [], "the fixture built without construction errors")
    assert.equal(scheduler.laws.active().length, laws, "the fixture's active law count is what was asked for")
    for (const name of participants) {
        const frame = find(host, name)
        assert.ok(frame, `the fixture seated ${name}`)
        if (settled) assert.equal(frame.done, true, `${name} is settled before timing`)
    }
}

const chain = (n) => {
    const ids = Array.from({ length: n }, (_, i) => `P${i}`)
    return [
        ids.map((id, i) => `${i === 0 ? "" : "jmp 5\n"}let ${id}`).join("\n"),
        ids.slice(1).map((id, i) => `let distance(${ids[i]},${id})=5`).join("\n"),
    ].join("\n")
}

const unrelated = (k, constrained = true) => Array.from({ length: k },
    (_, i) => `let U${i}a\njmp 3\nlet U${i}b` + (constrained ? `\nlet distance(U${i}a,U${i}b)=3` : "")).join("\n")

export { buildScheduler, drainAll, find, tick, seat, expectFixture, chain, unrelated }
