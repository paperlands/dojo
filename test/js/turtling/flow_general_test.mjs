import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import {
    createLinearFlow,
    createScrewFlow,
    createCurveFlow,
    createCoupledFlow,
    flowPositionAt,
    flowRotationAt,
    flowPoseAt,
    flowVelocityAt,
    flowAngularVelocityAt,
    flowStateAt,
    flowPolyline,
    splitFlow,
    splitCoupledFlow,
} from "../../../assets/js/turtling/flow.js"
import {
    createScheduler,
    metaRoot,
    localPoseAt,
    worldTransform,
    frameWorldTransform,
    committedPose,
    resolveBinding,
} from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { SE3, SO3 } from "../../../assets/js/turtling/se3.js"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { preparePointRead } from "../../../assets/js/turtling/laws/point_state.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const near = (a, b, eps = 1e-9, msg = "") => {
    assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} !== ${b} (eps=${eps})`)
}

const nearVec = (a, b, eps = 1e-9, msg = "") => {
    assert.equal(a.length, b.length)
    for (let i = 0; i < a.length; i++) near(a[i], b[i], eps, `${msg}[${i}]`)
}

const nearQuat = (a, b, eps = 1e-9, msg = "") => {
    const dot = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z
    near(Math.abs(dot), 1, eps, `${msg} |dot|=${Math.abs(dot)}`)
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

const makeDeps = (draws = null) => {
    const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
    if (draws) deps.mathEvaluator.constants.random = () => ++draws.n / 1000
    return deps
}

function makeWorld(opts = {}) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: () => makeDeps(opts.draws || null),
        clock: () => 0,
        execOpts: { color: "silver", traceGeometry: opts.trace === true, ...(opts.execOpts || {}) },
        onShout: () => {},
    })
    const materials = createMaterialCache()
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
        addPolygon() { return null },
        clear() {},
        dispose() {},
        removeMesh() { return false },
    })
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => { const g = new Group(); g.sync = () => {}; return g },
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
    return { scheduler, compositor, stage, materials, seat }
}

describe("Seam A — Event-provenance revision clock", () => {
    test("endogenous hunting produces identical runs and poses across 16ms, 100ms, and irregular cadences", () => {
        const src = [
            "def chase prey predator do",
            "  as predator do",
            "    wait 0.2",
            "    goto prey.x prey.y",
            "  end",
            "end",
            "let Fox",
            "as Hare do",
            "  loop 4 do",
            "    wait 0.25",
            "    jmp 10",
            "  end",
            "end",
            "let h = chase Hare Fox",
        ].join("\n")

        const runSchedule = (steps) => {
            const w = makeWorld()
            const host = w.seat("Host", src, { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            let t = 0
            for (const dt of steps) {
                t += dt
                w.compositor.scrubTo(t)
                w.compositor.flush()
            }
            const fox = host.children.get("Fox")
            const hare = host.children.get("Hare")
            const h = host.children.get("h")
            return {
                fox: [...fox.transform.deref().position],
                hare: [...hare.transform.deref().position],
                run: h.runIncarnation,
                logicalBirth: h.logicalBirth,
            }
        }

        const fast = runSchedule(Array(100).fill(16))
        const slow = runSchedule(Array(16).fill(100))
        const janky = runSchedule([13, 187, 41, 259, 500, 17, 583])

        assert.equal(fast.hare[0], 40, "Hare actually completed all 4 hops")
        assert.equal(fast.fox[0], 40, "Fox actually chased Hare to x=40")
        assert.deepEqual(fast, slow)
        assert.deepEqual(fast, janky)
    })

    test("2x2 provenance: exogenous hand stamps at H while endogenous step stamps at F", () => {
        const makePair = (useReceiver) => {
            const src = useReceiver
                ? [
                    "def track a do",
                    "  as a do",
                    "    wait 0.5",
                    "  end",
                    "end",
                    "let A",
                    "let t = track A",
                ].join("\n")
                : [
                    "def watch a b do",
                    "  let d = b.x",
                    "  as a do",
                    "    wait 0.5",
                    "  end",
                    "end",
                    "let A",
                    "let B",
                    "let t = watch A B",
                ].join("\n")
            const w = makeWorld()
            const host = w.seat("Host", src, { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            w.compositor.scrubTo(1000)
            w.compositor.flush()
            return { w, host }
        }

        for (const useReceiver of [true, false]) {
            const { w, host } = makePair(useReceiver)
            const targetName = useReceiver ? "A" : "B"
            w.compositor.scrubTo(3000)
            w.compositor.flush()
            const rev = w.scheduler.motionRevision
            const res = w.scheduler.proposePlace(["Host", targetName], [42, 0, 0], rev, "Host")
            assert.equal(res.kind, "accept")
            w.compositor.flush()
            const child = host.children.get("t")
            assert.equal(child.logicalBirth, 3000, `exogenous hand (receiver=${useReceiver}) anchors at H=3000`)
        }

        const endoSrc = [
            "def watch a b do",
            "  let d = b.x",
            "  as a do",
            "    wait 0.5",
            "  end",
            "end",
            "let A",
            "as B do",
            "  wait 1.2",
            "  jmp 25",
            "end",
            "let t = watch A B",
        ].join("\n")
        const w = makeWorld()
        const host = w.seat("Host", endoSrc, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(4000)
        w.compositor.flush()
        const child = host.children.get("t")
        assert.equal(child.logicalBirth, 1200, "endogenous step anchors at frontier F=1200, not reveal H=4000")
    })
})

describe("Seam B — Committed-by-default reads vs explicit playhead observation", () => {
    test("no-t reads return committed knots while explicit t interpolates open flow without polluting the committed basis", () => {
        const w = makeWorld({ trace: true })
        const walker = w.seat("Walker", "speed 100\nfw 100", { deferStart: true })
        const child = w.seat("Rider", "", { deferStart: true })
        child.parent = walker
        walker.children.set("Rider", child)
        child.origin = null

        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(500)
        w.compositor.flush()

        nearVec(localPoseAt(walker).position, [0, 0, 0], 1e-9, "committed localPoseAt(walker)")
        nearVec(localPoseAt(walker, 500).position, [50, 0, 0], 1e-9, "playhead localPoseAt(walker, 500)")

        nearVec(frameWorldTransform(walker).position, [0, 0, 0], 1e-9, "committed frameWorldTransform")
        nearVec(frameWorldTransform(walker, 500).position, [50, 0, 0], 1e-9, "playhead frameWorldTransform")

        const committedChildWorld = worldTransform(child)
        nearVec(committedChildWorld.position, [0, 0, 0], 1e-9, "committed worldTransform(child)")
        nearVec(worldTransform(child, 500).position, [50, 0, 0], 1e-9, "playhead worldTransform(child, 500)")
        assert.strictEqual(worldTransform(child), committedChildWorld, "playhead read never pollutes the committed basis")

        assert.equal(resolveBinding(w.scheduler.root, "Walker.x"), 0, "committed resolveBinding reads knot")
        assert.equal(resolveBinding(w.scheduler.root, "Walker.x", undefined, 500), 50, "explicit-t resolveBinding reads playhead")

        nearVec(w.scheduler.kinematicsOf(walker).position, [0, 0, 0], 1e-9, "no-t kinematics read the committed t0 knot")
        nearVec(w.scheduler.kinematicsOf(walker).velocity, [100, 0, 0], 1e-9, "the t0 knot's right-derivative is the flow's")
        nearVec(w.scheduler.kinematicsOf(walker, 500).velocity, [100, 0, 0], 1e-9, "playhead kinematics expose live velocity")

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        const stationary1 = worldTransform(child, 1000)
        const stationary2 = worldTransform(child, 1000)
        assert.strictEqual(stationary1, stationary2, "stationary samples share their committed basis")
        nearVec(localPoseAt(walker).position, [100, 0, 0], 1e-9, "post-knot committed pose")
        assert.strictEqual(w.scheduler.kinematicsOf(walker), null, "a settled frame does not carry velocity")
    })

    function heldPair() {
        const w = makeWorld()
        const { scheduler: s, compositor } = w
        const host = w.seat('host', 'let A\nlet B\nlet bx = B.x\nwait 4', { deferStart: true })
        compositor.advance(0)
        const A = host.children.get('A'), B = host.children.get('B')
        const phase = { Lb: [0.6, 8, 0.4] }
        const rotation = Versor.raw(-1, 0, 0, 0)
        const velocity = [10, 0, 0], omega = [0, 1, 0]
        const a = s.launchFlow(createCurveFlow({ t0: 0, t1: 2000, target: A, draw: false,
            sample: (t) => ({ position: [t / 100, 0, 0], rotation, velocity, angularVelocity: omega, phase }) }))
        const b = s.launchFlow(createLinearFlow({ t0: 0, t1: 2000, q0: [0, 0, 0], q1: [40, 0, 0], target: B, draw: false }))
        compositor.advance(400)
        assert.equal(compositor.setHeld(true), true)
        return { s, compositor, A, B, a, b, phase, rotation, velocity, omega }
    }

    test('kinematics detaches a closed rotor reading, preserving the sampled spinor sign', () => {
        const { s, A, a, phase, rotation, velocity, omega } = heldPair()
        const pose = A.transform.deref()
        const revision = s.motionRevision
        const borrowed = flowStateAt(a, 400)
        assert.equal(borrowed.phase, phase)
        const value = s.kinematicsOf(A, 400)
        assert.deepEqual(value, borrowed)
        for (const part of [value, value.position, value.rotation, value.velocity, value.angularVelocity, value.phase, value.phase.Lb]) {
            assert.ok(Object.isFrozen(part))
        }
        assert.notEqual(value.rotation, rotation)
        assert.equal(value.rotation.w, -1)
        phase.Lb[0] = 7
        velocity[0] = 21
        omega[1] = 2
        assert.deepEqual(value.phase.Lb, [0.6, 8, 0.4])
        assert.deepEqual(value.velocity, [10, 0, 0])
        assert.deepEqual(value.angularVelocity, [0, 1, 0])
        assert.equal(A.transform.deref(), pose)
        assert.equal(A.inFlight, a)
        assert.equal(s.motionRevision, revision)
        assert.equal(s.time.current, 400)
        phase.extra = A
        assert.equal(s.kinematicsOf(A, 400), null, 'an open payload is not a rotor reading')
    })

    for (const method of ['cutEpochAt', 'splitFlow']) {
        test(`${method} lands A without moving the observation basis for independent B`, () => {
            const { s, compositor, A, B, b } = heldPair()
            const readB = () => [s.readPlace(['host', 'B'], 'x'), s.readScalar('bx')]
            const before = readB()
            assert.deepEqual(before, [{ kind: 'value', value: 8 }, { kind: 'value', value: 8 }])
            const result = s[method](A, 2500)
            const split = method === 'cutEpochAt' ? result[0].split : result
            assert.equal(split.state.t, 2000, 'report the landed time separately from request and observer')
            assert.deepEqual(A.transform.deref().position, [20, 0, 0])
            assert.equal(B.inFlight, b)
            assert.equal(s.time.current, 400)
            assert.equal(s.lastTickTime, 400)
            assert.equal(compositor.held, true)
            assert.deepEqual(readB(), before)
        })
    }
})

describe("Generalized Flow Algebra — ScrewFlow, CurveFlow, CoupledFlow", () => {
    test("a gentle pitch with roll carries a sideways drift that pitch alone cannot make", () => {
        for (const roll of [-1e-9, 0, 1e-9]) {
            const flow = createScrewFlow({
                q0: [0, 0, 0], r0: Versor.raw(1, 0, 0, 0), t0: 0, t1: 1000,
                omegaRad: [roll, 1e-9, 0], vDisp: [1e10, 0, 0],
            })
            for (const u of [0.5, 1]) {
                const [, y, z] = flowPositionAt(flow, 1000 * u)
                near(z, -5 * u ** 2, 1e-12)
                near(y, roll * 10 * u ** 3 / 6, 1e-20)
            }
        }
    })
    test("ScrewFlow: exact body-twist SE(3) motion, analytic velocity, multi-rev winding, and exact algebraic splitFlow", () => {
        const q0 = [0, 0, 0]
        const omegaBody = [0, 0, 4 * Math.PI]
        const vBody = [60, 0, 0]
        const r0 = Versor.raw(1, 0, 0, 0)
        const flow = createScrewFlow({ q0, omegaBody, vBody, r0, t0: 0, t1: 1000 })

        nearVec(flowPositionAt(flow, 0), q0, 1e-12, "q(0)")
        nearVec(flowPositionAt(flow, 1000), flow.q1, 1e-12, "q(1000) is the derived knot")
        nearVec(flowVelocityAt(flow, 0), vBody, 1e-12, "world velocity at t0 is r0 * vBody")
        nearVec(flowAngularVelocityAt(flow, 500), omegaBody, 1e-12, "body angular velocity is constant")

        const eps = 1e-4
        for (const t of [150, 370, 500, 820]) {
            const pLo = flowPositionAt(flow, t - eps)
            const pHi = flowPositionAt(flow, t + eps)
            const fd = [0, 1, 2].map((i) => (pHi[i] - pLo[i]) * (1000 / (2 * eps)))
            nearVec(flowVelocityAt(flow, t), fd, 1e-5, `analytic world velocity v(${t}) matches finite diff`)
        }

        nearQuat(flowRotationAt(flow, 250), Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 180), 1e-12, "multi-rev 180deg at 250ms")
        nearQuat(flowRotationAt(flow, 500), Versor.raw(-1, 0, 0, 0), 1e-12, "multi-rev full turn keeps the carrier sign")
        nearQuat(flowRotationAt(flow, 1000), Versor.raw(1, 0, 0, 0), 1e-12, "multi-rev two turns at 1000ms")

        const yawed = Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90)
        const bodySpin = createScrewFlow({ q0, omegaBody: [Math.PI / 2, 0, 0], vBody: [0, 0, 0], r0: yawed, t0: 0, t1: 1000 })
        nearVec(flowRotationAt(bodySpin, 1000).rotateVec(0, 0, 1), [1, 0, 0], 1e-12, "body omega turns the body's own z axis into +x")

        const s = splitFlow(flow, 370)
        for (const t of [0, 120, 250, 370]) {
            nearVec(flowPositionAt(s.closed, t), flowPositionAt(flow, t), 1e-11, `closed pos(${t})`)
            nearVec(flowVelocityAt(s.closed, t), flowVelocityAt(flow, t), 1e-11, `closed vel(${t})`)
            nearQuat(flowRotationAt(s.closed, t), flowRotationAt(flow, t), 1e-11, `closed rot(${t})`)
        }
        for (const t of [370, 500, 777, 1000]) {
            nearVec(flowPositionAt(s.remainder, t), flowPositionAt(flow, t), 1e-11, `rem pos(${t})`)
            nearVec(flowVelocityAt(s.remainder, t), flowVelocityAt(flow, t), 1e-11, `rem vel(${t})`)
            nearQuat(flowRotationAt(s.remainder, t), flowRotationAt(flow, t), 1e-11, `rem rot(${t})`)
        }
    })

    test("ScrewFlow in scheduler + compositor renders a curved live tip, commits a curved trail, and carries a world velocity", () => {
        const w = makeWorld({ trace: true })
        const host = w.seat("Host", "let Body", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const body = host.children.get("Body")

        const leg1 = createScrewFlow({
            q0: [0, 0, 0],
            r0: Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 0),
            omegaBody: [0, 0, Math.PI / 2],
            vBody: [100, 0, 0],
            t0: 0,
            t1: 1000,
            target: body,
            owner: body,
            draw: true,
            segments: 16,
        })
        w.scheduler.launchFlow(leg1)

        w.compositor.scrubTo(500)
        w.compositor.flush()

        const midLayer = w.compositor.probeLayerFor(body.id)
        assert.ok(midLayer?.tip?.points?.length > 2, "curved live tip has multi-point polyline")
        nearVec(midLayer.tip.to, flowPositionAt(leg1, 500), 1e-9, "live tip reaches the curved midpoint")
        const chordMid = [0, 1, 2].map((i) => (flowPositionAt(leg1, 0)[i] + flowPositionAt(leg1, 1000)[i]) / 2)
        assert.ok(dist3(midLayer.tip.to, chordMid) > 1, "curved arc bows off the straight chord")
        assert.equal(midLayer.trails.length, 0, "no committed trail ahead of knot")

        w.compositor.scrubTo(1000)
        w.compositor.flush()

        assert.equal(body.inFlight, null, "ScrewFlow closes cleanly at t1=1000")
        nearVec(body.transform.deref().position, flowPositionAt(leg1, 1000), 1e-9, "committed end position")
        nearQuat(body.transform.deref().rotation, flowRotationAt(leg1, 1000), 1e-9, "committed end rotation")
        const doneLayer = w.compositor.probeLayerFor(body.id)
        assert.equal(doneLayer.tip, null, "live tip hides on close")
        assert.equal(doneLayer.trails.length, 1)
        assert.ok(doneLayer.trails[0].segs > 1, "curved trail committed with multiple segments")

        const carried = flowStateAt(leg1, leg1.t1)
        const leg2 = createScrewFlow({
            q0: carried.position,
            r0: carried.rotation,
            omegaBody: leg1.omegaBody,
            vBody: leg1.vBody,
            t0: 1000,
            t1: 2000,
            target: body,
            owner: body,
        })
        nearVec(flowVelocityAt(leg2, 1000), flowVelocityAt(leg1, 1000), 1e-12, "world velocity is continuous across the knot")
        nearQuat(flowRotationAt(leg2, 1000), flowRotationAt(leg1, 1000), 1e-12, "pose is continuous across the knot")
    })

    test("CurveFlow: Hamiltonian oscillator conserves energy H(q,p) = E0 across playhead reads and mid-flight splits", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let Bob", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const bob = host.children.get("Bob")

        const m = 2
        const k = 8
        const omega = Math.sqrt(k / m)
        const A = 50
        const E0 = 0.5 * k * A * A

        const sampleOscillator = (tMs) => {
            const t = tMs / 1000
            const q = A * Math.cos(omega * t)
            const v = -A * omega * Math.sin(omega * t)
            const p = m * v
            const H = (p * p) / (2 * m) + 0.5 * k * q * q
            return {
                position: [q, 0, 0],
                velocity: [v, 0, 0],
                phase: { q, p, H },
            }
        }

        const orbit = createCurveFlow({
            t0: 0,
            t1: 2000,
            sample: sampleOscillator,
            target: bob,
            owner: bob,
            segments: 32,
        })
        w.scheduler.launchFlow(orbit)

        for (const t of [250, 600]) {
            w.compositor.scrubTo(t)
            w.compositor.flush()
            const st = w.scheduler.kinematicsOf(bob, t)
            near(st.phase.H, E0, 1e-10, `Hamiltonian conserved at t=${t}`)
        }

        const split = w.scheduler.splitFlow(bob, 750)
        assert.equal(bob.inFlight, null)
        const knotState = split.state
        near(knotState.phase.H, E0, 1e-10, "Hamiltonian conserved at split knot t=750")
        assert.strictEqual(bob.transform.deref().position, split.knot, "strict knot identity on CurveFlow split")

        w.scheduler.launchFlow(split.remainder)
        w.compositor.scrubTo(2000)
        w.compositor.flush()
        const finalState = flowStateAt(split.remainder, 2000)
        near(finalState.phase.H, E0, 1e-10, "Hamiltonian conserved through remainder to t=2000")
        nearVec(finalState.position, sampleOscillator(2000).position, 1e-10, "exact endpoint after split+remainder")
    })

    test("CurveFlow: closed circular orbit renders visible live tip even when q0 === q1", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let Planet", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const planet = host.children.get("Planet")

        const R = 40
        const circle = createCurveFlow({
            t0: 0,
            t1: 1000,
            sample: (tMs) => {
                const theta = (2 * Math.PI * tMs) / 1000
                return {
                    position: [R * Math.cos(theta), R * Math.sin(theta), 0],
                    velocity: [-R * 2 * Math.PI * Math.sin(theta), R * 2 * Math.PI * Math.cos(theta), 0],
                }
            },
            target: planet,
            owner: planet,
            draw: true,
            segments: 24,
        })
        w.scheduler.launchFlow(circle)

        w.compositor.scrubTo(500)
        w.compositor.flush()
        const tip = w.compositor.probeLayerFor(planet.id)?.tip
        assert.ok(tip && tip.points.length > 2, "closed orbit draws curved live tip")
        nearVec(tip.to, [-R, 0, 0], 1e-9, "half-orbit live tip reaches (-R, 0, 0)")

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        nearVec(planet.transform.deref().position, [R, 0, 0], 1e-9, "orbit closes back at (R, 0, 0)")
    })

    test("CoupledFlow: crank-slider linkage preserves ||B-A|| = L across playhead, atomic close (1 revision), atomic split, and cadences", () => {
        const R = 30
        const L = 100
        const omega = Math.PI

        const crankPos = (tMs) => {
            const th = omega * (tMs / 1000)
            return [R * Math.cos(th), R * Math.sin(th), 0]
        }
        const sliderPos = (tMs) => {
            const [ax, ay] = crankPos(tMs)
            return [ax + Math.sqrt(L * L - ay * ay), 0, 0]
        }

        const buildLinkage = (A, B, t0 = 0, t1 = 1000) => createCoupledFlow({
            t0,
            t1,
            members: [
                createCurveFlow({ t0, t1, sample: (t) => ({ position: crankPos(t) }), target: A, owner: A }),
                createCurveFlow({ t0, t1, sample: (t) => ({ position: sliderPos(t) }), target: B, owner: B }),
            ],
        })

        const runCadence = (stepMs) => {
            const w = makeWorld()
            const host = w.seat("Host", "let A\nlet B", { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)
            const A = host.children.get("A")
            const B = host.children.get("B")

            w.scheduler.launchFlow(buildLinkage(A, B))
            const revBefore = w.scheduler.motionRevision

            for (let t = stepMs; t < 1000; t += stepMs) {
                w.compositor.scrubTo(t)
                w.compositor.flush()
                const pA = w.scheduler.poseAt(A, t).position
                const pB = w.scheduler.poseAt(B, t).position
                near(dist3(pA, pB), L, 1e-9, `playhead linkage length at t=${t}`)
                assert.equal(w.scheduler.motionRevision, revBefore, "no revision bump mid-flight")
            }

            w.compositor.scrubTo(1000)
            w.compositor.flush()
            assert.equal(w.scheduler.motionRevision, revBefore + 1, "atomic coupled close bumps motionRevision exactly ONCE")
            assert.equal(A.inFlight, null)
            assert.equal(B.inFlight, null)
            const endA = A.transform.deref().position
            const endB = B.transform.deref().position
            near(dist3(endA, endB), L, 1e-9, "committed linkage length at t=1000")
            return { endA: [...endA], endB: [...endB], revDelta: w.scheduler.motionRevision - revBefore }
        }

        const c16 = runCadence(16)
        const c100 = runCadence(100)
        const c1000 = runCadence(1000)
        assert.deepEqual(c16, c100)
        assert.deepEqual(c16, c1000)

        // Atomic mid-flight split on A cuts BOTH A and B together, preserving ||B - A|| = L.
        const wSplit = makeWorld()
        const hostSplit = wSplit.seat("Host", "let A\nlet B", { deferStart: true })
        wSplit.compositor.beginPlay()
        wSplit.compositor.advance(0)
        const A = hostSplit.children.get("A")
        const B = hostSplit.children.get("B")
        wSplit.scheduler.launchFlow(buildLinkage(A, B))
        const rev0 = wSplit.scheduler.motionRevision

        const split = wSplit.scheduler.splitFlow(A, 400)
        assert.equal(wSplit.scheduler.motionRevision, rev0 + 1, "atomic coupled split bumps motionRevision ONCE")
        assert.equal(A.inFlight, null, "A cleared on coupled split")
        assert.equal(B.inFlight, null, "B cleared atomically when A is split")
        near(dist3(A.transform.deref().position, B.transform.deref().position), L, 1e-9, "linkage length exact at split knot")

        wSplit.scheduler.launchFlow(split.remainder)
        wSplit.compositor.scrubTo(1000)
        wSplit.compositor.flush()
        nearVec(A.transform.deref().position, c1000.endA, 1e-9, "A reaches exact same end after coupled split+remainder")
        nearVec(B.transform.deref().position, c1000.endB, 1e-9, "B reaches exact same end after coupled split+remainder")
    })

    test("CoupledFlow: meshed gears preserve ratio wB = -2*wA and cancel atomically on participant removal", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let GearA\nlet GearB", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const gearA = host.children.get("GearA")
        const gearB = host.children.get("GearB")

        const wA = [0, 0, 2 * Math.PI]
        const wB = [0, 0, -4 * Math.PI]
        const r0 = Versor.raw(1, 0, 0, 0)

        const mesh = createCoupledFlow({
            t0: 0,
            t1: 1000,
            members: [
                createScrewFlow({ q0: [0, 0, 0], r0, omegaBody: wA, vBody: [0, 0, 0], t0: 0, t1: 1000, target: gearA, owner: gearA, draw: false }),
                createScrewFlow({ q0: [50, 0, 0], r0, omegaBody: wB, vBody: [0, 0, 0], t0: 0, t1: 1000, target: gearB, owner: gearB, draw: false }),
            ],
        })
        w.scheduler.launchFlow(mesh)

        w.compositor.scrubTo(250)
        w.compositor.flush()
        const kA = w.scheduler.kinematicsOf(gearA, 250)
        const kB = w.scheduler.kinematicsOf(gearB, 250)
        near(kB.angularVelocity[2] / kA.angularVelocity[2], -2, 1e-12, "gear ratio -2:1 mid-flight")
        nearQuat(kA.rotation, Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90), 1e-12, "GearA at +90deg")
        nearQuat(kB.rotation, Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, -180), 1e-12, "GearB at -180deg")

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        near(flowStateAt(mesh.members[1], 1000).angularVelocity[2] / flowStateAt(mesh.members[0], 1000).angularVelocity[2], -2, 1e-12, "gear ratio -2:1 at the closed knot")

        // Cancellation of one participant cancels the whole coupled group.
        const mesh2 = createCoupledFlow({
            t0: 1000,
            t1: 2000,
            members: [
                createScrewFlow({ q0: [0, 0, 0], r0, omegaBody: wA, vBody: [0, 0, 0], t0: 1000, t1: 2000, target: gearA, owner: gearA, draw: false }),
                createScrewFlow({ q0: [50, 0, 0], r0, omegaBody: wB, vBody: [0, 0, 0], t0: 1000, t1: 2000, target: gearB, owner: gearB, draw: false }),
            ],
        })
        w.scheduler.launchFlow(mesh2)
        assert.ok(gearA.inFlight && gearB.inFlight)
        w.scheduler.removeChild("Host")
        assert.equal(gearA.inFlight, null, "GearA cleared on removal")
        assert.equal(gearB.inFlight, null, "GearB cleared atomically with GearA")
    })
})

describe("Coupled-law speed & paced .plang exemplars", () => {
    const loadRung = (file) => readFileSync(new URL(`../../../scripts/play/rungs/${file}`, import.meta.url), "utf8")
    const noErrors = (scheduler) => {
        const errs = []
        for (const ctx of scheduler.registry.values()) {
            if (ctx.error) errs.push([ctx.name, ctx.error.message || ctx.error])
        }
        assert.deepEqual(errs, [], `expected zero frame errors, got ${JSON.stringify(errs)}`)
    }

    test("paced-spine.plang: 7-joint rigid chain glides as CoupledFlow keeping exact 40-unit links", () => {
        const w = makeWorld()
        const host = w.seat("Host", loadRung("paced-spine.plang"), { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(500)
        w.compositor.flush()
        noErrors(w.scheduler)

        const j0 = host.children.get("J0")
        assert.equal(j0.inFlight?.group?.members?.length, 7, "all 7 spine joints glide in one CoupledFlow")
        assert.equal(j0.inFlight?.kind, "linear", "leader J0 glides linearly")
        assert.equal(host.children.get("J1").inFlight?.kind, "curve", "followers ride exact CurveFlow on the manifold")

        const mid = Array.from({ length: 7 }, (_, i) => frameWorldTransform(host.children.get(`J${i}`), 500).position)
        nearVec(mid[0], [60, 0, 0], 1e-6, "J0 halfway along first 120-unit leg at t=500")
        for (let i = 0; i < 6; i++) {
            near(dist3(mid[i], mid[i + 1]), 40, 1e-5, `mid-flight link ${i}..${i + 1} stays exact`)
            near(mid[i][2], 0, 1e-6, `mid-flight J${i}.z stays on plane`)
        }
        near(mid[6][2], 0, 1e-6, "mid-flight J6.z stays on plane")

        for (let t = 1000; t <= 7000; t += 500) {
            w.compositor.scrubTo(t)
            w.compositor.flush()
        }
        noErrors(w.scheduler)
        assert.equal(j0.inFlight, null, "spine settled after 6-leg hexagon")
        const end = Array.from({ length: 7 }, (_, i) => committedPose(host.children.get(`J${i}`)))
        nearVec(end[0], [0, 0, 0], 1e-5, "J0 closes the hexagon at origin")
        for (let i = 0; i < 6; i++) {
            near(dist3(end[i], end[i + 1]), 40, 1e-5, `settled link ${i}..${i + 1} stays exact`)
        }
    })

    test("paced-trammel.plang: Archimedes trammel glides exact distance-160 curve and live ellipse readouts", () => {
        const w = makeWorld()
        const host = w.seat("Host", loadRung("paced-trammel.plang"), { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        const A = host.children.get("A")
        const B = host.children.get("B")
        for (const t of [0, 750, 1500, 2250, 3000, 3750, 4500, 5250, 6000]) {
            if (t > 0) {
                w.compositor.scrubTo(t)
                w.compositor.flush()
            }
            noErrors(w.scheduler)
            if (t < 6000) {
                assert.equal(A.inFlight?.group?.members?.length, 2, `A+B coupled in flight at t=${t}`)
            }
            const pA = frameWorldTransform(A, t).position
            const pB = frameWorldTransform(B, t).position
            near(pA[0], 0, 1e-6, `A.x=0 at t=${t}`)
            near(pB[1], 0, 1e-6, `B.y=0 at t=${t}`)
            near(dist3(pA, pB), 160, 1e-5, `distance(A, B)=160 at t=${t}`)

            const px = w.scheduler.readScalar("px", "Host")
            const py = w.scheduler.readScalar("py", "Host")
            assert.equal(px.kind, "value")
            assert.equal(py.kind, "value")
            near(px.value, pA[0] + 0.375 * (pB[0] - pA[0]), 1e-5, `live px at t=${t}`)
            near(py.value, pA[1] + 0.375 * (pB[1] - pA[1]), 1e-5, `live py at t=${t}`)
        }
        assert.equal(A.inFlight, null, "trammel settled at t=6000")
    })

    test("point read honours the playhead for display and stays committed by default", () => {
        const w = makeWorld()
        const host = w.seat("Host", loadRung("paced-trammel.plang"), { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        const A = host.children.get("A")
        const B = host.children.get("B")

        w.compositor.scrubTo(750)
        w.compositor.flush()

        const committed = preparePointRead(w.scheduler)
        const live = preparePointRead(w.scheduler, 750)

        nearVec(committed(A).at, [0, 0, 0], 1e-9, "default read stays committed for A")
        nearVec(committed(B).at, [160, 0, 0], 1e-9, "default read stays committed for B")
        nearVec(live(A).at, [0, 60, 0], 1e-6, "playhead read follows A's flight")
        nearVec(live(B).at, [Math.sqrt(22000), 0, 0], 1e-6, "playhead read follows the distance constraint")
        near(dist3(live(A).at, live(B).at), 160, 1e-6, "the live rod keeps its exact length")
    })

    test("paced-touch.plang: paced walk cuts cleanly on guide.path while Witness observes mid-flight without knotting", () => {
        const w = makeWorld({ trace: true })
        const host = w.seat("Host", loadRung("paced-touch.plang"), { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        const walker = host.children.get("Walker")
        const witness = host.children.get("Witness")

        w.compositor.scrubTo(400)
        w.compositor.flush()
        noErrors(w.scheduler)
        nearVec(frameWorldTransform(walker, 400).position, [40, 0, 0], 1e-6, "Walker mid-flight at x=40")
        nearVec(committedPose(walker), [0, 0, 0], 1e-6, "Walker stays unknotted mid-flight")
        nearVec(committedPose(witness), [40, 0, 0], 1e-6, "Witness reads Walker playhead at t=400")

        w.compositor.scrubTo(1200)
        w.compositor.flush()
        noErrors(w.scheduler)
        assert.equal(walker.inFlight, null, "Walker cut and stopped at guide.path")
        nearVec(committedPose(walker), [120, 0, 0], 1e-6, "Walker landed at x=120")

        const trace = w.scheduler.readAcceptedTrace(walker._tracePath)
        assert.equal(trace.pointCount, 2, "Walker trace is one unknotted segment from 0 to 120")
        nearVec(trace.tail.points[0].pt, [0, 0, 0], 1e-6, "trace start")
        nearVec(trace.tail.points[1].pt, [120, 0, 0], 1e-6, "trace end")
    })

    test("paced-pursuit.plang: hunting, knot-only random Shadow, and live lead are cadence-invariant", () => {
        const src = loadRung("paced-pursuit.plang")
        const runCadence = (step) => {
            const draws = { n: 0 }
            const w = makeWorld({ draws })
            const host = w.seat("Host", src, { deferStart: true })
            w.compositor.beginPlay()
            w.compositor.advance(0)

            const shadow0 = [...committedPose(host.children.get("Shadow"))]
            let mid = null
            for (let t = step; t <= 8000; t += step) {
                w.compositor.scrubTo(t)
                w.compositor.flush()
                if (!mid && t >= 750 && t < 1500) {
                    const hareT = frameWorldTransform(host.children.get("Hare"), t).position
                    const lead = w.scheduler.readScalar("lead", "Host")
                    const shadowMid = [...committedPose(host.children.get("Shadow"))]
                    mid = { t, hareX: hareT[0], lead, shadowMid }
                }
            }
            w.compositor.scrubTo(8000)
            w.compositor.flush()
            noErrors(w.scheduler)

            assert.ok(mid, `captured mid-flight check for step=${step}`)
            assert.equal(mid.lead.kind, "value")
            near(mid.lead.value, mid.hareX, 1e-6, `live lead matches Hare.x(t) at step=${step}`)
            assert.deepEqual(mid.shadowMid, shadow0, `Shadow does not update mid-flight at step=${step}`)

            return {
                draws: draws.n,
                hare: committedPose(host.children.get("Hare")).map((v) => +v.toFixed(6)),
                fox: committedPose(host.children.get("Fox")).map((v) => +v.toFixed(6)),
                shadow: committedPose(host.children.get("Shadow")).map((v) => +v.toFixed(6)),
                chaseInc: host.children.get("chase").runIncarnation,
            }
        }

        const r16 = runCadence(16)
        const r100 = runCadence(100)
        const r1000 = runCadence(1000)
        assert.equal(r16.draws, 3, "Shadow draws randomness only at init and x-changing knots")
        assert.equal(r16.chaseInc, 5, "Fox hunts Hare around all four corners")
        assert.deepEqual(r16, r100)
        assert.deepEqual(r16, r1000)
    })

    test("jmp and jmpto compose with fw and speed as inkless straight flows (draw: false)", () => {
        const w = makeWorld({ trace: true })
        const src = [
            "speed 100",
            "fw 50",
            "jmp 50",
            "jmpto 150 0 0",
            "fw 50",
        ].join("\n")
        const host = w.seat("Host", src, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(250)
        w.compositor.flush()
        assert.equal(host.inFlight?.draw, true, "fw 50 glides with ink")
        nearVec(frameWorldTransform(host, 250).position, [25, 0, 0], 1e-6, "mid-fw 50")

        w.compositor.scrubTo(750)
        w.compositor.flush()
        assert.equal(host.inFlight?.draw, false, "jmp 50 glides smoothly without ink")
        nearVec(frameWorldTransform(host, 750).position, [75, 0, 0], 1e-6, "mid-jmp 50")

        w.compositor.scrubTo(1250)
        w.compositor.flush()
        assert.equal(host.inFlight?.draw, false, "jmpto glides smoothly without ink")
        nearVec(frameWorldTransform(host, 1250).position, [125, 0, 0], 1e-6, "mid-jmpto")

        w.compositor.scrubTo(2000)
        w.compositor.flush()
        noErrors(w.scheduler)
        assert.equal(host.inFlight, null, "settled at t=2000")
        nearVec(committedPose(host), [200, 0, 0], 1e-6, "final pose x=200")

        const trace = w.scheduler.readAcceptedTrace(host._tracePath)
        const pts = trace.tail.points
        const drawnCount = pts.filter((p) => p.cont === 1).length
        assert.equal(drawnCount, 2, "only the two fw steps deposit continuous ink spans")
    })

    test("coupled-law jmp under speed glides all joints smoothly with draw: false (actor-spine pattern)", () => {
        const w = makeWorld()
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
            "  jmp 120",
            "end",
        ].join("\n")
        const host = w.seat("Host", src, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(500)
        w.compositor.flush()
        noErrors(w.scheduler)
        const j0 = host.children.get("J0")
        assert.equal(j0.inFlight?.group?.members?.length, 5, "all 5 spine joints glide in one CoupledFlow")
        assert.equal(j0.inFlight?.draw, false, "leader J0 glides inklessly under jmp")

        const mid = Array.from({ length: 5 }, (_, i) => frameWorldTransform(host.children.get(`J${i}`), 500).position)
        nearVec(mid[0], [60, 0, 0], 1e-6, "J0 halfway along jmp 120")
        for (let i = 0; i < 4; i++) {
            near(dist3(mid[i], mid[i + 1]), 40, 1e-5, `mid-flight inkless spine link ${i}..${i + 1}`)
        }

        w.compositor.scrubTo(1000)
        w.compositor.flush()
        noErrors(w.scheduler)
        assert.equal(j0.inFlight, null, "inkless spine settled at t=1000")
        const end = Array.from({ length: 5 }, (_, i) => committedPose(host.children.get(`J${i}`)))
        nearVec(end[0], [120, 0, 0], 1e-5, "J0 arrived at x=120")
        for (let i = 0; i < 4; i++) {
            near(dist3(end[i], end[i + 1]), 40, 1e-5, `settled inkless spine link ${i}..${i + 1}`)
        }
    })
})

const canonicalSO3 = (q) => q.w > 0 || (q.w === 0 && (q.x > 0 || (q.x === 0 && (q.y > 0 || (q.y === 0 && q.z >= 0)))))

describe("Canonical SO(3) pose, pure SU(2) carrier", () => {
    test("Versor.canonical is zero-alloc when already canonical and mirrors the sign otherwise", () => {
        const q = Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90)
        assert.strictEqual(q.canonical(), q, "canonical pose returns itself")
        const negated = Versor.raw(-q.w, -q.x, -q.y, -q.z)
        assert.notStrictEqual(negated.canonical(), negated, "a negated carrier allocates its mirror")
        assert.ok(canonicalSO3(negated.canonical()), "the mirror is canonical")
        assert.ok(SO3.eq(q, negated), "q and -q are the same orientation")
    })

    test("fromAxisAngle is a faithful SU(2) generator: no winding truncation", () => {
        near(Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 270).w, -Math.SQRT1_2, 1e-12, "270deg keeps the negative hemisphere")
        near(Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 360).w, -1, 1e-12, "one full turn is -identity, not identity")
        near(Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 720).w, 1, 1e-12, "two full turns return the +identity")
        nearVec(Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 450).rotateVec(1, 0, 0), Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90).rotateVec(1, 0, 0), 1e-12, "450deg turns a vector exactly as 90deg does")
    })

    test("multiply stays pure SU(2): two 120-degree turns keep the -1 double-cover sign", () => {
        const step = Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 120)
        const two = step.multiply(step)
        near(two.w, -0.5, 1e-12, "240deg has w = -0.5, not canonicalized")
        assert.ok(!canonicalSO3(two), "multiply never flips the hemisphere")
        const minus120 = Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, -120)
        near(Math.abs(two.w * minus120.w + two.x * minus120.x + two.y * minus120.y + two.z * minus120.z), 1, 1e-12, "same SO(3) orientation up to the double cover")
    })

    test("a completed 360-degree flow stores a canonical pose, while the sampler stays signed", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let Body", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const body = host.children.get("Body")

        const spin = createScrewFlow({
            q0: [0, 0, 0],
            r0: Versor.raw(1, 0, 0, 0),
            omegaBody: [0, 0, 2 * Math.PI],
            vBody: [0, 0, 0],
            t0: 0,
            t1: 1000,
            target: body,
            owner: body,
            draw: false,
        })
        w.scheduler.launchFlow(spin)
        w.compositor.scrubTo(1000)
        w.compositor.flush()

        const sampled = flowRotationAt(spin, 1000)
        near(sampled.w, -1, 1e-12, "the sampler keeps the double-cover sign")
        assert.equal(body.inFlight, null, "the flow closed")
        const stored = body.transform.deref().rotation
        assert.ok(canonicalSO3(stored), "the stored pose is canonical")
        near(stored.w, 1, 1e-12, "a full turn stores as +identity")
        assert.ok(SO3.eq(stored, sampled), "stored and sampled are the same orientation")
    })

    test("every stored pose and origin in a live world is canonical", () => {
        const w = makeWorld()
        const host = w.seat("Host", "let Body", { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        const body = host.children.get("Body")

        w.scheduler.launchFlow(createScrewFlow({
            q0: [0, 0, 0],
            r0: Versor.raw(1, 0, 0, 0),
            omegaBody: [0, 0, 3 * Math.PI / 2],
            vBody: [0, 0, 0],
            t0: 0,
            t1: 1000,
            target: body,
            owner: body,
            draw: false,
        }))
        w.compositor.scrubTo(1000)
        w.compositor.flush()

        const walk = (frame) => {
            assert.ok(canonicalSO3(frame.transform.deref().rotation), `${frame.name} stored pose is canonical`)
            if (frame.origin) assert.ok(canonicalSO3(frame.origin.rotation), `${frame.name} origin is canonical`)
            for (const child of frame.children.values()) walk(child)
        }
        walk(w.scheduler.root)
    })
})


