// The world transform must be FRESH — a cached one that outlives its inputs
// seats a whole subtree at a place it left.
// Run: node --test test/js/runtime/world_transform_test.mjs

import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { walk, near } from '../laws/walk.mjs'
import { worldOf } from '../laws/harness.mjs'
import { createScheduler, worldTransform } from "../../../assets/js/turtling/scheduler.js"
import { ASTNode } from "../../../assets/js/turtling/ast.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const realDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })

function* genFromEvents(events) {
    for (const event of events) yield event
}

function call(name, ...args) {
    return new ASTNode('Call', name, args.map(a => new ASTNode('Argument', String(a))))
}

function ambient(name, children) {
    return new ASTNode('Ambient', name, children)
}

function spawnEvent(name, ast, origin) {
    return {
        type: "spawn",
        name,
        code: { ast, functions: {} },
        origin,
        style: { color: '#e77808', thickness: 2, down: true, showTurtle: 10 },
        frame: null,
        env: { userspace: new Map(), loopCounter: 0 },
    }
}

const at = (x, y, z) => ({ rotation: SE3.identity().rotation, position: [x, y, z] })

// root ──▶ a (keeps waiting)
//            └──▶ b (draws once, finishes)
// Root re-spawns `a` at a new origin while `a` is still waiting.
function movedParent() {
    const bodyOfA = [ambient("b", [call("fw", 10)]), call("wait", 100000)]
    const scheduler = createScheduler(
        genFromEvents([
            spawnEvent("a", bodyOfA, at(0, 0, 0)),
            spawnEvent("a", bodyOfA, at(10, 0, 0)),
        ]),
        { createDeps: realDeps, execOpts: { color: '#e77808' } }
    )
    scheduler.tick(0)
    const a = scheduler.root.children.get("a")
    const b = a.children.get("b")
    return { scheduler, a, b }
}

test('a watcher older than the carried tip sees the turn as soon as it is written', () => {
    const w = walk('as rider do\n wait 1\n as tip do\n  jmp 5\n end\n wait 1\n rt 90\nend')
    const rider = w.point('rider'), seen = []
    rider.transform.watch('early', () => {
        if (rider.children.has('tip')) seen.push(worldOf(rider.children.get('tip')))
    })
    w.advance(1000)
    const tip = rider.children.get('tip')
    near(worldOf(tip), [5, 0, 0])
    seen.length = 0
    w.advance(3500)
    near(worldOf(tip), [0, -5, 0])
    assert.ok(seen.length)
    near(seen.at(-1), worldOf(tip), 'during delivery')
})

test('each fixed edge ignores its own parent motion, not a change of its parent basis', () => {
    for (const arm of ['', ' world']) for (const tip of ['', ' world']) {
        const w = walk(`as grand do
 as arm${arm} do
  as tip${tip} do
   jmp 5
  end
  wait 2
  rt 90
 end
 wait 1
 lt 90
end`)
        const child = w.point('grand').children.get('arm').children.get('tip')
        const first = worldTransform(child)
        near(worldOf(child), [5, 0, 0])
        w.advance(1000)
        near(worldOf(child), arm ? [5, 0, 0] : [0, 5, 0])
        const second = worldTransform(child)
        assert.equal(first === second, Boolean(arm))
        w.advance(2000)
        near(worldOf(child), arm === tip ? [5, 0, 0] : arm ? [0, -5, 0] : [0, 5, 0])
        assert.equal(second === worldTransform(child), Boolean(tip))
    }
})

test('reading the deepest placement first repairs a changed prefix once and shares it with the other reads', t => {
    const w = walk(Array.from({ length: 128 }, (_, i) => 'let P' + i).join('\n'))
    const frames = [...w.host.children.values()]
    for (let i = 1; i < frames.length; i++) {
        frames[i].parent = frames[i - 1]
        frames[i].origin = null
    }
    worldTransform(frames.at(-1))
    const compose = t.mock.method(SE3, 'compose')
    frames[63].transform.swap(() => at(3, 0, 0))
    const before = compose.mock.callCount()
    for (let i = frames.length - 1; i >= 0; i--)
        near(worldTransform(frames[i]).position, [i > 63 ? 3 : 0, 0, 0])
    assert.equal(compose.mock.callCount() - before, 64)
})

test('a detached edge cannot carry yesterday’s basis or borrow another world’s clock', () => {
    const w = walk('as grand do\n jmp 10\n as arm do\n  jmp 3\n  as tip do\n   jmp 5\n  end\n end\nend')
    const arm = w.point('grand').children.get('arm'), tip = arm.children.get('tip')
    near(worldTransform(arm).position, [10, 0, 0])
    near(worldTransform(tip).position, [13, 0, 0])
    arm.parent = null
    near(worldTransform(arm).position, [0, 0, 0])
    near(worldTransform(tip).position, [3, 0, 0])
    const other = walk('as rider do\n jmp 30\n as wrist do\n  jmp 2\n end\nend')
    const rider = other.point('rider')
    arm.parent = rider.children.get('wrist')
    near(worldTransform(tip).position, [35, 0, 0])
    rider.transform.swap(() => at(40, 0, 0))
    near(worldTransform(tip).position, [45, 0, 0])
})

test('an aimed carrier reads the mark at the requested instant, even after warming a stationary basis', () => {
    const w = walk(`as star do
 jmpto 10 0
 speed 10
 wait 1
 lt 90
 fw 10
end
let owl
let owl.facing = star
as owl do
 as tip do
  jmp 5
 end
end`)
    const tip = w.point('owl').children.get('tip')
    const sample = t => w.s.poseAt(tip, t).position
    near(sample(0), [5, 0, 0])
    w.advance(1100)
    for (const t of [1100, 1800, 1100]) {
        const y = (t - 1000) / 100, k = 5 / Math.hypot(10, y)
        near(sample(t), [10 * k, y * k, 0])
    }
})

describe("world transform freshness", () => {
    test("a running parent takes its new origin", () => {
        const { a } = movedParent()
        assert.ok(!a.done, "the parent is still waiting — it was not rewired")
        assert.deepEqual(a.origin.position, [10, 0, 0])
        assert.deepEqual(worldTransform(a).position, [10, 0, 0])
    })

    test("a FINISHED child rides its parent's new origin", () => {
        const { b } = movedParent()
        assert.ok(b.done, "the child drew once and finished")
        // b was born at a's local origin (a had not moved), so b's world place
        // IS a's origin. When a moves, b moves.
        assert.deepEqual(worldTransform(b).position, [10, 0, 0],
            "the finished child is seated where its parent now stands")
    })

    test("a deeper finished descendant rides it too", () => {
        const bodyOfA = [
            ambient("b", [ambient("c", [call("fw", 10)]), call("wait", 100000)]),
            call("wait", 100000),
        ]
        const scheduler = createScheduler(
            genFromEvents([
                spawnEvent("a", bodyOfA, at(0, 0, 0)),
                spawnEvent("a", bodyOfA, at(0, 7, 0)),
            ]),
            { createDeps: realDeps, execOpts: { color: '#e77808' } }
        )
        scheduler.tick(0)
        const c = scheduler.root.children.get("a").children.get("b").children.get("c")
        assert.ok(c.done)
        assert.deepEqual(worldTransform(c).position, [0, 7, 0])
    })
})
