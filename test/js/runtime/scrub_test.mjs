// Forward scrub: raise the eligibility ceiling without inventing wall credit.
// The scene catches up in scheduler order; reads stay on the accepted prefix.
// Run: node --test test/js/runtime/scrub_test.mjs
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createFocus } from "../../../assets/js/turtling/focus.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { createEpochFlow } from "../../../assets/js/turtling/flow.js"
import { RIGID_ROTOR_MODEL, createFreeRotorSystem } from "../../../assets/js/turtling/dynamics.js"
import { playOf } from "../../../assets/js/turtling/playback.js"
import { buildWorld, fork } from "../laws/harness.mjs"

function display(source, config = {}, opts = {}) {
    const scheduler = buildWorld({ capacity: 512, clock: () => 0, ...config })
    scheduler.hotSwapChild("host", fork("host", source), { fresh: true, deferStart: true })
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText() { throw Error("fixture has no labels") }, ...opts })
    return { scheduler, compositor }
}

describe("forward scrub — a ceiling, not a world jump", () => {
    test("raises the ceiling and services the target without wall credit", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.advance(40)
        assert.equal(r.scheduler.lastTickTime, 40)
        assert.equal(r.compositor.scrubTo(1000), true)
        assert.equal(r.scheduler.lastTickTime, 1000)
        r.compositor.flush()
        assert.equal(r.scheduler.done, true, "the target instant is serviced")
        r.compositor.advance(56)
        assert.equal(r.scheduler.lastTickTime, 1000, "the frame after a scrub takes no wall credit")
        r.compositor.advance(72)
        assert.equal(r.scheduler.lastTickTime, 1016, "wall credit resumes after the target")
        r.compositor.dispose()
    })

    test("refuses equal, backward, and non-finite targets", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.advance(40)
        assert.equal(r.compositor.scrubTo(1000), true)
        assert.equal(r.compositor.scrubTo(1000), false)
        assert.equal(r.compositor.scrubTo(999), false)
        assert.equal(r.compositor.scrubTo(NaN), false)
        assert.equal(r.compositor.scrubTo(Infinity), false)
        assert.equal(r.scheduler.lastTickTime, 1000)
        r.compositor.dispose()
    })

    test("while held it moves the promise, not the scene", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.advance(40)
        assert.equal(r.compositor.setHeld(true), true)
        assert.equal(r.compositor.scrubTo(1000), true)
        r.compositor.flush()
        assert.equal(r.scheduler.lastTickTime, 1000, "the cue moved")
        assert.equal(r.scheduler.done, false, "the scene did not")
        assert.equal(r.compositor.setHeld(false), true)
        r.compositor.advance(56)
        assert.equal(r.scheduler.done, true, "the scene catches up on resume")
        assert.equal(r.scheduler.lastTickTime, 1000)
        r.compositor.dispose()
    })

    test("a scrub from inside the pump is refused", () => {
        const r = display("fw 1\nwait 0.05\nfw 1\nwait 0.1\nfw 1")
        r.compositor.advance(0)
        r.compositor.advance(40)
        let seen
        const orig = r.scheduler.tick
        r.scheduler.tick = function (now) {
            const out = orig.call(this, now)
            if (seen === undefined) seen = r.compositor.scrubTo(1000)
            return out
        }
        r.compositor.advance(56)
        r.scheduler.tick = orig
        assert.equal(seen, false, "the pump owns the pass")
        assert.equal(r.scheduler.lastTickTime, 56, "the mirror is not corrupted")
        r.compositor.dispose()
    })

    test("a nested flush cannot clear the parent's phase", () => {
        const r = display("let B\nlet A = (B.x, 0)\nwait 1\nfw 1", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r.compositor.advance(0)
        const B = r.scheduler.root.children.get("host").children.get("B")
        r.scheduler.requestMotion(B, { rotation: SE3.identity().rotation, position: [7, 0, 0] }, r.scheduler.motionRevision)
        let first, second
        const off = r.scheduler.onAcceptedChange(() => {
            if (first !== undefined) return
            first = r.compositor.scrubTo(1000)
            r.compositor.flush()
            second = r.compositor.scrubTo(1000)
        })
        r.compositor.advance(56)
        off()
        assert.equal(first, false, "the parent pump owns the phase")
        assert.equal(second, false, "the nested drive restored the parent phase")
        r.compositor.advance(72)
        assert.notEqual(r.scheduler.lastTickTime, 1000, "a refused raise does not surface on the next frame")
        r.compositor.dispose()
    })

    test("a scrub between frames does not change pacing", () => {
        const observed = []
        const r = display("fw 1\nwait 1\nfw 1", {}, { pacer: { budgetMs: 4, observe: n => observed.push(n), skip() {} } })
        r.compositor.advance(0)
        r.compositor.advance(16)
        assert.deepEqual(observed, [16])
        r.compositor.scrubTo(1000)
        r.compositor.advance(32)
        assert.deepEqual(observed, [16, 16], "the jump is not a frame")
        r.compositor.dispose()
    })

    test("a read during catch-up sees the accepted prefix", () => {
        const r = display("let B\nlet A = (B.x, 0)\nwait 0.1\nfw 1", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r.compositor.advance(0)
        const B = r.scheduler.root.children.get("host").children.get("B")
        assert.ok(B, "B seated")
        const queued = r.scheduler.requestMotion(B, { rotation: SE3.identity().rotation, position: [7, 0, 0] }, r.scheduler.motionRevision)
        assert.equal(queued.kind, "accept")
        assert.equal(r.scheduler.isSettledThrough(0), false, "a queued derived move unsettles")
        assert.equal(r.compositor.scrubTo(1000), true)
        const before = r.scheduler.readPlace(["host", "A"], "position", "host")
        r.compositor.flush()
        const after = r.scheduler.readPlace(["host", "A"], "position", "host")
        assert.deepEqual(before, { kind: "value", value: [0, 0, 0] }, "inspection is the scene, not the cue")
        assert.deepEqual(after, { kind: "value", value: [7, 0, 0] }, "service commits the target")
        r.compositor.dispose()
    })
})

describe("seekTo — arrive at an instant, then rest there", () => {
    // A paused edit re-seats the play at the axis origin and must replay the
    // pre-edit instant in one bounded pass: horizon and scene land together.
    test("advances the horizon and services the walk in the same call", () => {
        const r = display("loop 5 do\n  wait 0.1\n  fw 1\nend\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.seekTo(1400)
        assert.equal(r.compositor.playhead, 1400)
        assert.equal(r.scheduler.lastTickTime, 1400)
        assert.equal(r.scheduler.isSettledThrough(1400), true, "the scene arrived with the horizon")
        r.compositor.advance(1416)
        assert.equal(r.scheduler.lastTickTime, 1400, "the arrival frame takes no wall credit")
        r.compositor.advance(1432)
        assert.equal(r.scheduler.lastTickTime, 1416, "wall credit resumes from the target")
        r.compositor.dispose()
    })

    test("refuses backward and non-finite targets, and settles an equal one", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        assert.equal(r.compositor.seekTo(1000), true)
        assert.equal(r.compositor.seekTo(1000), true, "an equal target only settles")
        assert.equal(r.compositor.seekTo(999), false)
        assert.equal(r.compositor.seekTo(NaN), false)
        assert.equal(r.compositor.seekTo(Infinity), false)
        assert.equal(r.compositor.playhead, 1000)
        let nested
        const orig = r.scheduler.tick
        r.scheduler.tick = function (now) {
            const out = orig.call(this, now)
            if (nested === undefined) nested = r.compositor.seekTo(2000)
            return out
        }
        r.compositor.advance(1000)
        r.scheduler.tick = orig
        assert.equal(nested, false, "the pump owns the pass")
        r.compositor.dispose()
    })

    test("while held it moves the horizon, not the scene", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        assert.equal(r.compositor.setHeld(true), true)
        r.compositor.seekTo(1000)
        assert.equal(r.scheduler.lastTickTime, 1000)
        assert.equal(r.scheduler.done, false, "the scene stayed at the hold")
        r.compositor.dispose()
    })

    test("beginPlay clears scheduler.done so a finished walk can reseed and seek again", () => {
        const source = "fw 1\nwait 1\nfw 1"
        const r = display(source)
        r.compositor.advance(0)
        r.compositor.seekTo(1200)
        assert.equal(r.scheduler.done, true)
        r.compositor.beginPlay()
        assert.equal(r.scheduler.done, false)
        r.scheduler.hotSwapChild("host", fork("host", source), { fresh: true, deferStart: true })
        assert.equal(r.compositor.seekTo(500, { settle: false }), true)
        assert.equal(r.compositor.playhead, 500)
        assert.equal(r.scheduler.done, false)
        assert.equal(r.scheduler.isSettledThrough(500), true)
        r.compositor.dispose()
    })

    test("settle:false crosses an active catch without settling it and stays silent on beats/pass", () => {
        let passes = 0
        let beats = 0
        const r = display("fw 1\nwait 1\nfw 1", {}, {
            onPass: () => { passes++ },
            onBeat: () => { beats++ },
        })
        let settled = 0
        const fakeCatch = {
            eligible: 500,
            instant: 500,
            breakpointHit: false,
            settle() { settled++ },
        }
        r.compositor.watchCatch(fakeCatch)
        r.compositor.seekTo(1200, { settle: false })
        assert.equal(r.scheduler.done, true, "observation seek drives past the catch")
        assert.equal(settled, 0, "observation seek never settles catches")
        assert.equal(passes, 0, "observation seek suppresses onPass observers")
        assert.equal(beats, 0, "observation seek suppresses onBeat observers")
        r.compositor.dispose()
    })
})

describe("naturalEndMs — write-once logical completion decoupled from seek horizon", () => {
    const turtleOf = (r) => ({ scheduler: r.scheduler, compositor: r.compositor })

    test("1. finishing naturally mints naturalEndMs === play.ms and stays null while running", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, null, "unfinished walk has null naturalEndMs")

        r.compositor.seekTo(1000)
        const play = playOf(turtleOf(r), "host")
        assert.equal(play.done, true)
        assert.equal(play.ms, 1000)
        assert.equal(play.naturalEndMs, 1000)
        r.compositor.dispose()
    })

    test("2. seeking past the walk's end keeps naturalEndMs at 1000 even when scheduler.end moves to 5000", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.seekTo(5000, { settle: false })
        const play = playOf(turtleOf(r), "host")
        assert.equal(play.done, true)
        assert.equal(r.scheduler.end, 5000, "scheduler.end still marks the wall/seek proof tick")
        assert.equal(play.naturalEndMs, 1000, "naturalEndMs records the walk's true 1000ms logical finish")
        r.compositor.dispose()
    })

    test("3. seeking backward or forward after a natural finish never re-seeds naturalEndMs", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.seekTo(1000)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 1000)

        r.compositor.beginPlay()
        r.compositor.seekTo(500, { settle: false })
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 1000, "backward seek on same incarnation preserves naturalEndMs")

        r.compositor.seekTo(5000, { settle: false })
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 1000, "subsequent forward seek never overwrites naturalEndMs")
        r.compositor.dispose()
    })

    test("4. replay mints a fresh incarnation with no leak from the old naturalEndMs", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.compositor.seekTo(1000)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 1000)

        r.compositor.beginPlay()
        r.scheduler.hotSwapChild("host", fork("host", "fw 1\nwait 2\nfw 1"), { fresh: true, deferStart: true })
        r.compositor.seekTo(500, { settle: false })
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, null, "new unfinished incarnation does not inherit old naturalEndMs")

        r.compositor.seekTo(5000, { settle: false })
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 2000, "new incarnation mints its own 2000ms naturalEndMs")
        r.compositor.dispose()
    })

    test("5. a faulted walk never mints naturalEndMs", () => {
        const r = display("wait 0.5\nnope")
        r.compositor.advance(0)
        r.compositor.seekTo(1000, { settle: false })
        const play = playOf(turtleOf(r), "host")
        assert.equal(play.done, true)
        assert.equal(play.phase, "fault")
        assert.equal(play.naturalEndMs, null)
        r.compositor.dispose()
    })

    test("6. a bound Physis carrier advances lastEventAt past initial settlement so naturalEndMs reflects the carrier end", () => {
        const r = display("let A")
        r.compositor.advance(0)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 0, "settled host initially completes at 0ms")

        const host = r.scheduler.root.children.get("host")
        const A = host.children.get("A")
        const bound = r.scheduler.carriers.bind(A, {
            model: Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow }),
            system: createFreeRotorSystem({ inertia: [2, 2, 1] }),
            Lb: [0.4, 0.2, 5],
            at: 0,
            chunkSec: 0.5,
            stepSec: 0.01,
            untilMs: 2000,
        })
        assert.equal(bound.ok, true)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, null, "carrier in flight keeps play non-quiescent")

        r.compositor.seekTo(5000, { settle: false })
        const play = playOf(turtleOf(r), "host")
        assert.equal(play.done, true)
        assert.equal(r.scheduler.end, 5000)
        assert.equal(play.naturalEndMs, 2000, "carrier closing at 2000ms sets naturalEndMs to 2000, not 0 or 5000")
        r.compositor.dispose()
    })
})

describe("scheduler.withDrivePermit — scoped drive while held stays uninterrupted", () => {
    const turtleOf = (r) => ({ scheduler: r.scheduler, compositor: r.compositor })

    test("drives execution inside the scope while scheduler.held remains true and restores block on exit or throw", () => {
        const r = display("fw 1\nwait 1\nfw 1")
        r.compositor.advance(0)
        r.scheduler.held = true

        assert.equal(r.scheduler.tick(500), false, "held scheduler refuses unpermitted ticks")
        assert.equal(r.scheduler.done, false)

        let heldDuringDrive = null
        r.scheduler.withDrivePermit(() => {
            heldDuringDrive = r.scheduler.held
            while (!r.scheduler.done && r.scheduler.tick(1000)) {}
        })
        assert.equal(heldDuringDrive, true, "scheduler.held never flickers false during withDrivePermit")
        assert.equal(r.scheduler.held, true, "scheduler.held remains true after withDrivePermit")
        assert.equal(r.scheduler.done, true)
        assert.equal(playOf(turtleOf(r), "host").naturalEndMs, 1000)

        const r2 = display("fw 1\nwait 1\nfw 1")
        r2.compositor.advance(0)
        r2.scheduler.held = true
        assert.throws(() => {
            r2.scheduler.withDrivePermit(() => { throw new Error("boom") })
        }, /boom/)
        assert.equal(r2.scheduler.held, true)
        assert.equal(r2.scheduler.tick(1000), false, "permit is revoked even when fn throws")
        assert.equal(r2.scheduler.done, false)

        r.compositor.dispose()
        r2.compositor.dispose()
    })
})


