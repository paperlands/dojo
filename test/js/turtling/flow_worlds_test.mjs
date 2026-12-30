// Superdense Jump(t, n) + LinearFlow([t0, t1], t1 > t0) — Slice 1 discriminating falsifiers.
// Worlds 1-4: Halfway Witness, Paced-Loop Collapse, Guillotine Split & Ink Honesty, Moving Carriage.
// Run: node --test test/js/turtling/flow_worlds_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { createLinearFlow, flowPositionAt, flowPoseAt, flowVelocity, splitFlow } from "../../../assets/js/turtling/flow.js"
import { createScheduler, metaRoot, worldTransform, frameWorldTransform, resolveBinding } from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { storageSpace } from "../../../assets/js/turtling/localize.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { execute } from "../../../assets/js/turtling/executor.js"

const near = (a, b, eps = 1e-9, msg = "") => {
    assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} !== ${b} (eps=${eps})`)
}
const nearVec = (a, b, eps = 1e-9, msg = "") => {
    assert.equal(a.length, b.length)
    for (let i = 0; i < a.length; i++) near(a[i], b[i], eps, `${msg}[${i}]`)
}

const makeDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })

function makeWorld(opts = {}) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: makeDeps,
        clock: () => 0,
        execOpts: { color: "silver", traceGeometry: opts.trace === true, ...(opts.execOpts || {}) },
        onShout: () => {},
        motionAdmission: opts.motionAdmission || null,
        motionAdmissionAsync: opts.motionAdmissionAsync || null,
    })
    const materials = createMaterialCache()
    const polygons = []
    const stage = {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 250) },
        materials,
        renders: 0,
        requestRender() { this.renders++ },
        viewOffset: () => SE3.identity(),
    }
    const createHead = (group) => {
        let pos = [0, 0, 0]
        const turtleGroup = new Group()
        group.add(turtleGroup)
        return {
            turtleGroup,
            show() { turtleGroup.visible = true },
            hide() { turtleGroup.visible = false },
            update(p) { pos = [...p]; turtleGroup.position.set(p[0], p[1], p[2]) },
            position() { return new Vector3(pos[0], pos[1], pos[2]) },
            scale() {},
        }
    }
    const createShapist = () => ({
        addPolygon(pts, meta) { polygons.push({ pts, meta }); return null },
        clear() {},
        dispose() {},
        removeMesh() { return false },
    })
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => new Group(),
        createHead,
        createShapist,
    })
    const seat = (name, source, extra = {}) => scheduler.hotSwapChild(name, {
        name,
        code: { ast: parseProgram(source), functions: null },
        style: { color: "silver", ...(extra.style || {}) },
        env: null,
        origin: extra.origin || null,
    }, { deferStart: extra.deferStart === true })
    return { scheduler, compositor, stage, materials, polygons, seat }
}

function advanceAtRate(compositor, dtMs, totalMs) {
    compositor.beginPlay()
    compositor.advance(0)
    const samples = []
    for (let t = dtMs; t <= totalMs + dtMs; t += dtMs) {
        compositor.advance(t)
        samples.push(t)
    }
    return samples
}

describe("flow.js pure LinearFlow algebra", () => {
    test("enforces strict t1 > t0 and exact endpoint/velocity/split identities", () => {
        const id = SE3.identity().rotation
        assert.throws(() => createLinearFlow({ q0: [0, 0, 0], q1: [10, 0, 0], rotation: id, t0: 5, t1: 5 }), RangeError)
        assert.throws(() => createLinearFlow({ q0: [0, 0, 0], q1: [10, 0, 0], rotation: id, t0: 5, t1: 4 }), RangeError)

        const f = createLinearFlow({ q0: [0, 0, 0], q1: [100, 0, 0], rotation: id, t0: 0, t1: 1000 })
        assert.equal(flowPositionAt(f, 0), f.q0)
        assert.equal(flowPositionAt(f, -10), f.q0)
        assert.equal(flowPositionAt(f, 1000), f.q1)
        assert.equal(flowPositionAt(f, 2000), f.q1)
        assert.deepEqual(flowPositionAt(f, 500), [50, 0, 0])
        assert.deepEqual(flowVelocity(f), [100, 0, 0])

        const s = splitFlow(f, 400)
        assert.deepEqual(s.knot, [40, 0, 0])
        assert.strictEqual(s.closed.q1, s.knot)
        assert.strictEqual(s.remainder.q0, s.knot)
        assert.equal(s.closed.t1, 400)
        assert.equal(s.remainder.t0, 400)
        assert.deepEqual(flowVelocity(s.closed), [100, 0, 0])
        assert.deepEqual(flowVelocity(s.remainder), [100, 0, 0])
    })
})

describe("World 1 — The Halfway Witness (R0: Clock & Mid-Interval Truth)", () => {
    test("Observer reads Walker mid-flight at t=0.5, gets exact (50,0,0), without early publication or knotting", () => {
        const w = makeWorld({ trace: true })
        const walker = w.seat("Walker", "speed 100\nfw 100", { deferStart: true })
        const observer = w.seat("Observer", "wait 0.5\ngoto Walker.x Walker.y", { deferStart: true })

        w.compositor.beginPlay()
        w.compositor.advance(0)
        assert.ok(walker.inFlight, "Walker launches an open LinearFlow at t=0")
        assert.deepEqual(walker.transform.deref().position, [0, 0, 0], "Walker never publishes (100,0,0) early")

        w.compositor.scrubTo(500)
        w.compositor.flush()

        assert.deepEqual(observer.transform.deref().position, [50, 0, 0], "Observer lands at exact (50,0,0)")
        assert.deepEqual(walker.transform.deref().position, [0, 0, 0], "Walker committed pose stays at q0 while open")
        assert.ok(walker.inFlight, "Observer read does not close or knot Walker's flow")
        assert.equal(w.compositor.probeLayerFor(walker.id).trails.length, 0, "Zero committed trail segments ahead of close")
        assert.deepEqual(w.compositor.probeLayerFor(walker.id).tip.to, [50, 0, 0], "Live tip reaches exactly H=500")

        // Seam 5: Walker.path mid-flight reflects [0,0,0]->[50,0,0] at playhead without mutating committed trace.
        const midPath = resolveBinding(w.scheduler.root, "Walker.path", undefined, 500)
        assert.deepEqual(midPath.runs, [[[0, 0, 0], [50, 0, 0]]])
        assert.deepEqual(resolveBinding(w.scheduler.root, "Walker.path").runs, [], "committed .path stays empty while open")
        assert.equal(walker.batch.traceBuilder.pointCount, 0, "Reading .path mid-flight does not mutate committed trace")
        assert.equal(walker.batch.traceBuilder.materializeRuns().length, 0)

        w.compositor.scrubTo(1000)
        w.compositor.flush()

        assert.equal(walker.inFlight, null)
        assert.deepEqual(walker.transform.deref().position, [100, 0, 0])
        const layer = w.compositor.probeLayerFor(walker.id)
        assert.equal(layer.trails.length, 1, "Walker's trail stays a single unknotted segment")
        assert.equal(layer.trails[0].segs, 1, "Observer's read did not split Walker's GrowLine")
        assert.equal(layer.tip, null, "Ephemeral tip clears on close")
        assert.equal(walker.elapsedTime, 1)
    })

    test("two overlapping waiters read exact intermediate poses without double-advancing Walker", () => {
        const w = makeWorld()
        const walker = w.seat("Walker", "speed 100\nfw 100", { deferStart: true })
        const obsA = w.seat("ObsA", "wait 0.25\ngoto Walker.x Walker.y", { deferStart: true })
        const obsB = w.seat("ObsB", "wait 0.75\ngoto Walker.x Walker.y", { deferStart: true })

        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(1000)
        w.compositor.flush()

        assert.deepEqual(obsA.transform.deref().position, [25, 0, 0])
        assert.deepEqual(obsB.transform.deref().position, [75, 0, 0])
        assert.deepEqual(walker.transform.deref().position, [100, 0, 0])
        assert.equal(walker.elapsedTime, 1)
    })

    test("identical committed poses and authored time across 60 Hz, 120 Hz, and forward scrubTo", () => {
        const runMode = (mode) => {
            const w = makeWorld()
            const walker = w.seat("Walker", "speed 100\nfw 100", { deferStart: true })
            const obs = w.seat("Observer", "wait 0.5\ngoto Walker.x Walker.y", { deferStart: true })
            if (mode === "60hz") advanceAtRate(w.compositor, 1000 / 60, 1000)
            else if (mode === "120hz") advanceAtRate(w.compositor, 1000 / 120, 1000)
            else {
                w.compositor.beginPlay()
                w.compositor.advance(0)
                w.compositor.scrubTo(500)
                w.compositor.flush()
                w.compositor.scrubTo(1000)
                w.compositor.flush()
            }
            return {
                walkerPos: [...walker.transform.deref().position],
                obsPos: [...obs.transform.deref().position],
                walkerTime: walker.elapsedTime,
                obsTime: obs.elapsedTime,
                segs: w.compositor.probeLayerFor(walker.id).trails[0].segs,
            }
        }
        const r60 = runMode("60hz")
        const r120 = runMode("120hz")
        const rScrub = runMode("scrub")
        assert.deepEqual(r60, r120)
        assert.deepEqual(r60, rScrub)
        assert.deepEqual(r60.obsPos, [50, 0, 0])
        assert.deepEqual(r60.walkerPos, [100, 0, 0])
        assert.equal(r60.walkerTime, 1)
    })
})

describe("World 2 — The Paced-Loop Collapse (Expressiveness & Temporal Honesty)", () => {
    test("speed 240; fw 400 collapses 400-step loop into 1 LinearFlow, 1 admission, exact Δp/Δt = v", () => {
        let fastAdmissions = 0
        const wFast = makeWorld({
            motionAdmission: (req) => { fastAdmissions++; return { accepted: true, transform: req.requested } },
        })
        const fast = wFast.seat("Fast", "speed 240\nfw 400", { deferStart: true })

        wFast.compositor.beginPlay()
        wFast.compositor.advance(0)
        assert.ok(fast.inFlight, "Fast emits a single LinearFlow")
        assert.equal(fast.inFlight.kind, "linear")
        assert.equal(fastAdmissions, 1, "Fast uses exactly 1 motion admission for the entire travel")

        // Sample Fast at 60 Hz, 120 Hz, and 240 Hz analytically over the open flight.
        for (const hz of [60, 120, 240]) {
            const dt = 1000 / hz
            let prevX = -Infinity
            for (let t = dt; t < fast.inFlight.t1; t += dt) {
                const p0 = flowPoseAt(fast.inFlight, t - dt).position
                const p1 = flowPoseAt(fast.inFlight, t).position
                assert.ok(p1[0] > prevX, `strictly monotonic at ${hz} Hz`)
                prevX = p1[0]
                const finiteDiffV = (p1[0] - p0[0]) / (dt / 1000)
                near(finiteDiffV, 240, 1e-9, `Δp/Δt === v at ${hz} Hz`)
            }
        }

        const expectedEndMs = (400 / 240) * 1000
        wFast.compositor.scrubTo(expectedEndMs + 1)
        assert.equal(wFast.compositor.flush(), true, "Fast completes in a single flush")

        let legacyAdmissions = 0
        const wLegacy = makeWorld({
            motionAdmission: (req) => { legacyAdmissions++; return { accepted: true, transform: req.requested } },
        })
        const legacy = wLegacy.seat("Legacy", "loop 400 do\n  fw 1\n  wait 1/240\nend", { deferStart: true })
        wLegacy.compositor.beginPlay()
        wLegacy.compositor.advance(0)
        wLegacy.compositor.scrubTo(expectedEndMs + 1)
        let guard = 0
        while (!wLegacy.scheduler.done && guard++ < 50) wLegacy.compositor.flush()

        assert.equal(fast.inFlight, null)
        assert.deepEqual(fast.transform.deref().position, [400, 0, 0])
        assert.deepEqual(legacy.transform.deref().position, [400, 0, 0])
        near(fast.elapsedTime, 400 / 240, 1e-12, "exact authored duration 400/240 s")
        near(legacy.elapsedTime, 400 / 240, 1e-12, "matches legacy authored duration")
        assert.equal(wFast.compositor.probeLayerFor(fast.id).trails[0].segs, 1, "1 committed segment vs 400")
        assert.equal(legacyAdmissions, 400, "Legacy required 400 admissions vs 1 for LinearFlow")
    })

    test("speed Infinity (default) and fw 0 stay pure Jump (never instantiate LinearFlow)", () => {
        const w = makeWorld()
        const instant = w.seat("Instant", "fw 100\nspeed 50\nfw 0\nspeed\nfw 50", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        assert.equal(instant.inFlight, null, "No flow created for default speed, fw 0, or speed reset")
        assert.equal(instant.done, true)
        assert.deepEqual(instant.transform.deref().position, [150, 0, 0])
        assert.equal(instant.elapsedTime, 0)
    })
})

describe("World 3 — The Guillotine Split & Ink Honesty (R1: Append-Only History)", () => {
    test("(3a) until touch(wall) and when touch(region) cut LinearFlow at t=0.4 with exact pose===trail and zero suffix", () => {
        const untilSource = [
            "let wall = path((40, -50, 0), (40, 50, 0))",
            "speed 100",
            "loop until touch(wall.path) do",
            "  fw 100",
            "  label suffix",
            "end",
            "label after",
        ].join("\n")

        const deliveries = frame => {
            const events = []
            const put = frame.channel.put
            frame.channel.put = event => {
                if (!put(event)) return false
                events.push(event)
                return true
            }
            return events
        }
        const w = makeWorld({ trace: true })
        const host = w.seat("Host", untilSource, { deferStart: true })
        const labels = []
        w.compositor.beginPlay()
        w.compositor.advance(0)
        assert.ok(host.inFlight, "Guarded paced move opens a clipped LinearFlow")
        assert.equal(host.inFlight.t1, 400, "Clipped duration is exact t_hit = 400 ms")

        w.compositor.scrubTo(200)
        w.compositor.flush()
        const midLayer = w.compositor.probeLayerFor(host.id)
        assert.equal(midLayer.trails.length, 0, "Zero committed GrowLine ink ahead of H=200")
        assert.deepEqual(midLayer.tip.to, [20, 0, 0], "Live tip stops exactly at H=200")

        const drained = deliveries(host)
        w.scheduler.tick(400)
        const pathEvents = drained.filter((e) => e.type === "path")
        for (const e of drained) {
            if (e.type === "label") labels.push(e.text)
        }
        assert.equal(pathEvents.length, 1, "Single committed trail segment on close")
        const acceptedPose = host.transform.deref().position
        const trailEnd = pathEvents[0].points[1]
        assert.strictEqual(trailEnd[0], acceptedPose[0], "Committed trail endpoint x === accepted pose x")
        assert.strictEqual(trailEnd[1], acceptedPose[1], "Committed trail endpoint y === accepted pose y")
        assert.strictEqual(trailEnd[2], acceptedPose[2], "Committed trail endpoint z === accepted pose z")
        assert.deepEqual(acceptedPose, [40, 0, 0])
        assert.equal(host.elapsedTime, 0.4)

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        assert.equal(w.compositor.probeLayerFor(host.id).tip, null, "Live tip cleared after close")
        // Verify suffix never ran; after ran once.
        assert.ok(!labels.includes("suffix"), "(0.4, 1] suffix never ran")

        // Now verify `loop when touch(region)` over [0, 40].
        const whenSource = [
            "let region = path((0, 0, 0), (40, 0, 0))",
            "speed 100",
            "loop when touch(region.path) do",
            "  fw 100",
            "  label suffix",
            "end",
        ].join("\n")
        const w2 = makeWorld({ trace: true })
        const host2 = w2.seat("Host", whenSource, { deferStart: true })
        w2.compositor.beginPlay()
        w2.compositor.advance(0)
        assert.equal(host2.inFlight.t1, 400)
        w2.compositor.scrubTo(400)
        w2.compositor.flush()
        assert.deepEqual(host2.transform.deref().position, [40, 0, 0])
        assert.equal(host2.elapsedTime, 0.4)

        // Direct R1 guillotine split via scheduler.splitFlow at t=400 on an unguarded [0, 1000] flow.
        const w3 = makeWorld({ trace: true })
        const raw = w3.seat("Raw", "speed 100\nfw 100", { deferStart: true })
        w3.compositor.beginPlay()
        w3.compositor.advance(0)
        assert.equal(raw.inFlight.t1, 1000)
        const splitInk = deliveries(raw)
        const split = w3.scheduler.splitFlow(raw, 400)
        const splitEvents = splitInk.filter(e => e.type === 'path')
        assert.equal(splitEvents.length, 1)
        assert.strictEqual(splitEvents[0].points[1], raw.transform.deref().position, "Exact same knot object in trail and pose")
        assert.strictEqual(splitEvents[0].points[1], split.knot)
        assert.deepEqual(split.knot, [40, 0, 0])
        assert.equal(raw.elapsedTime, 0.4)
        assert.equal(raw.inFlight, null)
    })

    test("(3b) mid-flight revocation / source edit drops future flight + tip with zero GrowLine rollback", () => {
        const w = makeWorld()
        const walker = w.seat("Walker", "speed 100\nfw 30\nfw 70", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        // Advance to t=400: leg 1 [0, 300] has committed 1 GrowLine segment; leg 2 [300, 1000] is open with tip -> 40.
        w.compositor.scrubTo(400)
        w.compositor.flush()
        const before = w.compositor.probeLayerFor(walker.id)
        assert.equal(before.trails.length, 1)
        assert.equal(before.trails[0].segs, 1, "Leg 1 committed to GrowLine")
        assert.deepEqual(before.tip.from, [30, 0, 0])
        assert.deepEqual(before.tip.to, [40, 0, 0])

        // Simulate mid-flight cancellation/revocation of open flight without rewriting history.
        walker.inFlight = null
        walker.done = true
        w.compositor.flush()

        const after = w.compositor.probeLayerFor(walker.id)
        assert.equal(after.trails[0].segs, 1, "Committed GrowLine prefix untouched (zero rollback)")
        assert.equal(after.tip, null, "Ephemeral tip dropped immediately")

        // Also test full hotSwapChild mid-flight source edit replaces the actor cleanly with no orphan tip.
        const wEdit = makeWorld()
        const oldWalker = wEdit.seat("Walker", "speed 100\nfw 30\nfw 70", { deferStart: true })
        wEdit.compositor.beginPlay()
        wEdit.compositor.advance(0)
        wEdit.compositor.scrubTo(400)
        wEdit.compositor.flush()
        const newWalker = wEdit.seat("Walker", "fw 5")
        wEdit.compositor.flush()
        assert.equal(oldWalker.inFlight, null, "Revoked actor clears inFlight")
        assert.equal(wEdit.compositor.probeLayerFor(oldWalker.id), null, "Old layer cleaned up")
        assert.deepEqual(newWalker.transform.deref().position, [5, 0, 0])
    })

    test("(3c) fill, bold, and color close open flights first so polygons fill and styles match", () => {
        const wFill = makeWorld()
        const poly = wFill.seat("Poly", "speed 100\nfw 100\nrt 90\nfw 100\nrt 90\nfw 100\nfill", { deferStart: true })
        wFill.compositor.beginPlay()
        wFill.compositor.advance(0)
        wFill.compositor.scrubTo(2500)
        wFill.compositor.flush()
        assert.equal(wFill.polygons.length, 0, "fill does not run before the 3rd flight closes")

        wFill.compositor.scrubTo(3000)
        wFill.compositor.flush()
        assert.equal(wFill.polygons.length, 1, "fill runs after leg 3 closes")
        assert.equal(wFill.polygons[0].pts.length, 4, "All 4 polygon vertices preserved across paced legs")

        const wStyle = makeWorld()
        const styled = wStyle.seat("Styled", 'speed 100\nfw 100\nbold 3\ncolor "red"\nfw 100', { deferStart: true })
        wStyle.compositor.beginPlay()
        wStyle.compositor.advance(0)

        wStyle.compositor.scrubTo(500)
        wStyle.compositor.flush()
        const tip1 = wStyle.compositor.probeLayerFor(styled.id).tip
        assert.equal(tip1.thickness, 2, "Leg 1 tip has original thickness before bold 3")
        assert.equal(tip1.color, "silver", "Leg 1 tip has original color before color red")

        wStyle.compositor.scrubTo(1500)
        wStyle.compositor.flush()
        const tip2 = wStyle.compositor.probeLayerFor(styled.id).tip
        assert.equal(tip2.thickness, 6, "Leg 2 tip uses bold 3 thickness after leg 1 closed")
        assert.equal(tip2.color, "red", "Leg 2 tip uses red color after leg 1 closed")

        wStyle.compositor.scrubTo(2000)
        wStyle.compositor.flush()
        const doneLayer = wStyle.compositor.probeLayerFor(styled.id)
        assert.equal(doneLayer.tip, null)
        assert.equal(styled.elapsedTime, 2)
    })
})

describe("World 4 — The Moving Carriage (Frame Hierarchy and Basis Identity)", () => {
    test("mid-flight carried Passenger equals Train(0.5) ∘ Passenger(0.5), refreshes reactive readout, and keeps storageSpace fresh", () => {
        const w = makeWorld()
        const train = w.seat("Train", [
            "as Passenger do",
            "  speed 20",
            "  rt 90",
            "  fw 20",
            "end",
            "let px = Passenger.x",
            "let py = Passenger.y",
            "speed 100",
            "fw 100",
        ].join("\n"), { deferStart: true })

        // Step Train to t=0 so Passenger is spawned, readouts registered, and both launch their [0, 1000] flows.
        w.compositor.beginPlay()
        w.compositor.advance(0)

        const passenger = train.children.get("Passenger")
        assert.ok(passenger, "Passenger spawned inside Train")
        // Make Passenger a carried child (origin: null) riding on Train's live frame.
        passenger.origin = null

        const space = storageSpace(() => worldTransform(passenger, w.scheduler.time.current))
        const sampleAt0 = space.sample()
        nearVec(sampleAt0.toWorldPoint([0, 0, 0]), [0, 0, 0], 1e-9, "Train basis at t=0")

        // Advance to t=500 (mid-flight for both Train and Passenger).
        w.compositor.scrubTo(500)
        w.compositor.flush()

        const trainPoseHalf = frameWorldTransform(train, 500)
        const passLocalHalf = flowPoseAt(passenger.inFlight, 500)
        const expectedWorldHalf = SE3.compose(trainPoseHalf, passLocalHalf)
        nearVec(expectedWorldHalf.position, [50, -10, 0], 1e-9, "Train(0.5) ∘ Passenger(0.5)")

        const actualWorldHalf = frameWorldTransform(passenger, 500)
        nearVec(actualWorldHalf.position, expectedWorldHalf.position, 1e-9, "frameWorldTransform(Passenger, 500)")

        // Reactive readouts refreshed at t=500!
        const readPx = w.scheduler.readScalar("px", "Train")
        const readPy = w.scheduler.readScalar("py", "Train")
        assert.equal(readPx.kind, "value")
        assert.equal(readPy.kind, "value")
        near(readPx.value, 50, 1e-9, "reactive px at t=0.5")
        near(readPy.value, -10, 1e-9, "reactive py at t=0.5")

        // Compositor group for Passenger glided with Train(0.5).
        const passProbe = w.compositor.probeLayers().find((l) => l.id === passenger.id)
        assert.ok(passProbe, "Passenger has a compositor layer")
        nearVec(passProbe.group.pos, [50, 0, 0], 1e-9, "Passenger Three.js group tracks Train(0.5)")

        // storageSpace sample mid-flight is fresh (not stale sampleAt0) and never mutates the committed basis.
        const sampleMid = space.sample()
        assert.notEqual(sampleMid, sampleAt0, "storageSpace does not serve stale basis mid-flight")
        nearVec(sampleMid.toWorldPoint([0, 0, 0]), [50, 0, 0], 1e-9, "storageSpace basis at t=0.5")

        // Advance to knot t=1000: both flows close cleanly.
        w.compositor.scrubTo(1000)
        w.compositor.flush()

        const sampleAtKnot = space.sample()
        assert.notEqual(sampleAtKnot, sampleMid, "storageSpace invalidates cleanly at knot t=1000")
        nearVec(sampleAtKnot.toWorldPoint([0, 0, 0]), [100, 0, 0], 1e-9, "storageSpace basis at knot t=1000")
        // Once stationary again, identity memo hits!
        assert.equal(space.sample(), sampleAtKnot, "stationary samples share their committed basis")

        const finalPx = w.scheduler.readScalar("px", "Train")
        const finalPy = w.scheduler.readScalar("py", "Train")
        near(finalPx.value, 100, 1e-9, "reactive px at knot t=1.0")
        near(finalPy.value, -20, 1e-9, "reactive py at knot t=1.0")
    })
})

describe("Audit Regressions — Installation routing, coupled laws, async admission", () => {
    test("Bug #1: installation gliding a receiver keeps inFlight solely on receiver without double-close or transform corruption", () => {
        const w = makeWorld({ trace: true })
        const host = w.seat("Host", [
            "def glide a do",
            "  as a do",
            "    wait 0.1",
            "    speed 100",
            "    fw 100",
            "  end",
            "end",
            "let A",
            "let v = glide A",
        ].join("\n"), { deferStart: true })

        w.compositor.beginPlay()
        w.compositor.advance(0)

        const A = host.children.get("A")
        const inst = [...w.scheduler.registry.values()].find((f) => f.installation === true)
        assert.ok(A, "receiver A exists")
        assert.ok(inst, "installation frame exists")

        // Force installation before A in registry iteration order to stress close-loop ordering.
        const reordered = [...w.scheduler.registry.entries()]
        w.scheduler.root._registry.clear()
        w.scheduler.root._registry.set(inst.id, inst)
        for (const [id, frame] of reordered) {
            if (id !== inst.id) w.scheduler.root._registry.set(id, frame)
        }

        w.compositor.scrubTo(600)
        w.compositor.flush()

        assert.ok(A.inFlight, "receiver A holds the active LinearFlow")
        assert.equal(inst.inFlight, null, "installation does not alias receiver inFlight")
        assert.strictEqual(inst.awaitingFlow, A.inFlight, "installation tracks awaitingFlow")
        nearVec(inst.transform.deref().position, [0, 0, 0], 1e-9, "installation transform stays untouched")
        nearVec(w.scheduler.poseAt(A, 600).position, [50, 0, 0], 1e-9, "A halfway at t=600")
        nearVec(w.scheduler.poseAt(inst, 600).position, [0, 0, 0], 1e-9, "installation pose stays at origin")

        const activeTips = w.compositor.probeLayers()
            .map((l) => ({ id: l.id, tip: w.compositor.probeLayerFor(l.id)?.tip ?? null }))
            .filter((l) => l.tip !== null)
        assert.equal(activeTips.length, 1, "exactly one live tip rendered (no duplicate on installation)")
        assert.equal(activeTips[0].id, A.id, "live tip belongs to receiver A")
        near(resolveBinding(host, "A.time"), 0, 1e-9, "receiver place A.time stays 0 (no non-monotonic jump on close)")
        near(inst.elapsedTime, 0.1, 1e-9, "installation committed elapsedTime stays 0.1 until flow closes")

        w.compositor.scrubTo(1100)
        w.compositor.flush()

        assert.equal(A.inFlight, null, "A flow closed")
        assert.equal(inst.awaitingFlow, null, "installation awaitingFlow cleared")
        nearVec(A.transform.deref().position, [100, 0, 0], 1e-9, "A landed at (100,0,0)")
        nearVec(inst.transform.deref().position, [0, 0, 0], 1e-9, "installation transform never corrupted on close")
        near(inst.elapsedTime, 1.1, 1e-9, "installation elapsedTime counted once (1.1s, not 2.1s)")
        assert.equal(inst.error, null)

        // Multi-leg installation with rotation before paced moves keeps baseline in sync and finishes both legs.
        const wMulti = makeWorld()
        const hostMulti = wMulti.seat("Host", [
            "def glide2 a do",
            "  as a do",
            "    wait 0.1",
            "    rt -20",
            "    speed 100",
            "    fw 50",
            "    fw 50",
            "  end",
            "end",
            "let A",
            "let v = glide2 A",
        ].join("\n"), { deferStart: true })
        wMulti.compositor.beginPlay()
        wMulti.compositor.advance(0)
        wMulti.compositor.scrubTo(1200)
        wMulti.compositor.flush()
        const aMulti = hostMulti.children.get("A")
        const pMulti = aMulti.transform.deref().position
        near(Math.hypot(pMulti[0], pMulti[1], pMulti[2]), 100, 1e-6, "multi-leg rotated installation completes both legs")
        assert.equal(hostMulti.error, null)
    })

    test("Bug #2: coupled law (distance(A, B) = 100) with paced fw commits atomically without violating the law", () => {
        const w = makeWorld()
        const host = w.seat("Host", [
            "def move a b do",
            "  as a do",
            "    wait 0.1",
            "    rt -20",
            "    speed 100",
            "    fw 100",
            "  end",
            "end",
            "let A",
            "jmp 100",
            "let B",
            "let distance(A,B)=100",
            "wait 0.05",
            "let v = move A B",
        ].join("\n"), { deferStart: true })

        w.compositor.beginPlay()
        w.compositor.advance(0)

        const distAB = (t) => {
            const A = host.children.get("A")
            const B = host.children.get("B")
            const pa = w.scheduler.poseAt(A, t).position
            const pb = w.scheduler.poseAt(B, t).position
            return Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2])
        }

        for (const t of [150, 650, 1150]) {
            w.compositor.scrubTo(t)
            w.compositor.flush()
            near(distAB(t), 100, 1e-5, `distance(A, B) === 100 preserved at t=${t}`)
        }

        const A = host.children.get("A")
        const pa = A.transform.deref().position
        assert.ok(Math.hypot(pa[0], pa[1], pa[2]) > 50, "A actually moved under coupled law")
        assert.equal(host.error, null, "no errors on host")
        for (const frame of w.scheduler.registry.values()) {
            assert.equal(frame.error, null, `no errors on ${frame.name}`)
        }
    })

    test("Bug #3: async motion admission resolving at t=500 anchors LinearFlow at t0=500 instead of backdating to 0", async () => {
        let resolveReply = null
        let capturedReq = null
        const w = makeWorld({
            motionAdmissionAsync: (req) => new Promise((resolve) => {
                capturedReq = req
                resolveReply = resolve
            }),
        })
        const runner = w.seat("Runner", "speed 100\nfw 100", { deferStart: true })

        w.scheduler.tick(0)
        assert.ok(resolveReply, "async admission request was issued at t=0")
        assert.equal(runner.inFlight, null, "no flow launched before admission resolves")

        // Time advances to t=500 while the responder is still pending.
        w.scheduler.tick(500)
        assert.equal(runner.inFlight, null)

        resolveReply({ accepted: true, transform: capturedReq.requested })
        await Promise.resolve()

        // Pump through t=500 launches the flow anchored at t0=500.
        for (let i = 0; i < 4 && !runner.inFlight; i++) w.scheduler.tick(500)
        assert.ok(runner.inFlight, "flow launched after async admission resolved")
        assert.equal(runner.inFlight.t0, 500, "flow.t0 anchored at resolution time 500")
        assert.equal(runner.inFlight.t1, 1500, "flow.t1 spans [500, 1500]")
        nearVec(w.scheduler.poseAt(runner, 500).position, [0, 0, 0], 1e-9, "pose at t=500 is still [0,0,0]")
        nearVec(w.scheduler.poseAt(runner, 1000).position, [50, 0, 0], 1e-9, "pose at t=1000 is [50,0,0]")

        while (w.scheduler.tick(1500)) {}
        assert.equal(runner.inFlight, null, "flow closed at t=1500")
        nearVec(runner.transform.deref().position, [100, 0, 0], 1e-9, "landed at [100,0,0]")
        near(runner.elapsedTime, 1, 1e-9, "authored travel duration is 1s")
    })
})

