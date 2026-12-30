import { describe, test } from "node:test"
import assert from "node:assert/strict"

import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createFocus } from "../../../assets/js/turtling/focus.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { takeSync } from "../../../assets/js/turtling/scheduler.js"
import { claimStage } from "../../../assets/js/turtling/publication.js"
import { createGhostLedger } from "../../../assets/js/turtling/ghost_ledger.js"
import { createMoonlight } from "../../../assets/js/turtling/moonlight.js"
import { polylineEpoch } from "../../../assets/js/turtling/epoch.js"
import { buildWorld, fork } from "../laws/harness.mjs"
import { stage, observeCut } from "../profile/frontier.mjs"

function spyHead() {
    const heads = new Map()
    return {
        heads,
        createHead: (group) => {
            const state = {
                pos: null,
                rot: null,
                visible: false,
                turtleGroup: new Group(),
                colors: { headkey: null },
                current: { size: 10, scale: 1 },
            }
            state.turtleGroup.visible = false
            group.add(state.turtleGroup)
            heads.set(group, state)
            return {
                turtleGroup: state.turtleGroup,
                colors: state.colors,
                current: state.current,
                show() { state.visible = true; state.turtleGroup.visible = true },
                hide() { state.visible = false; state.turtleGroup.visible = false },
                update(pos, rot, color, size = 10) {
                    state.pos = [...pos]
                    state.rot = rot
                    if (color !== undefined) state.colors.headkey = color
                    state.current.size = size
                },
                position() { return state.pos ? new Vector3(...state.pos) : null },
                scale(s = 2) { state.current.scale = s * state.current.size / 10 },
                dispose() {},
            }
        },
    }
}

function display(source, config = {}, opts = {}) {
    const scheduler = buildWorld({ capacity: 512, clock: () => 0, ...config })
    scheduler.hotSwapChild("host", fork("host", source), { fresh: true, deferStart: true })
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText() { throw Error("fixture has no labels") }, ...opts })
    return { scheduler, compositor }
}

function takeHold(compositor, id = 1) {
    const token = { id, witness: () => true }
    assert.equal(compositor.hold(token), true, "expected hold token")
    return token
}

describe("Runtime source of truth — publication, delivery and observation", () => {
    test("#1 post-erase seek never resurrects erased vectors and post-erase marks survive clear drain", t => {
        const r = display("let P = [80, 4, 0]\nwait 0.1\nerase\nwait 2")
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        assert.equal(r.compositor.vectorNames().length, 0)
        const token = takeHold(r.compositor)
        const sought = r.compositor.seekTo(200, { lease: token.id, quiet: true })
        if (sought) {
            assert.equal(r.compositor.vectorNames().length, 0, "erased vector must not resurrect on certified seek")
        }

        const r2 = display("let V = [80, 4, 0]\nerase\nlet W = [20, 30, 0]\nwait 2")
        t.after(() => r2.compositor.dispose())
        r2.scheduler.tick(0)
        assert.deepEqual(r2.compositor.vectorNames().map(v => v.name), ["W"])
        r2.compositor.flush()
        assert.deepEqual(
            r2.compositor.vectorNames().map(v => v.name),
            ["W"],
            "clearChildLayer draining earlier clear must not blind presentMarks to post-erase W",
        )
    })

    test("#2 no-op tick(H) never prunes certified scrub-back ghosts and throwing watcher never escapes tick()", t => {
        const r = display("speed 10\nfw 10")
        t.after(() => r.compositor.dispose())
        const epoch = polylineEpoch([[0, 0, 0], [4, 0, 0]], { t0Sec: 0, durationSec: 0.4 })
        const id = r.scheduler.ghosts.add({ mode: "counterfactual", epoch, t0Ms: 0, t1Ms: 400 })
        r.compositor.seekTo(800)
        const off = r.scheduler.ghosts.watch(() => { throw new Error("shelf watcher boom") })
        try {
            assert.doesNotThrow(() => r.scheduler.tick(800))
        } finally {
            off()
        }
        const token = takeHold(r.compositor)
        assert.equal(r.compositor.seekTo(200, { lease: token.id, quiet: true }), true)
        assert.equal(r.scheduler.ghosts.sample(200, id).length, 1, "ghost at 200 survives no-op tick(800)")

        const r2 = display("let B\nwait 0.15\nwait 2")
        t.after(() => r2.compositor.dispose())
        const retEpoch = polylineEpoch([[0, 0, 0], [4, 0, 0]], { t0Sec: 0.1, durationSec: 0.2 })
        const retId = r2.scheduler.ghosts.add({
            mode: "counterfactual",
            epoch: retEpoch,
            t0Ms: 100,
            t1Ms: 300,
            subjectRetired: true,
        })
        r2.compositor.seekTo(800)
        assert.deepEqual(r2.scheduler.settledIntervalThrough(800), { from: 150, to: 800 })
        const token2 = takeHold(r2.compositor)
        assert.equal(r2.compositor.seekTo(200, { lease: token2.id, quiet: true }), true)
        assert.equal(
            r2.scheduler.ghosts.has(retId),
            true,
            "retired-subject ghost inside certified observation floor must not be evicted by H",
        )
        assert.equal(r2.scheduler.ghosts.sample(200, retId).length, 1)
    })

    test("#3/#4 pause-comparison edit/undo and O1 departure anchor survive jettisoning disposable ghosts", () => {
        const ghosts = createGhostLedger()
        const registry = new Map()
        const motionCalls = []
        const f1 = { id: 10 }
        registry.set(f1.id, f1)
        const scheduler = {
            ghosts,
            registry,
            motionRevision: 1,
            continuationRevision: 1,
            lastTickTime: 500,
            requestMotion(frame, pose, rev) { motionCalls.push({ frame, pose, rev }) },
        }
        const moon = createMoonlight({
            scheduler: () => scheduler,
            compositor: () => ({ held: true, playhead: 500 }),
            ghostCue: () => ({ hoverMs: null, setHoverMs: () => false }),
            handGrabbing: () => false,
            grabbed: () => null,
            isDisposed: () => false,
            onHandInput: () => {},
            clearHandFlash: () => {},
            requestRender: () => {},
        })
        const epoch = polylineEpoch([[1, 2, 0], [5, 2, 0]], { t0Sec: 0, durationSec: 1 })
        const g1 = ghosts.add({ mode: "counterfactual", subjectFrameId: f1.id, anchor: "from-here", epoch })
        moon.recordHandRelease({
            frame: f1,
            prePose: { position: [1, 2, 0] },
            promoted: [g1],
            pendingSeats: new Set(["seatA"]),
            docked: false,
            armed: true,
            cancelling: false,
        })
        ghosts.clear()
        assert.equal(moon.comparing, true, "clearing disposable ghosts must not drop staged comparison")
        assert.deepEqual(moon.departureOriginOf?.(f1), [1, 2, 0], "O1 departure anchor stays available after ghosts cleared")
        assert.equal(moon.revertPauseComparison(), true)
        assert.equal(motionCalls.length, 1, "revert still restores prePose via requestMotion after ghosts cleared")
        assert.deepEqual(motionCalls[0].pose, { position: [1, 2, 0] })
    })

    test("#5 raw channel.put on host or root cannot leak an unstamped stroke into a certified observation window", t => {
        for (const targetKind of ["host", "root"]) {
            const r = display("fw 5\nwait 2")
            t.after(() => r.compositor.dispose())
            r.compositor.seekTo(800)
            const beforeSegs = r.compositor.visibleInkSegments().length
            const token = takeHold(r.compositor)
            assert.equal(r.compositor.seekTo(200, { lease: token.id, quiet: true }), true)
            assert.equal(r.compositor.visibleInkSegments().length, beforeSegs)
            const frame = targetKind === "host" ? r.scheduler.root.children.get("host") : r.scheduler.root
            let rejected = false
            try {
                const ok = frame.channel.put({
                    type: "path",
                    points: [[0, 0, 0], [2, 2, 0]],
                    color: "#00ff00",
                    thickness: 1,
                    sourceId: frame.id,
                })
                if (ok === false) rejected = true
            } catch {
                rejected = true
            }
            if (!rejected) {
                r.compositor.flush()
                const admitted = r.compositor.seekTo(200, { lease: token.id, quiet: true })
                if (admitted) {
                    assert.equal(
                        r.compositor.visibleInkSegments().length,
                        beforeSegs,
                        `${targetKind}.channel.put leaked a new stroke into certified window 200`,
                    )
                }
            }
        }
    })

    test("#6 credit-parked microstep drains without deadlocking and keeps observation windows closed until settled", () => {
        const { scheduler, actor } = stage("fw 1\nrt 30\nfw 2\nwait 1", {
            channelCapacity: 1,
            execOpts: { strokeMax: 1 },
        })
        assert.equal(observeCut(scheduler, actor, 0).suspension, "credit")
        assert.equal(scheduler.settledIntervalThrough(0), null, "window closed while credit-parked")
        assert.deepEqual(actor.channel.drain().map(e => e.type), ["path"])
        takeSync(actor)
        assert.equal(observeCut(scheduler, actor, 0).settled, false)
        assert.deepEqual(actor.channel.drain().map(e => e.type), ["path"])
        takeSync(actor)
        assert.equal(observeCut(scheduler, actor, 0).settled, true)
        assert.deepEqual(actor.channel.drain().map(e => e.type), ["beat"])
        takeSync(actor)
        assert.notEqual(scheduler.settledIntervalThrough(0), null, "window admits once drained and settled")
    })

    test('raw pose publication refreshes dependent drawings before a watcher can inspect them', t => {
        const { scheduler: s, compositor } = display('let B\nlet V = [80,B.x,0]\nwait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const b = s.root.children.get('host').children.get('B')
        const observed = []
        b.transform.watch('drawing', () => observed.push(compositor.vectorNames()[0].to))
        b.transform.swap(pose => ({ ...pose, position: [7, 0, 0] }))
        assert.deepEqual(observed, [[80, 7, 0]])
        assert.deepEqual(s.readScalar('V').value, observed[0])
        assert.equal(s.admitObservation(799, 800), null)
    })

    test('release callbacks cannot install a successor in the middle of retiring a source', t => {
        const { scheduler: s, compositor } = display('let B\nlet V = [80,B.x,0]\nwait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const seen = []
        s.readouts.onRelease(() => {
            s.hotSwapChild('next', fork('next', 'wait 1'))
            seen.push(s.root.children.has('next'))
        })
        s.removeChild('host')
        assert.deepEqual(seen, [false])
        assert.ok(s.root.children.has('next'))
    })
    test('binding, keyed delivery and retirement leave no stale projected answer', t => {
        const { scheduler: s, compositor } = display('let k = 1\nlet V = [80,k,0]\nwait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = s.root.children.get('host')
        const r = s.readouts
        s.bindings.bindStatic(host, 'k', 99)
        assert.deepEqual(compositor.vectorNames()[0].to, [80, 99, 0])
        const id = r.register(host.id, 'question', { scope: host, capture: () => 10, build: x => x })
        const child = r.register(host.id, 'answer', () => (r.value(id) ?? 0) + 1)
        r.recompute()
        r.drain()
        assert.equal(r.value(child), 11)
        assert.equal(r.sample(child), 11)
        r.release(host.id)
        assert.deepEqual(compositor.vectorNames(), [])
    })

    test('possession of a sheet or of a clock reading does not grant delivery or reset', t => {
        const { scheduler: s, compositor } = display('let B\nas B do\n speed 10\n fw 10\nend\nlet V = [80,B.x,0]\nwait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = s.root.children.get('host')
        const V = () => compositor.vectorNames()[0].to
        assert.deepEqual(V(), [80, 8, 0])
        s.projectDisplayAt(200)
        assert.deepEqual(V(), [80, 8, 0])
        assert.equal(s.time.current, 800)
        assert.equal(s.resetPlayClock, undefined)
        assert.equal(host.sheet.publish, undefined)
        assert.equal(host.sheet.marks.clear, undefined)
        assert.ok(host.channel.put({ type: 'beat' }))
        assert.deepEqual(host.channel.drain(), [])
        assert.equal(host.channel.length, 1)
        compositor.flush()
        assert.equal(host.channel.length, 0)
    })

    test('a new ambient ends a window even if no expression has read it yet', t => {
        const { scheduler: s, compositor } = display('wait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const token = takeHold(compositor)
        assert.ok(compositor.seekTo(200, { lease: token.id, quiet: true }))
        const beacon = s.ambients.mount('beacon')
        beacon.update({ position: [1, 2, 3], rotation: SE3.identity().rotation })
        assert.equal(compositor.observation, null)
        assert.equal(s.observationFloor, 800)
    })
    test("#7a same-H proposePlace reconciles compositor immediately before flush", t => {
        const r = display("let B\nlet V = [80, B.y, 0]\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        const before = r.compositor.vectorNames().find(v => v.name === "V")
        assert.ok(before)
        assert.equal(before.to[1], 0)

        const res = r.scheduler.proposePlace(["host", "B"], [0, 7, 0], r.scheduler.motionRevision)
        assert.equal(res.kind, "accept")
        const after = r.compositor.vectorNames().find(v => v.name === "V")
        assert.ok(after)
        assert.equal(after.to[1], 7, "compositor vectorNames reflects same-H commit without requiring flush()")
    })

    test('a receipt is stable across writes through the public store doors', t => {
        const { scheduler: s, compositor } = display('let B\nwait 2')
        t.after(() => compositor.dispose())
        compositor.seekTo(800)
        const host = s.root.children.get('host')
        const b = host.children.get('B')
        const beacon = s.ambients.mount('beacon')
        const seen = []
        const snapshot = () => [
            s.readouts.size, s.bindings.has(host, 'leak'), s.laws.version,
            b.transform.deref().position, s.registry.has(beacon.frame.id),
            host.channel.length, s.lastTickTime, s.held,
        ]
        s.onAcceptedChange(receipt => {
            seen.push([receipt, snapshot()])
            s.bindings.bindStatic(host, 'leak', 5)
            s.readouts.register(host.id, 'leak', () => 7)
            s.laws.apply({ feature: 'distance', endpoints: [host.id, b.id], scope: host.id, frame: host.id })
            beacon.update({ position: [1, 2, 3], rotation: SE3.identity().rotation })
            host.channel.put({ type: 'clear' })
            b.transform.swap(p => ({ ...p, position: [99, 0, 0] }))
            s.lastTickTime = 900
            s.held = true
        })
        s.onAcceptedChange(receipt => seen.push([receipt, snapshot()]))
        assert.equal(s.proposePlace(['host', 'B'], [0, 7, 0], s.motionRevision).kind, 'accept')
        assert.equal(seen.length, 2)
        assert.deepEqual(seen[1], seen[0])
        assert.ok(Object.isFrozen(seen[0][0]))
        assert.deepEqual(snapshot(), seen[0][1])
        assert.equal(s.registry.delete, undefined)
        assert.ok(Object.isFrozen(s.laws.active()))
    })

    test('an old ambient handle cannot update or unmount a new occupant with the same name', t => {
        const { scheduler: s, compositor } = display('wait 2')
        t.after(() => compositor.dispose())
        const first = s.ambients.mount('beacon')
        first.unmount()
        const second = s.ambients.mount('beacon')
        first.update({ position: [1, 2, 3], rotation: SE3.identity().rotation })
        assert.equal(second.read(), false)
        first.unmount()
        assert.equal(s.ambients.get('beacon').frame, second.frame)
    })
    test("#7b/#9 reentrant seat removal inside onAcceptedChange cannot tear mid-fan-out and executes after fan-out", t => {
        const r = display("let B\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        const host = r.scheduler.root.children.get("host")
        const B = host.children.get("B")
        let seenBAliveInListener2 = null
        let reentered = false
        const off1 = r.scheduler.onAcceptedChange(() => {
            if (reentered) return
            reentered = true
            r.scheduler.removeChild("host")
        })
        const off2 = r.scheduler.onAcceptedChange(() => {
            if (seenBAliveInListener2 === null) {
                seenBAliveInListener2 = r.scheduler.registry.get(B.id) === B
            }
        })
        try {
            const res = r.scheduler.proposePlace(["host", "B"], [0, 7, 0], r.scheduler.motionRevision)
            assert.equal(res.kind, "accept")
            assert.equal(
                seenBAliveInListener2,
                true,
                "Listener 2 must observe the committed state of seq before Listener 1's reentrant removal takes effect",
            )
            assert.equal(
                r.scheduler.root.children.get("host"),
                undefined,
                "reentrant removeChild('host') must execute after fan-out rather than being dropped",
            )
        } finally {
            off1()
            off2()
        }
    })

    test("#8 accepted receiver head/style publication survives without actorState across scrub and restore", t => {
        const src = [
            "let A",
            "def attach receiver do",
            "  as receiver do",
            "    show 17",
            "    beColour coral",
            "    goto 5 0",
            "  end",
            "end",
            "attach A",
            "wait 2",
        ].join("\n")
        const heads = spyHead()
        const r = display(src, {}, { createHead: heads.createHead })
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        const host = r.scheduler.root.children.get("host")
        const A = host.children.get("A")
        assert.ok(A)
        assert.equal(A.actorState ?? null, null)
        assert.equal(A.inFlight ?? null, null)
        const headBefore = r.compositor.renderOf(A.id)
        assert.equal(headBefore.visible, true)
        assert.equal(headBefore.ink, "coral")
        assert.ok(headBefore.headScale > 0)
        const headState = [...heads.heads.values()].find(h => h.colors.headkey === "coral")
        assert.equal(headState?.current.size, 17)

        const token = takeHold(r.compositor)
        if (r.compositor.seekTo(200, { lease: token.id, quiet: true })) {
            assert.deepEqual(r.compositor.renderOf(A.id), headBefore)
        }
        r.compositor.releaseHold(token)
        assert.deepEqual(r.compositor.renderOf(A.id), headBefore)

        const heads2 = spyHead()
        const r2 = display(src, {}, { createHead: heads2.createHead })
        t.after(() => r2.compositor.dispose())
        while (r2.scheduler.tick(800)) {}
        const A2 = r2.scheduler.root.children.get("host").children.get("A")
        const beforeFlush = r2.compositor.renderOf(A2.id)
        assert.equal(beforeFlush.visible, true, "receiver head must be visible in renderOf() before flush()")
        assert.equal(beforeFlush.ink, "coral")
        assert.ok(beforeFlush.headScale > 0)
        r2.compositor.flush()
        assert.deepEqual(r2.compositor.renderOf(A2.id), beforeFlush)
    })

    test("#10 fresh:true child spawn after a pose jump never rewinds observationFloor or admits pre-jump windows", t => {
        const r = display("wait 0.6\nfw 5\nspeed 10\nfw 10")
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        assert.equal(r.scheduler.observationFloor, 600)
        assert.equal(r.scheduler.admitObservation(300, 800), null)

        r.scheduler.hotSwapChild("extra", fork("extra", "wait 2"), { fresh: true })
        assert.ok(r.scheduler.observationFloor >= 600, "fresh:true child must not rewind observationFloor")
        assert.equal(r.scheduler.admitObservation(300, 800), null)
        r.compositor.seekTo(800)
        assert.equal(r.scheduler.admitObservation(300, 800), null)
    })

    test("#11 public compositor.observation is frozen and exposes no mutable Frame references", t => {
        const r = display("let B\nlet V = [80, B.y, 0]\nspeed 10\nfw 10")
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        assert.notEqual(r.compositor.handBasis, null)
        const token = takeHold(r.compositor)
        assert.equal(r.compositor.seekTo(200, { lease: token.id, quiet: true }), true)
        const obs = r.compositor.observation
        assert.ok(obs)
        assert.equal(Object.isFrozen(obs), true)
        assert.deepEqual(Object.keys(obs).sort(), ["at", "interval", "mode", "moving"])
        assert.equal(obs.mode, "window")
        assert.equal(obs.at, 200)
        assert.equal(obs.moving, true)
        assert.equal("marks" in obs, false)
        assert.equal(r.compositor.handBasis, null, "handBasis must be null while observing a historical window")
    })
})

describe("Stage authority port — exclusive revocable ownership", () => {
    const mockStage = () => ({
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    })
    const mockOpts = scheduler => ({
        focus: createFocus(scheduler),
        createText() { throw Error("fixture has no labels") },
    })

    test("revoked and null tokens cannot drain even when ownerless, and successor ownership survives late A calls", t => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        const host = scheduler.hotSwapChild("host", fork("host", "fw 5\nwait 2"), { fresh: true, deferStart: true })

        const portA = claimStage(scheduler)
        assert.ok(portA)
        assert.throws(() => claimStage(scheduler), /already has a compositor/)
        assert.equal(portA.release(), true)
        assert.equal(portA.release(), false)

        assert.ok(host.channel.put({ type: "beat" }))
        assert.deepEqual(host.channel.drain(portA.token), [], "revoked token cannot drain when ownerless")
        assert.deepEqual(host.channel.drain(null), [], "null token cannot drain when ownerless")
        assert.equal(host.channel.length, 1)
        assert.equal(host.channel.drain().length, 1, "headless drain() works when ownerless")

        const compA = createCompositor(scheduler, mockStage(), mockOpts(scheduler))
        compA.seekTo(400)
        compA.setHeld(true)
        assert.equal(scheduler.held, true)
        compA.dispose()
        assert.equal(scheduler.held, false)

        const compB = createCompositor(scheduler, mockStage(), mockOpts(scheduler))
        t.after(() => compB.dispose())
        compB.seekTo(600)
        compB.setHeld(true)
        assert.equal(scheduler.held, true)
        assert.equal(scheduler.lastTickTime, 600)

        assert.equal(compA.beginPlay(), false)
        assert.equal(compA.setHeld(false), false)
        assert.equal(compA.scrubTo(900), false)
        assert.equal(compA.seekTo(900), false)
        compA.dispose()

        assert.equal(scheduler.held, true, "late A calls must not clear B hold")
        assert.equal(scheduler.lastTickTime, 600, "late A calls must not move B horizon")
        assert.ok(host.channel.put({ type: "beat" }))
        assert.deepEqual(host.channel.drain(), [], "headless drain blocked while B owns stage")
        assert.deepEqual(host.channel.drain(portA.token), [], "revoked A token blocked while B owns stage")
        assert.equal(host.channel.length, 1)
        compB.setHeld(false)
        compB.flush()
        assert.equal(host.channel.length, 0)
    })

    test("failed createCompositor construction never leaks stage ownership", t => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild("host", fork("host", "wait 2"), { fresh: true, deferStart: true })

        assert.throws(() => createCompositor(scheduler, {}, mockOpts(scheduler)), /STAGE_CONTRACT/)
        assert.throws(() => createCompositor(scheduler, mockStage(), {}), /opts\.focus/)
        const throwingOpts = mockOpts(scheduler)
        Object.defineProperty(throwingOpts, "pacer", { get() { throw new Error("pacer boom") } })
        assert.throws(() => createCompositor(scheduler, mockStage(), throwingOpts), /pacer boom/)

        const valid = createCompositor(scheduler, mockStage(), mockOpts(scheduler))
        t.after(() => valid.dispose())
        assert.equal(valid.seekTo(300), true)
        assert.equal(scheduler.lastTickTime, 300)
    })

    test('reclaiming the stage never rewinds a play, even when the room advanced independently', t => {
        const { scheduler: s, compositor: first } = display('let B\nas B do\n speed 10\n fw 10\nend\nlet V = [80,B.x,0]\nwait 2')
        first.seekTo(800)
        first.dispose()
        const second = createCompositor(s, mockStage(), mockOpts(s))
        t.after(() => second.dispose())
        assert.equal(second.playhead, 800)
        second.advance(1600)
        assert.equal(s.lastTickTime, 800)
        s.tick(950)
        assert.equal(second.playhead, 950)
        assert.equal(second.vectorNames()[0].to[1], 9.5)
        second.flush()
        assert.equal(second.vectorNames()[0].to[1], 9.5)
        assert.equal(second.scrubTo(900), false)
        assert.equal(s.lastTickTime, 950)
    })
    test('an unserviced scrub is not a new pose, birth time, or observation interval', t => {
        const { scheduler: s, compositor: c } = display('let B\nas B do\n speed 10\n fw 10\nend\nlet V = [80,B.x,0]\nwait 2')
        t.after(() => c.dispose())
        c.seekTo(200)
        assert.equal(s.time.current, 200)
        const token = takeHold(c)
        c.scrubTo(800)
        assert.equal(c.playhead, 800)
        assert.equal(s.isSettledThrough(800), true)
        assert.equal(s.admitObservation(600, 800), null)
        c.flush()
        assert.equal(c.observedAt, 200)
        assert.equal(s.readScalar('V').value[1], 2)
        assert.equal(c.vectorNames()[0].to[1], 2)
        assert.equal(s.hotSwapChild('late', fork('late', 'wait 2')).logicalBirth, 200)
        assert.ok(c.seekTo(800, { lease: token.id, quiet: true }))
        assert.equal(s.time.current, 800)
        assert.equal(c.vectorNames()[0].to[1], 8)
        s.tick(300)
        assert.equal(s.time.horizon, 800)
        assert.equal(s.time.current, 800)
    })
    test("external scheduler transport setters are ignored while staged and work while headless", t => {
        const headless = buildWorld({ capacity: 512, clock: () => 0 })
        headless.held = true
        headless.lastTickTime = 250
        headless.done = true
        assert.equal(headless.held, true)
        assert.equal(headless.lastTickTime, 250)
        assert.equal(headless.done, true)

        const { scheduler, compositor } = display("wait 2")
        t.after(() => compositor.dispose())
        compositor.seekTo(400)
        scheduler.held = true
        scheduler.lastTickTime = 999
        scheduler.done = true
        assert.equal(scheduler.held, false)
        assert.equal(scheduler.lastTickTime, 400)
        assert.equal(scheduler.done, false)

        compositor.dispose()
        scheduler.held = true
        scheduler.lastTickTime = 999
        assert.equal(scheduler.held, true)
        assert.equal(scheduler.lastTickTime, 999)
    })

    test("reentrant compositor transport calls during onAcceptedChange refuse before mutating H, transport, or holder", t => {
        const r = display("let B\nspeed 10\nfw 10\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(800)
        const token = takeHold(r.compositor)
        assert.equal(r.compositor.holdOwner, token)

        const results = {}
        const off = r.scheduler.onAcceptedChange(() => {
            results.setHeld = r.compositor.setHeld(false)
            results.scrubTo = r.compositor.scrubTo(1200)
            results.seekTo = r.compositor.seekTo(1200)
            results.beginPlay = r.compositor.beginPlay()
        })
        try {
            assert.equal(r.scheduler.proposePlace(["host", "B"], [0, 5, 0], r.scheduler.motionRevision).kind, "accept")
        } finally {
            off()
        }
        assert.deepEqual(results, { setHeld: false, scrubTo: false, seekTo: false, beginPlay: false })
        assert.equal(r.compositor.playhead, 800)
        assert.equal(r.scheduler.lastTickTime, 800)
        assert.equal(r.compositor.held, true)
        assert.equal(r.compositor.holdOwner, token)
    })

    test("mid-pass dispose revokes paper, preserves Sheet.pending, unwinds drive permit, and defers unhold safely", t => {
        const r = display("show 10\nwait 0.3\nfw 5\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r.compositor.seekTo(200)
        const host = r.scheduler.root.children.get("host")
        const token = takeHold(r.compositor)
        let sinkRan = false
        r.compositor.watchCatch({
            eligible: 400,
            sink() {
                if (sinkRan) return
                sinkRan = true
                r.compositor.dispose()
            },
        })
        assert.equal(r.compositor.seekTo(400, { lease: token.id }), false)
        assert.equal(sinkRan, true)
        assert.equal(r.compositor.beginPlay(), false)
        assert.equal(r.scheduler.held, false)
        assert.ok(host.sheet.pending, "mid-pass dispose must not steal Sheet.pending after revocation")
        assert.ok(host.channel.put({ type: "beat" }))
        assert.equal(host.channel.drain().length, 1, "headless drain restored after mid-pass dispose")

        const r2 = display("let B\nwait 2", {
            admit: ({ requested }) => ({ accepted: true, transform: requested }),
        })
        r2.compositor.seekTo(300)
        r2.compositor.setHeld(true)
        let successor = null
        const off = r2.scheduler.onAcceptedChange(() => {
            if (successor) return
            r2.compositor.dispose()
            assert.equal(r2.scheduler.held, true, "unhold deferred while notifyingCommit is active")
            successor = createCompositor(r2.scheduler, mockStage(), mockOpts(r2.scheduler))
        })
        try {
            assert.equal(r2.scheduler.proposePlace(["host", "B"], [0, 4, 0], r2.scheduler.motionRevision).kind, "accept")
        } finally {
            off()
        }
        t.after(() => successor?.dispose())
        assert.ok(successor)
        assert.equal(r2.scheduler.held, true, "deferred unhold from disposed A must not clear successor B hold")
    })

    test("seat replacement and removal release invalidated hold automatically via stage port", t => {
        const r = display("wait 2")
        t.after(() => r.compositor.dispose())
        r.compositor.seekTo(200)
        const host = r.scheduler.root.children.get("host")
        const token = { id: 7, witness: () => r.scheduler.root.children.get("host") === host }
        assert.equal(r.compositor.hold(token), true)
        assert.equal(r.compositor.held, true)

        r.scheduler.hotSwapChild("host", fork("host", "wait 3"), { fresh: true })
        assert.equal(r.compositor.held, false, "hotSwapChild releases hold without manual _onSeatChange wiring")
        assert.equal(r.compositor.holdOwner, null)

        const host2 = r.scheduler.root.children.get("host")
        const token2 = { id: 8, witness: () => r.scheduler.root.children.get("host") === host2 }
        assert.equal(r.compositor.hold(token2), true)
        r.scheduler.removeChild("host")
        assert.equal(r.compositor.held, false, "removeChild releases hold without manual _onSeatChange wiring")
        assert.equal(r.compositor.holdOwner, null)
    })
})


