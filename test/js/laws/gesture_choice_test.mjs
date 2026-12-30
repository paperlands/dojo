import test from "node:test"
import assert from "node:assert/strict"
import { SE3 } from "../../../assets/js/turtling/se3.js"
import { createGesture } from "../../../assets/js/turtling/laws/gesture.js"

const CX = 500, CY = 400, SCALE = 2
const project = ([x, y]) => ({ x: CX + x * SCALE, y: CY - y * SCALE })

function noiseAt(y) {
    const t = Math.max(0, Math.min(1, (y - 240) / 160))
    return -4.07e-6 * t
}

function rig() {
    const points = [[0, -80, 0], [0, 80, 0]]
    let pose = { rotation: SE3.identity().rotation, position: [0, 80, 0] }
    const requests = []
    const frame = {
        id: 1, name: "P", isPlace: true, done: true, generator: null, actorState: null,
        error: null, unresolved: null, parent: { declared: new Set(["P"]) },
        transform: { deref: () => pose, swap: fn => { pose = fn(pose) } },
    }
    const gesture = createGesture({
        candidates: () => [{ name: "P", frame }],
        anchorOf: () => ({ rotation: SE3.identity().rotation, position: [...pose.position] }),
        poseOf: () => ({ rotation: pose.rotation, position: [...pose.position] }),
        birthOf: () => SE3.identity(),
        registered: () => true,
        locusOf: () => ({ kind: "points", at: points }),
        requestMotion: (_, requested) => {
            requests.push(requested.position)
            const [x, y] = requested.position
            const at = v => Math.hypot(x, y - v)
            const tied = Math.abs(at(-80) - at(80)) <= 1e-12
            const current = pose.position[1]
            const next = tied && Math.abs(current) === 80 ? current : at(-80) < at(80) ? -80 : 80
            pose = { ...pose, position: [0, next, 0] }
            return { kind: "accept" }
        },
        revision: () => 0,
        wake: () => {},
        project,
        rayAt: (x, y) => ({
            origin: [(x - CX) / SCALE, (CY - y) / SCALE + noiseAt(y), 10],
            direction: [0, 0, -1],
        }),
        facing: () => [0, 0, -1],
        capture: () => () => {},
        release: () => {},
        setControls: () => {},
        controlsEnabled: () => true,
        onReadout: () => {},
        slop: 0,
    })
    return { gesture, frame, requests, pose: () => pose.position }
}

test("a noisy browser-screen centre tie keeps the held branch; one CSS pixel chooses immediately", () => {
    const { gesture, requests, pose } = rig()
    assert.equal(gesture.pointerDown({ pointerId: 1, x: 500, y: 240 }).claimed, true)
    assert.deepEqual(pose(), [0, 80, 0])

    gesture.pointerMove({ pointerId: 1, x: 500, y: 400 })
    assert.deepEqual(pose(), [0, 80, 0], "subpixel ray noise at the centre must not flip the branch")
    assert.deepEqual(requests.at(-1), [0, 80, 0], "the hand reasserts the held branch, not the noisy coordinate")

    gesture.pointerMove({ pointerId: 1, x: 500, y: 401 })
    assert.deepEqual(pose(), [0, -80, 0], "one CSS pixel toward the other choice is decisive")
    assert.deepEqual(requests.at(-1), [0, -80, 0])

    gesture.pointerMove({ pointerId: 1, x: 500, y: 400 })
    assert.deepEqual(pose(), [0, -80, 0], "centring from the lower branch keeps the lower branch")

    gesture.pointerMove({ pointerId: 1, x: 500, y: 399 })
    assert.deepEqual(pose(), [0, 80, 0], "one CSS pixel above centre returns to the upper branch")
    gesture.pointerUp({ pointerId: 1, x: 500, y: 399 })
})
