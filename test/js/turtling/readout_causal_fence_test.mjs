// Causal readout center: committed knots are facts, the playhead is a projection.
// Fences for probe/causal-readout-cadence.mjs. Run: node --test test/js/turtling/readout_causal_fence_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { createScheduler, metaRoot, committedPose } from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { createReadouts } from "../../../assets/js/turtling/laws/readout.js"

const WALKER = `as Walker do
  speed 100
  fw 100
end
`
const PURE_SCALAR = WALKER + `let d = Walker.x
as Sib do
  wait 0.25
  jmp d
end
as Direct do
  wait 0.25
  jmp Walker.x
end
`
const PURE_PLACE = WALKER + `let P
let P.x = Walker.x
`
const RANDOM_PLACE = WALKER + `let R
let R.x = Walker.x + random
`
const UNRELATED_WAIT = `as U do
  wait 0.25
end
`
const CONCURRENT = `as A do
  speed 100
  fw 100
end
as B do
  wait 0.3
  speed 50
  fw 50
end
let P
let P.x = A.x + B.x
`
const KEYED_FIGURE = WALKER + `def mark w do
  jmp w.x
end
as Spawner do
  wait 0.25
  let fig = mark Walker
end
`

function makeWorld({ draws = null } = {}) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: () => {
            const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
            if (draws) deps.mathEvaluator.constants.random = () => ++draws.n / 1000
            return deps
        },
        execOpts: { color: "silver", breathEvery: 1, strokeMax: 1 },
        onShout: () => {},
        motionAdmission: ({ requested }) => ({ accepted: true, transform: requested }),
    })
    const stage = {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 250) },
        materials: createMaterialCache(),
        renders: 0,
        requestRender() { this.renders++ },
        viewOffset: () => SE3.identity(),
    }
    const createHead = (group) => {
        const turtleGroup = new Group()
        group.add(turtleGroup)
        return {
            turtleGroup,
            show() {}, hide() {}, scale() {},
            update(p) { turtleGroup.position.set(p[0], p[1], p[2]) },
            position() { return new Vector3() },
        }
    }
    const createShapist = () => ({ addPolygon() { return null }, clear() {}, dispose() {}, removeMesh() { return false } })
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => new Group(),
        createHead,
        createShapist,
    })
    const seat = (name, source) => scheduler.hotSwapChild(name, {
        name,
        code: { ast: parseProgram(source), functions: null },
        style: { color: "silver" },
        env: null,
        origin: null,
    })
    return { scheduler, compositor, seat }
}

function walk(cadence, H, source, { draws = null, frames = [] } = {}) {
    const w = makeWorld({ draws })
    const host = w.seat("host", source)
    w.compositor.beginPlay()
    w.compositor.advance(0)
    const off = w.scheduler.onAcceptedChange(() => {})
    const steps = cadence === 0
        ? [H]
        : Array.from({ length: Math.ceil(H / cadence) }, (_, i) => (i + 1) * cadence)
            .filter(t => t < H).concat(H)
    for (const t of steps) w.compositor.advance(t)
    for (let i = 0; i < 2; i++) w.scheduler.tick(H)
    w.compositor.flush()
    const poses = {}
    for (const name of frames) {
        const frame = host.children.get(name)
        if (frame) poses[name] = [...committedPose(frame)]
    }
    const out = {
        draws: draws ? draws.n : 0,
        revisions: w.scheduler.motionRevision,
        poses,
        recomputes: w.scheduler.readouts.stats().recomputes,
        builds: w.scheduler.readouts.stats().builds,
        done: w.scheduler.done,
        errors: w.scheduler.errors.length,
        values: w.scheduler.readouts.list().map((node) => w.scheduler.readouts.value(node.id)),
    }
    off()
    w.compositor.dispose()
    return out
}

const CADENCES = [0, 250, 100, 16]

function invariant(rows, pick, label) {
    const seen = rows.map(pick)
    for (const value of seen) assert.deepEqual(value, seen[0], `${label}: ${JSON.stringify(seen)}`)
    return seen[0]
}

describe("Causal readout center — committed knots, playhead projection", () => {
    test("a driven value draws the same samples at every reveal cadence", () => {
        const rows = CADENCES.map((cadence) => {
            const draws = { n: 0 }
            return walk(cadence, 1000, RANDOM_PLACE, { draws, frames: ["Walker", "R"] })
        })
        assert.equal(invariant(rows, (r) => r.draws, "draws"), 2, "one draw at t=0, one at the knot")
        invariant(rows, (r) => r.poses.R, "R")
        invariant(rows, (r) => r.revisions, "motion revisions")
        for (const row of rows) assert.deepEqual(row.errors, 0)
    })

    test("an unrelated wait authorizes no draw and no publication", () => {
        for (const cadence of [0, 100]) {
            const alone = walk(cadence, 1000, RANDOM_PLACE, { draws: { n: 0 }, frames: ["R"] })
            const both = walk(cadence, 1000, RANDOM_PLACE + UNRELATED_WAIT, { draws: { n: 0 }, frames: ["R"] })
            assert.equal(both.draws, alone.draws, `cadence ${cadence}: draws`)
            assert.equal(both.revisions, alone.revisions, `cadence ${cadence}: publications`)
            assert.deepEqual(both.poses.R, alone.poses.R, `cadence ${cadence}: pose`)
        }
    })

    test("a pure driven place commits only at knots, never at a reveal instant", () => {
        const mid = CADENCES.map((cadence) => walk(cadence, 500, PURE_PLACE, { frames: ["Walker", "P"] }))
        for (const row of mid) {
            assert.deepEqual(row.poses.Walker, [0, 0, 0], "the flow is a promise, not a pose")
            assert.deepEqual(row.poses.P, [0, 0, 0], "the derived place holds its last committed pose")
        }
        invariant(mid, (r) => r.revisions, "mid-flight publications")
        const knot = walk(0, 1000, PURE_PLACE, { frames: ["Walker", "P"] })
        assert.deepEqual(knot.poses.P, [100, 0, 0], "the knot settles the derived place")
    })

    test("a pure scalar alias reads the playhead, exactly as its direct reading does", () => {
        const rows = CADENCES.map((cadence) => walk(cadence, 250, PURE_SCALAR, { frames: ["Sib", "Direct"] }))
        for (const row of rows) {
            assert.deepEqual(row.poses.Direct, [25, 0, 0], "the direct reading sees Walker at 250 ms")
            assert.deepEqual(row.poses.Sib, row.poses.Direct, "the alias is not a stale commit")
        }
    })

    test("a non-causal read does not swallow the offer that follows it", () => {
        const store = createReadouts()
        const seen = []
        let source = 5
        store.recompute({})
        store.watch((change) => seen.push(change.value))
        const id = store.register("owner", "offer", () => source)
        source = 25
        assert.equal(store.sample(id), 25, "the read answers at its own instant")
        assert.deepEqual(seen, [], "a read announces nothing")
        store.recompute({})
        assert.deepEqual(seen, [25], "the next causal step still announces the value")
        assert.equal(store.sample(id), 25)
    })

    test("a coupled derived value reads committed knots, not a peer's promise", () => {
        const rows = [250, 100, 16].map((cadence) => walk(cadence, 1100, CONCURRENT, { frames: ["A", "B", "P"] }))
        for (const row of rows) {
            assert.deepEqual(row.poses.A, [100, 0, 0])
            assert.deepEqual(row.poses.B, [0, 0, 0], "B's flow is still open at 1100 ms")
            assert.deepEqual(row.poses.P, [100, 0, 0], "P stands on A's knot plus B's committed pose")
        }
        invariant(rows, (r) => r.poses.P, "P across cadences")
    })

    test("a keyed figure registered mid-flight builds once, at its committed question", () => {
        const rows = CADENCES.map((cadence) => walk(cadence, 1500, KEYED_FIGURE, { frames: ["Walker"] }))
        assert.deepEqual(rows.map((row) => row.builds), [1, 1, 1, 1],
            "one incarnation per cadence, not one per reveal frame")
        assert.deepEqual(rows.map((row) => row.done), [true, true, true, true])
        invariant(rows, (r) => r.poses.Walker, "Walker across cadences")
    })

    test("a display mark never outruns the accepted geometry of a driven place", () => {
        const source = PURE_PLACE + `let v = [P.x, 0, 0]
`
        const row = walk(0, 500, source, { frames: ["Walker", "P"] })
        assert.deepEqual(row.poses.Walker, [0, 0, 0])
        assert.deepEqual(row.poses.P, [0, 0, 0], "no place moves on a reveal instant")
        const mark = row.values.find((value) => Array.isArray(value) && value.length >= 1)
        assert.ok(mark, "the vector registered a readout")
        assert.deepEqual([...mark], [0, 0, 0], "the mark cannot show a pose the place never held")
    })

    test("readScalar is an observation: it mutates no causal state", () => {
        const w = makeWorld()
        w.seat("host", `as Passenger do
  speed 20
  fw 20
end
let px = Passenger.x
speed 100
fw 100
`)
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(500)
        w.compositor.flush()
        const before = {
            recomputes: w.scheduler.readouts.stats().recomputes,
            revisions: w.scheduler.motionRevision,
            size: w.scheduler.readouts.size,
        }
        const first = w.scheduler.readScalar("px", "host")
        const second = w.scheduler.readScalar("px", "host")
        assert.equal(first.kind, "value")
        assert.deepEqual(first, second, "a repeat read answers the same")
        assert.deepEqual({
            recomputes: w.scheduler.readouts.stats().recomputes,
            revisions: w.scheduler.motionRevision,
            size: w.scheduler.readouts.size,
        }, before, "a read publishes nothing and services nothing")
        w.compositor.dispose()
    })
})
