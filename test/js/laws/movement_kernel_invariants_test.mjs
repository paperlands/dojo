import test from "node:test"
import assert from "node:assert/strict"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { componentLookup, componentOf, motionScope } from "../../../assets/js/turtling/laws/component.js"
import { continueLaws, lawViolation } from "../../../assets/js/turtling/laws/verdict.js"
import { createLawStore, bindLaw } from "../../../assets/js/turtling/laws/replacement.js"
import { AUTHORED } from "../../../assets/js/turtling/laws/authored.js"
import { createScheduler, metaRoot, frameWorldTransform, lawWorld } from "../../../assets/js/turtling/scheduler.js"
import { toLocalPose } from "../../../assets/js/turtling/localize.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const DIST_TOL = 1e-6
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function seat(source) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
        execOpts: { color: "#e77808" },
        onShout: () => {},
    })
    scheduler.hotSwapChild("buf", {
        name: "world",
        code: { ast: parseProgram(source), functions: null },
        style: { color: "#e77808" },
        env: null,
    })
    let now = 0
    for (let i = 0; i < 8000; i++) {
        const progressed = scheduler.tick(now += 1000)
        for (const ambient of scheduler.registry.values()) {
            if (ambient !== scheduler.root) ambient.channel.drain()
        }
        scheduler.readouts.drain()
        if (scheduler.done || !progressed) break
    }
    return { scheduler, host: scheduler.root.children.get("buf") }
}

function findFrame(frame, name) {
    if (frame.name === name) return frame
    for (const child of frame.children.values()) {
        const hit = findFrame(child, name)
        if (hit) return hit
    }
    return null
}

function makeDistanceLaw(a, b, r, line = 1) {
    return bindLaw({
        feature: "distance",
        endpoints: [a, b],
        scope: 0,
        predicate: r,
        owner: { line },
        expression: AUTHORED.distance.normalizeTerm({ endpoints: [a, b], predicate: r }),
    })
}

function makePositionLaw(a, pos, line = 1) {
    return bindLaw({
        feature: "position",
        endpoints: [a],
        scope: 0,
        predicate: pos,
        owner: { line },
        expression: AUTHORED.position.normalizeTerm({ endpoints: [a], predicate: pos }),
    })
}

function makeRadialLaw(a, b, op, r, line = 1) {
    return bindLaw({
        feature: "radial",
        endpoints: [a, b],
        scope: 0,
        predicate: r,
        owner: { line },
        expression: AUTHORED.radial.normalizeTerm({ endpoints: [a, b], op, predicate: r }),
    })
}

function makeFrame(id, pos, { parent = null, children = new Map(), isPlace = true, done = true } = {}) {
    const pose = { rotation: Versor.raw(1, 0, 0, 0), position: pos.slice() }
    return {
        id,
        name: `F${id}`,
        parent,
        children,
        isPlace,
        done,
        error: null,
        unresolved: null,
        pose,
        transform: { deref: () => pose },
    }
}

function simpleWorld(positions) {
    const poseOf = (frame, overrides) => {
        if (overrides?.has(frame)) return overrides.get(frame)
        const base = positions.get(frame.id)
        const local = { rotation: Versor.raw(1, 0, 0, 0), position: base }
        if (!frame.parent) return local
        return SE3.compose(poseOf(frame.parent, overrides), local)
    }
    return {
        transform(frame) {
            return frame.parent ? poseOf(frame.parent, null) : SE3.identity()
        },
        read(frame, overrides) {
            return poseOf(frame, overrides)
        },
    }
}

test("Versor.raw preserves monomorphic shape and raw unnormalized components", () => {
    const raw = Versor.raw(2, 0, 0, 0)
    const norm = new Versor(2, 0, 0, 0)
    assert.ok(raw instanceof Versor)
    assert.deepEqual(Object.keys(raw), Object.keys(norm))
    assert.equal(raw.w, 2)
    assert.equal(norm.w, 1)

    const id = Versor.raw(1, 0, 0, 0)
    const offUnit = Versor.raw(1 + 1e-6, 0, 0, 0)
    const mulL = id.multiply(offUnit)
    const mulR = offUnit.multiply(id)
    assert.ok(Math.abs(mulL.w - 1) < 1e-12)
    assert.ok(Math.abs(mulR.w - 1) < 1e-12)

    const tiny = Versor.raw(1, 1e-16, -1e-16, 0)
    assert.equal(id.multiply(tiny).x, 0)
    assert.equal(tiny.multiply(id).y, 0)
})

test("SE3 helpers match rotateVec reference across axes, general 3D, scales, and duck-typed rotations", () => {
    const rotations = [
        Versor.raw(1, 0, 0, 0),
        Versor.fromAxisAngle({ x: 1, y: 0, z: 0 }, 90),
        Versor.fromAxisAngle({ x: 0, y: 1, z: 0 }, 180),
        Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, -90),
        Versor.fromAxisAngle({ x: 1, y: 2, z: -3 }, 73.5),
    ]
    const vectors = [
        [0, 0, 0],
        [-0, 0, -0],
        [1, 0, 0],
        [3.25, -4.5, 7.125],
        [1e-200, -2e-200, 3e-200],
        [1e12 + 2 ** -13, -1e12, 5.5],
        [1e150, -2e150, 3e150],
    ]
    const origins = [
        [0, 0, 0],
        [10, -20, 30],
        [1e12, -1e12, 0.25],
    ]

    for (const q of rotations) {
        for (const v of vectors) {
            const ref = q.rotateVec(v[0], v[1], v[2])
            for (const o of origins) {
                const pose = { rotation: q, position: o }
                const gotApply = SE3.apply(pose, v)
                assert.deepEqual(gotApply, [o[0] + ref[0], o[1] + ref[1], o[2] + ref[2]])

                const gotTranslate = SE3.translateLocal(pose, v[0], v[1], v[2])
                assert.deepEqual(gotTranslate.position, [o[0] + ref[0], o[1] + ref[1], o[2] + ref[2]])

                const composed = SE3.compose(pose, { rotation: rotations[4], position: v })
                assert.deepEqual(composed.position, [o[0] + ref[0], o[1] + ref[1], o[2] + ref[2]])
            }
            const qi = Versor.raw(q.w, -q.x, -q.y, -q.z)
            const invRef = qi.rotateVec(v[0], v[1], v[2])
            const inv = SE3.invert({ rotation: q, position: v })
            assert.deepEqual(inv.position, [-invRef[0], -invRef[1], -invRef[2]])
            assert.deepEqual(SE3.unapply({ rotation: q, position: [0, 0, 0] }, v), invRef)
        }
    }

    const realQ = Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90)
    const duckQ = {
        w: realQ.w, x: realQ.x, y: realQ.y, z: realQ.z,
        rotateVec: (x, y, z) => realQ.rotateVec(x, y, z),
        multiply: (other) => realQ.multiply(other),
    }
    const duckPose = { rotation: duckQ, position: [1, 2, 3] }
    assert.deepEqual(SE3.apply(duckPose, [4, 0, 0]), SE3.apply({ rotation: realQ, position: [1, 2, 3] }, [4, 0, 0]))
    assert.deepEqual(
        SE3.translateLocal(duckPose, 4, 0, 0).position,
        SE3.translateLocal({ rotation: realQ, position: [1, 2, 3] }, 4, 0, 0).position
    )
    assert.deepEqual(
        SE3.compose(duckPose, { rotation: realQ, position: [4, 0, 0] }).position,
        SE3.compose({ rotation: realQ, position: [1, 2, 3] }, { rotation: realQ, position: [4, 0, 0] }).position
    )
    assert.deepEqual(
        SE3.unapply(duckPose, [1, 6, 3]),
        SE3.unapply({ rotation: realQ, position: [1, 2, 3] }, [1, 6, 3])
    )
    assert.deepEqual(
        SE3.invert(duckPose).position,
        SE3.invert({ rotation: realQ, position: [1, 2, 3] }).position
    )
})

test("componentLookup never serves stale results on mutated arrays, unversioned stores, or versioned LawStore edits", () => {
    const l01 = makeDistanceLaw(0, 1, 5, 1)
    const l12 = makeDistanceLaw(1, 2, 5, 2)
    const l03 = makeDistanceLaw(0, 3, 5, 3)

    const plain = [l01]
    assert.deepEqual([...componentOf(plain, [0]).frames].sort(), [0, 1])

    plain.push(l12)
    assert.deepEqual([...componentOf(plain, [0]).frames].sort(), [0, 1, 2])

    plain[1] = l03
    assert.deepEqual([...componentOf(plain, [0]).frames].sort(), [0, 1, 3])

    let dynamicList = [l01]
    const unversionedStore = { active: () => dynamicList }
    assert.deepEqual([...componentOf(unversionedStore, [0]).frames].sort(), [0, 1])
    dynamicList = [l01, l12]
    assert.deepEqual([...componentOf(unversionedStore, [0]).frames].sort(), [0, 1, 2])

    const store = createLawStore()
    store.apply(l01)
    assert.deepEqual([...componentOf(store, [0]).frames].sort(), [0, 1])
    assert.deepEqual([...componentOf(store.active(), [0]).frames].sort(), [0, 1])

    store.apply(l12)
    assert.deepEqual([...componentOf(store, [0]).frames].sort(), [0, 1, 2])
    assert.deepEqual([...componentOf(store.active(), [0]).frames].sort(), [0, 1, 2])

    const multi = { feature: "affine", endpoints: [10, 11, 12], address: "multi" }
    const lookup = componentLookup([l01, multi])
    assert.deepEqual([...lookup([10]).frames].sort((a, b) => a - b), [10, 11, 12])

    store.retract(l12.owner)
    assert.deepEqual([...motionScope(store, [0]).frames].sort(), [0, 1])
})

test("global obligations: pre-existing violation or unknown feature on an unrelated law still blocks continueLaws", () => {
    const f0 = makeFrame(0, [0, 0, 0])
    const f1 = makeFrame(1, [5, 0, 0])
    const u0 = makeFrame(10, [0, 100, 0])
    const u1 = makeFrame(11, [10, 100, 0])
    const registry = new Map([[0, f0], [1, f1], [10, u0], [11, u1]])
    const positions = new Map([[0, [0, 0, 0]], [1, [5, 0, 0]], [10, [0, 100, 0]], [11, [10, 100, 0]]])
    const world = simpleWorld(positions)

    const storeBroken = createLawStore()
    storeBroken.apply(makeDistanceLaw(0, 1, 5, 1))
    storeBroken.apply(makeDistanceLaw(10, 11, 3, 2))
    const wish = { rotation: Versor.raw(1, 0, 0, 0), position: [1, 0, 0] }
    const resBroken = continueLaws({ kind: "accept", pose: wish, component: [] }, f0, registry, storeBroken, world)
    const ovBroken = new Map([[f0, resBroken.pose], ...resBroken.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(storeBroken.active(), ovBroken, registry, world).status, "violation")

    const storeUnknown = createLawStore()
    storeUnknown.apply(makeDistanceLaw(0, 1, 5, 1))
    storeUnknown.apply({ feature: "mysterious", endpoints: [10, 11], address: "mysterious:10:11", owner: { line: 3 } })
    const resUnknown = continueLaws({ kind: "accept", pose: wish, component: [] }, f0, registry, storeUnknown, world)
    const ovUnknown = new Map([[f0, resUnknown.pose], ...resUnknown.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(storeUnknown.active(), ovUnknown, registry, world).status, "cannot-measure")
})

test("global obligations: moving a parent respects a law on its child frame and handles mock frames without Map children", () => {
    const parent = makeFrame(0, [0, 0, 0])
    const child = makeFrame(1, [0, 0, 0], { parent })
    parent.children.set("child", child)
    const anchor = makeFrame(2, [5, 0, 0])
    const registry = new Map([[0, parent], [1, child], [2, anchor]])
    const positions = new Map([[0, [0, 0, 0]], [1, [0, 0, 0]], [2, [5, 0, 0]]])
    const world = simpleWorld(positions)

    const store = createLawStore()
    store.apply(makeDistanceLaw(1, 2, 5, 1))
    store.apply(makePositionLaw(2, [5, 0, 0], 2))

    const wish = { rotation: Versor.raw(1, 0, 0, 0), position: [20, 0, 0] }
    const out = continueLaws({ kind: "accept", pose: wish, component: [] }, parent, registry, store, world)
    const childWorld = world.read(child, new Map([[parent, out.pose]])).position
    assert.ok(dist3(childWorld, [5, 0, 0]) <= 5 + DIST_TOL, `child distance violated: ${dist3(childWorld, [5, 0, 0])}`)

    parent.children.clear()
    parent.installations = new Map([["site", { frame: child }]])
    const carried = continueLaws({ kind: "accept", pose: wish, component: [] }, parent, registry, store, world)
    const installed = world.read(child, new Map([[parent, carried.pose]])).position
    assert.ok(dist3(installed, [5, 0, 0]) <= 5 + DIST_TOL, "an installation is also owned")
    const mockParent = { ...parent, children: null }
    const mockRegistry = new Map([[0, mockParent], [1, { ...child, parent: mockParent, children: null }], [2, anchor]])
    const outMock = continueLaws({ kind: "accept", pose: wish, component: [] }, mockParent, mockRegistry, store, world)
    const mockChildWorld = world.read(mockRegistry.get(1), new Map([[mockParent, outMock.pose]])).position
    assert.ok(dist3(mockChildWorld, [5, 0, 0]) <= 5 + DIST_TOL)
})

test("global obligations: framed reference law depending on moved frame stays in affectedLaws", () => {
    const p0 = makeFrame(0, [0, 0, 0])
    const target = makeFrame(1, [5, 0, 0])
    const registry = new Map([[0, p0], [1, target]])
    const positions = new Map([[0, [0, 0, 0]], [1, [5, 0, 0]]])
    const world = simpleWorld(positions)

    const store = createLawStore()
    const framedRef = { frame: 0, value: [0, 0, 0], relative: true }
    const framedDist = bindLaw({
        feature: "distance",
        endpoints: [1],
        scope: 0,
        predicate: 5,
        owner: { line: 1 },
        expression: AUTHORED.distance.normalizeTerm({ endpoints: [1, framedRef], predicate: 5 }),
    })
    assert.ok(!framedDist.endpoints.includes(0), "p0 is referenced only through a framed input, not endpoints")
    store.apply(framedDist)
    store.apply(makePositionLaw(1, [5, 0, 0], 2))
    assert.equal(lawViolation(store.active(), null, registry, world).status, "valid")

    const wish = { rotation: Versor.raw(1, 0, 0, 0), position: [20, 0, 0] }
    const out = continueLaws({ kind: "accept", pose: wish, component: [] }, p0, registry, store, world)
    assert.equal(lawViolation(store.active(), new Map([[p0, out.pose]]), registry, world).status, "valid")
    assert.ok(Math.abs(out.pose.position[0] - 10) < 1e-3, `expected framed-law bisection to land on x≈10, got ${out.pose.position[0]}`)
})

test("lawViolation never caches across calls for a mutable custom world", () => {
    const f0 = makeFrame(0, [0, 0, 0])
    const f1 = makeFrame(1, [5, 0, 0])
    const registry = new Map([[0, f0], [1, f1]])
    const active = [makeDistanceLaw(0, 1, 5, 1), makeDistanceLaw(0, 1, 5, 2)]

    let x1 = 5
    const mutableWorld = {
        transform: () => SE3.identity(),
        read: (f) => ({ rotation: Versor.raw(1, 0, 0, 0), position: f.id === 0 ? [0, 0, 0] : [x1, 0, 0] }),
    }
    assert.equal(lawViolation(active, null, registry, mutableWorld).status, "valid")
    x1 = 99
    assert.equal(lawViolation(active, null, registry, mutableWorld).status, "violation")
})

test("non-convex counterexample: bisection crosses an infeasible gap at t > 0 instead of assuming convexity", () => {
    const host = { id: 999, name: "world", parent: null, children: new Map(), declared: new Set(["F0", "F1", "F2", "F3"]) }
    const p0 = makeFrame(0, [0, 0, 0], { parent: host })
    const p1 = makeFrame(1, [0, 0, 0], { parent: host })
    const obs = makeFrame(2, [3, 0, 0], { parent: host })
    const p2 = makeFrame(3, [10, 0, 0], { parent: host })
    host.children.set("F0", p0)
    host.children.set("F1", p1)
    host.children.set("F2", obs)
    host.children.set("F3", p2)
    const registry = new Map([[999, host], [0, p0], [1, p1], [2, obs], [3, p2]])
    const positions = new Map([[999, [0, 0, 0]], [0, [0, 0, 0]], [1, [0, 0, 0]], [2, [3, 0, 0]], [3, [10, 0, 0]]])
    const world = simpleWorld(positions)

    const store = createLawStore()
    store.apply(makeDistanceLaw(0, 1, 0, 1))
    store.apply(makeRadialLaw(1, 2, ">=", 3, 2))
    store.apply(makeRadialLaw(1, 3, "<=", 10, 3))
    store.apply(makePositionLaw(2, [3, 0, 0], 4))
    store.apply(makePositionLaw(3, [10, 0, 0], 5))
    assert.equal(lawViolation(store.active(), null, registry, world).status, "valid")

    const blockedWish = { rotation: Versor.raw(1, 0, 0, 0), position: [1, 0, 0] }
    const blockedOut = continueLaws({ kind: "accept", pose: blockedWish, component: [] }, p0, registry, store, world)
    const blockedOv = new Map([[p0, blockedOut.pose], ...blockedOut.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(store.active(), blockedOv, registry, world).status, "violation")

    const farWish = { rotation: Versor.raw(1, 0, 0, 0), position: [24, 0, 0] }
    const out = continueLaws({ kind: "accept", pose: farWish, component: [] }, p0, registry, store, world)
    const ov = new Map([[p0, out.pose], ...out.component.map(m => [m.frame, m.pose])])
    const p0After = world.read(p0, ov).position
    const p1After = world.read(p1, ov).position
    assert.equal(lawViolation(store.active(), ov, registry, world).status, "valid")
    assert.ok(p0After[0] >= 19.99 && p0After[0] <= 20 + DIST_TOL, `expected non-convex bisection to reach x≈20, got ${p0After[0]}`)
    assert.ok(dist3(p1After, [3, 0, 0]) >= 3 - DIST_TOL)
})

test("clamp boundary refuse eliminates empty-meet ping-ponging and checks unrelated laws at most once", () => {
    const unrelated = Array.from({ length: 50 }, (_, i) => `let U${i}a\njmp 3\nlet U${i}b\nlet distance(U${i}a,U${i}b)=3`).join("\n")
    const { scheduler, host } = seat([
        "let P0", "jmp 5", "let P1", "jmp 5", "let P2",
        "let distance(P0,P1)=5",
        "let distance(P1,P2)=5",
        "let P2.position=(10,0,0)",
        unrelated,
    ].join("\n"))
    assert.deepEqual(scheduler.errors, [])
    const P0 = findFrame(host, "P0")
    const wish = { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: [200, 0, 0] }
    scheduler.requestMotion(P0, wish, scheduler.motionRevision, "world")
    scheduler.tick(1e7)
    scheduler.tick(2e7)

    const localWish = toLocalPose(frameWorldTransform(P0), wish)
    let reads = 0, transforms = 0
    const countedWorld = {
        transform(f) { transforms++; return lawWorld.transform(f) },
        read(f, ov) { reads++; return lawWorld.read(f, ov) },
    }
    const out = continueLaws({ kind: "accept", pose: localWish, component: [] }, P0, scheduler.registry, scheduler.laws, countedWorld)
    const ov = new Map([[P0, out.pose], ...out.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(scheduler.laws.active(), ov, scheduler.registry, lawWorld).status, "violation")
    assert.ok(transforms <= 6, `expected <= 6 transforms, got ${transforms}`)
    assert.ok(reads <= 260, `expected <= 260 reads (112 local + 100 one-shot unrelated), got ${reads}`)
})

test("dirty-neighbor refinement preserves multi-follower oblique convergence and single-follower unresolved POCS", () => {
    const { scheduler, host } = seat([
        "let P0", "jmp 5", "let P1", "jmp 5", "let P2", "jmp 5", "let P3", "jmp 5", "let P4", "jmp 5", "let P5",
        "let distance(P0,P1)=5",
        "let distance(P1,P2)=5",
        "let distance(P2,P3)=5",
        "let distance(P3,P4)=5",
        "let distance(P4,P5)=5",
        "let P5.position=(25,0,0)",
    ].join("\n"))
    assert.deepEqual(scheduler.errors, [])
    const P0 = findFrame(host, "P0")
    const obliqueWish = toLocalPose(frameWorldTransform(P0), { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: [3, 4, 2] })
    const out = continueLaws({ kind: "accept", pose: obliqueWish, component: [] }, P0, scheduler.registry, scheduler.laws, lawWorld)
    const ov = new Map([[P0, out.pose], ...out.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(scheduler.laws.active(), ov, scheduler.registry, lawWorld).status, "valid")

    const host2 = { id: 999, name: "world", parent: null, children: new Map(), declared: new Set(["F0", "F1", "F2", "F3"]) }
    const p0 = makeFrame(0, [0, 0, 0], { parent: host2 })
    const p1 = makeFrame(1, [5, 0, 0], { parent: host2 })
    const p2 = makeFrame(2, [10, 0, 0], { parent: host2 })
    const p3 = makeFrame(3, [5, 5, 0], { parent: host2 })
    host2.children.set("F0", p0)
    host2.children.set("F1", p1)
    host2.children.set("F2", p2)
    host2.children.set("F3", p3)
    const registry = new Map([[999, host2], [0, p0], [1, p1], [2, p2], [3, p3]])
    const positions = new Map([[999, [0, 0, 0]], [0, [0, 0, 0]], [1, [5, 0, 0]], [2, [10, 0, 0]], [3, [5, 5, 0]]])
    const world = simpleWorld(positions)

    const store = createLawStore()
    store.apply(bindLaw({
        feature: "length",
        endpoints: [0, 1, 2],
        scope: 0,
        predicate: 10,
        owner: { line: 1 },
        expression: AUTHORED.length.normalizeTerm({ endpoints: [0, 1, 1, 2], predicate: 10 }),
    }))
    store.apply(makeDistanceLaw(1, 3, 5, 2))
    store.apply(makePositionLaw(2, [10, 0, 0], 3))
    store.apply(makePositionLaw(3, [5, 5, 0], 4))
    assert.equal(lawViolation(store.active(), null, registry, world).status, "valid")

    const moveP0 = { rotation: Versor.raw(1, 0, 0, 0), position: [0.5, 0, 0] }
    const outPocs = continueLaws({ kind: "accept", pose: moveP0, component: [] }, p0, registry, store, world)
    const ovPocs = new Map([[p0, outPocs.pose], ...outPocs.component.map(m => [m.frame, m.pose])])
    assert.equal(lawViolation(store.active(), ovPocs, registry, world).status, "valid")
    assert.ok(dist3(world.read(p0, ovPocs).position, [0.5, 0, 0]) < 1e-6)
    assert.ok(dist3(world.read(p1, ovPocs).position, [5, 0, 0]) > 0.5)
})
