import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"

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
    globalThis.setTimeout = (fn) => {
        const id = nextTimer++
        timers.set(id, fn)
        return id
    }
    globalThis.clearTimeout = (id) => {
        clearedTimers.push(id)
        timers.delete(id)
    }

    return {
        docListeners,
        winListeners,
        rafQueue,
        timers,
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
