// The shell's dial commands: authority epoch + the one lease this surface took.
// (id:nav-core-sill, id:host-run-pause)
//
// A painted command is not authority. These tests drive the shell seam with a real
// scheduler/compositor and NO DOM: stale views must not reset the world, release a
// successor's hold, or outlive the surface that painted them.
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { createFocus } from "../../../assets/js/turtling/focus.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { buildWorld, fork } from "../laws/harness.mjs"
import { holdsPlay } from "../../../assets/js/turtling/playback.js"
import { createDial } from "../../../assets/js/hooks/shell/dial.js"

const stage = () => ({
    scene: new Group(), camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
    requestRender() {}, viewOffset: () => SE3.identity(),
})

function rig(source = "fw 10\nwait 1\nfw 5", opts) {
    const scheduler = buildWorld(opts)
    const compositor = createCompositor(scheduler, stage(), {
        focus: createFocus(scheduler),
        createText() { throw Error("fixture has no labels") },
    })
    const turtle = { scheduler, compositor }
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    scheduler.hotSwapChild("A", fork("A", source))
    scheduler.tick(0)
    return { turtle, scheduler, compositor }
}

// The shell's standing rule and recipe, in their smallest testable form.
function dialFor(rig, over = {}) {
    const state = { allowed: true, reseats: 0, acts: 0 }
    const dial = createDial(rig.turtle, {
        seat: () => ({ slot: "A" }),
        authority: () => state.allowed,
        prepareReplay: () => () => { state.reseats++; return true },
        acted: () => { state.acts++ },
        ...over,
    })
    return { dial, state }
}

describe("a pause is this surface's lease, not a global flag", () => {
    test("pause takes it, resume releases exactly that lease", () => {
        const r = rig()
        const { dial } = dialFor(r)
        const reading = dial.read()
        assert.equal(reading.phase, "running")
        assert.equal(reading.pause(), true)
        assert.equal(r.scheduler.held, true)

        const paused = dial.read()
        assert.equal(paused.phase, "paused")
        assert.equal(paused.resume(), true)
        assert.equal(r.scheduler.held, false)
    })

    test("a re-taken lease is a new owner; an older paint cannot release it", () => {
        const r = rig()
        const { dial } = dialFor(r)
        assert.equal(dial.read().pause(), true)     // lease 1
        const painted = dial.read()                 // carries lease 1
        assert.equal(dial.read().resume(), true)
        assert.equal(dial.read().pause(), true)     // lease 2, same play

        assert.equal(painted.resume(), false, "the earlier paint holds a dead lease")
        assert.equal(r.scheduler.held, true)
    })

    test("a captured resume for A cannot release B, even in the same epoch", () => {
        const r = rig()
        const { dial } = dialFor(r)
        assert.equal(dial.read().pause(), true)
        const paintedA = dial.read()

        r.scheduler.hotSwapChild("A", fork("A", "fw 2\nwait 1\n fw 3"))
        assert.equal(dial.read().pause(), true)     // B's lease
        assert.equal(paintedA.resume(), false)
        assert.equal(r.scheduler.held, true, "B keeps its own pause")
    })

    test("a foreign (flag-only) hold is neither resumed nor replayed over", () => {
        const r = rig()
        const { dial, state } = dialFor(r)
        r.compositor.setHeld(true)       // an explicit stage/host user
        const reading = dial.read()
        assert.equal(reading.resume(), false)
        assert.equal(reading.replay(), false, "a fresh play would clear that hold")
        assert.equal(state.reseats, 0)
        assert.equal(r.scheduler.held, true)
    })
})

describe("an authority edge ends every painted command", () => {
    test("ended() releases this surface's pause and retires the reading", () => {
        const r = rig()
        const { dial } = dialFor(r)
        const reading = dial.read()
        assert.equal(reading.pause(), true)

        dial.ended()
        assert.equal(r.scheduler.held, false)
        assert.equal(reading.resume(), false, "the epoch moved")
        assert.equal(reading.replay(), false)
    })

    test("A→B→A in the same frame cannot revive an old reading", () => {
        const r = rig()
        const { dial, state } = dialFor(r)
        const painted = dial.read()
        dial.ended()                      // claim/buffer changed…
        dial.ended()                      // …and came back; the frame never moved
        assert.equal(painted.replay(), false)
        assert.equal(painted.pause(), false)
        assert.equal(state.reseats, 0)
        assert.equal(r.scheduler.held, false)
    })

    test("a stale ending cannot drop a lease taken after it", () => {
        const r = rig()
        const { dial } = dialFor(r)
        const first = dial.read()
        first.pause()
        dial.ended()
        const second = dial.read()
        assert.equal(second.pause(), true)
        const secondLease = r.compositor.holdOwner.id

        first.resume()                    // a captured predecessor command
        assert.equal(r.scheduler.held, true, "the successor's lease survives")
        assert.equal(holdsPlay(r.turtle, secondLease), true)
    })
})

describe("a replay is admitted by the current world", () => {
    test("a grant retired during preparation refuses before seating", () => {
        const r = rig()
        let commits = 0
        const { dial } = dialFor(r, {
            prepareReplay: () => {
                dial.ended()
                return () => { commits++; return true }
            },
        })
        assert.equal(dial.read().replay(), false)
        assert.equal(commits, 0)
    })
    test("a same-slot replacement refuses the painted view before any reset", () => {
        const r = rig()
        const { dial, state } = dialFor(r)
        const painted = dial.read()

        r.scheduler.hotSwapChild("A", fork("A", "fw 3\nwait 0.5"))
        const clock = r.scheduler.lastTickTime
        assert.equal(painted.replay(), false)
        assert.equal(state.reseats, 0, "no fresh play ran")
        assert.equal(r.scheduler.lastTickTime, clock, "the shared clock did not reset")
    })

    test("a second root refuses it without touching the stage", () => {
        const r = rig()
        const { dial, state } = dialFor(r)
        const painted = dial.read()
        r.scheduler.hotSwapChild("B", fork("B", "fw 1\nwait 1"))
        assert.equal(painted.replay(), false)
        assert.equal(state.reseats, 0)
    })

    test("restart from held seats a new play at 0 and holds it again", () => {
        const r = rig()
        let reseats = 0
        const { dial } = dialFor(r, {
            prepareReplay: () => () => {
                reseats++
                r.compositor.beginPlay()  // the fresh-play door: horizon and holds reset
                r.scheduler.hotSwapChild("A", fork("A", "fw 1\nwait 1\nfw 2"))
                return true
            },
        })
        const painted = dial.read()
        assert.equal(painted.pause(), true)
        const paused = dial.read()
        assert.equal(paused.replay(), true)
        assert.equal(reseats, 1)
        assert.equal(r.scheduler.lastTickTime, 0, "the new play starts at the axis origin")
        assert.equal(r.scheduler.held, true, "explicit restart kept the pause")
    })

    test("an ordinary replacement never inherits the pause", () => {
        const r = rig()
        const { dial } = dialFor(r)
        const painted = dial.read()
        assert.equal(painted.pause(), true)
        r.scheduler.hotSwapChild("A", fork("A", "fw 1\nwait 1"))
        assert.equal(r.scheduler.held, false)
        assert.equal(painted.replay(), false)
    })
})

describe("teardown closes the controller", () => {
    test("close() retires reads and the lease", () => {
        const r = rig()
        const { dial } = dialFor(r)
        const painted = dial.read()
        assert.equal(painted.pause(), true)
        dial.close()
        assert.equal(r.scheduler.held, false)
        assert.equal(dial.read(), null, "no new controls after teardown")
        assert.equal(painted.resume(), false)
    })
})

// A paused edit is not an ordinary replacement: the surface that owns the pause
// keeps its instant, while every other replacement still drops the hold.
describe("a paused local edit keeps its instant and its lease", () => {
    const walk = "loop 8 do\n  wait 0.1\n  fw 1\nend\nwait 1\nfw 1"
    const edit = "loop 8 do\n  wait 0.1\n  fw 1\nend\nwait 1\nfw 2"

    function paused(walker = walk, to = 1400) {
        const r = rig(walker)
        r.compositor.seekTo(to)
        return { r, ...dialFor(r) }
    }

    test("the lease holder asks for its own instant and re-seats there", () => {
        const { r, dial } = paused()
        const painted = dial.read()
        assert.equal(painted.ms, 1400, "the walk is paused at t*")
        assert.equal(painted.pause(), true)
        const before = r.scheduler.root.children.get("A")

        let asked = null
        dial.holdAcross("A", holdAt => {
            asked = holdAt
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", edit))
            r.compositor.seekTo(holdAt.atMs)
        })

        assert.deepEqual(asked, { atMs: 1400, keepMoon: false }, "the pause anchored its moonlight once; a rebuild must not freeze a ghost of a ghost")
        const after = dial.read()
        assert.equal(after.ms, 1400, "the new play arrived at t*, not at the origin")
        assert.equal(after.phase, "paused", "the edit never runs away")
        assert.equal(r.scheduler.held, true, "the lease was re-taken on the new incarnation")
        assert.notEqual(r.scheduler.root.children.get("A"), before)
    })

    test("a surface without the lease passes null and leaves replacement alone", () => {
        const r = rig(walk)
        const { dial } = dialFor(r)
        let asked = "unset"
        dial.holdAcross("A", holdAt => { asked = holdAt })
        assert.equal(asked, null, "no lease, no time travel")

        const painted = dial.read()
        assert.equal(painted.pause(), true)
        r.scheduler.hotSwapChild("A", fork("A", "fw 1\nwait 1"))
        assert.equal(r.scheduler.held, false, "an ordinary replacement never inherits the pause")
    })

    test("a finished edit is not trapped in pause", () => {
        const { r, dial } = paused()
        assert.equal(dial.read().pause(), true)
        dial.holdAcross("A", ({ atMs }) => {
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", "fw 1"))
            r.compositor.seekTo(atMs)
        })
        const frozen = dial.read()
        assert.equal(frozen.phase, "paused", "the shortened walk keeps the pause stance")
        assert.equal(frozen.authority, "frozen", "a done walk cannot be held, so it rests")
        assert.equal(frozen.pinMs, 1400, "the pin is intent and survives the shorter walk")
        assert.notEqual(frozen.endMs, null, "a completed walk knows where it rests")
        assert.equal(frozen.canScrub, true, "a frozen frame is still a scrubbable comparison")
        assert.equal(r.scheduler.held, false, "a finished play is left running free")
    })

    test("a shortened walk rests frozen and a grown walk re-takes the pin", () => {
        const r = rig()
        const { dial } = dialFor(r)
        r.compositor.seekTo(800)
        assert.equal(dial.read().pause(), true)

        dial.holdAcross("A", ({ atMs }) => {
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", "wait 0.1"))
            r.compositor.seekTo(atMs)
        })

        const frozen = dial.read()
        assert.equal(frozen.phase, "paused")
        assert.equal(frozen.authority, "frozen", "a done walk cannot be held")
        assert.equal(frozen.pinMs, 800, "a shortened walk cannot un-forget the pin")
        assert.equal(frozen.endMs, 100, "the frame reports the walk's natural end, not the seek that landed here")
        assert.equal(frozen.tMs, 100, "the frame clamps to the end it actually has")
        assert.equal(frozen.scrubTo(5000), true)
        assert.equal(dial.read().pinMs, 800, "the rail can still reach the longer reference, but not beyond it")

        let asked = null
        dial.holdAcross("A", (holdAt) => {
            asked = holdAt
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", "fw 10\nwait 1\nfw 5"))
            r.compositor.seekTo(holdAt.atMs)
        })

        assert.equal(asked.atMs, 800, "the rebuild returns to the pin, not to the shortened end")
        const grown = dial.read()
        assert.equal(grown.phase, "paused")
        assert.equal(grown.authority, "lease", "the walk outgrew the pin and is held there again")
        assert.equal(grown.ms, 800)
    })
})

describe("the paused comparison has one lifetime", () => {
    const comparison = (r, over = {}) => {
        const seen = []
        let doc = "fw 10\nwait 1\nfw 5"
        const { dial, state } = dialFor(r, {
            docOf: () => doc,
            restoreSource: (source) => seen.push(["restore", source]),
            diff: { show: (source) => seen.push(["show", source]), clear: () => seen.push(["clear"]) },
            ...over,
        })
        return { dial, state, seen, edit: (text = "fw 12\nwait 1\nfw 5") => { doc = text } }
    }

    test("pausing shows the baseline diff once", () => {
        const r = rig()
        const { dial, seen } = comparison(r)
        r.compositor.seekTo(600)
        assert.equal(dial.read().pause(), true)
        assert.deepEqual(seen, [["show", "fw 10\nwait 1\nfw 5"]])
    })

    test("rewind exhales the comparison, clears the diff, and runs free", () => {
        const r = rig()
        let reseats = 0
        const { dial, seen, edit } = comparison(r, {
            prepareReplay: () => () => { reseats++; r.compositor.beginPlay(); return true },
        })
        r.compositor.seekTo(600)
        assert.equal(dial.read().pause(), true)
        edit()

        assert.equal(dial.read().rewind(), true)
        assert.equal(reseats, 1, "rewind re-incarnates the walk from zero")
        assert.equal(dial.read().phase, "running")
        assert.equal(dial.read().baseline, null, "rewind never keeps the old walk")
        assert.deepEqual(seen.at(-1), ["clear"])
        assert.equal(r.scheduler.held, false, "rewind leaves the walk running")
    })

    test("play keeps the baseline only when the code was edited", () => {
        const r = rig()
        const { dial, state, edit } = comparison(r)
        r.compositor.seekTo(600)
        assert.equal(dial.read().pause(), true)
        assert.equal(dial.read().resume(), true)
        assert.equal(dial.read().baseline, null, "a clean resume exhales — there was nothing to compare")
        assert.equal(state.reseats, 0)

        assert.equal(dial.read().pause(), true)
        edit()
        assert.equal(dial.read().dirty, true)
        assert.equal(dial.read().play(), true)
        assert.notEqual(dial.read().baseline, null, "an edited walk keeps the reference running")
    })

    test("revert restores the baseline source and stays paused", () => {
        const r = rig()
        const { dial, seen, edit } = comparison(r)
        r.compositor.seekTo(600)
        assert.equal(dial.read().pause(), true)
        edit()

        assert.equal(dial.read().revert(), true)
        assert.deepEqual(seen.slice(-2), [["restore", "fw 10\nwait 1\nfw 5"], ["clear"]], "the source is restored while its baseline still stands, then the diff clears")
        const after = dial.read()
        assert.equal(after.phase, "paused")
        assert.equal(after.dirty, false)
        assert.equal(after.baseline, null)
    })

    test("a doc edit moves the catch line instead of cancelling it", () => {
        const r = rig()
        const { dial } = dialFor(r)
        assert.equal(dial.catchLine(3), true)
        assert.equal(dial.catchReading().line, 3)
        assert.equal(dial.docMoved({ line: 4 }), true)
        assert.equal(dial.catchReading().line, 4, "the catch followed its line")
        assert.equal(dial.docMoved({ deleted: true }), true)
        assert.equal(dial.catchReading(), null, "a deleted catch line disarms")
    })

    test("scrub seeks forward and re-seeds backward", () => {
        const r = rig()
        let reseats = 0
        const { dial } = dialFor(r, {
            prepareReplay: () => () => { reseats++; r.compositor.beginPlay(); return true },
        })
        r.compositor.seekTo(700)
        assert.equal(dial.read().pause(), true)
        assert.equal(dial.read().canScrub, true)

        assert.equal(dial.read().scrubTo(900), true)
        assert.equal(dial.read().pinMs, 900)
        assert.equal(reseats, 0, "a forward scrub only seeks")

        assert.equal(dial.read().scrubTo(300), true)
        assert.equal(reseats, 1, "a backward scrub re-incarnates rather than pretending to rewind")
        assert.equal(dial.read().pinMs, 300)
        assert.equal(dial.read().phase, "paused")

        assert.equal(dial.scrubTo(1200), true)
        const past = dial.read()
        assert.equal(past.pinMs, 1200, "the pin remembers where you asked to stand")
        assert.equal(past.phase, "paused", "scrubbing never leaves the pause stance")
        assert.equal(past.canScrub, true, "a frozen frame is still scrubbable")
        assert.equal(
            past.authority,
            r.compositor.holdOwner ? "lease" : "frozen",
            "the frame reports only the authority it actually holds",
        )
    })

    test("a forward scrub drives the walk; it is not a teleport of the cursor", () => {
        const r = rig()
        const { dial } = dialFor(r)
        r.compositor.seekTo(700)
        assert.equal(dial.read().pause(), true)
        assert.equal(dial.read().endMs, null, "an unfinished walk has no end yet")

        assert.equal(dial.read().scrubTo(1200), true)
        const past = dial.read()
        assert.notEqual(past.endMs, null, "the scrub drove the walk past its natural end")
        assert.ok(past.endMs < 1200, "the end is the walk's, not the cursor's")
        assert.equal(past.tMs, past.endMs, "the frame clamps to the end it actually has")
        assert.equal(past.authority, "frozen", "a finished walk cannot be held")

        assert.equal(dial.scrubTo(10_000), true, 'explicit reference requests need no replay of the completed walk')
        assert.equal(dial.scrubTo(5_000), true, 'moving back through empty reference time keeps the same walk')
        assert.equal(dial.read().key, past.key)
        assert.equal(dial.read().pinMs, 5_000)
        assert.equal(dial.read().tMs, past.endMs)
    })

    test("the rail learns the 100-step loop's end and keeps it across a backward seek", () => {
        const source = "loop 100 do\n  fw 100\n  rt 91\n  wait 1/24\nend"
        const r = rig(source, { clock: () => 0 })
        const reseat = (code) => {
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", code), { fresh: true })
        }
        const { dial } = dialFor(r, {
            prepareReplay: () => () => { reseat(source); return true },
        })
        r.compositor.seekTo(2000)
        assert.equal(dial.read().pause(), true)
        assert.equal(dial.read().railEndMs, null, "an unfinished run has no measured end")
        assert.equal(dial.read().scrubTo(8000), true)
        const end = dial.read().endMs
        assert.ok(Math.abs(end - 100_000 / 24) < 0.001)
        assert.equal(dial.read().pinMs, end, "the first crossing lands at the measured end")

        assert.equal(dial.read().scrubTo(1500), true)
        assert.equal(dial.read().endMs, null, "the newly replayed run is not yet finished")
        assert.equal(dial.read().railEndMs, end, "backing up does not erase the rail's known extent")
        assert.equal(dial.read().scrubTo(15_000), true)
        assert.equal(dial.read().pinMs, end)
        assert.equal(dial.read().scrubTo(1500), true)
        reseat("wait 20")
        assert.equal(dial.read().railEndMs, null, "an unrelated replacement cannot inherit the old stop")
        dial.close()
    })

    test("a leased scrub drives without dropping the hold", () => {
        const r = rig()
        const { dial } = dialFor(r)
        r.compositor.seekTo(700)
        assert.equal(dial.read().pause(), true)

        const heldAtTick = []
        const tick = r.scheduler.tick.bind(r.scheduler)
        r.scheduler.tick = (...args) => {
            heldAtTick.push(r.scheduler.held)
            return tick(...args)
        }
        try {
            assert.equal(dial.read().scrubTo(1200), true)
        } finally {
            r.scheduler.tick = tick
        }

        assert.ok(heldAtTick.length > 0, "the scrub drove past the pending wait")
        assert.ok(heldAtTick.every((held) => held === true), "the hold never drops during a leased scrub")
    })

    test("a quiet scrub never feeds an armed catch", () => {
        const r = rig()
        const { dial } = dialFor(r)
        r.compositor.seekTo(700)
        assert.equal(dial.read().pause(), true)

        const sunk = []
        const stop = r.compositor.watchCatch({ sink: (_ambient, event) => sunk.push(event.type) })
        try {
            assert.equal(dial.read().scrubTo(950), true)
        } finally {
            stop()
        }
        assert.deepEqual(sunk, [], "scrubbing is observation: it must not touch a catch")
    })

    test("a replay from a paused frame pins the walk it actually re-seated", () => {
        const r = rig()
        const { dial } = comparison(r, {
            prepareReplay: () => () => { r.compositor.beginPlay(); return true },
        })
        r.compositor.seekTo(700)
        assert.equal(dial.read().pause(), true)
        assert.equal(dial.read().replay(), true)
        const after = dial.read()
        assert.equal(after.pinMs, 0, "the pin follows the re-seated walk, not the instant it left")
        assert.equal(after.tMs, 0)
    })

    test("a replay from a frozen frame ends the pause stance", () => {
        const r = rig()
        const { dial } = comparison(r, {
            prepareReplay: () => () => { r.compositor.beginPlay(); return true },
        })
        r.compositor.seekTo(800)
        assert.equal(dial.read().pause(), true)
        dial.holdAcross("A", ({ atMs }) => {
            r.compositor.beginPlay()
            r.scheduler.hotSwapChild("A", fork("A", "wait 0.1"))
            r.compositor.seekTo(atMs)
        })
        assert.equal(dial.read().authority, "frozen", "the shortened walk rests without a lease")

        assert.equal(dial.read().replay(), true)
        const after = dial.read()
        assert.notEqual(after.phase, "paused", "a replay exhales a frame that cannot be held")
        assert.equal(after.pinMs, null)
    })
})
