import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { COMMANDS, DEFAULT_STYLE } from "../../../assets/js/turtling/commands.js"
import {
    screwPosition,
    screwRotation,
    shortestArcTwist,
    createScrewFlow,
    flowPoseAt,
    flowStateAt,
    flowPolyline,
    splitFlow,
} from "../../../assets/js/turtling/flow.js"
import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from "../../../assets/js/turtling/se3.js"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { createScheduler, metaRoot, frameWorldTransform } from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { createSeatCueObserver } from "../../../assets/js/turtling/cue_ledger.js"
import { indexWalkCursor, resolveSelection } from "../../../assets/js/hooks/shell/walk-cursor.js"

const near = (a, b, tol = 1e-9, msg = "") =>
    assert.ok(Math.abs(a - b) <= tol, `${msg}: expected ${a} ≈ ${b} (±${tol})`)

const nearVec = (a, b, tol = 1e-9, msg = "") => {
    for (let i = 0; i < 3; i++) near(a[i], b[i], tol, `${msg}[${i}]`)
}

const sameSO3 = (a, b, tol = 1e-9, msg = "") => {
    const dot = Math.abs(a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z)
    near(dot, 1, tol, `${msg} (|dot|=${dot})`)
}

const makeCtx = (overrides = {}) => ({
    transform: SE3.identity(),
    style: { ...DEFAULT_STYLE },
    as: "test",
    ...overrides,
})

describe("Cut 2 pure core: arc, turnSpeed, turn metadata, and shortestArcTwist", () => {
    test("turnSpeed command validates positive rates, defaults to Infinity, and registers alias", () => {
        assert.equal(DEFAULT_STYLE.turnSpeed, Infinity)
        const fn = COMMANDS.get("turnSpeed")
        assert.equal(fn, COMMANDS.get("turnspeed"))
        assert.deepEqual(fn(makeCtx()), { style: { turnSpeed: Infinity } })
        assert.deepEqual(fn(makeCtx(), 180), { style: { turnSpeed: 180 } })
        assert.throws(() => fn(makeCtx(), 0), /must be positive/)
        assert.throws(() => fn(makeCtx(), -90), /must be positive/)
    })

    test("turn commands emit explicit (axis, angle) metadata preserving multi-turn winding", () => {
        const ctx = makeCtx()
        assert.deepEqual(COMMANDS.get("rt")(ctx, 90).turn, { axis: AXIS_Z, angle: -90 })
        assert.deepEqual(COMMANDS.get("lt")(ctx, 90).turn, { axis: AXIS_Z, angle: 90 })
        assert.deepEqual(COMMANDS.get("yaw")(ctx, 720).turn, { axis: AXIS_Z, angle: 720 })
        assert.deepEqual(COMMANDS.get("pitch")(ctx, 45).turn, { axis: AXIS_Y, angle: 45 })
        assert.deepEqual(COMMANDS.get("roll")(ctx, -30).turn, { axis: AXIS_X, angle: -30 })
        assert.deepEqual(COMMANDS.get("faceto")(ctx, [0, 100, 0]).turn, { shortestArc: true })
    })

    test("arc(d, 0, 0, 0) degenerates cleanly to straight fw(d)", () => {
        const res = COMMANDS.get("arc")(makeCtx(), 100, 0, 0, 0)
        assert.equal(res.travel, "screw")
        assert.equal(res.stroke, "extend")
        assert.equal(res.screw.segments, 1)
        assert.equal(res.points.length, 1)
        nearVec(res.transform.position, [100, 0, 0])
        nearVec(res.point, [100, 0, 0])
        sameSO3(res.transform.rotation, Versor.raw(1, 0, 0, 0))
    })

    test("arc planar semicircle and full circle follow exact radius R = d / theta", () => {
        const R = 50
        const semi = COMMANDS.get("arc")(makeCtx(), Math.PI * R, 180)
        nearVec(semi.transform.position, [0, 2 * R, 0], 1e-9, "semicircle endpoint")
        sameSO3(semi.transform.rotation, Versor.fromAxisAngle(AXIS_Z, 180), 1e-9, "semicircle rotation")
        assert.ok(semi.points.length >= 24)
        for (const p of semi.points) {
            near(Math.hypot(p[0], p[1] - R), R, 1e-9, "every polyline sample lies on the exact circle")
            near(p[2], 0, 1e-12, "planar z=0")
        }

        const full = COMMANDS.get("arc")(makeCtx(), 2 * Math.PI * 40, 360)
        nearVec(full.transform.position, [0, 0, 0], 1e-9, "full circle closes at origin")
        // Spinor double cover: 360 deg around Z yields w = -1, preserving SU(2) winding sign.
        near(full.transform.rotation.w, -1, 1e-9, "360 deg spinor sign")

        const rev = COMMANDS.get("arc")(makeCtx(), -Math.PI * R, 180)
        nearVec(rev.transform.position, [0, -2 * R, 0], 1e-9, "negative distance reverses arc")
    })

    test("arc with roll + yaw generates a true 3D helix with exact axial pitch", () => {
        const d = 120
        const res = COMMANDS.get("arc")(makeCtx(), d, 360, 0, 360)
        // omegaRad = [2pi, 0, 2pi], |omega| = 2*sqrt(2)*pi, unit axis k = [1/sqrt(2), 0, 1/sqrt(2)]
        // vDisp = [d, 0, 0]; after one full turn around k, displacement along k is (v.k)*k = [d/2, 0, d/2],
        // and the perpendicular component returns to 0 after one full 2pi*sqrt(2) turn — here |theta| = 2*sqrt(2)*pi.
        const qExact = screwPosition([0, 0, 0], Versor.raw(1, 0, 0, 0), res.screw.omegaRad, [d, 0, 0], 1)
        nearVec(res.transform.position, qExact, 1e-12, "helix endpoint matches exact screwPosition")
        assert.ok(Math.abs(res.transform.position[2]) > 1, "helix climbs out of XY plane in Z")
        assert.ok(res.points.some((p) => Math.abs(p[2]) > 1), "polyline samples leave XY plane")
    })

    test("arc with distance=0 is a pure multi-axis turn without stroke; pen up breaks stroke", () => {
        const pureTurn = COMMANDS.get("arc")(makeCtx(), 0, 90, 45, 30)
        assert.equal(pureTurn.travel, undefined)
        assert.equal(pureTurn.stroke, undefined)
        nearVec(pureTurn.transform.position, [0, 0, 0])
        near(pureTurn.turn.angleDeg, Math.hypot(90, 45, 30), 1e-12)

        const penUp = COMMANDS.get("arc")(makeCtx({ style: { ...DEFAULT_STYLE, down: false } }), 100, 90)
        assert.equal(penUp.stroke, "break")
        assert.equal(penUp.points, undefined)
    })

    test("shortestArcTwist handles identity, sign-flipped versor, 90 deg, 180 deg, and general 3D poses", () => {
        const id = Versor.raw(1, 0, 0, 0)
        const zero = shortestArcTwist(id, id)
        assert.equal(zero.angleDeg, 0)
        nearVec(zero.omegaRad, [0, 0, 0])

        // -id represents the same SO(3) orientation -> shortest arc must be 0 deg, not 360 deg!
        const negId = Versor.raw(-1, 0, 0, 0)
        const zeroNeg = shortestArcTwist(id, negId)
        assert.equal(zeroNeg.angleDeg, 0)
        nearVec(zeroNeg.omegaRad, [0, 0, 0])

        const r90 = Versor.fromAxisAngle(AXIS_Z, 90)
        const tw90 = shortestArcTwist(id, r90)
        near(tw90.angleDeg, 90, 1e-9)
        nearVec(tw90.omegaRad, [0, 0, Math.PI / 2], 1e-9)
        sameSO3(screwRotation(id, tw90.omegaRad, 1), r90, 1e-12)

        const r180 = Versor.fromAxisAngle(AXIS_Y, 180)
        const tw180 = shortestArcTwist(id, r180)
        near(tw180.angleDeg, 180, 1e-9)
        sameSO3(screwRotation(id, tw180.omegaRad, 1), r180, 1e-12)

        const rA = Versor.fromAxisAngle(AXIS_Z, 35).multiply(Versor.fromAxisAngle(AXIS_X, -20))
        const rB = Versor.fromAxisAngle(AXIS_Y, 75).multiply(Versor.fromAxisAngle(AXIS_Z, -110))
        const twAB = shortestArcTwist(rA, rB)
        assert.ok(twAB.angleDeg > 0 && twAB.angleDeg <= 180 + 1e-9)
        sameSO3(screwRotation(rA, twAB.omegaRad, 1), rB, 1e-12, "general 3D shortestArcTwist reaches target")
    })

    test("ScrewFlow split preserves exact circle/helix continuation across an arbitrary epoch cut", () => {
        const R = 60
        const duration = 2000
        const omegaBody = [0, 0, Math.PI / (duration / 1000)]
        const vBody = [(Math.PI * R) / (duration / 1000), 0, 0]
        const flow = createScrewFlow({
            q0: [0, 0, 0],
            r0: Versor.raw(1, 0, 0, 0),
            omegaBody,
            vBody,
            t0: 0,
            t1: duration,
            draw: true,
        })

        const cutT = 750
        const midBefore = flowStateAt(flow, cutT)
        const { closed, remainder } = splitFlow(flow, cutT)
        nearVec(closed.q1, midBefore.position, 1e-9)
        nearVec(remainder.q0, midBefore.position, 1e-9)
        nearVec(remainder.q1, [0, 2 * R, 0], 1e-9)

        // Remainder sampled at t = 1500 matches original uncut flow at t = 1500 identically!
        const pOrig = flowPoseAt(flow, 1500)
        const pRem = flowPoseAt(remainder, 1500)
        nearVec(pRem.position, pOrig.position, 1e-9, "split remainder position matches uncut flow")
        sameSO3(pRem.rotation, pOrig.rotation, 1e-9, "split remainder rotation matches uncut flow")

        const poly = flowPolyline(flow, 1000)
        assert.ok(poly.length >= 4)
        for (const p of poly) near(Math.hypot(p[0], p[1] - R), R, 1e-9)
    })
})

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function makeWorld() {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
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
    const createHead = (group) => {
        const turtleGroup = new Group()
        group.add(turtleGroup)
        return {
            turtleGroup,
            show() {},
            hide() {},
            update(p) { turtleGroup.position.set(p[0], p[1], p[2]) },
            position() { return new Vector3() },
            scale() {},
        }
    }
    const polygons = []
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => { const g = new Group(); g.sync = () => {}; return g },
        createHead,
        createShapist: () => ({ addPolygon(pts) { polygons.push(pts); return null }, clear() {}, dispose() {}, removeMesh() { return false } }),
    })
    const seat = (key, src, extra = {}) => scheduler.hotSwapChild(key, {
        name: key,
        code: { ast: parseProgram(src), functions: null },
        env: { scope: {}, functions: {} },
        origin: SE3.identity(),
        ...extra,
    }, { deferStart: true })
    return { scheduler, compositor, seat, polygons }
}

describe("Cut 2 end-to-end: ScrewFlow pacing, epoch cuts, coupled arcs, and play cues", () => {
    test("paced pure turns (rt, yaw 360, faceto) animate smoothly via ScrewFlow and record turn cues without zero-length glides", () => {
        const src = [
            "let Origin",
            "speed 100",
            "turnSpeed 180",
            "fw 100",
            "rt 90",
            "yaw 360",
            "faceto Origin",
        ].join("\n")
        const source = { docId: "cut2-turns", sourceRev: 1 }
        const w = makeWorld()
        const host = w.seat("Host", src, { source })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        // fw 100 at speed 100 -> [0, 1000 ms]; rt 90 at turnSpeed 180 -> [1000, 1500 ms]
        w.compositor.scrubTo(1250)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])
        assert.ok(host.inFlight && host.inFlight.kind === "screw", "rt 90 runs as ScrewFlow")
        const kMid = w.scheduler.kinematicsOf(host, 1250)
        nearVec(kMid.position, [100, 0, 0], 1e-6, "pure turn holds position")
        near(kMid.angularVelocity[2], -Math.PI, 1e-6, "rt 90 at 180 deg/s has omega_z = -pi rad/s")
        sameSO3(kMid.rotation, Versor.fromAxisAngle(AXIS_Z, -45), 1e-6, "halfway through rt 90")

        // yaw 360 at turnSpeed 180 -> [1500, 3500 ms]
        w.compositor.scrubTo(2500)
        w.compositor.flush()
        assert.ok(host.inFlight && host.inFlight.kind === "screw", "yaw 360 runs as ScrewFlow")
        const kSpin = w.scheduler.kinematicsOf(host, 2500)
        sameSO3(kSpin.rotation, Versor.fromAxisAngle(AXIS_Z, 90), 1e-6, "halfway through yaw 360 from -90 deg is +90 deg")

        // faceto Origin from (100, 0) facing -Y: target direction is -X (180 deg), shortest arc from -90 deg is -90 deg -> [3500, 4000 ms]
        w.compositor.scrubTo(4500)
        w.compositor.flush()
        assert.equal(w.scheduler.done, true)
        assert.deepEqual(w.scheduler.errors, [])
        const heading = host.transform.deref().rotation.rotateVec(1, 0, 0)
        nearVec(heading, [-1, 0, 0], 1e-6, "faceto Origin finishes facing -X")

        const idx = indexWalkCursor(parseProgram(src))
        const turnObs = createSeatCueObserver(w.scheduler, "Host", source, resolveSelection(idx, 5))
        const turnRead = turnObs.read()
        assert.equal(turnRead.turns.length, 1, "rt 90 records exactly one turn cue")
        assert.equal(turnRead.glides.length, 0, "pure turn never records a zero-length glide")
        w.compositor.dispose()
    })

    test("paced arc draws exact semicircle and 3D helix and honors max(tLinear, tAngular)", () => {
        const R = 50
        const arcLen = Math.PI * R
        const src = [
            "speed 100",
            "turnSpeed 90",
            `arc ${arcLen} 180`,
            "arc 120 360 0 180",
        ].join("\n")
        // First arc: tLinear = 1570.8ms, tAngular = 180/90*1000 = 2000ms -> angular rate governs (2000ms)
        const w = makeWorld()
        const host = w.seat("Host", src)
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        assert.ok(host.inFlight && host.inFlight.kind === "screw", "arc runs as ScrewFlow")
        near(host.inFlight.t1 - host.inFlight.t0, 2000, 1e-6, "max(tLinear, tAngular) = 2000ms")
        const midPose = frameWorldTransform(host, 1000)
        nearVec(midPose.position, [R, R, 0], 1e-5, "halfway through semicircle is (R, R, 0)")

        w.compositor.scrubTo(7000)
        w.compositor.flush()
        assert.equal(w.scheduler.done, true)
        assert.deepEqual(w.scheduler.errors, [])
        const endPos = host.transform.deref().position
        assert.ok(Math.abs(endPos[2]) > 1, "3D helix climbs out of XY plane")
        w.compositor.dispose()
    })

    test("mid-flight cutEpochAt on a paced arc resumes exact semigroup remainder without drift", () => {
        const R = 60
        const arcLen = Math.PI * R
        const src = `speed ${arcLen / 2}\narc ${arcLen} 180\n`

        const wUncut = makeWorld()
        const hUncut = wUncut.seat("Host", src)
        wUncut.compositor.beginPlay()
        wUncut.compositor.advance(0)
        wUncut.compositor.scrubTo(2500)
        wUncut.compositor.flush()

        const wCut = makeWorld()
        const hCut = wCut.seat("Host", src)
        wCut.compositor.beginPlay()
        wCut.compositor.advance(0)
        wCut.compositor.scrubTo(700)
        wCut.compositor.flush()
        assert.ok(hCut.inFlight && hCut.inFlight.kind === "screw")

        wCut.scheduler.cutEpochAt(hCut, 700, { continue: true })
        assert.equal(hCut.inFlight, null, "cutEpochAt settles wave to committed knot")
        near(Math.hypot(hCut.transform.deref().position[0], hCut.transform.deref().position[1] - R), R, 1e-6, "knot lies on circle")

        wCut.compositor.scrubTo(2500)
        wCut.compositor.flush()
        assert.equal(wCut.scheduler.done, true)
        nearVec(hCut.transform.deref().position, hUncut.transform.deref().position, 1e-5, "cut + remainder reaches exact uncut endpoint")
        sameSO3(hCut.transform.deref().rotation, hUncut.transform.deref().rotation, 1e-6, "cut + remainder reaches exact uncut heading")
        wUncut.compositor.dispose()
        wCut.compositor.dispose()
    })

    test("coupled rigid spine driven by paced circular arc keeps every link exact mid-flight", () => {
        const src = [
            "def spine links spacing do",
            "  loop links+1 do",
            '    let "J[count]"',
            '    let "J[count]".z = 0',
            "    jmp 0-spacing",
            "  end",
            "  loop links do",
            '    let distance("J[count]", "J[count+1]") = spacing',
            "  end",
            "end",
            "spine 4 40",
            'as "J0" do',
            "  speed 120",
            "  arc 125.66370614359172 180",
            "end",
        ].join("\n")
        const w = makeWorld()
        const host = w.seat("Host", src)
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(500)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])
        const j0 = host.children.get("J0")
        const j2 = host.children.get("J2")
        assert.ok(j0.inFlight && j0.inFlight.kind === "screw", "driver glides as ScrewFlow")
        assert.ok(j2.inFlight && j2.inFlight.group === j0.inFlight.group, "followers ride coupled cohort")
        for (let i = 0; i < 4; i++) {
            const a = frameWorldTransform(host.children.get(`J${i}`), 500).position
            const b = frameWorldTransform(host.children.get(`J${i + 1}`), 500).position
            near(dist3(a, b), 40, 1e-6, `mid-arc link J${i}-J${i + 1}`)
        }

        w.compositor.scrubTo(2000)
        w.compositor.flush()
        assert.equal(w.scheduler.done, true)
        nearVec(frameWorldTransform(j0).position, [0, 80, 0], 1e-5, "J0 completes exact semicircle of radius 40")
        for (let i = 0; i < 4; i++) {
            const a = frameWorldTransform(host.children.get(`J${i}`)).position
            const b = frameWorldTransform(host.children.get(`J${i + 1}`)).position
            near(dist3(a, b), 40, 1e-6, `settled link J${i}-J${i + 1}`)
        }
        w.compositor.dispose()
    })

    test("instant arc (infinite speed/turnSpeed) draws a curved polyline and records curved cues", () => {
        const R = 40
        const arcLen = Math.PI * R
        const src = `arc ${arcLen} 180\n`
        const source = { docId: "cut2-instant-arc", sourceRev: 1 }
        const w = makeWorld()
        const host = w.seat("Host", src, { source })
        const deposits = []
        const origPut = host.channel.put.bind(host.channel)
        host.channel.put = (v) => { deposits.push(v); return origPut(v) }
        w.compositor.beginPlay()
        w.compositor.advance(0)
        assert.equal(w.scheduler.done, true)
        assert.deepEqual(w.scheduler.errors, [])
        nearVec(host.transform.deref().position, [0, 2 * R, 0], 1e-5)

        const paths = deposits.filter((d) => d?.type === "path")
        assert.ok(paths.length >= 1, "instant arc deposits a path event")
        const pts = paths[0].points ?? []
        assert.ok(pts.length >= 12, `instant arc emits curved polyline (got ${pts.length} pts)`)
        const mid = pts[Math.floor(pts.length / 2)]
        near(Math.hypot(mid[0], mid[1] - R), R, 1e-4, "midpoint lies on exact circle")

        const idx = indexWalkCursor(parseProgram(src))
        const obs = createSeatCueObserver(w.scheduler, "Host", source, resolveSelection(idx, 1))
        const read = obs.read()
        assert.ok(read.segments.length >= 10, `instant arc records curved play-cue segments (got ${read.segments.length})`)
        w.compositor.dispose()
    })

    test("fill contour survives paced pure turns and paced arc without breaking into disconnected pieces", () => {
        const R = 40
        const arcLen = Math.PI * R
        const src = [
            "speed 200",
            "turnSpeed 360",
            "beColour gold",
            "fw 80",
            "lt 90",
            `arc ${arcLen} 180`,
            "lt 90",
            "fw 80",
            "fill",
        ].join("\n")
        const w = makeWorld()
        const host = w.seat("Host", src)
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(4000)
        w.compositor.flush()
        assert.equal(w.scheduler.done, true)
        assert.deepEqual(w.scheduler.errors, [])

        assert.equal(w.polygons.length, 1, "single contiguous filled polygon across paced turns and paced arc")
        const verts = w.polygons[0] ?? []
        assert.ok(verts.length >= 12, `fill contour contains curved arc samples (got ${verts.length} vertices)`)
        w.compositor.dispose()
    })
})


