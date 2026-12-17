import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { createScheduler, metaRoot, frameWorldTransform, worldTransform, localPoseAt } from "../../../assets/js/turtling/scheduler.js"
import { createCompositor } from "../../../assets/js/turtling/compositor.js"
import { createMaterialCache } from "../../../assets/js/turtling/render/line/material-cache.js"
import { Group, Vector3 } from "../../../assets/js/utils/three-entry.js"
import { parseProgram } from "../../../assets/js/turtling/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"
import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { createGesture } from "../../../assets/js/turtling/laws/gesture.js"
import { actionBetween } from "../../../assets/js/turtling/laws/action.js"
import { captureHandHoldGhosts, endHandHoldGhosts } from "../../../assets/js/turtling/hand_ghost.js"

const near = (a, b, tol = 1e-5, msg = "") =>
    assert.ok(Math.abs(a - b) <= tol, `${msg}: expected ${a} ≈ ${b} (±${tol})`)

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function makeWorld(opts = {}) {
    const scheduler = createScheduler(metaRoot(), {
        rootName: "world",
        createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
        clock: () => 0,
        onShout: () => {},
        ...opts,
    })
    const stage = {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 250) },
        materials: createMaterialCache(),
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }
    const createHead = (group) => {
        let pos = [0, 0, 0]
        const turtleGroup = new Group()
        group.add(turtleGroup)
        return {
            turtleGroup,
            show() { turtleGroup.visible = true },
            hide() { turtleGroup.visible = false },
            update(p) { pos = [...p]; turtleGroup.position.set(p[0], p[1], p[2]) },
            position() { return new Vector3(pos[0], pos[1], pos[2]) },
            scale() {},
        }
    }
    const compositor = createCompositor(scheduler, stage, {
        focus: { kindled: null, isFocused: () => false, inFocusedSubtree: () => false },
        createText: () => { const g = new Group(); g.sync = () => {}; return g },
        createHead,
        createShapist: () => ({ addPolygon() { return null }, clear() {}, dispose() {}, removeMesh() { return false } }),
    })
    const seat = (key, src, seatOpts = {}) => scheduler.hotSwapChild(key, {
        name: key,
        code: { ast: parseProgram(src), functions: null },
        env: { scope: {}, functions: {} },
        origin: SE3.identity(),
    }, seatOpts)
    return { scheduler, compositor, seat }
}

const SPINE_DEF = `def spine links spacing do
  loop links+1 do
    let "J[count]"
    let "J[count]".z = 0
    jmp 0-spacing
  end
  loop links do
    let distance("J[count]", "J[count+1]") = spacing
  end
end
`

const SPINE_SPEED = `${SPINE_DEF}
spine 6 40
as "J0" do
  beColour gold
  speed 150
  loop 60 do
    fw 100
    rt 60
  end
end
`

const SPINE_WAIT = `${SPINE_DEF}
spine 6 40
as "J0" do
  beColour gold
  loop 6 do
    fw 100
    rt 60
    wait 1/2
  end
end
`

function assertSpineLinks(host, links = 6, spacing = 40, t = undefined, tol = 1e-3) {
    for (let i = 0; i < links; i++) {
        const a = frameWorldTransform(host.children.get(`J${i}`), t).position
        const b = frameWorldTransform(host.children.get(`J${i + 1}`), t).position
        near(dist3(a, b), spacing, tol, `link J${i}-J${i + 1}`)
    }
}

describe("Cut A: epoch cut, cohort defer, kinematic remainder, and Replay safety", () => {
    test("spine 6 40 + speed 150: requestMotion refuses in-flight; defer + cutEpochAt bends live and resumes remainder without catch-up teleport", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)

        w.compositor.scrubTo(900)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])

        const j0 = host.children.get("J0")
        const j3 = host.children.get("J3")
        assert.ok(j0.inFlight && j3.inFlight, "J0 and J3 are in-flight in one CoupledFlow during leg 2")
        assert.equal(j0.inFlight.group, j3.inFlight.group)

        const leg2RemainingMs = j0.inFlight.t1 - 900
        const leg2RemainingDist = (leg2RemainingMs / 1000) * 150
        const j0At900 = frameWorldTransform(j0, 900).position
        const j3At900 = frameWorldTransform(j3, 900).position

        const busy = w.scheduler.requestMotion(j3, {
            rotation: j3.transform.deref().rotation,
            position: [j3.transform.deref().position[0] + 15, j3.transform.deref().position[1] + 25, 0],
        }, w.scheduler.motionRevision)
        assert.equal(busy.kind, "busy", "requestMotion refuses writing into a shadowed inFlight knot")

        const close = w.scheduler.defer(j3)
        const cut = w.scheduler.cutEpochAt(j3, 900)
        assert.ok(cut && cut.length >= 1, "cutEpochAt commits the active coupled flow")
        assert.equal(j0.inFlight, null, "J0 committed on cut")
        assert.equal(j3.inFlight, null, "J3 committed on cut")
        near(dist3(frameWorldTransform(j0).position, j0At900), 0, 1e-3, "J0 committed at exact t=900ms pose")
        near(dist3(frameWorldTransform(j3).position, j3At900), 0, 1e-3, "J3 committed at exact t=900ms pose")
        assertSpineLinks(host)

        const cur = j3.transform.deref()
        const bent = w.scheduler.requestMotion(j3, {
            rotation: cur.rotation,
            position: [cur.position[0] + 15, cur.position[1] + 25, 0],
        }, w.scheduler.motionRevision)
        assert.equal(bent.kind, "accept", "hand drag bends interior J3 cleanly on committed knot")
        const j3BentWorld = [...frameWorldTransform(j3).position]
        assert.ok(j3BentWorld[1] > 15, `J3 actually bent into +Y (got y=${j3BentWorld[1]})`)
        assertSpineLinks(host)

        w.compositor.scrubTo(3200)
        w.compositor.flush()
        assert.equal(j0.inFlight, null, "deferred cohort stays paused across 2.3s hold")
        assert.deepEqual(frameWorldTransform(j3).position, j3BentWorld, "held edit is never overwritten during defer")

        const j0BeforeRelease = [...frameWorldTransform(j0).position]
        close()

        w.compositor.scrubTo(3300)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])
        assert.ok(j0.inFlight, "remainder flow launches cleanly after release without teleporting legs")
        assert.ok(j0.inFlight.t0 >= 3200 - 1e-6, `re-anchored t0=${j0.inFlight.t0} >= 3200 (no catch-up)`)
        near(j0.inFlight.t1 - j0.inFlight.t0, leg2RemainingMs, 2, "remainder duration matches remaining leg 2 time")
        assertSpineLinks(host, 6, 40, 3300)

        const tEnd = Math.ceil(j0.inFlight.t1) + 1
        w.compositor.scrubTo(tEnd)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])
        near(dist3(j0BeforeRelease, frameWorldTransform(j0, j0.inFlight ? tEnd : undefined).position), leg2RemainingDist, 2, "J0 completed remaining leg 2 distance")
        assertSpineLinks(host, 6, 40, tEnd)
    })

    test("spine 6 40 + speed 150: dragging leaf J6 (circle locus) mid-flight and replaying produces zero errors", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(200)
        w.compositor.flush()

        const j6 = host.children.get("J6")
        const close = w.scheduler.defer(j6)
        w.scheduler.cutEpochAt(j6, 200)
        const cur = j6.transform.deref()
        const drag = w.scheduler.requestMotion(j6, {
            rotation: cur.rotation,
            position: [cur.position[0] + 10, cur.position[1] + 25, 0],
        }, w.scheduler.motionRevision)
        assert.equal(drag.kind, "accept", "dragging leaf J6 mid-flight accepts")
        close()

        const replayed = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(200)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [], "Replay after dragging leaf J6 has zero errors")
        assertSpineLinks(replayed, 6, 40, 200)
    })

    test("spine 6 40 + wait 1/2: dragging interior J3 (points locus) and replaying produces zero errors", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_WAIT, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(100)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])

        const j3 = host.children.get("J3")
        const before = j3.transform.deref().position
        const verdict = w.scheduler.requestMotion(j3, {
            rotation: j3.transform.deref().rotation,
            position: [before[0], before[1] + 25, 0],
        }, w.scheduler.motionRevision)
        assert.equal(verdict.kind, "accept", "dragging J3 during wait succeeds")
        assertSpineLinks(host)

        const replayed = w.seat("Host", SPINE_WAIT, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(100)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [], "Replay after dragging interior J3 has zero errors")
        assertSpineLinks(replayed)
    })

    test("actionBetween returns null for discrete points locus while preserving affine loci", () => {
        assert.equal(actionBetween({ kind: "points", points: [[0, 0, 0], [0, 10, 0]] }, [0, 0, 0], [0, 10, 0]), null)
        assert.deepEqual(actionBetween({ kind: "plane", point: [0, 0, 0], normal: [0, 0, 1] }, [0, 0, 0], [5, 0, 0]), {
            kind: "translation",
            by: [5, 0, 0],
        })
    })

    test("dormant coupled-seed fallback: an incompatible offered translation seed yields cleanly on coupled Replay and keeps provenance for later uncoupled restoration", () => {
        const w = makeWorld()
        const offered = w.scheduler.offerAt("Host", {
            v: 1,
            inputs: [{ route: { root: "document", names: ["J3"] }, action: { kind: "translation", by: [0, 35, 0] } }],
        })
        assert.equal(offered.kind, "accept")

        const host = w.seat("Host", SPINE_WAIT, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(100)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [], "incompatible coupled translation seed goes dormant instead of crashing Replay")
        assertSpineLinks(host)
        const j3Dormant = host.children.get("J3")
        assert.ok(j3Dormant.handBase, "dormant coupled seed preserves handBase provenance")
        const choices = w.scheduler.handChoices("Host")
        assert.equal(choices.length, 1, "dormant choice stays inspectable and undoable in handChoices")
        assert.deepEqual(choices[0].names, ["J3"])
        assert.deepEqual(choices[0].action, { kind: "translation", by: [0, 35, 0] })

        const uncoupled = w.seat("Host", `def joints do
  loop 7 do
    let "J[count]"
    let "J[count]".z = 0
    jmp -40
  end
end
joints`, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.flush()
        assert.deepEqual(w.scheduler.errors, [])
        near(frameWorldTransform(uncoupled.children.get("J3")).position[1], 35, 1e-3, "dormant translation restores when coupling is removed")
    })

    test("D063 decline-mutates-nothing: rejected pointerDown never calls capture or splits an active flow", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(200)
        w.compositor.flush()

        const j3 = host.children.get("J3")
        let captureCalls = 0
        const gesture = createGesture({
            candidates: () => [{ name: "J3", frame: j3 }],
            anchorOf: frame => w.scheduler.poseAt(frame, 200),
            poseOf: frame => localPoseAt(frame, 200),
            birthOf: frame => worldTransform(frame, 200),
            registered: frame => w.scheduler.registry.get(frame.id) === frame,
            requestMotion: (f, p, r, ref, i) => w.scheduler.requestMotion(f, p, r, ref, i),
            revision: () => w.scheduler.motionRevision,
            wake: () => {},
            project: () => ({ x: 100, y: 100 }),
            rayAt: () => ({ origin: [0, 0, 100], direction: [1, 0, 0] }),
            facing: () => [0, 0, 1],
            capture: ({ frame }) => {
                captureCalls++
                const close = w.scheduler.defer(frame)
                w.scheduler.cutEpochAt(frame, 200)
                return close
            },
            release: () => {},
            setControls: () => {},
            controlsEnabled: () => true,
            onReadout: () => {},
        })

        const res = gesture.pointerDown({ pointerId: 1, x: 100, y: 100 })
        assert.equal(res.claimed, false, "parallel ray misses facing plane and declines")
        assert.equal(captureCalls, 0, "declined press never calls capture")
        assert.ok(j3.inFlight, "declined press never splits the active CoupledFlow")
    })

    test("cohort defer does not block unrelated concurrent actors", () => {
        const w = makeWorld()
        const src = `${SPINE_SPEED}
let Bystander
as Bystander do
  speed 100
  fw 50
end
`
        const host = w.seat("Host", src, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(200)
        w.compositor.flush()

        const j3 = host.children.get("J3")
        const bystander = host.children.get("Bystander")
        const close = w.scheduler.defer(j3)
        w.scheduler.cutEpochAt(j3, 200)

        w.compositor.scrubTo(600)
        w.compositor.flush()
        near(bystander.transform.deref().position[0], 50, 1e-3, "unrelated Bystander completes normally while J3 is deferred")
        assert.equal(host.children.get("J0").inFlight, null, "J0 stays paused while J3 is deferred")
        close()
    })
})

describe("Cut A: a second paused grab restores the cut it already promoted", () => {
    test("fallback specs re-promote the exact counterfactual moonlight and re-anchor to the hand", () => {
        const w = makeWorld()
        const host = w.seat("Host", SPINE_SPEED, { deferStart: true })
        w.compositor.beginPlay()
        w.compositor.advance(0)
        w.compositor.scrubTo(900)
        w.compositor.flush()

        const j0 = host.children.get("J0")
        const j3 = host.children.get("J3")
        assert.ok(j0.inFlight && j3.inFlight)

        w.compositor.setHeld(true)
        const first = captureHandHoldGhosts(w.scheduler, j3, 900)
        assert.ok(first.promoteSpecs.length > 0, "the live flow offers a cut to promote")
        assert.equal(first.promoteSpecs.find((spec) => spec.subjectFrameId === j3.id).anchor, "from-here")
        assert.equal(first.promoteSpecs.find((spec) => spec.subjectFrameId === j0.id).anchor, null)

        w.scheduler.defer(j3)
        w.scheduler.cutEpochAt(j3, 900)
        assert.equal(j3.inFlight, null, "the first grab split the flow")
        const promoted = endHandHoldGhosts(w.scheduler, first, { armed: true })
        assert.ok(promoted.length > 0)

        for (const id of promoted) w.scheduler.ghosts.dismiss(id)
        w.scheduler.requestMotion(j3, first.prePose, w.scheduler.motionRevision)
        assert.equal(w.scheduler.ghosts.size, 0, "revert exhaled the promoted moonlight")

        const second = captureHandHoldGhosts(w.scheduler, j3, 900, { fallbackSpecs: first.promoteSpecs })
        assert.equal(second.promoteSpecs.length, first.promoteSpecs.length, "no in-flight flow, the cut is reused")
        assert.equal(second.promoteSpecs.find((spec) => spec.subjectFrameId === j3.id).anchor, "from-here")
        assert.equal(second.promoteSpecs.find((spec) => spec.subjectFrameId === j0.id).anchor, null)
        const repromoted = endHandHoldGhosts(w.scheduler, second, { armed: true })
        assert.equal(repromoted.length, promoted.length, "the same counterfactual moonlight returns")

        for (const id of repromoted) w.scheduler.ghosts.dismiss(id)
        const sibling = captureHandHoldGhosts(w.scheduler, j0, 900, { fallbackSpecs: first.promoteSpecs })
        assert.equal(sibling.promoteSpecs.find((spec) => spec.subjectFrameId === j0.id).anchor, "from-here")
        assert.equal(sibling.promoteSpecs.find((spec) => spec.subjectFrameId === j3.id).anchor, null)
        endHandHoldGhosts(w.scheduler, sibling, { armed: false })
    })
})
