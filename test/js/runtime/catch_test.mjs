// probe-status: active
// The native source catch: eligibility without moving H, one emitted instant at a
// time, owned beats, settle before observers, caller-owned lease. (id:nav-core-sill)
import { test } from "node:test"
import assert from "node:assert/strict"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { createFocus } from "../../../assets/js/turtling/focus.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { buildWorld, fork } from "../laws/harness.mjs"
import { frameWorldTransform } from "../../../assets/js/turtling/scheduler.js"
import { catchSite, createPlayCatch } from "../../../assets/js/turtling/catch.js"
import { holdPlay, playOf, releasePlay } from "../../../assets/js/turtling/playback.js"

const world = (f) => frameWorldTransform(f).position.map((n) => Math.round(n * 1e6) / 1e6)

function rig(source, opts = {}, sourceBasis = null) {
    const scheduler = buildWorld({ capacity: 512, clock: () => 0, ...opts })
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => { throw Error("no labels") } })
    scheduler.hotSwapChild("host", { ...fork("host", source), source: sourceBasis }, { fresh: true, deferStart: true })
    return { scheduler, compositor, turtle: { scheduler, compositor } }
}
const stepTo = (r, from, to) => { for (let t = from + 10; t <= to; t += 10) r.compositor.advance(t); return to }
const seat = (scheduler) => scheduler.root.children.get("host")

test("eligibility limits the frontier, not H or the pump clock", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2")
    r.scheduler.tick(0, 0)                   // the birth instant at eligibility 0
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0])
    r.scheduler.tick(600, 0)                 // H is 600, eligibility 0: nothing due
    assert.equal(r.scheduler.lastTickTime, 600, "H stays")
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0])
    assert.equal(seat(r.scheduler).resumeAt, 100)
    r.scheduler.tick(600, 100)               // eligibility reaches the wait
    assert.deepEqual(world(seat(r.scheduler)), [3, 0, 0])
    assert.equal(r.scheduler.lastTickTime, 600, "H is unchanged by eligibility")
})

test("a breakpoint stops BEFORE the selected statement and resumes past it once", () => {
    const r = rig("wait 1\nrt 90\nfw 100")
    let receipt = null
    const catcher = createPlayCatch(r.turtle, {
        seat: "host", line: 2,
        hold: () => (receipt = holdPlay(r.turtle, playOf(r.turtle, "host"), () => true)),
        release: (lease) => releasePlay(r.turtle, lease),
    })
    r.compositor.advance(0)
    assert.equal(catcher.arm().state, "armed")
    stepTo(r, 0, 1500)
    const hit = catcher.read()
    assert.equal(hit.state, "hit")
    assert.equal(hit.instant, 1000, "the instant the wait ends")
    assert.equal(hit.authorizedH, 1000, "H stopped at the caught instant")
    assert.equal(hit.held, true)
    assert.equal(hit.receipt, receipt)
    assert.deepEqual(world(seat(r.scheduler)), [0, 0, 0], "rt 90 has not run")
    assert.equal(seat(r.scheduler).transform.deref().rotation.w, 1, "the turn did not execute")
    assert.equal(r.scheduler.done, false, "the same-instant suffix did not run")

    catcher.cancel()
    assert.equal(catcher.read().state, "cancelled")
    stepTo(r, 1500, 2000)
    assert.equal(r.scheduler.done, true)
    assert.deepEqual(world(seat(r.scheduler)), [0, -100, 0], "the uninterrupted suffix ran once")
})

test("a zero-wait suffix stays unrun until the breakpoint lifts", () => {
    const r = rig("fw 1\nwait 0\nfw 2\nwait 0\nfw 3\nwait 1")
    const catcher = createPlayCatch(r.turtle, {
        seat: "host", line: 3,
        hold: () => holdPlay(r.turtle, playOf(r.turtle, "host"), () => true),
        release: (lease) => releasePlay(r.turtle, lease),
    })
    assert.equal(catcher.arm().state, "armed")
    stepTo(r, 0, 600)
    const read = catcher.read()
    assert.equal(read.state, "hit")
    assert.equal(read.instant, 0)
    assert.equal(read.held, true)
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0], "fw 2 has not run")
    assert.equal(r.scheduler.done, false)
    catcher.cancel()
    stepTo(r, 600, 2600)
    assert.equal(r.scheduler.done, true)
    assert.deepEqual(world(seat(r.scheduler)), [6, 0, 0])
})

test("arm refuses a manually held play; cancel never releases a foreign hold", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2")
    r.compositor.advance(0)
    r.compositor.setHeld(true)
    const catcher = createPlayCatch(r.turtle, { seat: "host", line: 1, hold: () => 1, release: () => true })
    assert.equal(catcher.arm().state, "paused")
    catcher.cancel()
    assert.equal(r.compositor.held, true, "the manual hold is untouched")
})

test("a replaced seat makes the catch stale and releases nothing it never took", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2")
    const catcher = createPlayCatch(r.turtle, { seat: "host", line: 1, hold: () => 7, release: () => true })
    r.compositor.advance(0)
    catcher.arm()
    const old = seat(r.scheduler)
    r.scheduler.hotSwapChild("host", fork("host", "fw 5\nwait 0.1\nfw 6"), { fresh: true })
    r.compositor.advance(0)
    const read = catcher.read()
    assert.equal(read.state, "stale")
    assert.equal(read.held, false)
    assert.notEqual(seat(r.scheduler).id, old.id)
})

test("below the target instant nothing runs: no fast-forward past H", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2")
    let leased = 0
    const catcher = createPlayCatch(r.turtle, { seat: "host", line: 3, hold: () => ++leased, release: () => true })
    r.compositor.advance(0)
    assert.equal(catcher.arm().state, "armed")
    assert.equal(catcher.read().instant, null)
    r.compositor.advance(0)
    assert.equal(catcher.read().state, "armed")
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0], "the target wait did not run")
    assert.equal(seat(r.scheduler).resumeAt, 100)
    r.compositor.advance(50)
    assert.equal(catcher.read().state, "armed")
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0], "still no fast-forward")
    assert.equal(r.scheduler.lastTickTime, 50)
    r.compositor.advance(100)
    const hit = catcher.read()
    assert.equal(hit.state, "hit")
    assert.equal(hit.instant, 100)
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0], "fw 2 has not run")
    catcher.cancel()
})

test("the same loop site catches at two distinct instants", () => {
    const r = rig("let B\nloop 2 do\n fw 1\n wait 0.1\nend")
    const catcher = createPlayCatch(r.turtle, {
        seat: "host", line: 3,
        hold: () => holdPlay(r.turtle, playOf(r.turtle, "host"), () => true),
        release: (lease) => releasePlay(r.turtle, lease),
    })
    assert.equal(catcher.arm().state, "armed")
    r.compositor.advance(0)
    const first = catcher.read()
    assert.equal(first.state, "hit")
    assert.equal(first.instant, 0, "first iteration")
    assert.deepEqual(world(seat(r.scheduler)), [0, 0, 0], "the first fw has not run")
    catcher.cancel()
    assert.equal(catcher.arm().state, "armed")
    stepTo(r, 0, 300)
    const second = catcher.read()
    assert.equal(second.state, "hit")
    assert.equal(second.instant, 100, "second iteration")
    assert.deepEqual(world(seat(r.scheduler)), [1, 0, 0], "only the first iteration ran")
    catcher.cancel()
})

test("done without a lease detaches instead of staying falsely caught", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2\nwait 0.1\nfw 3")
    const catcher = createPlayCatch(r.turtle, { seat: "host", line: 3, hold: () => null, release: () => true })
    r.compositor.advance(0)
    catcher.arm()
    r.compositor.advance(600)
    assert.equal(catcher.read().state, "waiting-hold")
    r.scheduler.removeChild("host")                  // the world ends with no lease
    r.compositor.advance(600)
    const read = catcher.read()
    assert.equal(read.held, false)
    assert.notEqual(read.state, "hit")
    assert.notEqual(read.state, "waiting")
})

test("a walked statement line is a supported site; a blank line is not", () => {
    const r = rig("let B\nfw 1\nwait 0.1\nfw 2")
    const catcher = createPlayCatch(r.turtle, { seat: "host", line: 1, hold: () => 1, release: () => true })
    assert.equal(catcher.arm().state, "armed", "a declaration is walked in this frame")
    catcher.cancel()
    assert.deepEqual(catchSite(r.turtle, "host", 1)?.line, 1)
    assert.equal(catchSite(r.turtle, "host", 9), null)
})

test("a wait line catches before its duration is spent", () => {
    const r = rig("fw 1\nwait 0.1\nfw 2")
    assert.deepEqual(catchSite(r.turtle, "host", 2), { line: 2, type: "Call" }, "a wait is an executable site")
    let receipt = null
    const catcher = createPlayCatch(r.turtle, {
        seat: "host", line: 2,
        hold: () => (receipt = holdPlay(r.turtle, playOf(r.turtle, "host"), () => true)),
        release: (lease) => releasePlay(r.turtle, lease),
    })
    assert.equal(catcher.arm().state, "armed")
    r.compositor.advance(0)
    const read = catcher.read()
    assert.equal(read.state, "hit")
    assert.equal(read.held, true)
    assert.equal(read.receipt, receipt)
    assert.equal(seat(r.scheduler).elapsedTime, 0, "the wait itself has not elapsed")
    assert.equal(seat(r.scheduler).resumeAt, 0, "the wait has not even been entered")
})

test('a full lossless output channel cannot eat a native breakpoint', () => {
    const r = rig('wait 1\nfw 5', { capacity: 8 })
    const catcher = createPlayCatch(r.turtle, {
        seat: 'host', line: 2,
        hold: () => holdPlay(r.turtle, playOf(r.turtle, 'host'), () => true),
        release: lease => releasePlay(r.turtle, lease),
    })
    r.compositor.advance(0)
    catcher.arm()
    stepTo(r, 0, 990)
    const f = seat(r.scheduler)
    while (f.channel.put({ type: 'beat' })) {}
    assert.ok(f.channel.full)
    r.compositor.advance(1000)
    assert.equal(catcher.read().state, 'hit')
    assert.equal(catcher.read().instant, 1000)
    assert.deepEqual(world(f), [0, 0, 0])
    catcher.resume()
    stepTo(r, 1000, 1100)
    assert.deepEqual(world(f), [5, 0, 0])
})

test('credit retry delivers the place sampled before the channel drained', () => {
    const r = rig('let B\nwait 1\nfw (40 + B.x)', { capacity: 8 })
    const f = seat(r.scheduler)
    r.compositor.advance(0)
    const catcher = createPlayCatch(r.turtle, { seat: 'host', line: 3, inspectPlace: ['host', 'B'] })
    catcher.arm()
    while (f.channel.put({ type: 'beat' })) {}
    r.scheduler.tick(4000, 1000)
    assert.equal(f.suspension.kind, 'breakpoint')
    assert.equal(r.scheduler.proposePlace(['host', 'B'], [8, 0, 0], r.scheduler.motionRevision).kind, 'accept')
    assert.deepEqual(world(f.children.get('B')), [8, 0, 0])
    assert.equal(f.channel.drain().some(event => event.type === 'breakpoint'), false)
    r.scheduler.tick(4000, 1000)
    catcher.sink(f, f.channel.drain().find(event => event.type === 'breakpoint'))
    assert.equal(catcher.read().instant, 1000)
    assert.deepEqual(catcher.read().preNode.place.position, [0, 0, 0])
    assert.deepEqual(world(f), [0, 0, 0])
    catcher.cancel()
})

test('an opt-in pre-node receipt holds a committed place, not the live Hand reading', () => {
    const source = { docId: 'place-study', sourceRev: 1 }
    const r = rig('let B\nlet A = (B.x, 0, 0)\nwait 1\nfw (40 + B.x)', {}, source)
    const place = ['host', 'B']
    const catcher = createPlayCatch(r.turtle, {
        seat: 'host', line: 4, inspectPlace: place,
        hold: () => holdPlay(r.turtle, playOf(r.turtle, 'host'), () => true),
        release: lease => releasePlay(r.turtle, lease),
    })
    r.compositor.advance(0)
    catcher.arm()
    place[1] = 'wrong'
    stepTo(r, 0, 1200)
    const stopped = catcher.read()
    const f = seat(r.scheduler), b = f.children.get('B')
    assert.equal(stopped.state, 'hit')
    const snap = stopped.preNode
    assert.ok(Object.isFrozen(snap) && Object.isFrozen(snap.place) && Object.isFrozen(snap.place.position))
    assert.equal(snap.instant, 1000)
    assert.equal(snap.frameId, f.id)
    assert.equal(snap.runIncarnation, f.runIncarnation)
    assert.equal(snap.nodeType, 'Call')
    assert.deepEqual(snap.source, source)
    assert.deepEqual(snap.span, { line: 4, endLine: 4 })
    assert.deepEqual(snap.place.path, ['host', 'B'])
    assert.deepEqual(snap.place.position, [0, 0, 0])
    assert.equal(snap.place.frameId, b.id)
    assert.equal(snap.place.runIncarnation, b.runIncarnation ?? 0)
    assert.equal(snap.place.basis, 'scheduler-embedding')
    assert.deepEqual(world(f), [0, 0, 0])
    const move = r.scheduler.proposePlace(['host', 'B'], [8, 0, 0], r.scheduler.motionRevision)
    assert.equal(move.kind, 'accept')
    assert.deepEqual(world(b), [8, 0, 0])
    assert.equal(r.scheduler.lastTickTime, snap.instant)
    assert.equal(r.scheduler.root._derivedMoves.length, 1)
    assert.deepEqual(world(f.children.get('A')), [0, 0, 0])
    assert.ok(r.scheduler.motionRevision > snap.place.motionRevision)
    assert.equal(catcher.read().preNode, snap)
    assert.deepEqual(snap.place.position, [0, 0, 0])
    catcher.resume()
    stepTo(r, 1200, 1300)
    assert.deepEqual(world(f), [48, 0, 0])
    assert.deepEqual(world(f.children.get('A')), [8, 0, 0])
    assert.ok(f.done)
    assert.deepEqual(snap.place.position, [0, 0, 0])
})

test('a second same-line arm rejects the earlier native report without losing its breakpoint', () => {
    const r = rig('let B\nloop 2 do\nwait 1\nfw 3\nend')
    const f = seat(r.scheduler)
    const readEvent = () => f.channel.drain().find(event => event.type === 'breakpoint')
    r.compositor.advance(0)
    const first = createPlayCatch(r.turtle, { seat: 'host', line: 4, inspectPlace: ['host', 'B'] })
    first.arm()
    r.scheduler.tick(5000, 1000)
    const old = readEvent()
    assert.equal(old.instant, 1000)
    assert.deepEqual(old.preNode.place.position, [0, 0, 0])
    assert.equal(old.preNode.span, null)

    const second = createPlayCatch(r.turtle, { seat: 'host', line: 4, inspectPlace: ['host', 'missing'] })
    second.arm()
    first.cancel()
    second.sink(f, old)
    assert.equal(second.read().state, 'armed')
    assert.equal(second.read().preNode, null)
    assert.equal(f.batch.breakLine, 4)
    r.scheduler.tick(5000, 1000)
    r.scheduler.tick(5000, 2000)
    second.sink(f, readEvent())
    const stopped = second.read()
    assert.equal(stopped.state, 'waiting')
    assert.equal(stopped.instant, 2000)
    assert.equal(stopped.authorizedH, 5000)
    assert.deepEqual(stopped.preNode.place, { path: ['host', 'missing'], status: 'unavailable' })
    assert.deepEqual(world(f), [3, 0, 0])
    second.cancel()
})

test('an ended frame has no breakpoint to arm and requests no render', () => {
    const r = rig('fw 3')
    r.compositor.advance(0)
    assert.ok(seat(r.scheduler).done)
    let renders = 0
    r.turtle.requestRender = () => { renders++ }
    const catcher = createPlayCatch(r.turtle, { seat: 'host', line: 1, inspectPlace: ['host'] })
    const reading = catcher.arm()
    assert.equal(reading.state, 'unreachable')
    assert.equal(reading.stale, false)
    assert.equal(reading.preNode, null)
    assert.equal(catcher.armed, false)
    assert.equal(renders, 0)
})
