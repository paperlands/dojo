// A paused edit is three separate facts: a frozen pre-edit walk, a replacement
// that starts a new clock at the origin, and an arrival at the old instant.
// Run: node --test test/js/runtime/paused_edit_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createFocus } from "../../../assets/js/turtling/focus.js"
import { createLinearFlow } from "../../../assets/js/turtling/flow.js"
import { freezeMoonlightForReplay } from "../../../assets/js/turtling/hand_ghost.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { buildWorld, fork } from "../laws/harness.mjs"

const WALK = "loop 5 do\n  wait 0.1\n  fw 1\nend\nwait 1\nfw 1"
const EDIT = "loop 5 do\n  wait 0.1\n  fw 2\nend\nwait 1\nfw 1"

function display(source = WALK) {
    const scheduler = buildWorld({ capacity: 512 })
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText() { throw Error("fixture has no labels") } })
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    scheduler.hotSwapChild("A", fork("A", source), { fresh: true, deferStart: true })
    compositor.beginPlay()
    compositor.seekTo(1400)
    return { scheduler, compositor }
}

describe("replacement keeps its own clock while the hook still sees the old walk", () => {
    test("beforeReplace runs while the outgoing incarnation is live and seated", () => {
        const s = buildWorld({ capacity: 512 })
        const spec = fork("A", WALK)
        const old = s.hotSwapChild("A", spec, { fresh: true })
        s.launchFlow(createLinearFlow({
            t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0],
            target: old, owner: old, draw: true,
        }))
        for (let t = 0; t <= 1000; t += 100) s.tick(t)

        let seen = null
        s.hotSwapChild("A", fork("A", EDIT), {
            beforeReplace(existing) {
                seen = {
                    same: existing === old,
                    live: s.registry.get(old.id) === old,
                    seated: s.root.children.get("A") === old,
                    history: old._flowHistory?.length ?? 0,
                    moving: old.inFlight != null,
                }
            },
        })

        assert.equal(seen.same, true, "the hook receives the frame being retired")
        assert.equal(seen.live, true, "retirement has not run yet")
        assert.equal(seen.seated, true, "the old walk still owns its key")
        assert.ok(seen.history > 0 || seen.moving, "the pre-edit walk is still readable")
        assert.equal(s.registry.get(old.id), undefined, "the frame retires after the hook")
    })

    test("a same-seed replacement never fires the hook", () => {
        const s = buildWorld({ capacity: 512 })
        const spec = fork("A", WALK)
        s.hotSwapChild("A", spec, { fresh: true })
        let calls = 0
        s.hotSwapChild("A", spec, { beforeReplace: () => { calls++ } })
        assert.equal(calls, 0, "an unchanged doc is not a replacement")
    })
})

describe("a paused edit freezes the walk, restarts the clock, and arrives", () => {
    function walking() {
        const scheduler = buildWorld({ capacity: 512 })
        const compositor = createCompositor(scheduler, {
            scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
            materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
        }, { focus: createFocus(scheduler), createText() { throw Error("fixture has no labels") } })
        scheduler.root._onSeatChange = () => compositor.verifyHold()
        const old = scheduler.hotSwapChild("A", fork("A", "let A\njmp 0"), { fresh: true })
        scheduler.launchFlow(createLinearFlow({
            t0: 0, t1: 1400, q0: [0, 0, 0], q1: [14, 0, 0],
            target: old, owner: old, draw: true,
        }))
        compositor.beginPlay()
        compositor.seekTo(1400)
        return { scheduler, compositor, old }
    }

    const edit = (scheduler, compositor, source) => {
        scheduler.hotSwapChild("A", fork("A", source), {
            beforeReplace(existing) {
                freezeMoonlightForReplay(scheduler, { tMs: 1400 })
                compositor.beginPlay()
                return existing
            },
        })
        compositor.seekTo(1400)
    }

    test("the intervening walk keeps the pre-edit instant and the new play holds t*", () => {
        const { scheduler, compositor, old } = walking()
        assert.equal(scheduler.lastTickTime, 1400)
        assert.equal(old._flowHistory.length, 1, "the walk to t* was archived")

        edit(scheduler, compositor, "let A\njmp 0")

        const seat = scheduler.root.children.get("A")
        assert.equal(seat.logicalBirth, 0, "the new walk starts at the axis origin")
        assert.equal(scheduler.lastTickTime, 1400, "and arrives at the old instant")
        assert.equal(scheduler.isSettledThrough(1400), true)

        const spans = scheduler.ghosts.sampleSpan(0, 2000)
        assert.ok(spans.length > 0, "the pre-edit walk is standing")
        assert.equal(spans[0].mode, "previous-walk")
        assert.equal(spans[0].t0Ms, 0, "the ghost lives on the new play's clock")
        assert.equal(spans[0].t1Ms, 1400, "and spans exactly the pre-edit walk")
        assert.equal(scheduler.registry.get(old.id), undefined)
        compositor.dispose()
    })

    test("a second edit keeps the original baseline standing", () => {
        const { scheduler, compositor } = walking()
        edit(scheduler, compositor, "let A\njmp 0")
        const first = scheduler.ghosts.size
        assert.ok(first > 0)

        edit(scheduler, compositor, "let A\njmp 0")
        assert.equal(scheduler.ghosts.size, first, "a frozen baseline is never re-frozen")
        assert.equal(scheduler.root.children.get("A").logicalBirth, 0)
        assert.equal(scheduler.lastTickTime, 1400)
        compositor.dispose()
    })
})
