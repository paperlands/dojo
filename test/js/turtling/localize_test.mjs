// storageSpace memo freshness pinned against real scheduler worldTransform invalidation,
// and ColorConverter cache protection against unbounded dynamic color strings.
// Run: node --test test/js/turtling/localize_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from "../../../assets/js/turtling/se3.js"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"
import { storageSpace } from "../../../assets/js/turtling/localize.js"
import { createScheduler, metaRoot, worldTransform } from "../../../assets/js/turtling/scheduler.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { ColorConverter } from "../../../assets/js/utils/color.js"

const nearVec = (a, b, eps = 1e-9) => {
    assert.equal(a.length, b.length)
    for (let i = 0; i < a.length; i++) {
        assert.ok(Math.abs(a[i] - b[i]) <= eps, `index ${i}: ${a[i]} !== ${b[i]}`)
    }
}

const makeScheduler = () => createScheduler(metaRoot(), {
    rootName: "world",
    createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
    execOpts: { color: "#ffffff" },
    onShout: () => {},
})

describe("storageSpace memo tracks worldTransform cache identity", () => {
    test("moving a receiver frame invalidates _worldCache identity so storageSpace.sample() sees the move", () => {
        const scheduler = makeScheduler()
        const parent = scheduler.hotSwapChild("buf", {
            name: "parent",
            code: { ast: parseProgram("fw 10\nas child do\n  fw 1\nend"), functions: null },
            style: { color: "#ffffff" },
            env: null,
        })
        while (!scheduler.done) {
            scheduler.tick(0)
            for (const a of scheduler.registry.values()) a.channel.drain()
        }
        const child = [...scheduler.registry.values()].find((f) => f.name === "child")
        assert.ok(child, "child frame exists")
        // Carried child (origin: null) derives its worldTransform from parent.transform.deref().
        child.origin = null
        child._worldDirty = true

        const space = storageSpace(() => worldTransform(child))
        const p = [3, 4, 5]

        const firstSample = space.sample()
        const before = firstSample.toWorldPoint(p)
        // Re-sampling without moving hits the identity memo.
        assert.equal(space.sample(), firstSample)

        // Move the parent frame; watcher must dirty child._worldDirty so worldTransform
        // allocates a fresh _worldCache object (never mutating in place).
        const moved = {
            position: [100, -50, 25],
            rotation: Versor.fromAxisAngle(AXIS_Z, 90),
        }
        parent.transform.swap(() => moved)

        const secondSample = space.sample()
        assert.notEqual(secondSample, firstSample, "moving parent must produce a fresh storageSpace sample")
        const after = secondSample.toWorldPoint(p)
        assert.notDeepEqual(after, before, "toWorldPoint reflects the receiver's new world transform")
        // [3,4,5] rotated +90 deg around Z is [-4,3,5], plus [100,-50,25] -> [96,-47,30].
        nearVec(after, [96, -47, 30])

        // Round-trip under non-identity rotated + translated basis after move.
        nearVec(secondSample.toLocalPoint(after), p)
        const localPose = {
            position: [7, -2, 11],
            rotation: Versor.fromAxisAngle(AXIS_Y, 40),
        }
        const worldPose = secondSample.toWorld(localPose)
        const back = secondSample.toLocal(worldPose)
        nearVec(back.position, localPose.position)
        const dot = Math.abs(
            back.rotation.w * localPose.rotation.w +
            back.rotation.x * localPose.rotation.x +
            back.rotation.y * localPose.rotation.y +
            back.rotation.z * localPose.rotation.z,
        )
        assert.ok(Math.abs(dot - 1) < 1e-9, "toLocal(toWorld(pose)) preserves rotation")
    })

    test("identity basis stays fast-pathed and switches cleanly to non-identity on move", () => {
        let current = SE3.identity()
        const space = storageSpace(() => current)

        const s0 = space.sample()
        assert.deepEqual(s0.toWorldPoint([1, 2, 3]), [1, 2, 3])
        assert.deepEqual(s0.toLocalPoint([1, 2, 3]), [1, 2, 3])

        current = {
            position: [10, 20, 30],
            rotation: Versor.fromAxisAngle(AXIS_X, Math.PI / 3),
        }
        const s1 = space.sample()
        assert.notEqual(s1, s0)
        const world = s1.toWorldPoint([1, 2, 3])
        nearVec(s1.toLocalPoint(world), [1, 2, 3])
    })
})

describe("ColorConverter.toRGBArray cache hygiene", () => {
    test("parameterized CSS strings bypass RGB_CACHE so static colors are never evicted", () => {
        const staticWhite = ColorConverter.toRGBArray("white")
        const staticHex = ColorConverter.toRGBArray("#e77808")
        // Flood with >512 unique hsla strings (simulating `beColour random` or hue sweep).
        for (let i = 0; i < 600; i++) {
            const rgb = ColorConverter.toRGBArray(`hsl(${i % 360}, 70%, ${20 + (i % 60)}%)`)
            assert.equal(rgb.length, 3)
        }
        // Static entries remain cached by exact object identity (not evicted by clear()).
        assert.equal(ColorConverter.toRGBArray("white"), staticWhite)
        assert.equal(ColorConverter.toRGBArray("#e77808"), staticHex)
    })
})
