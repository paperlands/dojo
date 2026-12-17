// A grab validates ray, facing plane, and hand chart before claiming capture (D063: decline mutates nothing).
// Run: node --test test/js/laws/gesture_capture_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { createGesture } from "../../../assets/js/turtling/laws/gesture.js"

const frame = () => ({
    id: 1,
    name: "a",
    isPlace: true,
    done: true,
    generator: null,
    actorState: null,
    error: null,
    unresolved: null,
    parent: { declared: new Set(["a"]) },
    transform: { deref: () => ({ rotation: SE3.identity().rotation, position: [0, 0, 0] }) },
})

const rig = ({ rayAt = () => ({ origin: [0, 0, 5], direction: [0, 0, -1] }), locus = null } = {}) => {
    const a = frame()
    const order = []
    const state = { released: 0, closed: 0, controls: true }
    const gesture = createGesture({
        candidates: () => [{ name: a.name, frame: a }],
        anchorOf: () => ({ rotation: SE3.identity().rotation, position: [0, 0, 0] }),
        birthOf: () => SE3.identity(),
        registered: () => true,
        requestMotion: () => ({ kind: "accept" }),
        revision: () => 0,
        wake: () => {},
        project: () => ({ x: 0, y: 0 }),
        rayAt: (x, y) => { order.push("ray"); return rayAt(x, y) },
        facing: () => [0, 0, -1],
        locusOf: () => { order.push("locus"); return locus },
        slop: 0,
        capture: ({ pointerId, frame: grabbed }) => {
            order.push("capture")
            assert.equal(pointerId, 7)
            assert.equal(grabbed, a)
            return () => { state.closed++ }
        },
        release: () => { state.released++; order.push("release") },
        setControls: (enabled) => { state.controls = enabled },
        controlsEnabled: () => state.controls,
        onReadout: () => {},
    })
    return { gesture, order, state }
}

test("a claimed grab validates ray and locus before capturing and releasing cleanly", () => {
    const { gesture, order, state } = rig()
    assert.equal(gesture.pointerDown({ pointerId: 7, x: 0, y: 0 }).claimed, true)
    assert.deepEqual(order, ["ray", "locus", "capture"], "capture commits only after ray and chart validate")
    assert.equal(state.controls, false)
    gesture.pointerCancel({ pointerId: 7 })
    assert.equal(state.controls, true)
    assert.equal(state.released, 1)
    assert.equal(state.closed, 1)
})

test("a grab that cannot reach the canvas plane declines without calling capture (D063)", () => {
    const { gesture, order, state } = rig({ rayAt: () => ({ origin: [0, 0, 5], direction: [1, 0, 0] }) })
    assert.equal(gesture.pointerDown({ pointerId: 7, x: 0, y: 0 }).claimed, false)
    assert.deepEqual(order, ["ray"], "a declined touch never calls capture or mutates state")
    assert.equal(state.released, 0)
    assert.equal(state.closed, 0)
    assert.equal(state.controls, true, "controls stay live when the grab is declined")
    assert.equal(gesture.grabbed, null)
})

test("a throwing capture leaves grab null and controls live", () => {
    const a = frame()
    let controls = true
    const gesture = createGesture({
        candidates: () => [{ name: a.name, frame: a }],
        anchorOf: () => ({ rotation: SE3.identity().rotation, position: [0, 0, 0] }),
        birthOf: () => SE3.identity(),
        registered: () => true,
        requestMotion: () => ({ kind: "accept" }),
        revision: () => 0,
        wake: () => {},
        project: () => ({ x: 0, y: 0 }),
        rayAt: () => ({ origin: [0, 0, 5], direction: [0, 0, -1] }),
        facing: () => [0, 0, -1],
        capture: () => { throw new Error("capture failed") },
        release: () => {},
        setControls: (enabled) => { controls = enabled },
        controlsEnabled: () => controls,
        onReadout: () => {},
    })
    assert.throws(() => gesture.pointerDown({ pointerId: 7, x: 0, y: 0 }), /capture failed/)
    assert.equal(gesture.grabbed, null)
    assert.equal(controls, true)
})

test("release and close receive armed: false on a click-hold and armed: true after dragging past slop", () => {
    const a = frame()
    const events = []
    const gesture = createGesture({
        candidates: () => [{ name: a.name, frame: a }],
        anchorOf: () => ({ rotation: SE3.identity().rotation, position: [0, 0, 0] }),
        birthOf: () => SE3.identity(),
        registered: () => true,
        requestMotion: () => ({ kind: "accept" }),
        revision: () => 0,
        wake: () => {},
        project: () => ({ x: 0, y: 0 }),
        rayAt: (x, y) => ({ origin: [x, y, 5], direction: [0, 0, -1] }),
        facing: () => [0, 0, -1],
        slop: 4,
        capture: () => (opts) => events.push(["close", opts?.armed]),
        release: ({ armed }) => events.push(["release", armed]),
        setControls: () => {},
        controlsEnabled: () => true,
        onReadout: () => {},
    })

    assert.equal(gesture.pointerDown({ pointerId: 1, x: 0, y: 0 }).claimed, true)
    gesture.pointerUp({ pointerId: 1, x: 1, y: 0 })
    assert.deepEqual(events, [["release", false], ["close", false]])

    events.length = 0
    assert.equal(gesture.pointerDown({ pointerId: 2, x: 0, y: 0 }).claimed, true)
    gesture.pointerMove({ pointerId: 2, x: 10, y: 0 })
    gesture.pointerUp({ pointerId: 2, x: 10, y: 0 })
    assert.deepEqual(events, [["release", true], ["close", true]])
})
