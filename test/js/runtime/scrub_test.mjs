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
        r.compositor.setHeld(true)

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
        r2.compositor.setHeld(true)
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

describe("certified settled-interval backward observation — monotonic H, pure projection", () => {
    const spyHead = () => {
        const heads = new Map()
        return {
            heads,
            createHead: (group) => {
                const state = { pos: null, rot: null, visible: false, turtleGroup: new Group() }
                group.add(state.turtleGroup)
                heads.set(group, state)
                return {
                    turtleGroup: state.turtleGroup,
                    show() { state.visible = true; state.turtleGroup.visible = true },
                    hide() { state.visible = false; state.turtleGroup.visible = false },
                    update(pos, rot) { state.pos = [...pos]; state.rot = rot },
                    position() { return state.pos ? new Vector3(...state.pos) : null },
                    scale() {},
                    dispose() {},
                }
            },
        }
    }

    const closeVec = (a, b, eps = 1e-6) =>
        a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps)

    const takeHold = (compositor, id = 1) => {
        const token = { id, witness: () => true }
        assert.equal(compositor.hold(token), true)
        return token
    }

    test("refuses backward seek without both quiet:true and a live matching lease", () => {
        const r = display("speed 10\nfw 10")
        r.compositor.seekTo(800)
        assert.equal(r.compositor.seekTo(300), false)
        assert.equal(r.compositor.seekTo(300, { quiet: true }), false)

        const token = takeHold(r.compositor, 7)
        assert.equal(r.compositor.seekTo(300, { lease: token.id }), false, "quiet:false refuses backward seek")
        assert.equal(r.compositor.seekTo(300, { lease: token.id + 99, quiet: true }), false, "wrong lease refuses")
        assert.equal(r.compositor.observing, false)
        assert.equal(r.compositor.playhead, 800)

        assert.equal(r.compositor.seekTo(300, { lease: token.id, quiet: true }), true)
        assert.equal(r.compositor.observing, true)
        assert.equal(r.compositor.observedAt, 300)
        assert.equal(r.compositor.playhead, 800)

        assert.equal(r.compositor.releaseHold(token), true)
        assert.equal(r.compositor.seekTo(200, { lease: token.id, quiet: true }), false, "revoked lease refuses")
        r.compositor.dispose()
    })

    test("keeps H monotonic with zero ticks, beats, passes, catches, or revision mutations", () => {
        let passes = 0, beats = 0, sunk = 0, settled = 0
        const r = display("speed 10\nfw 10", {}, {
            onPass: () => { passes++ },
            onBeat: () => { beats++ },
        })
        r.compositor.seekTo(800)
        const token = takeHold(r.compositor)
        const stopCatch = r.compositor.watchCatch({
            eligible: 500,
            instant: 500,
            breakpointHit: false,
            sink() { sunk++ },
            settle() { settled++ },
        })
        const revMotion = r.scheduler.motionRevision
        const revLaws = r.scheduler.laws.version
        const passesBefore = passes
        const beatsBefore = beats
        let ticks = 0
        const origTick = r.scheduler.tick
        r.scheduler.tick = function (...args) { ticks++; return origTick.apply(this, args) }
        try {
            const reached = playOf(r, "host")
            for (const target of [200, 600, 0, 450, 799]) {
                assert.equal(r.compositor.seekTo(target, { lease: token.id, quiet: true }), true)
                assert.equal(r.compositor.playhead, 800, "H is monotonic")
                assert.equal(r.scheduler.lastTickTime, 800, "scheduler.lastTickTime stays at H")
                assert.equal(r.compositor.observedAt, target)
                const play = playOf(r, "host")
                assert.equal(play.visibleMs, target)
                assert.equal(play.ms, 800)
                assert.equal(reached.visibleMs, 800, "earlier readings are not live handles")
                assert.equal(r.compositor.observing, true)
            }
        } finally {
            r.scheduler.tick = origTick
            stopCatch()
        }
        assert.equal(ticks, 0, "certified backward observation never ticks the scheduler")
        assert.equal(passes, passesBefore, "never emits onPass")
        assert.equal(beats, beatsBefore, "never emits onBeat")
        assert.equal(sunk, 0, "never feeds catches")
        assert.equal(settled, 0, "never settles catches")
        assert.equal(r.scheduler.motionRevision, revMotion)
        assert.equal(r.scheduler.laws.version, revLaws)
        r.compositor.dispose()
    })

    test("active flight visuals (head, live ink, child pose, signature) match fresh replay to obsT", () => {
        const source = "speed 10\nfw 10\nas Child do\n  speed 90\n  rt 90\nend"
        const h1 = spyHead()
        const h2 = spyHead()
        const live = display(source, {}, { createHead: h1.createHead })
        const fresh = display(source, {}, { createHead: h2.createHead })

        live.compositor.seekTo(800)
        const sig800 = live.compositor.visibleInkSignature()
        const segs800 = live.compositor.visibleInkSegments()
        const token = takeHold(live.compositor)
        assert.equal(live.compositor.seekTo(300, { lease: token.id, quiet: true }), true)
        const sig300 = live.compositor.visibleInkSignature()
        assert.notEqual(sig300, sig800, "visibleInkSignature changes with obsT")
        assert.equal(sig300.includes("|obs:300"), true)

        fresh.compositor.seekTo(300)

        const liveSegs = live.compositor.visibleInkSegments()
        const freshSegs = fresh.compositor.visibleInkSegments()
        assert.equal(liveSegs.length, freshSegs.length)
        assert.ok(liveSegs.length > 0, "active linear flight exposes live tip segment")
        for (let i = 0; i < liveSegs.length; i++) {
            assert.ok(closeVec(liveSegs[i][0], freshSegs[i][0]), `seg ${i} start matches fresh`)
            assert.ok(closeVec(liveSegs[i][1], freshSegs[i][1]), `seg ${i} end matches fresh`)
        }

        const liveHostHead = [...h1.heads.values()][0]
        const freshHostHead = [...h2.heads.values()][0]
        assert.ok(closeVec(liveHostHead.pos, freshHostHead.pos), "head position matches fresh replay at obsT")
        assert.ok(Math.abs(liveHostHead.pos[0] - 3) < 1e-6)

        assert.equal(live.compositor.seekTo(0, { lease: token.id, quiet: true }), true)
        assert.equal(live.compositor.visibleInkSegments().length, 0, "at t0 live tip hides cleanly")

        assert.equal(live.compositor.seekTo(800, { lease: token.id, quiet: true }), true)
        assert.equal(live.compositor.observing, false)
        assert.equal(live.compositor.visibleInkSignature().includes("|obs:"), false, "returning to H clears obs tag")
        const restoredSegs = live.compositor.visibleInkSegments()
        assert.equal(restoredSegs.length, segs800.length)
        for (let i = 0; i < segs800.length; i++) {
            assert.ok(closeVec(restoredSegs[i][0], segs800[i][0]))
            assert.ok(closeVec(restoredSegs[i][1], segs800[i][1]))
        }

        live.compositor.dispose()
        fresh.compositor.dispose()
    })

    test("Physis epoch carrier certifies inside active chunk and refuses across chunk boundary", () => {
        const setup = () => {
            const r = display("let A")
            r.compositor.advance(0)
            const A = r.scheduler.root.children.get("host").children.get("A")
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
            return { ...r, A }
        }

        const live = setup()
        const fresh = setup()
        live.compositor.seekTo(400)
        assert.deepEqual(live.scheduler.settledIntervalThrough(400), { from: 0, to: 400 })
        const token = takeHold(live.compositor)
        assert.equal(live.compositor.seekTo(150, { lease: token.id, quiet: true }), true)
        assert.equal(live.scheduler.carriers.has(live.A), true, "carrier remains bound")

        fresh.compositor.seekTo(150)
        const pLive = live.scheduler.poseAt(live.A, live.compositor.observedAt)
        const pFresh = fresh.scheduler.poseAt(fresh.A, fresh.compositor.playhead)
        assert.ok(closeVec(pLive.position, pFresh.position))
        assert.ok(closeVec(
            [pLive.rotation.w, pLive.rotation.x, pLive.rotation.y, pLive.rotation.z],
            [pFresh.rotation.w, pFresh.rotation.x, pFresh.rotation.y, pFresh.rotation.z],
        ))

        assert.equal(live.compositor.seekTo(800, { lease: token.id, quiet: true }), true)
        const secondChunk = live.scheduler.settledIntervalThrough(800)
        assert.deepEqual(secondChunk, { from: 500, to: 800 })
        assert.equal(live.compositor.seekTo(600, { lease: token.id, quiet: true }), true, "inside second chunk succeeds")
        assert.equal(live.compositor.seekTo(400, { lease: token.id, quiet: true }), false, "crossing chunk boundary at 500 refuses")
        assert.equal(live.compositor.observedAt, 600, "refused seek leaves current observation untouched")

        live.compositor.dispose()
        fresh.compositor.dispose()
    })

    test("counterexamples: causal events, impure curves, hand moves, sibling joins, and mid-observation mutations", () => {
        // 1. Causal event floor
        const r1 = display("fw 10\nwait 0.4\nfw 5\nwait 0.6\nfw 2")
        r1.compositor.seekTo(700)
        assert.deepEqual(r1.scheduler.settledIntervalThrough(700), { from: 400, to: 700 })
        const t1 = takeHold(r1.compositor)
        assert.equal(r1.compositor.seekTo(400, { lease: t1.id, quiet: true }), true)
        assert.equal(r1.compositor.seekTo(399, { lease: t1.id, quiet: true }), false)
        r1.compositor.dispose()

        // 2. Impure curve flow
        const r2 = display("wait 2")
        r2.compositor.seekTo(500)
        const host2 = r2.scheduler.root.children.get("host")
        host2.inFlight = {
            kind: "curve",
            pureSampler: false,
            t0: 0,
            t1: 1000,
            poseAt: () => SE3.identity(),
        }
        assert.equal(r2.scheduler.settledIntervalThrough(500), null)
        const t2 = takeHold(r2.compositor)
        assert.equal(r2.compositor.seekTo(200, { lease: t2.id, quiet: true }), false)
        host2.inFlight = null
        r2.compositor.dispose()

        // 3. Hand requestMotion bumps settled floor and invalidates active observation
        const r3 = display("let B\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r3.compositor.seekTo(500)
        const t3 = takeHold(r3.compositor)
        assert.equal(r3.compositor.seekTo(200, { lease: t3.id, quiet: true }), true)
        assert.equal(r3.compositor.observing, true)
        const B = r3.scheduler.root.children.get("host").children.get("B")
        const accepted = r3.scheduler.requestMotion(B, { rotation: SE3.identity().rotation, position: [4, 0, 0] }, r3.scheduler.motionRevision)
        assert.equal(accepted.kind, "accept")
        r3.compositor.flush()
        assert.equal(r3.compositor.observing, false, "external mutation invalidates obsT immediately")
        assert.equal(r3.compositor.seekTo(200, { lease: t3.id, quiet: true }), false, "settled floor blocks pre-mutation target")
        r3.compositor.dispose()

        // 4. Sibling hotSwap bumps settled floor & logicalBirth
        const r4 = display("wait 2")
        r4.compositor.seekTo(500)
        r4.scheduler.hotSwapChild("sib", fork("sib", "wait 2"))
        r4.compositor.seekTo(700)
        const interval4 = r4.scheduler.settledIntervalThrough(700)
        assert.deepEqual(interval4, { from: 500, to: 700 })
        const t4 = takeHold(r4.compositor)
        assert.equal(r4.compositor.seekTo(600, { lease: t4.id, quiet: true }), true)
        assert.equal(r4.compositor.seekTo(400, { lease: t4.id, quiet: true }), false)
        r4.compositor.dispose()
    })

    for (const inspect of [true, false]) {
        test(`pending derived work ends the admission even after draining (read first: ${inspect})`, t => {
            const r = display("wait 2")
            const { scheduler, compositor } = r
            t.after(() => compositor.dispose())
            compositor.seekTo(800)
            const lease = takeHold(compositor).id
            const host = scheduler.root.children.get("host")
            scheduler.readouts.register(host.id, "probe", {
                scope: host, capture: () => 7, build: value => value,
            })
            assert.ok(compositor.seekTo(200, { lease, quiet: true }))
            scheduler.readouts.recompute()
            if (inspect) {
                assert.equal(scheduler.settledIntervalThrough(800), null)
                assert.equal(playOf(r, "host").visibleMs, 800)
                assert.equal(compositor.observedAt, 800)
                assert.equal(compositor.observing, false)
            }
            scheduler.readouts.drain()
            assert.equal(compositor.observedAt, 800, "draining cannot restore the old view")
            assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        })
        test(`revocation cannot turn into catch-up on release (read first: ${inspect})`, t => {
            const { compositor } = display("wait 2")
            t.after(() => compositor.dispose())
            let standing = true
            const token = { id: 1, witness: () => standing }
            compositor.seekTo(800)
            assert.ok(compositor.hold(token))
            assert.ok(compositor.seekTo(200, { lease: token.id, quiet: true }))
            standing = false
            if (inspect) {
                assert.equal(compositor.observedAt, 800)
                assert.equal(compositor.observing, false)
            }
            compositor.releaseHold(token)
            compositor.advance(100)
            assert.equal(compositor.observedAt, 800)
        })
    }

    test("one settled interval supports many distinct samples without rewalking the world", t => {
        const { scheduler, compositor } = display("speed 10\nfw 10")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        let scans = 0
        const inspect = scheduler.settledIntervalThrough
        scheduler.settledIntervalThrough = h => { scans++; return inspect(h) }
        const seen = new Set()
        for (const at of [300, 0, 700, 300]) {
            assert.ok(compositor.seekTo(at, { lease, quiet: true }))
            const view = compositor.observation
            assert.equal(view.at, at)
            assert.equal(compositor.observation, view)
            seen.add(view)
        }
        assert.equal(seen.size, 4)
        assert.equal(scans, 1)
    })
    test("an unarmed release can make deferred work due without publishing any ink", t => {
        const { scheduler, compositor } = display("wait 0.4\nfw 1\nwait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(200)
        const release = scheduler.defer(scheduler.root.children.get("host"))
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        release({ armed: false })
        assert.equal(scheduler.settledIntervalThrough(800), null)
        assert.equal(compositor.observedAt, 800)
    })

    test("a causal readout change retires the sample; a display projection cannot", t => {
        const { scheduler, compositor } = display("speed 10\nfw 10")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        const view = compositor.observation
        scheduler.projectDisplayAt(200)
        scheduler.projectDisplayAt(950)
        assert.equal(scheduler.time.current, 800)
        assert.equal(compositor.observation, view)
        scheduler.readouts.register(scheduler.root.id, "new", () => 1)
        assert.equal(compositor.observation, null)
    })
    test("a newly admitted value belongs to the reached instant, not the old drawing", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        scheduler.bindings.bindStatic(scheduler.root.children.get("host"), "distance", 17)
        assert.equal(compositor.observedAt, 800)
        assert.equal(compositor.seekTo(200, { lease, quiet: true }), false)
    })
    test("a write during measurement defeats the unfinished proof, not just the previous one", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = scheduler.root.children.get("host")
        const inspect = scheduler.settledIntervalThrough
        scheduler.settledIntervalThrough = horizon => {
            const span = inspect(horizon)
            scheduler.settledIntervalThrough = inspect
            scheduler.bindings.bindStatic(host, "distance", 17)
            return span
        }
        assert.equal(scheduler.admitObservation(200, 800), null)
        assert.equal(scheduler.admitObservation(200, 800), null)
        assert.ok(scheduler.admitObservation(800, 800))
    })
    test("a law changes the earliest legal instant even when its old value is restored", t => {
        const { scheduler, compositor } = display("let A\nwait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        const seek = at => compositor.seekTo(at, { lease, quiet: true })
        assert.ok(seek(200))
        const before = compositor.observation
        assert.equal(scheduler.laws.retract("absent"), "noop")
        assert.equal(compositor.observation, before)
        const host = scheduler.root.children.get("host")
        const A = host.children.get("A")
        scheduler.laws.apply({ address: "radius", feature: "distance", owner: "rule",
            endpoints: [host.id, A.id], frame: host.id, scope: host.id, predicate: 0 })
        scheduler.laws.retract("rule")
        assert.equal(compositor.observedAt, 800)
        assert.equal(seek(200), false, "a fresh certificate cannot cross the write either")
        assert.ok(seek(900))
        assert.ok(seek(800))
    })

    test("a pose changes history at the write, not when deferred listeners run", t => {
        const { scheduler, compositor } = display("let A\nwait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        const seek = at => compositor.seekTo(at, { lease, quiet: true })
        assert.ok(seek(200))
        const A = scheduler.root.children.get("host").children.get("A")
        const notify = A.transform.swapDeferred(pose => ({ ...pose, position: [1, 2, 0] }))
        assert.equal(compositor.observedAt, 800)
        assert.equal(seek(799), false)
        assert.ok(seek(900))
        assert.ok(seek(800))
        const after = compositor.observation
        notify()
        assert.equal(compositor.observation, after, "delivery is not a second change of pose")
    })

    test("a second readout cannot observe a historical view during an unsettled computation", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = scheduler.root.children.get("host")
        const { readouts } = scheduler
        readouts.register(host.id, "first", { scope: host, capture: () => 7, build: x => x })
        let inside = null
        readouts.register(host.id, "second", {
            scope: host,
            capture() {
                inside = [readouts.hasPending(), compositor.observedAt, scheduler.admitObservation(200, 800)]
                return 8
            },
            build: x => x,
        })
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        readouts.recompute()
        assert.deepEqual(inside, [true, 800, null])
    })
    test("even the first readout cannot certify a cut while answers are being rebuilt", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = scheduler.root.children.get("host")
        let during
        scheduler.readouts.register(host.id, "probe", () => {
            during = scheduler.admitObservation(200, 800)
            return 7
        })
        scheduler.readouts.recompute()
        assert.equal(during, null)
        assert.ok(scheduler.admitObservation(200, 800))
    })
    test("release of a registered readout ends the sampled view without a changed answer", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        const host = scheduler.root.children.get("host")
        scheduler.readouts.register(host.id, "probe", () => 7)
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        scheduler.readouts.release(host.id)
        assert.equal(compositor.observedAt, 800)
    })
    test("a new play retires all prior certificates and starts with no inherited barrier", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        scheduler.bindings.bindStatic(scheduler.root.children.get("host"), "size", 12)
        const proof = scheduler.admitObservation(800, 800)
        assert.ok(proof.covers(800))
        assert.equal(proof.covers(799), false)
        compositor.beginPlay()
        assert.equal(proof.covers(800), false)
        assert.deepEqual(scheduler.settledIntervalThrough(0), { from: 0, to: 0 })
    })
    test("a fresh seat alone does not reset the causal clock or its admission floor", t => {
        const { compositor, scheduler } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        scheduler.hotSwapChild("host", fork("host", "wait 3"), { fresh: true })
        compositor.flush()
        assert.equal(scheduler.lastTickTime, 800)
        assert.equal(scheduler.admitObservation(200, 800), null)
        const proof = scheduler.admitObservation(800, 800)
        assert.ok(proof)
        assert.equal(proof.covers(800, 900), false)
    })

    test("a parked installation prevents a cut even if its parent is resting", t => {
        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        assert.ok(scheduler.atCut)
        const host = scheduler.root.children.get("host")
        host.installations = new Map([["site", { frame: { midInstant: true, children: new Map() } }]])
        assert.equal(scheduler.atCut, false)
    })

    test("sampling both a live and an older mark neither consumes paper nor revokes the interval", t => {
        const { scheduler, compositor } = display("let B\nlet V = [80, B.x, 0]\nas B do\n speed 10\n fw 10\nend\nwait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const proof = scheduler.admitObservation(200, 800)
        assert.ok(proof)
        const host = scheduler.root.children.get("host")
        const version = host.sheet.version
        for (const ms of [200, 800, 200]) {
            assert.equal(scheduler.projectDisplayAt(ms).get(host).get('vector:V').to[1], ms / 100)
            assert.equal(host.sheet.version, version)
            assert.equal(host.sheet.pending, null)
            assert.ok(proof.covers(200))
        }
    })
    test("a direct sheet deposit at the reached instant fences earlier views even after delivery", t => {
        for (const root of [true, false]) {
            const { scheduler, compositor } = display("wait 2")
            t.after(() => compositor.dispose())
            compositor.seekTo(800)
            const sheet = root ? scheduler.root : scheduler.root.children.get("host")
            assert.ok(scheduler.admitObservation(200, 800))
            sheet.channel.put({ type: "path", sourceId: sheet.id, points: [[0,0,0], [2,2,0]], color: "#00ff00", thickness: 1 })
            assert.equal(scheduler.admitObservation(800, 800), null)
            compositor.flush()
            assert.equal(scheduler.admitObservation(200, 800), null)
            assert.ok(scheduler.admitObservation(800, 800))
        }
    })
    test("queued ink closes the view before the next quiet pass could swallow it", t => {
        let beats = 0
        const { scheduler, compositor } = display("wait 2", {}, { onBeat: () => beats++ })
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const lease = takeHold(compositor).id
        assert.ok(compositor.seekTo(200, { lease, quiet: true }))
        const host = scheduler.root.children.get("host")
        const before = beats
        host.channel.put({ type: "beat", ambientId: host.id })
        assert.equal(compositor.observedAt, 800)
        compositor.flush()
        assert.equal(beats, before + 1)
    })
    test("resumed observation is not inherited by an unrelated hold or a flag", t => {
        for (const flag of [false, true]) {
            const { compositor } = display("wait 2")
            t.after(() => compositor.dispose())
            compositor.seekTo(800)
            const token = takeHold(compositor)
            assert.ok(compositor.seekTo(200, { lease: token.id, quiet: true }))
            compositor.releaseHold(token)
            assert.equal(compositor.observedAt, 200)
            if (flag) compositor.setHeld(true)
            else takeHold(compositor, 2)
            assert.equal(compositor.observedAt, 800)
        }
    })
    test("DVR catch-up on releaseHold advances obsT smoothly to H and carries overshoot into H", () => {
        const r = display("speed 10\nfw 10")
        r.compositor.seekTo(500)
        const token = takeHold(r.compositor)
        assert.equal(r.compositor.seekTo(440, { lease: token.id, quiet: true }), true)
        assert.equal(r.compositor.releaseHold(token), true)

        r.compositor.advance(1000)
        assert.equal(r.compositor.observedAt, 440, "first frame takes zero wall credit")
        assert.equal(r.compositor.playhead, 500)
        assert.equal(r.compositor.observing, true)

        r.compositor.advance(1030)
        assert.equal(r.compositor.observedAt, 470)
        assert.equal(r.compositor.playhead, 500)
        assert.equal(r.compositor.observing, true)

        r.compositor.advance(1080)
        assert.equal(r.compositor.observing, false, "crossing H clears observation")
        assert.equal(r.compositor.playhead, 520, "extra 20ms carries seamlessly into H")
        assert.equal(r.compositor.observedAt, 520)
        assert.equal(r.scheduler.lastTickTime, 520)
        r.compositor.dispose()
    })

    test("observation never pollutes causal playhead (time.current), invalidates immediately before flush, and resets cleanly on beginPlay", () => {
        // 1. Causal playhead isolation: peekReading basis at H stays valid while observing obsT < H
        const r1 = display("speed 10\nfw 10")
        r1.compositor.seekTo(600)
        const host1 = r1.scheduler.root.children.get("host")
        const peek = r1.scheduler.peekReading(host1, 600)
        assert.equal(peek.ok, true)
        const t1 = takeHold(r1.compositor)
        assert.equal(r1.compositor.seekTo(200, { lease: t1.id, quiet: true }), true)
        assert.equal(r1.compositor.observedAt, 200)
        assert.equal(r1.scheduler.time.current, 600, "observation never mutates causal time.current")
        const verdict = r1.scheduler.validateReadingBasis(peek.basis)
        assert.equal(verdict.valid, true)
        assert.equal(verdict.atCurrentInstant, true, "basis at H remains valid while observing obsT")
        assert.equal(verdict.reason, null)
        r1.compositor.dispose()

        // 2. External mutations immediately clear observing/observedAt before flush/advance
        const r2 = display("let B\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r2.compositor.seekTo(500)
        const t2 = takeHold(r2.compositor)
        assert.equal(r2.compositor.seekTo(200, { lease: t2.id, quiet: true }), true)
        assert.equal(r2.compositor.observing, true)
        const B = r2.scheduler.root.children.get("host").children.get("B")
        assert.equal(
            r2.scheduler.requestMotion(B, { rotation: SE3.identity().rotation, position: [3, 0, 0] }, r2.scheduler.motionRevision).kind,
            "accept",
        )
        assert.equal(r2.compositor.observing, false, "observing flips immediately before flush()")
        assert.equal(r2.compositor.observedAt, 500, "observedAt returns H immediately before flush()")
        r2.compositor.dispose()

        // 3. carriers.unbind stamps settled floor and invalidates active observation immediately
        const r3 = display("let A")
        r3.compositor.advance(0)
        const A = r3.scheduler.root.children.get("host").children.get("A")
        assert.equal(r3.scheduler.carriers.bind(A, {
            model: Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow }),
            system: createFreeRotorSystem({ inertia: [2, 2, 1] }),
            Lb: [0.4, 0.2, 5],
            at: 0,
            chunkSec: 0.5,
            stepSec: 0.01,
            untilMs: 2000,
        }).ok, true)
        r3.compositor.seekTo(400)
        const t3 = takeHold(r3.compositor)
        assert.equal(r3.compositor.seekTo(150, { lease: t3.id, quiet: true }), true)
        assert.equal(r3.compositor.observing, true)
        assert.equal(r3.scheduler.carriers.unbind(A), true)
        assert.equal(r3.compositor.observing, false, "unbind invalidates observation before flush()")
        assert.equal(r3.compositor.observedAt, 400)
        assert.equal(r3.compositor.seekTo(150, { lease: t3.id, quiet: true }), false, "unbind bumps settled floor")
        r3.compositor.dispose()

        const r4 = display("fw 10\nwait 0.4\nfw 5")
        r4.compositor.seekTo(600)
        assert.ok(r4.scheduler.time.frontier >= 400)
        r4.compositor.beginPlay()
        assert.equal(r4.scheduler.time.frontier, 0)
        assert.equal(r4.scheduler.time.current, 0)
        assert.equal(r4.scheduler.lastTickTime, 0)
        r4.compositor.dispose()
    })
})


