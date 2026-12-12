// The stage's one hold is a lease on ONE play, and the runtime ends it.
// (id:nav-core-sill, id:host-run-pause)
//
// The old seam let the dial's paint release the hold. A same-slot replacement or
// a new sibling then left scheduler.held true, so the successor was born paused;
// nothing but a painter could end it. These tests hold and mutate with NO paint
// and no HUD: the runtime must release on the seat edge, and a stale lease must
// not touch a successor's hold.
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { at, buildWorld, fork, worldOf } from "../laws/harness.mjs"
import { currentPlay, holdPlay, holdsPlay, playOf, releasePlay, seatOf } from "../../../assets/js/turtling/playback.js"
import { createDial } from "../../../assets/js/hooks/shell/dial.js"
import { controlsOf } from "../../../assets/js/nerve/controls.js"

const stage = () => ({
    scene: {}, camera: {}, materials: new Map(),
    requestRender() {}, viewOffset: () => SE3.identity(),
})

function rig(source = "fw 10\nwait 1\nfw 5") {
    const scheduler = buildWorld()
    const compositor = createCompositor(scheduler, stage(), { focus: { kindled: null } })
    const turtle = { scheduler, compositor }
    // Exactly what Turtle._ensureScheduler wires: a seat edge re-asks the lease.
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    scheduler.hotSwapChild("A", fork("A", source))
    // The meta root's own generator ends on the first tick; settle it so each test's
    // clock starts from a world with only the seat in it.
    scheduler.tick(0)
    return { turtle, scheduler, compositor }
}

const pause = (turtle) => {
    const before = playOf(turtle, "A")
    assert.ok(before, "the seat reads")
    const lease = holdPlay(turtle, before)
    assert.ok(lease != null, "a solo, unfinished play can be held")
    return { play: playOf(turtle, "A"), lease }   // the held reading names the lease
}

describe("the reading is derived, not remembered", () => {
    test("a finished play keeps its elapsed time while the tick clock moves", () => {
        const { turtle, scheduler } = rig("fw 10\nwait 0.2\nfw 5")
        scheduler.tick(0)
        scheduler.tick(200)
        assert.equal(scheduler.done, true)
        const end = playOf(turtle, "A")
        assert.equal(end.phase, "finished")

        scheduler.lastTickTime = 9000      // an idle/camera frame moved the tick clock
        scheduler.tick(9000)
        assert.equal(playOf(turtle, "A").ms, end.ms, "the settled clock survives idle work")
    })

    test("a terminal frame fault is reported; a notice is not", () => {
        const { turtle, scheduler } = rig("wait 0.1\nnope")
        scheduler.tick(0)
        scheduler.tick(100)
        assert.equal(scheduler.done, true)
        assert.equal(playOf(turtle, "A").phase, "fault")
    })

    test("a finished play keeps its elapsed time while a sibling seats, ticks, and leaves", () => {
        const { turtle, scheduler } = rig("fw 10\nwait 0.2\nfw 5")
        scheduler.tick(0)
        scheduler.tick(200)
        assert.equal(playOf(turtle, "A").phase, "finished")
        assert.equal(playOf(turtle, "A").ms, 200)

        scheduler.hotSwapChild("B", fork("B", "wait 1.6\nfw 100"))
        scheduler.tick(1000)
        assert.equal(playOf(turtle, "A").phase, "finished")
        assert.equal(playOf(turtle, "A").ms, 200, "a running sibling cannot advance a settled play's clock")
        assert.equal(playOf(turtle, "A").alone, false, "shared stage still gates stage-wide holds")

        scheduler.tick(2000)
        scheduler.removeChild("B")
        scheduler.tick(2000)
        assert.equal(playOf(turtle, "A").ms, 200, "closing the sibling leaves the settled play at its own end")
    })

    test("a faulted play keeps its fault instant while a sibling runs", () => {
        const { turtle, scheduler } = rig("wait 0.1\nnope")
        scheduler.tick(0)
        scheduler.tick(100)
        assert.equal(playOf(turtle, "A").phase, "fault")
        assert.equal(playOf(turtle, "A").ms, 100)

        scheduler.hotSwapChild("B", fork("B", "wait 1.5\nfw 50"))
        scheduler.tick(900)
        assert.equal(playOf(turtle, "A").phase, "fault")
        assert.equal(playOf(turtle, "A").ms, 100, "a sibling cannot advance a faulted play's clock")
        assert.equal(playOf(turtle, "A").naturalEndMs, null, "faulted play still withholds naturalEndMs")
    })

    test("a descendant's wait makes the play timed, and a sibling's does not", () => {
        const { turtle, scheduler } = rig("as Kid do\n wait 1\n fw 1\nend\nfw 5")
        assert.equal(playOf(turtle, "A").waited, true, "the root never waits; the kid does")

        scheduler.hotSwapChild("B", fork("B", "fw 1\nwait 9"))
        assert.equal(playOf(turtle, "A").waited, true, "A's own wait still counts")
    })

    test("seatOf is identity only — no live frame, no reading", () => {
        const { turtle, scheduler } = rig()
        const identity = seatOf(turtle, "A")
        assert.deepEqual(Object.keys(identity).sort(), ["id", "run"])
        assert.equal(identity.id, scheduler.root.children.get("A").id)
        assert.equal(seatOf(turtle, "gone"), null)
    })
})

describe("a scoped hold ends at the runtime's edges, with no paint", () => {
    test("the seat replacement releases before it can pause the successor", () => {
        const { turtle, scheduler } = rig()
        pause(turtle)
        assert.equal(scheduler.held, true)

        scheduler.hotSwapChild("A", fork("A", "fw 3\nwait 0.5\nfw 4"))
        assert.equal(scheduler.held, false, "a replaced play does not inherit the pause")

        scheduler.tick(10_000)
        assert.equal(scheduler.done, true, "the successor ran to its own end")
    })

    test("a second root arriving while held ends the solo play's pause", () => {
        const { turtle, scheduler } = rig()
        pause(turtle)
        scheduler.hotSwapChild("B", fork("B", "fw 1\nwait 1\nfw 2"))
        assert.equal(scheduler.held, false, "the stage is shared; one play cannot be paused alone")
    })

    test("removing the held seat releases the hold — the reachable end while held", () => {
        // A hold stops drive work, so a held play finishes through a tree change, not
        // a tick. That seat edge is the same one the runtime re-asks.
        const { turtle, scheduler } = rig()
        pause(turtle)
        scheduler.removeChild("A")
        assert.equal(scheduler.held, false)
    })

    test("disposal drops the lease", () => {
        const { turtle, scheduler, compositor } = rig()
        const { lease } = pause(turtle)
        compositor.dispose()
        assert.equal(scheduler.held, false)
        assert.equal(holdsPlay(turtle, lease), false)
    })
})

describe("release is by lease number, never by slot", () => {
    test("a stale release cannot cancel a successor's hold", () => {
        const { turtle, scheduler } = rig()
        const { lease: oldLease } = pause(turtle)
        assert.equal(releasePlay(turtle, oldLease), true)
        assert.equal(scheduler.held, false)

        scheduler.hotSwapChild("A", fork("A", "fw 2\nwait 0.3\nfw 1"))
        const { lease: newLease } = pause(turtle)
        assert.equal(releasePlay(turtle, oldLease), false, "the predecessor's receipt is dead")
        assert.equal(scheduler.held, true, "the successor keeps its own pause")
        assert.equal(holdsPlay(turtle, newLease), true)
    })

    test("a re-taken lease is a new owner; the old receipt refuses", () => {
        const { turtle, scheduler } = rig()
        const { lease: first } = pause(turtle)
        assert.equal(releasePlay(turtle, first), true)
        const { lease: second } = pause(turtle)      // same play, a NEW lease
        assert.notEqual(second, first)
        assert.equal(releasePlay(turtle, first), false, "the earlier lease is not the current one")
        assert.equal(scheduler.held, true)
    })

    test("an explicit host hold is not a scoped lease and is left alone", () => {
        const { turtle, scheduler, compositor } = rig()
        compositor.setHeld(true)         // the flag-only door (host.js)
        const play = playOf(turtle, "A")
        assert.equal(holdPlay(turtle, play), null, "one hold at a time")
        assert.equal(releasePlay(turtle, 1), false)
        assert.equal(releasePlay(turtle, null), false)
        assert.equal(scheduler.held, true, "only its owner releases a flag-only hold")
    })
})

describe("a reading must still describe the world", () => {
    test("a replacement in the same slot retires the painted reading", () => {
        const { turtle, scheduler } = rig()
        const play = playOf(turtle, "A")
        assert.equal(currentPlay(turtle, play), true)
        scheduler.hotSwapChild("A", fork("A", "fw 3\nwait 0.5"))
        assert.equal(currentPlay(turtle, play), false, "same slot is not identity")
    })

    test("a second root retires it, and A→B→A does not revive it", () => {
        const { turtle, scheduler } = rig()
        const play = playOf(turtle, "A")
        scheduler.hotSwapChild("B", fork("B", "fw 1\nwait 1"))
        assert.equal(currentPlay(turtle, play), false, "a shared stage has no single play")

        scheduler.removeChild("B")
        assert.equal(currentPlay(turtle, play), true, "alone again")
        scheduler.hotSwapChild("A", fork("A", "fw 1\nwait 1"))
        assert.equal(currentPlay(turtle, play), false, "A→B→A is a new incarnation of A")
    })

    test("a hold needs the stage to itself and an unfinished play", () => {
        const { turtle, scheduler } = rig()
        scheduler.hotSwapChild("B", fork("B", "fw 1\nwait 1"))
        assert.equal(holdPlay(turtle, playOf(turtle, "A")), null)
        assert.equal(scheduler.held, false)

        const solo = rig("fw 4")
        solo.scheduler.tick(0)
        assert.equal(solo.scheduler.done, true)
        assert.equal(holdPlay(solo.turtle, playOf(solo.turtle, "A")), null)
    })
})

// THE TRANSPORT CONTRACT around a play. Four different questions, four owners:
//
//   selection          names the subject
//   page law           says where that subject may stand
//   runtime            says what stands there now, and whether it can still move
//   admission          says what this reader may do to that exact incarnation
//
// Pause/Continue is a promise about activity this control can actually stop, wherever
// in the play it lives; it needs authority and a solo stage, like Restart, and a live
// receipt always names its own way back. Restart is independent of all of it. Subtree
// quiescence is NOT stage quiescence: `allDone(frame)` walks children, installations and
// comparison debt, while the queued derived-move check lives in `scheduler.done` — and
// neither latches a verb, because the reading is re-derived on every repaint.
// (id:nav-core-sill, id:outer-sill)
const accept = ({ requested }) => ({ accepted: true, transform: requested })

function dialRig(source, { admit = null, second = null } = {}) {
    const scheduler = buildWorld(admit ? { admit } : {})
    const compositor = createCompositor(scheduler, stage(), { focus: { kindled: null } })
    const turtle = { scheduler, compositor }
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    const code = source
    const dial = createDial(turtle, {
        seat: () => ({ slot: "A", name: "A", code }),
        authority: () => true,
        prepareReplay: () => (prepare) => {
            const before = seatOf(turtle, "A")
            scheduler.hotSwapChild("A", fork("A", code), { fresh: true })
            const now = seatOf(turtle, "A")
            prepare?.()
            return now != null && (before == null || now.id !== before.id || now.run !== before.run)
        },
        acted: () => {},
    })
    scheduler.hotSwapChild("A", fork("A", source))
    if (second) scheduler.hotSwapChild("B", fork("B", second))
    scheduler.tick(0)
    return { scheduler, compositor, turtle, dial }
}

const toggleOf = (dial) => controlsOf(dial.read())?.toggle?.verb ?? null

function redrawRig(body) {
    const rig = dialRig(`let control\ndef draw n do\n${body}\nend\nlet answer = draw control.x`)
    const { scheduler } = rig
    const seat = scheduler.root.children.get("A")
    return {
        ...rig, seat,
        answer: () => seat.children.get("answer"),
        moveInput: (x) => assert.equal(scheduler.requestMotion(seat.children.get("control"), at(x),
            scheduler.motionRevision).kind, "accept"),
    }
}

describe("the transport contract around a play", () => {
    test("a paced first leg offers Pause before any motion time is committed", () => {
        const { dial, scheduler } = dialRig("speed 10\nfw 100\nrt 90")
        const frame = scheduler.root.children.get("A")
        assert.equal(frame.elapsedTime, 0)
        assert.equal(controlsOf(dial.read()).toggle?.verb, "Pause")
        assert.equal(dial.read().ms, 0)
        assert.equal(dial.read().pause(), true)
        assert.equal(toggleOf(dial), "Play")
        assert.equal(dial.read().resume(), true)

        scheduler.tick(10_000)
        assert.equal(controlsOf(dial.read()).toggle?.verb, "Replay from beginning")
    })

    test("a speed setting without paced motion does not open the dial", () => {
        const { dial } = dialRig("speed 10\nrt 90")
        assert.equal(dial.read(), null)
    })

    test("a loop with five bare waits offers Replay only after its last second", () => {
        const { dial, scheduler } = dialRig("loop 5 do\n  fw 100\n  rt 90\n  wait\nend")
        for (const t of [1000, 2000, 3000, 4000, 4999]) scheduler.tick(t)
        assert.equal(toggleOf(dial), "Pause")
        scheduler.tick(5000)
        assert.equal(toggleOf(dial), "Replay from beginning")
        assert.equal(dial.read().ms, 5000)
    })

    test("1. only a child animates: the hand may stop it before its first movement", () => {
        const { dial, scheduler } = dialRig("as Kid do\n  wait 0.1\n  speed 2\n  fw 2\nend")
        const start = dial.read()
        assert.ok(start, "the play is depicted while all of its movement is still owed")
        assert.equal(start.phase, "running")
        assert.equal(start.ms, 0, "nothing has visibly moved yet")
        assert.equal(controlsOf(start).toggle.verb, "Pause",
            "the hand stops the only activity there is, wherever the walk put it")
        assert.equal(controlsOf(start).restart.verb, "Restart from beginning")

        assert.equal(start.pause(), true)
        assert.equal(dial.read().phase, "paused")
        assert.equal(toggleOf(dial), "Play", "a live receipt always names its way back")
        assert.equal(dial.read().resume(), true)
        assert.equal(toggleOf(dial), "Pause")

        scheduler.tick(1500)
        scheduler.tick(1600)
        const end = dial.read()
        assert.equal(end.phase, "finished")
        assert.equal(controlsOf(end).toggle.verb, "Replay from beginning",
            "the finished word is the play's, once its own work is out")
        assert.equal(controlsOf(end).restart.verb, "Restart from beginning")
    })

    test("2. a wound in a live play is visible without claiming the walk stopped", () => {
        const { dial, scheduler, turtle } = dialRig("speed 2\nas Kid do\n  nope\nend\nwait 0.05\nfw 4")
        scheduler.tick(100)
        const walking = dial.read()
        assert.equal(walking.phase, "running", "the root is still walking")
        assert.equal(controlsOf(walking).toggle.verb, "Pause", "healthy work stays stoppable")
        assert.equal(playOf(turtle, "A").fault, false, "a standing wound is not stopped transport")
        assert.ok(scheduler.errors.length >= 1, "the wound is still owed to the reader")

        scheduler.tick(2400)
        scheduler.tick(2600)
        const stopped = dial.read()
        assert.equal(stopped.phase, "fault", "the word arrives when the walk is really out of work")
        assert.equal(controlsOf(stopped).toggle.verb, "Execution stopped. Replay from beginning")
    })

    test("3. an owned receipt is offered back, and only it gives the play back", () => {
        const { dial, scheduler, turtle } = dialRig("speed 2\nwait 0.05\nfw 4\nwait 1\nfw 2")
        scheduler.tick(100)
        const before = dial.read()
        assert.equal(controlsOf(before).toggle.verb, "Pause")

        assert.equal(before.pause(), true)
        const held = dial.read()
        assert.equal(held.phase, "paused")
        assert.equal(controlsOf(held).toggle.verb, "Play", "the owner is offered Continue")
        const lease = playOf(turtle, "A").lease
        assert.ok(lease != null, "the play names the receipt it earned")
        assert.equal(holdsPlay(turtle, lease), true)

        assert.equal(before.resume(), false, "a reading that predates the hold cannot give it back")
        assert.equal(scheduler.held, true, "the lease survives the stale gesture")

        assert.equal(dial.read().resume(), true)
        assert.equal(scheduler.held, false)
        assert.equal(toggleOf(dial), "Pause")
    })

    test("4. admission gates the hand, never the depiction", () => {
        const { dial } = dialRig("speed 2\nwait 0.05\nfw 4", { second: "fw 1\nwait 1" })
        const shared = dial.read()
        assert.ok(shared, "a shared stage still depicts this seat's play")
        assert.equal(controlsOf(shared).toggle, null, "no new hold on a shared clock")
        assert.equal(controlsOf(shared).restart, null, "no reset of a shared clock")
        assert.equal(shared.pause(), false, "the hand is refused, and nothing is erased")
        assert.equal(shared.replay(), false)
    })

    test("5. subtree quiescence is not stage quiescence: a queued revision leaves the word finished", () => {
        const { turtle, scheduler } = dialRig("let B\nlet A = (B.x, 100)\nspeed 4\nfw 4", { admit: accept })
        for (const t of [500, 1200, 2000]) scheduler.tick(t)
        assert.equal(playOf(turtle, "A").phase, "finished")

        const seat = scheduler.root.children.get("A")
        const b = seat.children.get("B")
        const out = scheduler.requestMotion(b,
            { rotation: b.transform.deref().rotation, position: [7, 0, 0] }, scheduler.motionRevision)
        assert.equal(out.kind, "accept")
        assert.equal(scheduler.root._derivedMoves.length, 1, "a revision is queued on the stage")
        assert.equal(scheduler.done, false, "the stage is busy while the queue is non-empty")
        assert.equal(playOf(turtle, "A").phase, "finished",
            "the play's word is its subtree, not the stage queue")

        scheduler.tick(2016)
        assert.equal(scheduler.root._derivedMoves.length, 0)
        assert.equal(playOf(turtle, "A").phase, "finished")
    })

    test("a Hand move re-derives a finished figure without restarting the play or clock", () => {
        const { dial, scheduler, seat, answer, moveInput } = redrawRig("  wait 1\n  fw n")
        scheduler.tick(1000)
        const settled = dial.read()
        const run = answer().run
        assert.equal(settled.ms, 1000)
        assert.equal(toggleOf(dial), "Replay from beginning")

        moveInput(2)
        scheduler.tick(1100)
        const active = dial.read()
        assert.equal(active.key, settled.key)
        assert.equal(seat.done, true)
        assert.notEqual(answer().run, run)
        assert.equal(active.ms, 1100)
        assert.equal(toggleOf(dial), "Pause")
        assert.equal(controlsOf(active).restart?.method, "rewind")

        scheduler.tick(2100)
        assert.equal(dial.read().key, settled.key)
        assert.equal(dial.read().ms, 2100)
        assert.equal(toggleOf(dial), "Replay from beginning")
        assert.deepEqual(worldOf(answer()), [2, 0, 0])
    })

    test("a revised figure clears its wound without replacing the top-level play", () => {
        const { dial, scheduler, moveInput } = redrawRig("  when n < 1 do\n    wait 1\n    nope\n  end\n  wait 1")
        scheduler.tick(1000)
        const stopped = dial.read()
        assert.equal(stopped.phase, "fault")
        assert.match(scheduler.errors[0]?.message ?? "", /nope/)

        moveInput(2)
        scheduler.tick(1100)
        assert.equal(dial.read().key, stopped.key)
        assert.equal(toggleOf(dial), "Pause")
        assert.deepEqual(scheduler.errors, [])

        scheduler.tick(2100)
        assert.equal(dial.read().key, stopped.key)
        assert.equal(toggleOf(dial), "Replay from beginning")
        assert.deepEqual(scheduler.errors, [])
    })

    const kidWalk = "as Kid do\n  rt 90\n  wait 2\n  fw 60\nend"

    test("overlapping waits take two seconds; the child can still be paused after the parent ends", () => {
        const { dial, scheduler, turtle } = dialRig(`${kidWalk}\nwait 1\nfw 60`)
        const parent = scheduler.root.children.get("A")
        const kid = parent.children.get("Kid")
        scheduler.tick(1000)
        assert.deepEqual(worldOf(parent), [60, 0, 0])
        assert.deepEqual(worldOf(kid), [0, 0, 0])
        assert.equal(parent.done, true)
        assert.equal(toggleOf(dial), "Pause")

        assert.equal(dial.read().pause(), true)
        const held = dial.read()
        const first = playOf(turtle, "A").lease
        scheduler.tick(2000)
        assert.equal(dial.read().ms, 1000)
        assert.deepEqual(worldOf(kid), [0, 0, 0])
        assert.equal(toggleOf(dial), "Play")
        assert.equal(held.resume(), true)

        assert.equal(dial.read().pause(), true)
        const second = playOf(turtle, "A").lease
        assert.notEqual(second, first)
        assert.equal(held.resume(), false)
        assert.equal(holdsPlay(turtle, second), true)
        assert.equal(toggleOf(dial), "Play")
        assert.equal(dial.read().resume(), true)

        scheduler.tick(2000)
        assert.deepEqual(worldOf(kid), [0, -60, 0])
        assert.equal(toggleOf(dial), "Replay from beginning")
        assert.equal(dial.read().ms, 2000)
    })

    test("waiting before starting the child delays the finish to three seconds", () => {
        const { dial, scheduler } = dialRig(`wait 1\n${kidWalk}\nfw 60`)
        const parent = scheduler.root.children.get("A")
        assert.equal(parent.children.has("Kid"), false)
        scheduler.tick(1000)
        assert.deepEqual(worldOf(parent), [60, 0, 0])
        const kid = parent.children.get("Kid")
        scheduler.tick(2000)
        assert.deepEqual(worldOf(kid), [0, 0, 0])
        assert.equal(toggleOf(dial), "Pause")
        scheduler.tick(3000)
        assert.deepEqual(worldOf(kid), [0, -60, 0])
        assert.equal(toggleOf(dial), "Replay from beginning")
        assert.equal(dial.read().ms, 3000)
    })
})
