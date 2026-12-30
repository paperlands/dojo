import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { createCapture } from "../../../assets/js/turtling/capture.js"
import { startObservatory } from "../../../assets/js/turtling/profile/observatory.js"

const events = []
const stageStubs = []

function makeControls() {
    const listeners = new Map()
    return {
        listeners,
        enableDamping: true,
        enabled: true,
        addEventListener(ev, fn) {
            if (!listeners.has(ev)) listeners.set(ev, new Set())
            listeners.get(ev).add(fn)
        },
        removeEventListener(ev, fn) {
            listeners.get(ev)?.delete(fn)
            events.push(["controls:off", ev])
        },
        update() { return false },
    }
}

function makeStage() {
    const controls = makeControls()
    let renderCalls = 0
    const stage = {
        canvas: {
            style: {},
            addEventListener() {},
            removeEventListener() {},
            setPointerCapture() {},
            releasePointerCapture() {},
        },
        space: "client",
        controls,
        camera: { fov: 60, position: { distanceTo: () => 250, x: 0, y: 0, z: 500 } },
        scene: {},
        renderer: {
            render() { renderCalls += 1 },
        },
        head: {
            position: () => ({}),
            scale() {},
            show() { events.push(["head:show"]) },
            hide() { events.push(["head:hide"]) },
            reset() { events.push(["head:reset"]) },
        },
        recorder: null,
        renderstate: { snapshot: { save: false }, meta: { state: null, message: null, commands: [], diagnostics: [] } },
        hatching: false,
        materials: {},
        viewOffset: () => null,
        attachOverlay() {},
        viewSnapshot: ({ frame, time }) => ({ status: "ready", frame, time }),
        project: () => ({ x: 0, y: 0 }),
        unproject: () => null,
        facing: () => [0, 0, -1],
        get renderCalls() { return renderCalls },
        dispose() { events.push(["stage:dispose"]) },
    }
    stageStubs.push(stage)
    return stage
}

const mocks = {
    createStage: () => makeStage(),
    createOverlay: () => ({
        canvas: {},
        ctx: {
            save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
            stroke() {}, fill() {}, fillText() {}, measureText: () => ({ width: 20 }),
            arc() {}, closePath() {}, setLineDash() {},
        },
        left: 0,
        top: 0,
        height: 600,
        right: 800,
        begin() { events.push(["overlay:begin"]) },
        dispose() { events.push(["overlay:dispose"]) },
    }),
    vectors: [],
    createCompositor: (_scheduler, _stage, opts) => ({
        budgetMs: 4,
        held: false,
        playhead: 0,
        frameMs: opts.frameMs,
        advance() { events.push(["compositor:advance"]) },
        flush() {},
        beginPlay() {},
        verifyHold() {},
        viewReframe: () => null,
        renderOf: () => null,
        vectorNames: () => mocks.vectors,
        projectLight() {},
        dispose() { events.push(["compositor:dispose"]) },
    }),
    Render: {
        Head: class { hide() {} },
        Shape: class {},
        Text: class {},
    },
}

registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith("/turtling/stage.js")) {
            return { format: "module", shortCircuit: true, source: "export const createStage = globalThis.__turtleLifecycleMocks.createStage;" }
        }
        if (url.endsWith("/turtling/overlay.js")) {
            return { format: "module", shortCircuit: true, source: "export const createOverlay = globalThis.__turtleLifecycleMocks.createOverlay;" }
        }
        if (url.endsWith("/turtling/compositor.js")) {
            return { format: "module", shortCircuit: true, source: "export const createCompositor = globalThis.__turtleLifecycleMocks.createCompositor;" }
        }
        if (url.endsWith("/turtling/render/index.js")) {
            return { format: "module", shortCircuit: true, source: "export default globalThis.__turtleLifecycleMocks.Render;" }
        }
        return nextLoad(url, context)
    },
})

globalThis.__turtleLifecycleMocks = mocks

function installGlobals() {
    const orig = {
        document: globalThis.document,
        window: globalThis.window,
        raf: globalThis.requestAnimationFrame,
        cancelRaf: globalThis.cancelAnimationFrame,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
    }
    const docListeners = new Map()
    const winListeners = new Map()
    const rafQueue = new Map()
    const timers = new Map()
    const delays = new Map()
    const cancelledRafs = []
    const clearedTimers = []
    let nextRaf = 1
    let nextTimer = 1

    const addL = (map, type, fn) => {
        if (!map.has(type)) map.set(type, new Set())
        map.get(type).add(fn)
    }
    const remL = (map, type, fn) => { map.get(type)?.delete(fn) }

    globalThis.document = {
        visibilityState: "visible",
        addEventListener: (t, fn) => addL(docListeners, t, fn),
        removeEventListener: (t, fn) => remL(docListeners, t, fn),
    }
    globalThis.window = {
        addEventListener: (t, fn) => addL(winListeners, t, fn),
        removeEventListener: (t, fn) => remL(winListeners, t, fn),
    }
    globalThis.requestAnimationFrame = (fn) => {
        const id = nextRaf++
        rafQueue.set(id, fn)
        return id
    }
    globalThis.cancelAnimationFrame = (id) => {
        cancelledRafs.push(id)
        rafQueue.delete(id)
    }
    globalThis.setTimeout = (fn, delay) => {
        const id = nextTimer++
        timers.set(id, fn)
        delays.set(id, delay)
        return id
    }
    globalThis.clearTimeout = (id) => {
        clearedTimers.push(id)
        timers.delete(id)
        delays.delete(id)
    }

    return {
        docListeners,
        winListeners,
        rafQueue,
        timers,
        delays,
        fireTimer(id) {
            const fn = timers.get(id)
            timers.delete(id)
            delays.delete(id)
            fn()
        },
        cancelledRafs,
        clearedTimers,
        stepRaf(timestamp) {
            const entries = [...rafQueue.entries()]
            assert.equal(entries.length, 1, `expected 1 queued raf, found ${entries.length}`)
            const [id, fn] = entries[0]
            rafQueue.delete(id)
            fn(timestamp)
        },
        restore() {
            globalThis.document = orig.document
            globalThis.window = orig.window
            globalThis.requestAnimationFrame = orig.raf
            globalThis.cancelAnimationFrame = orig.cancelRaf
            globalThis.setTimeout = orig.setTimeout
            globalThis.clearTimeout = orig.clearTimeout
        },
    }
}

const { Turtle } = await import("../../../assets/js/turtling/turtle.js")

function settledCanvas(t, source = "fw 1") {
    const env = installGlobals()
    let now = 1000
    const errors = t.mock.method(console, "error", () => {})
    t.mock.method(performance, "now", () => now)
    const turtle = new Turtle({})
    t.after(() => {
        turtle.dispose()
        env.restore()
    })
    const caps = createCapture()
    const starts = []
    Object.defineProperty(turtle.stage, "hatching", { get: () => caps.hatching })
    turtle.stage.picture = caps.picture
    turtle.stage.hatch = () => {
        if (caps.hatching) return caps.active().promise
        starts.push(now)
        return caps.begin({ body: { now } }).promise
    }
    turtle.upsertAmbient("tab-1", "a", source)
    Object.defineProperty(turtle.scheduler, "done", { value: true, configurable: true })
    const set = at => { now = at }
    const frame = at => {
        set(at)
        env.stepRaf(at)
        assert.deepEqual(errors.mock.calls.map(call => call.arguments), [])
    }
    const alarm = () => [...env.delays].filter(([,delay]) => delay < 10000)
    const wake = at => {
        const timers = alarm()
        assert.equal(timers.length, 1)
        set(at)
        env.fireTimer(timers[0][0])
        assert.equal(env.rafQueue.size, 1)
    }
    return { env, turtle, caps, starts, set, frame, alarm, wake }
}

describe("sleeping between draws", () => {
    test("first light waits for drawing; an early alarm and a late edit both recheck the floor", t => {
        const { env, turtle, caps, starts, set, frame, alarm, wake } = settledCanvas(t)
        frame(2000)
        assert.equal(env.rafQueue.size, 0)
        assert.equal(alarm()[0][1], 500)
        wake(2499)
        frame(2499)
        assert.deepEqual(starts, [])
        assert.equal(alarm()[0][1], 1)
        wake(2500)
        assert.deepEqual(starts, [])
        frame(2506)
        assert.deepEqual(starts, [2506])
        assert.equal(env.rafQueue.size, 0)
        assert.equal(alarm().length, 0)
        caps.finish(caps.active(), "first")

        set(2600)
        turtle.reflectChanged()
        frame(2610)
        assert.equal(alarm()[0][1], 490)
        const stale = env.timers.get(alarm()[0][0])
        set(3000)
        turtle.attentionMoved()
        frame(3005)
        stale()
        assert.equal(env.rafQueue.size, 0)
        assert.equal(alarm()[0][1], 495)
        wake(3500)
        set(3501)
        turtle.reflectChanged()
        frame(3502)
        assert.deepEqual(starts, [2506])
        wake(4001)
        frame(4001)
        assert.deepEqual(starts, [2506,4001])
        assert.equal(env.rafQueue.size, 0)
    })

    test("the gate, session and arena own the wake, not an old timer", t => {
        const { env, turtle, starts, frame, alarm, wake } = settledCanvas(t)
        frame(1000)
        wake(1500)
        turtle.reflectGate(false)
        frame(1501)
        assert.deepEqual(starts, [])
        assert.equal(alarm().length, 0)
        turtle.reflectGate(true)
        frame(1502)
        assert.deepEqual(starts, [1502])
        turtle.reflectChanged()
        turtle._handFlash = { at:1502, followed:[] }
        turtle.requestRender()
        frame(1503)
        const stale = env.timers.get(alarm()[0][0])
        turtle.reset()
        frame(1510)
        stale()
        assert.equal(env.rafQueue.size, 0)
        assert.equal(alarm().length, 0)
        turtle.upsertAmbient("tab-2","b","fw 1")
        turtle.compositor.held = true
        frame(1520)
        const late = env.timers.get(alarm()[0][0])
        turtle.dispose()
        late()
        assert.equal(env.timers.size, 0)
        assert.equal(env.rafQueue.size, 0)
    })

    test("an explicit picture before the floor also pays the parked reflection", async t => {
        const { turtle, env, caps, frame, alarm, starts, set } = settledCanvas(t)
        frame(1000)
        assert.equal(alarm().length,1)
        set(1010)
        const shot = turtle.snap()
        frame(1020)
        caps.finish(caps.active(), "early")
        assert.equal((await shot).path, "early")
        assert.deepEqual(starts,[1020])
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm().length,0)
    })
    test("a busy cut wakes the next explicit picture once, even on failure", async t => {
        const { turtle, env, caps, frame, alarm, starts } = settledCanvas(t)
        const first = turtle.hatch()
        const shot = turtle.snap()
        frame(1001)
        turtle.requestRender()
        frame(1002)
        assert.deepEqual(starts, [1000])
        assert.equal(env.rafQueue.size, 0)
        assert.equal(alarm().length, 0)
        caps.fail(caps.active())
        assert.equal(await first, null)
        frame(1010)
        assert.deepEqual(starts, [1000,1010])
        caps.finish(caps.active(), "second")
        assert.equal((await shot).path, "second")
        assert.equal(env.rafQueue.size, 0)
    })

    test("an edit during capture sleeps until due, then waits for completion, not another frame", async t => {
        const { turtle, env, caps, frame, wake, starts, set } = settledCanvas(t)
        frame(1000)
        wake(1500)
        frame(1500)
        set(1600)
        turtle.reflectChanged()
        frame(1600)
        wake(2100)
        frame(2100)
        assert.equal(env.rafQueue.size, 0)
        assert.deepEqual(starts,[1500])
        caps.finish(caps.active(),"first")
        await Promise.resolve()
        frame(2120)
        assert.deepEqual(starts,[1500,2120])
        turtle.snap()
        frame(2121)
        turtle.dispose()
        caps.close()
        await Promise.resolve()
        assert.equal(env.rafQueue.size, 0)
    })

    test("a held span sleeps until expiry; releasing it starts the remaining fade", t => {
        const { turtle, frame, env, alarm } = settledCanvas(t, "let A")
        turtle.scheduler.tick(0)
        turtle.scheduler.tick(1000)
        const point = turtle.scheduler.root.children.get("tab-1").children.get("A")
        assert.ok(point)
        assert.equal(turtle._stateOf(point).interaction.offered, true)
        turtle.stage.project = ([x,y]) => ({ x,y })
        turtle._handle = { grabbed:{ frame:point } }
        turtle._handFlash = { id:point.id, at:1000, landed:[0,0,0], requested:[10,10,0], followed:[] }
        frame(1000)
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm()[0][1],360)
        turtle._handle = null
        turtle.requestRender()
        frame(1100)
        assert.equal(turtle._pinsFading,true)
        assert.equal(env.rafQueue.size,1)
        assert.equal(alarm().length,0)
        frame(1360)
        assert.equal(turtle._pinsFading,false)
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm()[0][1],140)
    })
    test("only a projected follower fades; expiry clears the mark then sleeps until the hatch", t => {
        const { turtle, env, frame, alarm, wake } = settledCanvas(t)
        const id = turtle.scheduler.root.children.get("tab-1").id
        turtle._handFlash = { at:1000, followed:[{id,landed:[1,2,0]}] }
        frame(1000)
        assert.equal(turtle._pinsFading,true)
        assert.equal(alarm().length,0)
        frame(1200)
        assert.equal(env.rafQueue.size,1)
        frame(1360)
        assert.equal(turtle._handFlash,null)
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm()[0][1],140)
        wake(1500)
        frame(1500)
        turtle._handFlash = { at:1500, followed:[{id:-1,landed:[1,2,0]}] }
        turtle.requestRender()
        frame(1501)
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm()[0][1],359)
        wake(1860)
        frame(1860)
        assert.equal(turtle._handFlash,null)
        assert.equal(env.rafQueue.size,0)
    })

    test("clock-only passes yield to a deadline, a request, a pre-draw hook and a recording", t => {
        const { turtle, frame, env, starts, caps } = settledCanvas(t)
        Object.defineProperty(turtle.scheduler, "done", { value:false })
        const clocks = []
        turtle.compositor.advanceWait = at => { clocks.push(at); return true }
        const renders = () => turtle.stage.renderCalls
        frame(1000)
        frame(1016)
        assert.equal(renders(),1)
        assert.deepEqual(clocks,[16])
        turtle.requestRender()
        frame(1100)
        let before
        turtle.beforeDraw(() => { before = renders() })
        frame(1116)
        assert.equal(before,2)
        assert.equal(renders(),3)
        frame(1499)
        assert.equal(renders(),3)
        frame(1500)
        assert.deepEqual(starts,[1500])
        assert.equal(renders(),4)
        frame(1516)
        assert.equal(renders(),4)
        caps.finish(caps.active(),"first")
        turtle.stage.recorder = { isRecording:true, captureFrame() {} }
        frame(1532)
        frame(1548)
        assert.equal(renders(),6)
        assert.deepEqual(clocks,[16,499,516])
        turtle.dispose()
        assert.equal(env.rafQueue.size,0)
    })
    test("controls wake on input and retire on the first unchanged update, not a grace period", t => {
        const { turtle, frame, env, alarm } = settledCanvas(t)
        const { controls } = turtle.stage
        const signal = type => { for (const fn of controls.listeners.get(type)) fn({ type }) }
        frame(1000)
        const firstAlarm = alarm()
        const recorder = startObservatory(turtle,{ local:true })
        t.after(recorder.stop)
        signal("start")
        signal("end")
        frame(1010)
        assert.equal(env.rafQueue.size,0)
        assert.deepEqual(alarm(),firstAlarm)
        let changes = 2
        controls.update = () => changes-- > 0
        signal("change")
        frame(1020)
        frame(1036)
        frame(1052)
        assert.equal(env.rafQueue.size,0)
        assert.equal(alarm()[0][1],448)
        const { events, gaps } = recorder.read()
        const decisions = events.filter(e => e.stage === "cadence")
        assert.deepEqual(gaps,[])
        assert.deepEqual(decisions.map(d=>d.status),["park","again","again","park"])
        assert.deepEqual(decisions[0].arrivals,{controls:2})
        assert.deepEqual(decisions[1].reasons,["controls"])
        assert.deepEqual(decisions[3].reasons,[])
    })
    test("an animation owns the cadence until it rests; a due reflection still rides its frame", t => {
        const { turtle, env, frame, starts, alarm } = settledCanvas(t)
        turtle.stage.recorder = { isRecording:true, captureFrame() {} }
        frame(1000)
        assert.equal(alarm().length,0)
        frame(1500)
        assert.deepEqual(starts,[1500])
        turtle.stage.recorder.isRecording = false
        frame(1516)
        assert.equal(env.rafQueue.size,0)
    })
})
describe("Turtle arena lifecycle and single-shot arena.raf() coalescing", () => {
    test("coalesces repeated requestRender calls into one rAF and stops immediately when settled", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            assert.equal(env.rafQueue.size, 0, "no wasted startup rAF before a render is requested")
            assert.equal(turtle.frameScheduled, false)

            turtle.requestRender()
            turtle.requestRender()
            turtle.requestRender()
            assert.equal(env.rafQueue.size, 1, "burst requests coalesce into one rAF")
            assert.equal(turtle.frameScheduled, true)

            env.stepRaf(100)
            assert.equal(stageStubs[0].renderCalls, 1)
            assert.equal(env.rafQueue.size, 0, "settled frame arms zero extra idle wakeups")
            assert.equal(turtle.frameScheduled, false)

            turtle.dispose()
            assert.equal(turtle._disposed, true)
            assert.equal(env.cancelledRafs.length, 0, "completed rAF self-retired before dispose")
        } finally {
            env.restore()
        }
    })

    test("one frame admits pending work before drawing and defers work queued during admission", () => {
        const env = installGlobals()
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            const draws = []
            turtle.requestRender()
            turtle.beforeDraw(() => {
                draws.push(stageStubs[0].renderCalls)
                cancel()
                turtle.requestRender()
                turtle.beforeDraw(() => draws.push(stageStubs[0].renderCalls))
            })
            const cancel = turtle.beforeDraw(() => draws.push("cancelled"))
            assert.equal(env.rafQueue.size, 1)
            env.stepRaf(100)
            assert.deepEqual(draws, [0])
            assert.equal(env.rafQueue.size, 1)
            env.stepRaf(116)
            assert.deepEqual(draws, [0, 1])
            assert.equal(env.rafQueue.size, 0)
            turtle.beforeDraw(() => turtle.dispose())
            turtle.beforeDraw(() => draws.push("disposed"))
            env.stepRaf(132)
            assert.deepEqual(draws, [0, 1])
            assert.equal(stageStubs[0].renderCalls, 2)
            const release = turtle.beforeDraw(() => draws.push("late"))
            assert.equal(turtle._beforeDraw.size, 0)
            release()
            assert.equal(env.rafQueue.size, 0)
        } finally {
            env.restore()
        }
    })

    test("re-entrant requestRender inside onFrame schedules exactly one next frame and does not leak over many frames", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            const seenTimes = []
            const origOnFrame = turtle.onFrame.bind(turtle)
            let remaining = 20
            turtle.onFrame = (t) => {
                seenTimes.push(t)
                origOnFrame(t)
                if (remaining-- > 0) turtle.requestRender()
            }

            turtle.requestRender()
            for (let i = 0; i < 21; i++) {
                assert.equal(env.rafQueue.size, 1)
                env.stepRaf(1000 + i * 16)
            }
            assert.equal(env.rafQueue.size, 0, "stops immediately once re-entrant requests end")
            assert.equal(seenTimes[0], 0, "first frame anchors time at 0")
            assert.equal(seenTimes[20], 320)

            turtle.requestRender()
            turtle.dispose()
            assert.equal(env.cancelledRafs.length, 1, "only the single pending rAF is cancelled on dispose")
            assert.equal(env.rafQueue.size, 0)
        } finally {
            env.restore()
        }
    })

    test("session, hand, heartbeat, and listeners tear down cleanly on reset, removeAmbient, and dispose", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({}, { interactive: true })
            assert.equal(env.timers.size, 1, "heartbeat armed while visible")
            assert.equal(env.docListeners.get("visibilitychange")?.size, 1)

            turtle.upsertAmbient("tab-1", "a", "fw 10")
            assert.ok(turtle.scheduler)
            assert.ok(turtle.compositor)
            assert.equal(turtle.compositor.frameMs, 1000 / 60)
            assert.equal(env.winListeners.get("pointerdown")?.size, 1, "hand listeners installed")

            turtle.removeAmbient("tab-1")
            assert.equal(turtle.scheduler, null, "last ambient closes session")
            assert.equal(turtle.compositor, null)
            assert.equal(env.winListeners.get("pointerdown")?.size, 0, "hand listeners removed with session")

            turtle.upsertAmbient("tab-2", "b", "fw 20")
            assert.equal(env.winListeners.get("pointerdown")?.size, 1, "hand re-armed on new session")

            turtle.reset()
            assert.equal(turtle.scheduler, null)
            assert.equal(turtle.compositor, null)
            assert.equal(env.winListeners.get("pointerdown")?.size, 0)
            assert.equal(env.rafQueue.size, 1, "reset requests a fresh render")

            turtle.dispose()
            assert.equal(turtle._disposed, true)
            assert.equal(env.rafQueue.size, 0, "pending rAF cancelled on dispose")
            assert.equal(env.timers.size, 0, "heartbeat cancelled on dispose")
            assert.equal(env.docListeners.get("visibilitychange")?.size, 0, "visibility listener removed")
            for (const ev of ["start", "change", "end"]) {
                assert.equal(stageStubs[0].controls.listeners.get(ev)?.size, 0, `controls ${ev} removed`)
            }
            assert.deepEqual(events.at(-1), ["stage:dispose"], "stage disposes last")

            turtle.requestRender()
            assert.equal(env.rafQueue.size, 0, "post-dispose requestRender is a no-op")
        } finally {
            env.restore()
        }
    })

    test("empty overlay frames skip overlay.begin() and clear once when marks disappear", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        mocks.vectors = []
        try {
            const turtle = new Turtle({})
            turtle.upsertAmbient("tab-1", "a", "fw 1")

            for (let i = 0; i < 6; i++) {
                turtle.requestRender()
                env.stepRaf(1000 + i * 16)
            }
            const beginCount = () => events.filter((e) => e[0] === "overlay:begin").length
            assert.equal(beginCount(), 0, "empty overlay skips overlay.begin() layout/clear on every frame")

            mocks.vectors = [{ name: "v", from: [0, 0, 0], to: [10, 0, 0], color: "#fff" }]
            turtle.requestRender()
            env.stepRaf(2000)
            assert.equal(beginCount(), 1, "drawing a vector mark triggers overlay.begin()")

            mocks.vectors = []
            turtle.requestRender()
            env.stepRaf(2016)
            assert.equal(beginCount(), 2, "transitioning dirty to empty clears the overlay once")

            turtle.requestRender()
            env.stepRaf(2032)
            assert.equal(beginCount(), 2, "subsequent empty frames stay quiet with zero overlay.begin()")

            turtle.dispose()
        } finally {
            mocks.vectors = []
            env.restore()
        }
    })

    test("ghost cue stays mounted through emptiness and exhale, orthogonal to lamp", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            turtle.upsertAmbient("tab-1", "a", "fw 1")
            assert.equal(turtle._cues.has("ghosts"), true, "the ghosts cue is always mounted; it idles when empty")

            const lampStub = { active: () => true, paint() {} }
            turtle.setCue("lamp", lampStub)

            turtle.compositor.held = true
            turtle.compositor.playhead = 100
            const id = turtle.scheduler.ghosts.add({
                anchor: "from-here",
                epoch: {
                    t0: 0,
                    t1: 2,
                    sample: (tSec) => Object.freeze({ position: Object.freeze([tSec * 50, 0, 0]) }),
                },
            })
            assert.equal(turtle._cues.has("ghosts"), true, "adding a ghost attaches the ghosts cue")
            assert.equal(turtle._cues.get("lamp"), lampStub, "ghosts cue lives under its own key alongside lamp")
            assert.equal(turtle.setGhostHover(500), true)
            assert.equal(turtle.setGhostHover(500), false)

            turtle._drawCues(1000, false)
            assert.equal(turtle._cues.has("ghosts"), true)

            assert.equal(turtle.scheduler.ghosts.dismiss(id), true)
            turtle._drawCues(1300, false)
            assert.equal(turtle._cues.has("ghosts"), true, "ghost cue stays attached during exhale")
            turtle._drawCues(1700, false)
            assert.equal(turtle._cues.has("ghosts"), true, "the idle cue stays mounted for the next moon")
            assert.equal(turtle._cues.get("lamp"), lampStub, "exhaling ghosts leaves lamp untouched")

            turtle.dispose()
            assert.equal(turtle._ghostCue, null)
            assert.equal(turtle.setGhostHover(100), false)
            assert.equal(turtle.pickGhostTime([0, 0]), null)
        } finally {
            env.restore()
        }
    })

    test("the moonlight pause-spec cache clears stale sibling entries when timestamp changes", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            const frameA = { id: 101 }
            const frameB = { id: 202 }
            const specsA = [{ subjectFrameId: 101, tag: "A@500" }]
            const specsB = [{ subjectFrameId: 202, tag: "B@800" }]

            turtle._moonlight.rememberPauseSpecs(frameA, 500, specsA)
            assert.equal(turtle._moonlight.cachedPauseSpecs(frameA, 500), specsA)

            turtle._moonlight.rememberPauseSpecs(frameB, 800, specsB)
            assert.equal(turtle._moonlight.cachedPauseSpecs(frameB, 800), specsB)
            assert.equal(turtle._moonlight.cachedPauseSpecs(frameA, 800), null, "stale sibling specs from 500ms must not be promoted to 800ms")

            turtle.dispose()
        } finally {
            env.restore()
        }
    })

    test("turtle.plug binds host getters, mounts ambients across scheduler swaps, preserves own properties, and cleans up on dispose", () => {
        const env = installGlobals()
        events.length = 0
        stageStubs.length = 0
        try {
            const turtle = new Turtle({})
            const seenSchedulers = []
            const watched = []
            let capturedHost = null
            let disposed = 0
            let ambientHandle = null

            const offWatch = turtle.onAmbientChange((name, snap) => watched.push([name, snap.present]))
            const handle = turtle.plug((host) => {
                capturedHost = host
                host.onScheduler((scheduler) => seenSchedulers.push(scheduler))
                ambientHandle = host.mountAmbient("beacon", { detail: "ambient beacon", spatial: true })
                return {
                    get label() { return "beacon-plug" },
                    dispose() { disposed++ },
                }
            })

            assert.equal(capturedHost.canvas, turtle.stage.canvas)
            assert.equal(capturedHost.scheduler, turtle.scheduler)
            assert.equal(handle.label, "beacon-plug")
            assert.ok(Object.keys(handle).includes("label"), "plug handle must preserve own properties")
            assert.equal(turtle.ambientsSnapshot().some((a) => a.name === "beacon"), true)
            assert.equal(turtle.spatialAmbient(), null)

            ambientHandle.update({ position: [12, 34, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } })
            assert.equal(turtle.spatialAmbient()?.name, "beacon")
            assert.deepEqual(watched, [["beacon", true]])

            turtle.upsertAmbient("probe", "probe", "fw 10")
            assert.equal(seenSchedulers.length, 1)
            assert.equal(capturedHost.scheduler, turtle.scheduler)
            assert.equal(turtle.scheduler.ambients.get("beacon").name, "beacon")
            assert.equal(turtle.scheduler.ambients.read("beacon").present, true)

            handle.dispose()
            offWatch()
            assert.equal(disposed, 1)
            assert.equal(turtle.scheduler.ambients.get("beacon"), null)
            turtle.upsertAmbient("probe", "probe", "fw 20")
            assert.equal(seenSchedulers.length, 1, "disposed plug must not re-fire on future scheduler swaps")

            turtle.dispose()
        } finally {
            env.restore()
        }
    })
})
