// The gesture's composition. The predicates and the formatting are witnessed
// elsewhere; what is proved here is that they compose — arbitration, the grab
// offset, cancellation on a changed declaration, and ownership restoration.
// (id:laws-decl-handle)
// Run: node --test test/js/laws/gesture_test.mjs
import { test } from "node:test"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { buildWorld, fork, drive } from "./harness.mjs"
import { createGesture } from "../../../assets/js/turtling/laws/gesture.js"
import { DRAG_SLOP, HIT_RADIUS } from "../../../assets/js/turtling/laws/feel.js"
import { exposed, freePoint, pointCandidates } from "../../../assets/js/turtling/laws/batch.js"
import { pointStateOf, preparePointRead } from "../../../assets/js/turtling/laws/point_state.js"
import { frameWorldTransform, worldTransform } from "../../../assets/js/turtling/scheduler.js"
import { SE3 } from "../../../assets/js/turtling/se3.js"

const pass = ({ requested }) => ({ accepted: true, transform: requested })

const find = (frame, name) => {
    if (frame.name === name) return frame
    for (const child of frame.children.values()) {
        const hit = find(child, name)
        if (hit) return hit
    }
    return null
}

// A screen whose world-to-pixel scale is 100, and a ray that falls straight down
// on the pixel it is given — so a witness can name a world point in pixels.
const harness = (scheduler, frames, { controlsEnabled = true, requestMotion, onAccepted, canTouch, locusOf, facing = [0, 0, -1], slop = 0, view = null, sampleView, detents = null, hoverCandidates = null } = {}) => {
    const requests = []
    const readouts = []
    const state = { captured: null, controls: { enabled: controlsEnabled }, woke: 0, now: 0 }
    const gesture = createGesture({
        candidates: () => frames.map((frame) => ({ name: frame.name, frame })),
        hoverCandidates: hoverCandidates ?? undefined,
        view: sampleView,
        anchorOf: (frame) => frameWorldTransform(frame),
        birthOf: (frame) => worldTransform(frame),
        registered: (frame) => scheduler.registry.get(frame.id) === frame,
        canTouch,
        requestMotion: (frame, pose, revision, ref, intent) => {
            requests.push({ frame, pose, intent })
            return requestMotion ? requestMotion(frame, pose, revision, ref, intent) : { kind: "accept" }
        },
        revision: () => scheduler.motionRevision,
        homeOf: frame => scheduler.handHome(frame),
        wake: () => { state.woke++ },
        project: view ? (world) => view.project(world) : (world) => ({ x: world[0] * 100, y: world[1] * 100 }),
        rayAt: view ? (x, y) => view.rayAt(x, y) : (x, y) => ({ origin: [x / 100, y / 100, 5], direction: [...facing] }),
        facing: view ? () => view.facing() : () => facing,
        capture: ({ pointerId }) => { state.captured = pointerId },
        release: () => { state.captured = null },
        setControls: (enabled) => { state.controls.enabled = enabled },
        controlsEnabled: () => state.controls.enabled,
        onReadout: (line) => readouts.push(line),
        locusOf,
        detents,
        onAccepted,
        slop,
        now: () => state.now,
    })
    return {
        gesture, requests, readouts, state,
        down: (at) => gesture.pointerDown({ pointerId: 1, ...at }),
        move: (at) => gesture.pointerMove({ pointerId: 1, ...at }),
        up: () => gesture.pointerUp({ pointerId: 1 }),
        cancel: () => gesture.pointerCancel({ pointerId: 1 }),
        last: () => readouts.at(-1),
    }
}


test("a circle gets one view per sample, not one per projection or one per grab", () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host", "jmpto 0 1\nlet A\nlet A.z=0\nlet distance(A,[0,0,0])=1"))
    drive(scheduler)
    const counts = []
    const h = harness(scheduler, [host.children.get("A")], {
        locusOf: frame => pointStateOf(frame, scheduler).locus,
        sampleView() {
            const i = counts.push(0) - 1
            return {
                project([x,y]) { counts[i]++; return { x:x*100, y:y*100 } },
                rayAt: (x,y) => ({ origin:[x/100,y/100,5], direction:[0,0,-1] }),
                facing: () => [0,0,-1],
            }
        },
    })
    assert.ok(h.down({x:0,y:100}).claimed)
    h.move({x:80,y:60})
    h.move({x:100,y:0})
    assert.equal(h.requests.length,2)
    assert.equal(counts.length,3)
    assert.ok(counts.every(n=>n>1))
})
test("only a free point can be touched; attaching as A cancels an ongoing grab", () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host", "let a"))
    const a = host.children.get("a")
    const h = harness(scheduler, [a], {
        canTouch: freePoint,
        requestMotion: (frame, pose, revision) => scheduler.requestMotion(frame, pose, revision),
    })
    assert.equal(h.down({ x: 0, y: 0 }).claimed, true)
    assert.equal(h.move({ x: 100, y: 0 }).outcome, "accepted")
    assert.deepEqual(a.transform.deref().position.slice(0, 2), [1, 0])

    // A body arriving mid-capture withdraws the free-point privilege before
    // another pointer move. Joining through `as` is fenced in declaration_test.
    a.actorState = { headSize: 10 }
    assert.equal(h.move({ x: 200, y: 0 }).cancelled, true)
    assert.deepEqual(a.transform.deref().position.slice(0, 2), [1, 0],
        "the last accepted point stays; the head gets no pointer request")
    assert.equal(h.state.captured, null)
    assert.equal(h.down({ x: 100, y: 0 }).claimed, false)
})
// A settled, finished play with one declared place at (3,0), turned 90°.
const seated = (source = "let a\nas a do\n  goto 3 0\n  rt 90\nend") => {
    const scheduler = buildWorld({ admit: pass })
    const host = scheduler.hotSwapChild("host", fork("host", source))
    drive(scheduler)
    return { scheduler, host, a: find(host, "a") }
}

// The cursor cannot promise a hand the press would refuse: both read the same
// four gates (offered · touchable · under the pointer · lawful to hold).
// (id:laws-decl-handle)
test("the cursor's question is the press's question: grab exactly where a hand is taken", () => {
    const { scheduler, a } = seated()
    const h = harness(scheduler, [a])

    assert.equal(h.gesture.hoveredAt({ x: 300, y: 0 }), true, "on the point")
    assert.equal(h.gesture.hoveredAt({ x: 300 + HIT_RADIUS - 1, y: 0 }), true, "inside the radius")
    assert.equal(h.gesture.hoveredAt({ x: 300 + HIT_RADIUS + 1, y: 0 }), false, "outside it")
    assert.equal(h.gesture.hoveredAt({ x: 0, y: 0 }), false, "bare glass is no hand")

    assert.equal(h.down({ x: 300, y: 0 }).claimed, true, "and the press agrees on the point")
    h.up()
    assert.equal(h.down({ x: 0, y: 0 }).claimed, false, "and on the bare glass")
})

// The cursor must never pay for the display's read pass. It reads the list the
// LAST DRAW already offered; a press keeps the exact list, so a frame-old cache
// can only cost the cursor, never a gesture.
test("hover reads the draw's own list; a press keeps the exact one", () => {
    const { scheduler, a } = seated()

    const cold = harness(scheduler, [a], { hoverCandidates: () => [] })
    assert.equal(cold.gesture.hoveredAt({ x: 300, y: 0 }), false, "an empty draw list offers nothing")
    assert.equal(cold.down({ x: 300, y: 0 }).claimed, true, "the press still reads the exact list")

    const warm = harness(scheduler, [a], { hoverCandidates: () => [{ name: a.name, frame: a }] })
    assert.equal(warm.gesture.hoveredAt({ x: 300, y: 0 }), true, "and the cursor believes the draw")
})

test("a point the law refuses does not ask for the hand either", () => {
    const { scheduler, a } = seated()
    const h = harness(scheduler, [a], { canTouch: () => false })

    assert.equal(h.gesture.hoveredAt({ x: 300, y: 0 }), false, "no touch, no cursor")
    assert.equal(h.down({ x: 300, y: 0 }).claimed, false, "no touch, no press")
})

test("positive: an off-centre grab moves by the pointer's delta, never by a jump", () => {
    const { scheduler, a } = seated()
    assert.deepEqual(a.transform.deref().position.slice(0, 2), [3, 0], "settled at (3,0)")
    const before = [...frameWorldTransform(a).position]
    const heading = a.transform.deref().rotation
    // The request is expressed in the place's BIRTH frame, so that is the frame it
    // is read back through. (id:laws-decl-anchor)
    const worldAt = (pose) => SE3.compose(worldTransform(a), pose).position
    const startWorld = worldAt({ rotation: heading, position: before })

    const h = harness(scheduler, [a])
    // The point is at pixel (300, 0). Grab 6 px right, 5 px down — off centre.
    const grab = h.down({ x: 306, y: 5 })
    assert.equal(grab.claimed, true)
    assert.equal(grab.point, "a")
    assert.equal(grab.frame, a, "the frame travels back, so a cue can be exact")
    assert.equal(h.state.captured, 1, "the pointer was captured")
    assert.equal(h.state.controls.enabled, false, "the hand owns the camera")

    // Move 2 px right, 2 px down. The point must move by the POINTER's world
    // delta — 0.02 each way at 100 px per unit — and not jump to the pointer,
    // which is still 6 px and 5 px away from where it was grabbed.
    assert.deepEqual(h.move({ x: 308, y: 7 }), { moved: true, outcome: "accepted" })
    assert.equal(h.requests.length, 1)
    const requested = h.requests[0].pose
    const moved = worldAt(requested).map((n, i) => n - startWorld[i])
    assert.ok(Math.abs(moved[0] - 0.02) < 1e-9 && Math.abs(moved[1] - 0.02) < 1e-9,
        `not the pointer's delta: ${moved}`)
    // And it did not snap: the point is not under the pointer.
    const underPointer = worldAt(requested)
    assert.ok(Math.hypot(underPointer[0] - 3.08, underPointer[1] - 0.07) > 0.01,
        "the point snapped to the pointer")
    assert.equal(requested.rotation, heading, "heading preserved through the drag")
    assert.equal(h.state.woke, 1, "an accepted move wakes the canvas")
    assert.deepEqual(h.last().outcome, "accepted")
    assert.deepEqual(h.last().before, before)

    h.up()
    assert.equal(h.state.captured, null, "capture released")
    assert.equal(h.state.controls.enabled, true, "camera handed back")
})

test("positive: the camera's own previous state comes back, not an unconditional enable", () => {
    const { scheduler, a } = seated()
    const h = harness(scheduler, [a], { controlsEnabled: false })
    assert.equal(h.down({ x: 300, y: 0 }).claimed, true)
    assert.equal(h.state.controls.enabled, false, "already off, and stays off while dragging")
    h.up()
    assert.equal(h.state.controls.enabled, false, "restored to what it was, not forced on")
})

test("an off-plane point composes like any other: the view plane decides", () => {
    // The program itself moves the place out of its birth plane. Nothing errors —
    // and the drag is not refused: the frozen view plane says where it goes.
    const { scheduler, a } = seated("let a\nas a do\n  pitch 90\n  fw 1\nend")
    const before = [...a.transform.deref().position]
    assert.notEqual(before[2], 0, "the place really left the plane")

    const h = harness(scheduler, [a], {
        requestMotion: (frame, pose, revision) => scheduler.requestMotion(frame, pose, revision),
    })
    assert.equal(h.down({ x: before[0] * 100, y: before[1] * 100 }).claimed, true,
        "an out-of-plane point is a point")
    assert.deepEqual(h.move({ x: before[0] * 100 + 20, y: before[1] * 100 }), { moved: true, outcome: "accepted" })
    assert.deepEqual(a.transform.deref().position.map((n) => +n.toFixed(6)),
        [before[0] + 0.2, before[1], before[2]].map((n) => +n.toFixed(6)), "the drag moved on the view plane — z included")
    h.up()
    assert.equal(h.state.controls.enabled, true, "the camera was handed back")
})

test("lifetime: removing the declaration mid-drag ends the capture and frees the camera", () => {
    const { scheduler, host, a } = seated()
    const h = harness(scheduler, [a])
    assert.equal(h.down({ x: 300, y: 0 }).claimed, true)
    assert.equal(h.state.controls.enabled, false)
    assert.equal(h.gesture.grabbed?.frame, a, "grabbed reports the live frame")

    // The scope is replaced by one that declares nothing. The frame survives.
    scheduler.removeChild("host")
    assert.equal(scheduler.registry.get(a.id), undefined, "the whole subtree left the play")
    assert.equal(h.gesture.grabbed, null, "grabbed drops immediately when the grabbed frame leaves the registry")

    assert.deepEqual(h.move({ x: 340, y: 0 }), { moved: false, cancelled: true })
    assert.deepEqual(h.requests, [], "no stale motion acted")
    assert.equal(h.state.captured, null, "capture ended")
    assert.equal(h.state.controls.enabled, true, "camera control restored")
    assert.equal(h.last().outcome, "obsolete", "and the reason is the identity, not the pointer")
    assert.equal(find(host, "a"), a, "the retained frame is still the same frame")
})

test("lifetime: cancellation discards the pending target and keeps accepted movement", () => {
    // Unturned, so local and world axes agree and the numbers read plainly.
    const { scheduler, a } = seated("let a\nas a do\n  goto 3 0\nend")
    const accepted = []
    const h = harness(scheduler, [a], {
        requestMotion: (frame, pose) => { accepted.push([...pose.position]); return { kind: "accept" } },
    })
    h.down({ x: 300, y: 0 })
    h.move({ x: 310, y: 0 })
    h.move({ x: 320, y: 0 })
    assert.equal(accepted.length, 2, "two moves were accepted")

    h.cancel()
    assert.equal(h.state.captured, null)
    assert.equal(h.state.controls.enabled, true)
    assert.equal(h.last().outcome, "cancelled")
    assert.equal(accepted.length, 2, "cancellation asked for nothing further")
    assert.deepEqual(accepted[0], [3.1, 0, 0], "and undid nothing already accepted")
})

test("one pointer owns the hand, and only the owner's events are obeyed", () => {
    const { scheduler, a } = seated()
    const h = harness(scheduler, [a])
    assert.equal(h.down({ x: 300, y: 0 }).claimed, true)
    // A second pointer is refused while the first owns the gesture.
    assert.deepEqual(h.gesture.pointerDown({ pointerId: 2, x: 300, y: 0 }), { claimed: false })
    // And a foreign pointer's move is ignored.
    assert.deepEqual(h.gesture.pointerMove({ pointerId: 2, x: 400, y: 0 }), { moved: false })
    assert.deepEqual(h.gesture.pointerUp({ pointerId: 2 }), { ended: false })
    assert.equal(h.state.captured, 1, "still the first pointer's capture")
    h.up()
    assert.equal(h.state.captured, null)
})

test("disposal during a drag leaves no active gesture", () => {
    const { scheduler, a } = seated()
    const h = harness(scheduler, [a])
    h.down({ x: 300, y: 0 })
    assert.deepEqual(h.gesture.dispose(), { ended: true })
    assert.equal(h.state.captured, null)
    assert.equal(h.state.controls.enabled, true)
    assert.deepEqual(h.gesture.grabbed, null)
    assert.deepEqual(h.gesture.dispose(), { ended: false })
})

test("a refused move is reported and changes nothing", () => {
    const { scheduler, a } = seated()
    const before = [...a.transform.deref().position]
    const h = harness(scheduler, [a], { requestMotion: () => ({ kind: "refuse" }) })
    h.down({ x: 300, y: 0 })
    assert.deepEqual(h.move({ x: 310, y: 0 }), { moved: true, outcome: "rejected" })
    assert.equal(h.state.woke, 0, "a refused move wakes nothing")
    assert.deepEqual(a.transform.deref().position, before, "accepted geometry is untouched")
})


// The real source-law combination, never an injected description: one distance from a
// held B, authored, parsed and realized by the scheduler the shell runs. (id:laws-decl-anchor)
const onSphere = (at = [3, 0, 4]) => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host",
        "let A\nlet B\nas B do\n  let A.distance = 5\nend"))
    drive(scheduler)
    const A = find(host, "A")
    const B = find(host, "B")
    assert.ok(same(A.transform.deref().position, [5, 0, 0]), "the law realized A on the sphere")
    scheduler.requestMotion(A, { rotation: A.transform.deref().rotation, position: at }, scheduler.motionRevision)
    drive(scheduler)
    assert.ok(same(A.transform.deref().position, at), `A sits on a valid sphere point, got ${A.transform.deref().position}`)
    return { scheduler, A, B, world: frameWorldTransform(A).position }
}

const same = (a, b, eps = 1e-9) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= eps
const realMotion = (scheduler) => (frame, pose, revision, ref, intent) => scheduler.requestMotion(frame, pose, revision, ref, intent)


test('drag M out from under both of its readings and draw even between sparse pointer samples', () => {
    const code = readFileSync(new URL('../../../scripts/play/rungs/wave-and-steps.plang', import.meta.url), 'utf8')
    for (const [samples, coalesced] of [[[180], false], [[-90, 0, 90, 180], false], [[-90, 0, 90, 180], true]]) {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', code))
        drive(scheduler)
        const read = preparePointRead(scheduler)
        const candidates = pointCandidates(scheduler.registry.values(), f => exposed(f) && read(f).interaction.offered)
        const h = harness(scheduler, candidates, { requestMotion: realMotion(scheduler), locusOf: f => read(f).locus })
        assert.equal(h.down({ x: -18000, y: 0 }).point, 'M')
        for (const x of samples) {
            assert.equal(h.move({ x: x * 100, y: 0 }).outcome, 'accepted')
            if (!coalesced) drive(scheduler)
        }
        h.up()
        drive(scheduler)
        assert.deepEqual(scheduler.errors, [])
        assert.deepEqual(frameWorldTransform(host.children.get('M')).position, [180,0,0])
        const wave = scheduler.readScalar('blue').value.runs
        const steps = scheduler.readScalar('goldSteps').value.runs
        assert.equal(wave.length, 1)
        assert.ok(wave[0].some(([, y]) => y > 71) && wave[0].some(([, y]) => y < -71))
        assert.ok(wave[0].every(([x,y]) => Math.abs(y - 72 * Math.sin(x * Math.PI / 180)) < 1e-8))
        assert.deepEqual(steps.map(run => run[0][1]), [0,-24,-48,-72,-48,-24,0,24,48,72,48,24,0])
        assert.ok(steps.every(run => run.every(([,y]) => y === run[0][1])))
    }
})

test('a plain placement does not acquire the interior of a pointer drag', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', 'let M\nlet A=(M.x,M.x^2,0)\nlet ink=trace A'))
    drive(scheduler)
    const M = host.children.get('M')
    scheduler.requestMotion(M, { ...SE3.identity(), position: [12,0,0] }, scheduler.motionRevision)
    drive(scheduler)
    assert.deepEqual(scheduler.readScalar('ink').value.runs, [[[0,0,0], [12,144,0]]])
})
test('the gesture reports a committed carry in world coordinates, not the proposed component', () => {
    const scheduler = buildWorld()
    const origin = { ...SE3.identity(), position: [10, 0, 0] }
    const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 5\nlet B\nlet distance(A,B)=5', origin))
    drive(scheduler)
    const [A, B] = ['A', 'B'].map(name => host.children.get(name))
    const h = harness(scheduler, [B], { requestMotion: realMotion(scheduler) })
    assert.equal(h.down({ x: 1500, y: 0 }).claimed, true)
    h.move({ x: 1800, y: 0 })
    assert.deepEqual(h.last(), { id: B.id, name: 'B', address: 'host/B', point: 'B',
        before: [15, 0, 0], requested: [18, 0, 0], landed: [18, 0, 0], delta: [3, 0, 0],
        classification: 'admitted', refusal: [0, 0, 0],
        followed: [{ id: A.id, name: 'A', address: 'host/A', before: [10, 0, 0], landed: [13, 0, 0], delta: [3, 0, 0] }],
        outcome: 'accepted', reason: null })
    h.move({ x: 1800, y: 0 })
    assert.deepEqual(h.last().followed, [], 'an unchanged joint does not earn a flash')
})

test('the gesture distinguishes a projected landing from the wish', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', 'let A=(0,0)\njmp 5\nlet B\nlet distance(A,B)=5'))
    drive(scheduler)
    const h = harness(scheduler, [host.children.get('B')], { requestMotion: realMotion(scheduler) })
    assert.equal(h.down({ x: 500, y: 0 }).claimed, true)
    h.move({ x: 800, y: 0 })
    assert.deepEqual(h.last().requested, [8, 0, 0])
    assert.deepEqual(h.last().landed, [5, 0, 0])
    assert.equal(h.last().classification, 'law_refused')
    assert.deepEqual(h.last().refusal, [3, 0, 0])
    assert.deepEqual(h.last().followed, [])
})
const pixel = (world) => ({ x: world[0] * 100, y: world[1] * 100 })

// A real perspective camera, so a witness names a direction in pixels and the
// ball answers the geometry the shell draws. The flat world×100 ray could not
// see the far side at all. (id:laws-decl-interface)
const pinhole = (eye, { width = 800, height = 800, fov = 60, up = [0, 1, 0] } = {}) => {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    const unit = (a) => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n] }
    const f = unit([-eye[0], -eye[1], -eye[2]])
    const r = unit(cross(f, up))
    const u = cross(r, f)
    const half = Math.tan(fov * Math.PI / 360)
    return {
        facing: () => [...f],
        project(world) {
            const v = sub(world, eye)
            const z = dot(v, f)
            if (z <= 0) return null
            return {
                x: width / 2 + (dot(v, r) / (z * half)) * (width / 2),
                y: height / 2 - (dot(v, u) / (z * half)) * (height / 2),
            }
        },
        rayAt(x, y) {
            const nx = ((x - width / 2) / (width / 2)) * half
            const ny = -((y - height / 2) / (height / 2)) * half
            return {
                origin: [...eye],
                direction: unit([
                    f[0] + nx * r[0] + ny * u[0],
                    f[1] + nx * r[1] + ny * u[1],
                    f[2] + nx * r[2] + ny * u[2],
                ]),
            }
        },
    }
}

// The locus the display reads — the PRODUCTION projection, not a reconstruction, and with
// the unavailable contributions it carries. (id:laws-decl-point-agent, D058)
const locusOfWorld = (scheduler) => (frame) => pointStateOf(frame, scheduler).locus

// The ball's hand is its own surface under the pointer: the grabbed point follows
// the finger, the mirrored back included. (id:laws-decl-anchor)
const ballPage = (eye, { source = "let A\nlet A.distance=50", extra = "let Q=(A.x,A.y,A.z)\ntrace A\ntrace Q", request } = {}) => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host", source + "\n" + extra))
    drive(scheduler)
    const A = find(host, 'A')
    const position = () => frameWorldTransform(A).position
    const start = camera => {
        const view = pinhole(camera)
        const h = harness(scheduler, [A], {
            view, detents: { paper: true, poles: true, origin: true }, canTouch: freePoint,
            locusOf: locusOfWorld(scheduler), requestMotion: request?.(scheduler) ?? realMotion(scheduler),
        })
        assert.equal(h.down(view.project(position())).claimed, true)
        return {
            move(x, y, z = 0) {
                const answer = h.move(view.project([x, y, z]))
                drive(scheduler)
                assert.deepEqual(scheduler.errors, [])
                return answer.outcome
            },
            up: h.up,
        }
    }
    const runs = name => [...find(host, name).plots][0].read().runs
    return { ...start(eye), start, position, runs, scheduler, A }
}

test("the centered hand follows the paper circle without installing a plane", () => {
    const eye = [0,0,500]
    const h = ballPage(eye)
    const bare = ballPage(eye, { extra: "let Q=(A.x,A.y,A.z)" })
    for (const [x,y] of [[0,35], [-65,0], [0,-40], [50,0]]) {
        for (const page of [h, bare]) {
            assert.equal(page.move(x,y), 'accepted')
            assert.ok(same(page.position(), [50*Math.sign(x),50*Math.sign(y),0]))
        }
        assert.deepEqual(h.position(), bare.position())
        assert.equal(h.scheduler.motionRevision, bare.scheduler.motionRevision)
        assert.equal(locusOfWorld(h.scheduler)(h.A).kind, 'sphere')
    }
    for (const name of ['A','Q']) {
        const runs = h.runs(name)
        assert.equal(runs.length, 1)
        assert.ok(runs[0].length > 80)
        assert.ok(runs[0].every(([x,y,z]) => z === 0 && Math.abs(Math.hypot(x,y)-50) < 1e-8))
    }
})

test("the paper section belongs to the world, not the sphere's equator", () => {
    const h = ballPage([0,0,500], {
        source: "jmpto 100 0 30\nlet B\njmpto 140 0 0\nlet A\nas B do\n let A.distance=50\nend",
    })
    h.move(100,30)
    assert.ok(same(h.position(), [100,40,0]))
    const [run] = h.runs('A')
    assert.ok(run.length > 2)
    assert.ok(run.every(([x,y,z]) => Math.abs(Math.hypot(x-100,y)-40) < 1e-8 && Math.abs(z) < 1e-8))
})

test("the authored plane still binds under tilt", () => {
    const h = ballPage([0,300,400], { source: "let A\nlet A.distance=50\nlet A.z=0" })
    h.move(25,30)
    assert.ok(h.position()[1] > 0)
    assert.ok(h.runs('A')[0].every(p => p[2] === 0))
    assert.equal(locusOfWorld(h.scheduler)(h.A).kind, 'circle')
})
test("a tilted grab traces the lifted disk, including the part between sparse samples", () => {
    const h = ballPage([0,300,400])
    assert.equal(h.move(0,0), 'accepted')
    assert.ok(same(h.position(), [0,30,40]))
    const mid = [25, 15*Math.sqrt(3), 20*Math.sqrt(3)]
    for (const name of ['A','Q']) {
        const runs = h.runs(name)
        assert.equal(runs.length, 1)
        assert.ok(runs[0].some(p => same(p, mid)))
        assert.ok(runs[0].every(p => Math.abs(Math.hypot(...p)-50) < 1e-8))
        assert.ok(same(runs[0].at(-1), h.position()))
    }
})

test("tilt opens depth on a fresh grab; coming back to paper does not flatten it", () => {
    const h = ballPage([0,0,500])
    h.move(40,0)
    assert.ok(same(h.position(), [50,0,0]))
    h.up()
    const tilted = h.start([0,300,400])
    tilted.move(0,0)
    assert.ok(same(h.position(), [0,30,40]))
    tilted.up()
    const back = h.start([0,0,500])
    assert.ok(same(h.position(), [0,30,40]))
    back.move(12,30)
    assert.ok(h.position()[2] > 30)
    assert.equal(h.runs('A').length, 1)
    assert.equal(h.runs('Q').length, 1)
})
test("crossing the tilted rim adds no break to an identity image", () => {
    const sin = 0.15, cos = Math.sqrt(1-sin*sin)
    const h = ballPage([0,500*sin,500*cos])
    for (let i = 1; i <= 32; i++) {
        const u = i * Math.PI / 16
        const r = 50 + 18 * Math.cos(4*u)
        const y = r * Math.sin(u)
        h.move(r*Math.cos(u), y*cos, -y*sin)
    }
    const [run] = h.runs('A')
    assert.ok(run.some(p => p[2] > 35))
    assert.ok(run.every(p => Math.abs(Math.hypot(...p)-50) < 1e-8))
    assert.equal(h.runs('A').length, 1)
    assert.deepEqual(h.runs('Q'), h.runs('A'))
})

test("lifting and regrabbing near a landmark never spends the detent twice", () => {
    const eye = [0,300,400]
    const h = ballPage(eye)
    let grab = h
    for (const [x,y] of [[60,12], [45,22], [0,65], [-20,70], [-55,9], [-35,5]]) {
        grab.move(x,y)
        grab.up()
        const here = h.position()
        grab = h.start(eye)
        assert.deepEqual(h.position(), here)
    }
    grab.up()
    assert.equal(h.runs('A').length, 1)
    assert.deepEqual(h.runs('Q'), h.runs('A'))
})
test("a refused disk sample supplies neither a visit nor the next departure", () => {
    let refused = false
    const h = ballPage([0,300,400], { request: s => (...args) => {
        if (!refused) { refused = true; return { kind: 'refuse' } }
        return s.requestMotion(...args)
    } })
    h.move(-35,25)
    assert.deepEqual(h.runs('A'), [])
    assert.deepEqual(h.position(), [50,0,0])
    h.move(0,0)
    const direct = ballPage([0,300,400])
    direct.move(0,0)
    assert.ok(h.runs('A')[0].length > 2)
    for (const name of ['A','Q']) assert.deepEqual(h.runs(name), direct.runs(name))
})

test("a paper grab holds the centre and cannot decide an antipodal direction", () => {
    const h = ballPage([0,0,500])
    h.move(0,0)
    assert.deepEqual(h.position(), [50,0,0])
    assert.deepEqual(h.runs('A'), [])
    h.move(-50,0)
    for (const name of ['A','Q']) assert.deepEqual(h.runs(name), [[[50,0,0]],[[-50,0,0]]])
})
test("the same hand winds once, winds twice, and returns along a segment", () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/one-turn-three-walks.plang', import.meta.url), 'utf8')
    const h = ballPage([0,0,500], { source, extra: "" })
    const turns = (name, center) => {
        const runs = h.runs(name)
        assert.equal(runs.length, 1)
        const [run] = runs
        let angle = 0
        for (let i = 1; i < run.length; i++) {
            const [a,b] = run[i-1], [x,y] = run[i]
            angle += Math.atan2((a-center)*y - b*(x-center), (a-center)*(x-center) + b*y)
        }
        return angle / (2*Math.PI)
    }
    for (const sign of [1,-1]) {
        h.move(0, 40*sign)
        h.move(-50*sign, 0)
        const laps = sign === 1 ? 1 : 2
        assert.ok(Math.abs(turns('A', 0) - laps/2) < 1e-9)
        assert.ok(Math.abs(turns('B', 140) - laps) < 1e-9)
        assert.ok(same(h.runs('B')[0].at(-1), [190,0,0]))
    }
    const [shadow] = h.runs('C')
    assert.ok(shadow.every(([x,y,z]) => x >= -190 && x <= -90 && y === 0 && z === 0))
    assert.equal(shadow.slice(1).reduce((sum, [x], i) => sum + Math.abs(x-shadow[i][0]), 0), 200)
})

test("the north pole interrupts one chart, not the sphere or the other chart", () => {
    const h = ballPage([0,300,400], { extra: `let S=(50*A.x/(50+A.z),50*A.y/(50+A.z),0)
let N=(50*A.x/(50-A.z),50*A.y/(50-A.z),0)
trace A
trace S
trace N` })
    h.move(20,-24,18)
    h.move(-20,-24,18)
    for (const [name, point] of [['A',[0,0,50]], ['S',[0,0,0]]]) {
        assert.equal(h.runs(name).length, 1)
        assert.ok(h.runs(name)[0].some(p => same(p, point)))
    }
    const north = h.runs('N')
    assert.equal(north.length, 2)
    assert.ok(north[0].every(([x]) => x > 0))
    assert.ok(north[1].every(([x]) => x < 0))
})
test("a zero-delta grab moves nothing, at every camera angle", () => {
    const eyes = [[0, 0, 60], [0, 18, 60], [0, 52, 30], [60, 0, 0], [-60, 0, 0]]
    for (const eye of eyes) {
        const { scheduler, A, world } = onSphere([3, 0, 4])
        const before = [...A.transform.deref().position]
        const view = pinhole(eye)
        const h = harness(scheduler, [A], {
            view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
        })
        const px = view.project(world)
        assert.equal(h.down(px).claimed, true, `claimed at ${eye}`)
        h.move(px)
        assert.ok(same(A.transform.deref().position, before, 1e-9),
            `an identical pixel is an identical point at ${eye}`)
    }
})

test("a zero-delta grab at the pole moves nothing", () => {
    const { scheduler, A } = onSphere([0, 0, 5])
    const before = [...A.transform.deref().position]
    const view = pinhole([0, 40, 40])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const px = view.project([0, 0, 5])
    assert.equal(h.down(px).claimed, true)
    h.move(px)
    assert.ok(same(A.transform.deref().position, before, 1e-9), "the pole holds where the pointer holds")
    assert.ok(Math.abs(Math.hypot(...A.transform.deref().position) - 5) < 1e-9, "still on the sphere")
})

// The bug that started this: a point seen from the far side used to pull the
// other way. The mirrored back must turn with the finger. (id:laws-decl-anchor)
test("a grab follows the pointer, on the near face and the far one", () => {
    const cases = [
        { eye: [0, 30, 60], at: [3, 0, 4], where: "near" },
        { eye: [-60, 0, 20], at: [3, 0, 4], where: "far" },
        { eye: [0, 30, -60], at: [3, 0, 4], where: "under" },
    ]
    for (const { eye, at, where } of cases) {
        const { scheduler, A } = onSphere(at)
        const view = pinhole(eye)
        const h = harness(scheduler, [A], {
            view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
        })
        const s0 = view.project(at)
        assert.equal(h.down(s0).claimed, true, `claimed ${where}`)
        const d = { x: 24, y: 8 }
        h.move({ x: s0.x + d.x, y: s0.y + d.y })
        const s1 = view.project(A.transform.deref().position)
        const moved = Math.hypot(s1.x - s0.x, s1.y - s0.y)
        const cos = ((s1.x - s0.x) * d.x + (s1.y - s0.y) * d.y) / (moved * Math.hypot(d.x, d.y))
        assert.ok(cos > 0.5, `the point follows the pointer ${where}, cos = ${cos.toFixed(2)}`)
    }
})

test("a full circular hand path comes home on the ball", () => {
    const { scheduler, A } = onSphere([5 * Math.cos(Math.PI / 15), 0, 5 * Math.sin(Math.PI / 15)])
    const view = pinhole([0, 0, 60])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const start = [...A.transform.deref().position]
    const s0 = view.project(start)
    const hub = view.project([0, 0, 0])
    const r = Math.hypot(s0.x - hub.x, s0.y - hub.y)
    const a0 = Math.atan2(s0.y - hub.y, s0.x - hub.x)
    const at = (frac) => ({ x: hub.x + r * Math.cos(a0 + frac * Math.PI * 2), y: hub.y + r * Math.sin(a0 + frac * Math.PI * 2) })
    assert.equal(h.down(s0).claimed, true)
    for (let i = 1; i <= 3; i++) h.move(at(i / 12))
    assert.ok(Math.abs(A.transform.deref().position[1]) > 1, "a quarter turn moves the azimuth")
    for (let i = 4; i <= 12; i++) h.move(at(i / 12))
    const landed = A.transform.deref().position
    assert.ok(Math.abs(Math.hypot(...landed) - 5) < 1e-9, "and stays on the sphere")
    assert.ok(same(landed, start, 1e-6), `and a full turn comes home, got ${landed}`)
})

test("stretching out reaches the paper; pulling in lifts off it", () => {
    const { scheduler, A } = onSphere([5 * Math.cos(Math.PI / 15), 0, 5 * Math.sin(Math.PI / 15)])
    const view = pinhole([0, 0, 60])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const rho0 = Math.hypot(A.transform.deref().position[0], A.transform.deref().position[1])
    const s0 = view.project(A.transform.deref().position)
    const hub = view.project([0, 0, 0])
    const n = Math.hypot(s0.x - hub.x, s0.y - hub.y)
    assert.equal(h.down(s0).claimed, true)
    h.move({ x: hub.x + ((s0.x - hub.x) / n) * 80, y: hub.y + ((s0.y - hub.y) / n) * 80 })
    const landed = A.transform.deref().position
    assert.ok(Math.abs(landed[2]) < 1e-6, `out lands on the paper circle, got z = ${landed[2]}`)
    const rho = Math.hypot(landed[0], landed[1])
    assert.ok(rho + 1e-9 >= rho0, `out grows the parallel, ${rho0} → ${rho}`)

    const { scheduler: s2, A: B } = onSphere([5, 0, 0])
    const h2 = harness(s2, [B], {
        view, canTouch: freePoint, locusOf: locusOfWorld(s2), requestMotion: realMotion(s2),
    })
    h2.down(view.project([5, 0, 0]))
    h2.move(hub)
    assert.ok(B.transform.deref().position[2] > 0.9,
        `inward lifts off the paper, got ${B.transform.deref().position}`)
})

test("an off-centre grab on a sphere does not snap to the pointer", () => {
    const { scheduler, A } = onSphere([3, 0, 4])
    const view = pinhole([0, 30, 60])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const before = [...A.transform.deref().position]
    const s0 = view.project(before)
    assert.equal(h.down({ x: s0.x + 6, y: s0.y + 5 }).claimed, true)
    assert.equal(h.move({ x: s0.x + 8, y: s0.y + 7 }).outcome, "accepted")
    const landed = A.transform.deref().position
    assert.ok(Math.abs(Math.hypot(...landed) - 5) < 1e-6, "still on the sphere")
    const s1 = view.project(landed)
    const step = Math.hypot(s1.x - s0.x, s1.y - s0.y)
    assert.ok(step < 12, `a tiny step is a tiny move, got ${step.toFixed(1)} px`)
    assert.ok(Math.hypot(s1.x - (s0.x + 8), s1.y - (s0.y + 7)) > 3, `snapped to the pointer: ${landed}`)
})

test("a click inside slop does not move the point", () => {
    const { scheduler, a } = seated()
    const before = [...a.transform.deref().position]
    const h = harness(scheduler, [a], { slop: DRAG_SLOP })
    assert.equal(h.down({ x: 300, y: 0 }).claimed, true)
    assert.deepEqual(h.move({ x: 301, y: 0 }), { moved: false })
    h.up()
    assert.deepEqual(a.transform.deref().position, before, "a click is not a drag")
    assert.equal(h.requests.length, 0)
})


const tap = (h, frame, gap = 40) => {
    const p = frameWorldTransform(frame).position
    const at = { x: p[0] * 100, y: p[1] * 100 }
    h.state.now += gap
    assert.equal(h.down(at).claimed, true)
    h.state.now += 20
    h.gesture.pointerUp({ pointerId: 1, ...at })
}

const displaced = (source = "let a", options = {}) => {
    const scheduler = buildWorld({ admit: pass })
    const host = scheduler.hotSwapChild("host", fork("host", source))
    drive(scheduler)
    const a = host.children.get("a")
    const h = harness(scheduler, [a], {
        canTouch: freePoint, requestMotion: realMotion(scheduler), slop: DRAG_SLOP, ...options,
    })
    const p = frameWorldTransform(a).position
    assert.equal(h.down({ x: p[0] * 100, y: p[1] * 100 }).claimed, true)
    h.move({ x: p[0] * 100 + 100, y: p[1] * 100 + 100 })
    h.up()
    return { scheduler, host, a, h }
}

test("double tap returns to the original local placement, not the last drag or world zero", () => {
    const moves = []
    const { a, h } = displaced("goto 2 1\nrt 90\nlet a", {
        onAccepted: move => moves.push(move), controlsEnabled: false,
    })
    const original = [2, 1, 0]
    const p = frameWorldTransform(a).position
    h.down({ x: p[0] * 100, y: p[1] * 100 })
    h.move({ x: p[0] * 100 + 100, y: p[1] * 100 })
    h.up()
    const requests = h.requests.length
    tap(h, a)
    assert.equal(h.requests.length, requests, "one tap is not a reset")
    tap(h, a)
    assert.equal(h.requests.length, requests + 1)
    assert.deepEqual(a.transform.deref().position, [0, 0, 0])
    assert.deepEqual(frameWorldTransform(a).position, original)
    assert.equal(moves.length, 3, "reset uses the accepted-move callback too")
    assert.deepEqual(moves.at(-1).to, [0, 0, 0])
    assert.equal(h.state.woke, 3)
    assert.equal(h.last().outcome, "accepted")
    assert.equal(h.state.captured, null)
    assert.equal(h.state.controls.enabled, false, "the camera's prior state is restored")
})

test("double tap remembers a nonzero program placement and preserves current heading", () => {
    const { a, h } = displaced("let a\nlet a.x = 3")
    const rotation = a.transform.deref().rotation
    tap(h, a)
    tap(h, a)
    assert.deepEqual(a.transform.deref().position, [3, 0, 0])
    assert.equal(h.requests.at(-1).pose.rotation, rotation)
})

test("double tap is a motion request: a refusal leaves accepted geometry unchanged", () => {
    let refuse = false
    const scheduler = buildWorld({ admit: request => refuse ? { accepted: false } : pass(request) })
    const host = scheduler.hotSwapChild("host", fork("host", "let a"))
    const a = host.children.get("a")
    const h = harness(scheduler, [a], { requestMotion: realMotion(scheduler) })
    h.down({ x: 0, y: 0 })
    h.move({ x: 100, y: 0 })
    h.up()
    const before = a.transform.deref()
    refuse = true
    tap(h, a)
    tap(h, a)
    assert.deepEqual(h.requests.at(-1).pose.position, [0, 0, 0])
    assert.equal(a.transform.deref(), before)
    assert.notEqual(h.last().outcome, "accepted")
    assert.equal(h.state.woke, 1)
    assert.equal(h.state.captured, null)
    assert.equal(h.state.controls.enabled, true)
})

test("slow taps, long presses, drags and cancellation do not form a double tap", () => {
    for (const interrupt of ["slow", "hold", "drag", "cancel", "dispose", "miss", "release-drift"]) {
        const { a, h } = displaced()
        tap(h, a)
        const p = frameWorldTransform(a).position
        const at = { x: p[0] * 100, y: p[1] * 100 }
        if (interrupt === "slow") h.state.now += 400
        if (interrupt === "dispose") h.gesture.dispose()
        if (interrupt === "miss") h.down({ x: -1000, y: -1000 })
        if (["hold", "drag", "cancel", "release-drift"].includes(interrupt)) {
            h.down(at)
            if (interrupt === "hold") h.state.now += 400
            if (interrupt === "drag") {
                h.move({ x: at.x + 10, y: at.y })
                h.move(at)
            }
            if (interrupt === "cancel") h.cancel()
            else h.gesture.pointerUp({ pointerId: 1, x: at.x + (interrupt === "release-drift" ? 10 : 0), y: at.y })
        }
        const count = h.requests.length
        tap(h, a)
        assert.equal(h.requests.length, count, `${interrupt} must break the tap pair`)
    }
})

test("tap pairs cannot cross identities, revisions, or a withdrawn point", () => {
    const { scheduler, host, a, h } = displaced()
    const b = scheduler.hotSwapChild("other", fork("other", "goto 5 0\nlet a"))
    drive(scheduler)
    const other = b.children.get("a")
    const both = harness(scheduler, [a, other], { canTouch: freePoint, requestMotion: realMotion(scheduler) })
    tap(both, a)
    tap(both, other)
    assert.equal(both.requests.length, 0, "same name is not same hand")
    tap(h, a)
    scheduler.requestMotion(other, { ...other.transform.deref(), position: [1, 0, 0] }, scheduler.motionRevision)
    tap(h, a)
    assert.equal(h.requests.length, 1, "an intervening revision breaks the pair")
    const p = frameWorldTransform(a).position
    h.down({ x: p[0] * 100, y: p[1] * 100 })
    host.reached.delete("a")
    h.up()
    assert.equal(h.requests.length, 1, "withdrawal before release cannot reset")
    assert.equal(h.state.captured, null)
})

test("the home survives detaching and reattaching a hand", () => {
    const { scheduler, a, h } = displaced()
    h.gesture.dispose()
    const next = harness(scheduler, [a], { requestMotion: realMotion(scheduler) })
    tap(next, a)
    tap(next, a)
    assert.deepEqual(a.transform.deref().position, [0, 0, 0])
})

test("a real program restatement establishes a new home for the same identity", () => {
    const scheduler = buildWorld({ admit: pass })
    const host = scheduler.hotSwapChild("host", fork("host", "let a\nwait 1\ngoto 2 0\nlet a"))
    const a = host.children.get("a")
    const h = harness(scheduler, [a], { requestMotion: realMotion(scheduler) })
    h.down({ x: 0, y: 0 })
    h.move({ x: 100, y: 0 })
    h.up()
    drive(scheduler)
    assert.equal(host.children.get("a"), a)
    assert.deepEqual(a.transform.deref().position, [3, 0, 0])
    h.down({ x: 300, y: 0 })
    h.move({ x: 400, y: 0 })
    h.up()
    tap(h, a)
    tap(h, a)
    assert.deepEqual(a.transform.deref().position, [2, 0, 0])
})

test("two touch contacts can have different pointer ids and still reset the same hand", () => {
    const { a, h } = displaced()
    tap(h, a)
    const p = frameWorldTransform(a).position
    const at = { x: p[0] * 100, y: p[1] * 100 }
    assert.equal(h.gesture.pointerDown({ pointerId: 2, ...at }).claimed, true)
    h.gesture.pointerUp({ pointerId: 2, ...at })
    assert.deepEqual(a.transform.deref().position, [0, 0, 0])
})

test("a short pull moves the point with the finger", () => {
    const { scheduler, A } = onSphere([5 * Math.cos(Math.PI / 15), 0, 5 * Math.sin(Math.PI / 15)])
    const view = pinhole([0, 0, 60])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const s0 = view.project(A.transform.deref().position)
    assert.equal(h.down(s0).claimed, true)
    h.move({ x: s0.x - 20, y: s0.y })
    const s1 = view.project(A.transform.deref().position)
    const moved = Math.hypot(s1.x - s0.x, s1.y - s0.y)
    assert.ok(moved > 12 && moved < 24, `a 20 px pull moves the point by about 20 px, got ${moved}`)
})

test("dragging in to the centre climbs to the pole without spinning", () => {
    const { scheduler, A } = onSphere([5, 0, 0])
    const view = pinhole([0, 0, 60])
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const hub = view.project([0, 0, 0])
    assert.equal(h.down(view.project([5, 0, 0])).claimed, true)
    h.move(hub)
    const landed = A.transform.deref().position
    assert.ok(landed[2] > 4, `the centre is the pole, got ${landed}`)
    assert.ok(Math.abs(landed[1]) < 0.3, `and it did not spin, got ${landed}`)
})

test("at the pole, a left pull and an up pull leave at a like pace", () => {
    const go = (d) => {
        const { scheduler, A } = onSphere([0, 0, 5])
        const view = pinhole([0, 40, 40])
        const h = harness(scheduler, [A], {
            view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
        })
        const s0 = view.project([0, 0, 5])
        assert.equal(h.down(s0).claimed, true)
        h.move({ x: s0.x + d.x, y: s0.y + d.y })
        const p = A.transform.deref().position
        return Math.hypot(p[0], p[1], p[2] - 5)
    }
    const left = go({ x: 40, y: 0 })
    const along = go({ x: 0, y: 40 })
    assert.ok(left > 0.2 && along > 0.2, `both pulls leave the pole, left ${left} along ${along}`)
    assert.ok(Math.max(left, along) / Math.min(left, along) < 4,
        `left/right must not explode beside the other axis: left ${left} along ${along}`)
})

// Slight stickiness: a grab that starts on a landmark is held there a little.
// (id:laws-decl-anchor)
test("the paper detent holds a grab that starts on the paper", () => {
    const at = [0, 5, 0]
    const view = pinhole([0, 30, 60])
    const run = (detents) => {
        const { scheduler, A } = onSphere(at)
        const h = harness(scheduler, [A], {
            view, detents, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
        })
        const s0 = view.project(at)
        assert.equal(h.down(s0).claimed, true)
        h.move({ x: s0.x, y: s0.y + 0.5 })
        return A.transform.deref().position[2]
    }
    const raw = run(null)
    const stuck = run({ paper: true })
    assert.ok(Math.abs(raw) > 0.02, `the raw grab leaves the paper, got z = ${raw}`)
    assert.ok(Math.abs(stuck) < Math.abs(raw) / 2, `the detent holds it near the paper, ${raw} → ${stuck}`)
})

test("the pole detent holds a grab that starts on the pole", () => {
    const at = [0, 0, 5]
    const view = pinhole([0, 40, 40])
    const run = (detents) => {
        const { scheduler, A } = onSphere(at)
        const h = harness(scheduler, [A], {
            view, detents, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
        })
        const s0 = view.project(at)
        assert.equal(h.down(s0).claimed, true)
        h.move({ x: s0.x + 0.5, y: s0.y })
        const p = A.transform.deref().position
        return Math.hypot(p[0], p[1], p[2] - 5)
    }
    const raw = run(null)
    const stuck = run({ poles: true })
    assert.ok(raw > 0.01, `the raw grab leaves the pole, got ${raw}`)
    assert.ok(stuck < raw / 2, `the detent holds it near the pole, ${raw} → ${stuck}`)
})

// A cone is a 2-DOF surface: its hand is the cone's own polar about the apex, and
// the ball's detents must not fire on it. (id:laws-decl-anchor)
test("a cone point circles without jumping the height, and the detents never bend it", () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host", "let B.position = [0, 0, 0]\nlet P\nas B do\n  let P.tilt = 30\nend"))
    drive(scheduler)
    const P = find(host, "P")
    const before = [...frameWorldTransform(P).position]
    const view = pinhole([150, -450, 600])
    const h = harness(scheduler, [P], {
        view, detents: { paper: true, poles: true }, canTouch: freePoint,
        locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const s0 = view.project(before)
    const hub = view.project([0, 0, 0])               // B, the apex
    const r0 = Math.hypot(s0.x - hub.x, s0.y - hub.y)
    const psi0 = Math.atan2(s0.y - hub.y, s0.x - hub.x)
    const tiltOf = (p) => { const r = Math.hypot(...p); return r < 1e-9 ? 0 : (Math.acos(p[0] / r) * 180) / Math.PI }
    assert.equal(h.down(s0).claimed, true)
    // Circling the apex's projection is a pure turn: the height — the tilt — is
    // held on every step, so a circle never jumps the height, and the ball's
    // detents never bend it. (id:laws-freedom)
    let spread = 0
    for (let i = 1; i <= 8; i++) {
        const psi = psi0 + (i * Math.PI) / 12
        h.move({ x: hub.x + r0 * Math.cos(psi), y: hub.y + r0 * Math.sin(psi) })
        const p = [...frameWorldTransform(P).position]
        assert.ok(Math.abs(tiltOf(p) - 30) < 1e-3, `a circle holds the tilt, got ${tiltOf(p)} at step ${i}`)
        spread = Math.max(spread, Math.hypot(p[0] - before[0], p[1] - before[1], p[2] - before[2]))
    }
    assert.ok(spread > 0.5, `the point circles, got ${spread.toFixed(2)}`)
})

// A hand is handed the accepted point in its own space, WORLD: a circle's hand re-reads it
// every move (a sphere's is frozen at the grab, a cone's never asks). A scope away from the
// origin is the witness — at the origin local pose and world point coincide. (id:laws-decl-anchor)
test("a grazing circle holds the accepted point, and a translated one does not jump the locus", () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild("host", fork("host", `fw 100
let A
let B
as B do
  let A.distance = 5
end
let A.z = 0`))
    drive(scheduler)
    const A = find(host, "A")
    // Plane ∩ sphere: a real circle, with the local pose [5,0,0] at world [105,0,0].
    assert.ok(same(A.transform.deref().position, [5, 0, 0]), "the accepted local pose is [5,0,0]")
    const world = [...frameWorldTransform(A).position]
    assert.ok(same(world, [105, 0, 0]), `and the point IS at world [105,0,0], got ${world}`)
    assert.equal(pointStateOf(A, scheduler).locus?.kind, "circle", "the locus the display reads is a circle")
    // An eye in the circle's plane: the ring projects to a segment, so no phase is
    // disclosed and the hand must HOLD the accepted point. The ordinary gate, no
    // responder: a wrong anchor reaches the law's nearest and is published.
    const view = pinhole([105, -100, 0], { up: [0, 0, 1] })
    const h = harness(scheduler, [A], {
        view, canTouch: freePoint, locusOf: locusOfWorld(scheduler), requestMotion: realMotion(scheduler),
    })
    const px = view.project(world)
    assert.equal(h.down(px).claimed, true, "the point is grabbed where it is drawn")
    h.move({ x: px.x + 4, y: px.y })
    const line = h.last()
    assert.ok(same(line.before, world), "the readout keeps the pre-move world position")
    assert.ok(same(line.requested, world), `a held grazing move requests the accepted point, got ${line.requested}`)
    assert.equal(line.outcome, "accepted", "holding is an accepted no-op")
    assert.ok(same(line.landed, world), 'the no-op landed at the original position')
    assert.deepEqual(line.followed, [])
    assert.ok(same(frameWorldTransform(A).position, world, 1e-9), `the point stays where it is, got ${frameWorldTransform(A).position}`)
})

test("drag samples and double-tap resets carry distinct intents through the motion door", () => {
    const { a, h } = displaced("let a")
    const p = frameWorldTransform(a).position
    h.down({ x: p[0] * 100, y: p[1] * 100 })
    h.move({ x: p[0] * 100 + 100, y: p[1] * 100 })
    h.up()
    assert.deepEqual(h.requests.at(-1).intent, { drag: true }, "an ordinary drag asks for no reset")
    tap(h, a)
    tap(h, a)
    assert.deepEqual(h.requests.at(-1).intent, { reset: true }, "the reset is explicit, not inferred")
})

test("origin magnet snaps back to pre-grab origin with hysteresis and releases undirty", () => {
    const { scheduler, a } = seated()
    const releases = []
    const gesture = createGesture({
        candidates: () => [{ name: a.name, frame: a }],
        anchorOf: frame => frameWorldTransform(frame),
        poseOf: frame => frame.transform.deref(),
        birthOf: frame => frameWorldTransform(frame.parent),
        registered: frame => scheduler.registry.get(frame.id) === frame,
        requestMotion: realMotion(scheduler),
        revision: () => scheduler.motionRevision,
        wake: () => {},
        project: (world) => ({ x: world[0] * 100, y: world[1] * 100 }),
        rayAt: (x, y) => ({ origin: [x / 100, y / 100, 5], direction: [0, 0, -1] }),
        facing: () => [0, 0, -1],
        capture: () => null,
        release: (info) => releases.push(info),
        setControls: () => {},
        controlsEnabled: () => true,
        onReadout: () => {},
        detents: { origin: true },
        slop: 4,
    })

    const start = [...frameWorldTransform(a).position]
    assert.equal(gesture.pointerDown({ pointerId: 1, x: start[0] * 100, y: start[1] * 100 }).claimed, true)
    assert.equal(gesture.grabbed.docked, false)

    gesture.pointerMove({ pointerId: 1, x: start[0] * 100 + 40, y: start[1] * 100 })
    assert.equal(gesture.grabbed.docked, false)
    assert.ok(Math.abs(frameWorldTransform(a).position[0] - (start[0] + 0.4)) < 1e-6)

    gesture.pointerMove({ pointerId: 1, x: start[0] * 100 + 8, y: start[1] * 100 })
    assert.equal(gesture.grabbed.docked, true, "returning inside magnet radius docks at original")
    assert.ok(same(frameWorldTransform(a).position, start, 1e-9), "docked position equals exact pre-grab origin")

    gesture.pointerMove({ pointerId: 1, x: start[0] * 100 + 17, y: start[1] * 100 })
    assert.equal(gesture.grabbed.docked, true, "hysteresis holds dock between IN and OUT radii")

    gesture.pointerMove({ pointerId: 1, x: start[0] * 100 + 25, y: start[1] * 100 })
    assert.equal(gesture.grabbed.docked, false, "pulling past OUT radius releases magnet")

    gesture.pointerMove({ pointerId: 1, x: start[0] * 100 + 5, y: start[1] * 100 })
    assert.equal(gesture.grabbed.docked, true)
    gesture.pointerUp({ pointerId: 1, x: start[0] * 100 + 5, y: start[1] * 100 })
    assert.equal(releases.at(-1).docked, true)
    assert.equal(releases.at(-1).armed, false, "releasing while docked reports armed: false so no counterfactual peels")
    assert.ok(same(frameWorldTransform(a).position, start, 1e-9))
})
