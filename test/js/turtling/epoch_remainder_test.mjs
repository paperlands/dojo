// Cut A fences: the cut reports the remainder it already realized, the cohort cache is a
// version-keyed dependency set, and an unarmed release leaves program time alone.
// Run: node --test test/js/turtling/epoch_remainder_test.mjs
import { describe, test } from "node:test"
import assert from "node:assert/strict"

import { createScheduler, metaRoot, createCohortCache } from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { createLawStore } from "../../../assets/js/turtling/laws/replacement.js"
import { execute, createActorState } from "../../../assets/js/turtling/executor.js"
import { ASTNode } from "../../../assets/js/turtling/ast.js"
import { collectFlowContinuations } from "../../../assets/js/turtling/hand_ghost.js"

const near = (a, b, tol = 1e-6, msg = "") =>
    assert.ok(Math.abs(a - b) <= tol, `${msg}: expected ${a} ≈ ${b} (±${tol})`)

function makeWorld(motionValidate) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        motionValidate,
        createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
        clock: () => 0,
        onShout: () => {},
    })
    const stage = {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 250) },
        materials: createMaterialCache(),
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => { const g = new Group(); g.sync = () => {}; return g },
        createHead: () => {
            const turtleGroup = new Group()
            return {
                turtleGroup, show() {}, hide() {},
                update(p) { turtleGroup.position.set(p[0], p[1], p[2]) },
                position() { const p = turtleGroup.position; return new Vector3(p.x, p.y, p.z) },
                scale() {},
            }
        },
        createShapist: () => ({ addPolygon() { return null }, clear() {}, dispose() {}, removeMesh() { return false } }),
    })
    const seat = (key, src, seatOpts = {}) => scheduler.hotSwapChild(key, {
        name: key,
        code: { ast: parseProgram(src), functions: null },
        env: { scope: {}, functions: {} },
        origin: SE3.identity(),
    }, seatOpts)
    const run = (times, ms, step = 16) => {
        for (let i = 0; i < times; i++) {
            compositor.scrubTo(ms + i * step)
            compositor.flush()
        }
    }
    return { scheduler, compositor, seat, run }
}

const SPINE = (tail) => `def spine links spacing do
  loop links+1 do
    let "J[count]"
    let "J[count]".z = 0
    jmp 0-spacing
  end
  loop links do
    let distance("J[count]", "J[count+1]") = spacing
  end
end
spine 6 40
as "J0" do
  beColour gold
  speed 150
${tail}
end
`

const SPINE_SPEED = SPINE(`  loop 60 do\n    fw 100\n    rt 60\n  end`)

describe("Cut A remainder and cohort fences", () => {
    test("the cut reports the remainder it realized; a guillotine split reports none", () => {
        for (const keep of [true, false]) {
            const w = makeWorld()
            const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            w.compositor.scrubTo(900)
            w.compositor.flush()

            const j0 = host.children.get("J0")
            const j3 = host.children.get("J3")
            assert.ok(j0.inFlight && j0.inFlight.group === j3.inFlight.group)

            const close = w.scheduler.defer(j3)
            if (keep) w.scheduler.cutEpochAt(j3, 900)
            else w.scheduler.splitFlow(j3, 900)

            const record = j0._flowOutcome.remainder
            if (!keep) {
                assert.equal(record, null, "a guillotine split discards the remainder")
            } else {
                assert.ok(record, "the cut hands back the remainder flow it already had")
                assert.equal(record.draw, true)
                assert.ok(record.to.every(Number.isFinite) && record.rotation && record.t1 > 900,
                    "to/rotation/t1 are the realized remainder, not a reconstruction")
            }
            close()
        }
    })

    test("a hand edit on a walked frame refreshes its producer mirror", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let A\nas A do\n  fw 100\nend", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(2000)
        w.compositor.flush()

        const a = host.children.get("A")
        assert.equal(a.done, true, "the walker finished, so its knot is editable")
        assert.ok(a.batch ?? a.actorState, "a run frame carries the producer mirror")
        const cur = a.transform.deref()
        const verdict = w.scheduler.requestMotion(a, {
            rotation: cur.rotation,
            position: [cur.position[0] + 12, cur.position[1] + 9, 0],
        }, w.scheduler.motionRevision)
        assert.equal(verdict.kind, "accept")
        assert.deepEqual((a.batch ?? a.actorState).transform.position, a.transform.deref().position,
            "the producer's mirror follows the committed pose, never the pre-edit one")
    })

    test("an unarmed release leaves the resume instant alone; an armed release re-anchors it", () => {
        for (const armed of [false, true]) {
            const w = makeWorld()
            const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            w.compositor.scrubTo(900)
            w.compositor.flush()

            const j0 = host.children.get("J0")
            const j3 = j3Of(host)
            const close = w.scheduler.defer(j3)
            w.scheduler.cutEpochAt(j3, 900)
            const cutAt = j0.resumeAt
            near(cutAt, 900, 1e-6, "the cut leaves its remainder armed at the cut instant")
            w.scheduler.lastTickTime = 3200
            close({ armed })
            near(j0.resumeAt, armed ? 3200 : cutAt, 1e-6,
                armed ? "an edited grab resumes from the release instant" : "a click-hold resumes from the cut")
        }
    })

    test("a delayed release shifts the admitted path; replacing its law requires a new offer", () => {
        for (const replace of [false, true]) {
            let offers = 0
            const w = makeWorld(({ request }) => {
                if (request.command === "arc") offers++
                return true
            })
            const host = w.seat("Host", "let B\njmpto 30 0\nlet M\nlet distance(B,M) = 30\nas B do\n speed 50\n arc (50/pi) 180\nend", { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            w.run(1, 270)
            const follower = host.children.get("M")
            const expected = follower.inFlight.q1
            const release = w.scheduler.defer(follower)
            w.scheduler.cutEpochAt(follower, 270)
            if (replace) w.scheduler.laws.apply(w.scheduler.laws.active()[0])
            w.scheduler.lastTickTime = 600
            release({ armed: true })
            w.run(1, 650)
            assert.equal(offers, replace ? 2 : 1)
            near(follower.inFlight.t0, 600)
            near(follower.inFlight.t1, 1330)
            if (!replace) assert.deepEqual(follower.inFlight.q1, expected)
        }
    })

    test("the cohort cache is one version-keyed dependency set, not a per-query scan", () => {
        const store = createLawStore()
        for (let i = 0; i < 6; i++) {
            store.apply({ feature: "distance", endpoints: [`J${i}`, `J${i + 1}`], sourceIds: [`J${i}`, `J${i + 1}`] })
        }
        let activeCalls = 0
        const laws = {
            get version() { return store.version },
            active() { activeCalls++; return store.active() },
        }
        const cohort = createCohortCache(laws)
        const first = cohort("J3")
        assert.equal(first.size, 7, "the whole spine is one dependency cohort")
        for (let i = 0; i < 100; i++) cohort("J3")
        assert.equal(activeCalls, 1, "repeat lookups inside one law version never rescan")

        store.apply({ feature: "distance", endpoints: ["J6", "K"], sourceIds: ["J6", "K"] })
        const widened = cohort("J3")
        assert.ok(widened.has("K"), "a law applied mid-defer widens the cohort on the next lookup")
        assert.equal(cohort("Nope"), null, "an isolated frame has no cohort")
    })
})

const j3Of = host => host.children.get("J3")

function call(name, ...args) {
    return new ASTNode("Call", name, args.map(a => new ASTNode("Argument", String(a))))
}

function mockDeps() {
    return {
        mathParser: {
            isNumeric(expr) { return /^-?\d+\.?\d*$/.test(expr) },
            parse(expr) { return { value: expr, children: [] } },
            defineFunction() {}, reset() {},
        },
        mathEvaluator: {
            constants: {},
            namespace_check(val) { return val in this.constants },
            run(tree) { return parseFloat(tree.value) || 0 },
        },
    }
}

const heading = (rotation, distance, from = [0, 0, 0]) => {
    const h = rotation.rotateVec(1, 0, 0)
    return [from[0] + h[0] * distance, from[1] + h[1] * distance, from[2] + h[2] * distance]
}

function runWalk({ first, bend = null, before }) {
    const state = createActorState({ traceGeometry: true, motionProtocol: true, style: { speed: 100 } })
    const gen = execute([call("fw", 100)], mockDeps(), { actorState: state })
    const flows = []
    const traceCounts = []
    const queue = [first]
    let input
    let sawFirst = false
    for (let guard = 0; guard < 64; guard++) {
        const { value, done } = gen.next(input)
        if (done) break
        if (value.type === "motion") {
            input = { kind: "accept", pose: value.requested }
            continue
        }
        if (value.type === "flow") {
            flows.push(value)
            if (!sawFirst) {
                sawFirst = true
                before?.(state, value)
                traceCounts.push(state.traceBuilder.pointCount)
            } else {
                traceCounts.push(state.traceBuilder.pointCount)
            }
            if (bend) bend(state)
            input = queue.shift() ?? { position: [...value.to], durationMs: value.duration }
            continue
        }
        input = undefined
    }
    return { flows, traceCounts, state }
}

describe("producer-owned continuation reads the cut's remainder", () => {
    test("a flight takes one pen, pace and head reading across a cut", () => {
        const { flows, state } = runWalk({
            first: {
                position: [30, 0, 0], durationMs: 300, split: true,
                remainder: { to: [100, 0, 0], rotation: SE3.identity().rotation, draw: true },
            },
            before(actor) {
                actor.pen = { ...actor.pen, color: "red", thickness: 20 }
                actor.pace = { ...actor.pace, speed: 50 }
                actor.headSize = false
            },
        })
        assert.deepEqual(flows.map(f => [f.duration, f.color, f.thickness, f.headSize]), [
            [1000, "silver", 2, 10], [700, "silver", 2, 10],
        ])
        assert.equal(state.pen.color, "red")
        assert.equal(state.pace.speed, 50)
        assert.equal(state.headSize, false)
    })
    test("the remainder leg targets the realized remainder endpoint, not a chord extrapolation", () => {
        const rotation = SE3.identity().rotation
        const { flows } = runWalk({
            first: {
                position: [30, 0, 0], durationMs: 300, split: true,
                remainder: { to: [90, 10, 0], rotation, draw: true },
            },
        })
        assert.ok(flows.length >= 2, "the remainder re-admits and flies a second leg")
        assert.deepEqual(flows[0].from, [0, 0, 0])
        assert.deepEqual(flows[1].from, [30, 0, 0], "the second leg starts at the committed knot")
        assert.deepEqual(flows[1].to, [90, 10, 0], "and ends where the cut said the leg ends")
    })

    test("a cut at the leg start records no phantom vertex for the empty leg", () => {
        const rotation = SE3.identity().rotation
        const zero = runWalk({
            first: {
                position: [0, 0, 0], durationMs: 0, split: true,
                remainder: { to: [100, 0, 0], rotation, draw: true },
            },
        })
        const full = runWalk({
            first: {
                position: [30, 0, 0], durationMs: 300, split: true,
                remainder: { to: [100, 0, 0], rotation, draw: true },
            },
        })
        const growth = (run) => run.state.traceBuilder.pointCount - run.traceCounts[0]
        assert.ok(growth(full) > 0, "the flown leg records its vertex")
        assert.equal(growth(zero), growth(full) - 1,
            "the empty leg adds nothing: exactly one vertex less than the flown leg")
    })

    test("a bend can start at zero elapsed time or put the walker back at departure", () => {
        const rotation = SE3.identity().rotation
        for (const x of [0, 30]) {
            const from = [x, 0, 0]
            const bent = x ? [0, 0, 0] : [0, 20, 0]
            const { flows } = runWalk({
                first: {
                    position: from, durationMs: x * 10, split: true,
                    remainder: { from, to: [100, 0, 0], cutRotation: rotation, advance: 100 - x },
                },
                bend: state => { state.transform = { rotation, position: bent } },
            })
            assert.deepEqual(flows[1].from, bent)
            assert.deepEqual(flows[1].to, [100 - x, bent[1], 0])
        }
    })

    test("a displaced walker keeps the remaining distance along its new heading", () => {
        const rotation = SE3.identity().rotation
        const { flows } = runWalk({
            first: {
                position: [30, 0, 0], durationMs: 300, split: true,
                remainder: { from: [30, 0, 0], to: [100, 0, 0], cutRotation: rotation, advance: 70 },
            },
            bend: (state) => { state.transform = { rotation, position: [30, 20, 0] } },
        })
        assert.deepEqual(flows[1].from, [30, 20, 0], "the leg restarts from the bent pose")
        const expected = heading(rotation, 70, [30, 20, 0])
        assert.deepEqual(flows[1].to.map(n => +n.toFixed(6)), expected.map(n => +n.toFixed(6)),
            "fw keeps its remaining 70 units along the heading; it is not a goto")
    })
})

describe("Coupled continuity — the remainder preview follows the distance manifold", () => {
    test("a bent coupled flow predicts leader and grabbed follower, untouched flows predict nothing", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(900)
        w.compositor.flush()

        const j0 = host.children.get("J0")
        const j3 = host.children.get("J3")
        assert.ok(j3.inFlight && j0.inFlight, "the spine is walking")
        w.scheduler.defer(j3)
        w.scheduler.cutEpochAt(j3, 900)

        const remainder = j0._flowOutcome.remainder
        assert.equal(remainder.coupled, true)
        assert.equal(remainder.focusId, j3.id, "the hand's frame, not the declarer")
        assert.equal(Object.keys(remainder.cohortCut).length, 7, "every joint kept its cut position")
        assert.equal(collectFlowContinuations(w.scheduler, 900).length, 0, "nothing moved, nothing is predicted")

        const pose = j3.transform.deref()
        j3.transform.swap(() => ({
            rotation: pose.rotation,
            position: [pose.position[0], pose.position[1] + 12, pose.position[2]],
        }))

        const items = collectFlowContinuations(w.scheduler, 900)
        const ids = items.map((item) => item.frameId)
        assert.ok(ids.includes(j0.id), "the leader's warm future is drawn")
        assert.ok(ids.includes(j3.id), "and so is the joint in the hand")

        const leader = items.find((item) => item.frameId === j0.id)
        const follower = items.find((item) => item.frameId === j3.id)
        assert.ok(leader.endHead, "a body wears the arrival silhouette")
        assert.equal(follower.endHead, null, "a joint is a curve, not a turtle")
        assert.ok(follower.segments.length >= 6, "the follower is swept, not a chord")
        const a = follower.segments[0].from
        const z = follower.segments[follower.segments.length - 1].to
        const mid = follower.segments[Math.floor(follower.segments.length / 2)].from
        const chord = [a[0] + (z[0] - a[0]) * 0.5, a[1] + (z[1] - a[1]) * 0.5, a[2] + (z[2] - a[2]) * 0.5]
        assert.ok(Math.hypot(mid[0] - chord[0], mid[1] - chord[1], mid[2] - chord[2]) > 1e-3,
            "the manifold arc leaves the straight line it would otherwise cut")
    })
})

describe("Pause continuity — focus follows the hand, history follows the run", () => {
    const bentSpine = () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(900)
        w.compositor.flush()
        const j3 = host.children.get("J3")
        w.scheduler.defer(j3)
        w.scheduler.cutEpochAt(j3, 900)
        const pose = j3.transform.deref()
        j3.transform.swap(() => ({
            rotation: pose.rotation,
            position: [pose.position[0], pose.position[1] + 12, pose.position[2]],
        }))
        return { w, host, j3 }
    }

    test("a later grab in the same pause moves the warm focus to that joint", () => {
        const { w, host, j3 } = bentSpine()
        const j1 = host.children.get("J1")
        const defaultFocus = collectFlowContinuations(w.scheduler, 900).map((item) => item.frameId)
        assert.ok(defaultFocus.includes(j3.id), "the cut focus speaks first")

        const laterFocus = collectFlowContinuations(w.scheduler, 900, { focusId: j1.id }).map((item) => item.frameId)
        assert.ok(laterFocus.includes(host.children.get("J0").id), "the leader is always drawn")
        assert.ok(laterFocus.includes(j1.id), "the joint the hand touched last")
        assert.ok(!laterFocus.includes(j3.id), "the earlier focus yields")
    })

})
