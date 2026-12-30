// Drag bench — the gesture the other benches do not cover.
//
//   node --expose-gc test/js/profile/drag_bench.mjs
//
// What it CANNOT answer is the render layer: geometry/draw-call churn, GPU upload,
// material-cache growth. That pool needs a browser, and the instrument already exists:
//
//   /shell?perf=1                                     — the profiler panel
//   canvas.__turtle                                   — always exposed
//   import("/assets/js/turtling/profile/overlay.js")
//     .then(m => m.attachProfilerOverlay(canvas.__turtle))
//
// ACCEPTANCE, in-browser, while dragging the same program:
//   renderer.info.geometries and .render.calls stay FLAT   (not climb-and-fall per frame)
//   matCache does not grow per frame
//   the rendered path follows the pointer with no gaps    (see pointer coalescing)
//
// (id:laws-figures-phase34-inplace)

import { find, seat } from "./movement_fixture.mjs"
import { snapshotRetained } from "./harness.mjs"
import { pressure } from "./pressure.mjs"
function drainAll(scheduler, events) {
    let drained = 0
    for (const ambient of scheduler.registry.values()) {
        if (ambient === scheduler.root) continue
        const batch = ambient.channel.drain()
        drained += batch.length
        if (events) for (const event of batch) events.push({ frame: ambient, event })
    }
    return drained
}

// The user's program: one derived figure from a dragged input.
const SRC = `let X
let size = X.x + 20
def petal s do
  beColour red
  fw s
  lt 90
  fw s
end
let art = petal size
wait 400
`


// A drag: `eventsPerFrame` pointer samples arrive between two commits, then one drain.
async function drag({ frames, eventsPerFrame, figure, passes, frameMs = 16 }) {
    const { scheduler, host, state } = seat(figure ? SRC : "let X\nwait 400")
    let now = state.now
    const X = find(host, "X")
    const art = figure ? find(host, "art") : X
    if (!X || !art) throw new Error("drag fixture failed to settle")

    const frame = f => {
        const start = performance.now()
        for (let i = 1; i <= eventsPerFrame; i++) {
            const x = (f + i / eventsPerFrame) * 0.5
            const verdict = scheduler.requestMotion(X, { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: [x, 0, 0] },
                scheduler.motionRevision, "world")
            if (verdict.kind !== "accept") throw new Error(verdict.kind)
        }
        const hand = performance.now() - start
        now += frameMs
        scheduler.readouts.drain()
        scheduler.tick(now)
        drainAll(scheduler)
        return hand
    }
    for (let i = 0; i < 80; i++) frame(i)
    for (let pass = 0; pass < passes; pass++) {
        const before = snapshotRetained(scheduler)
        const start = art.runIncarnation
        const stats = await pressure(frames, i => frame(i + 80 + pass * frames))
        const rebuilds = figure ? art.runIncarnation - start : 0
        if (figure && rebuilds !== frames) throw new Error(`unexpected rebuilds: ${rebuilds}`)
        console.log(JSON.stringify({
            frames, eventsPerFrame, figure, pass, rebuilds, ...stats,
            retained: { before, after: snapshotRetained(scheduler) },
            finish: art.done ? "settled" : "still running",
        }))
    }
}

// --- the answer's arrival: which frame carries the clear, which carries the ink
function arrival() {
    const { scheduler, host, state } = seat(SRC)
    const events = []
    let now = state.now, tick = 0
    const one = () => {
        scheduler.readouts.drain()
        scheduler.tick(now)
        now += 16; tick++
        const n = events.length
        const drained = drainAll(scheduler, events)
        for (let i = n; i < events.length; i++) events[i].tick = tick
        return drained
    }
    const X = find(host, "X")
    const art = find(host, "art")
    const from = events.length
    scheduler.requestMotion(X, { rotation: { w: 1, x: 0, y: 0, z: 0 }, position: [7, 0, 0] }, scheduler.motionRevision, "world")
    for (let i = 0; i < 4; i++) one()
    const after = events.slice(from).filter((r) => r.frame === art)
    const clearFrame = after.find((r) => r.event.type === "clear")?.tick ?? null
    const inkFrame = after.find((r) => r.event.type === "path")?.tick ?? null
    const gap = (clearFrame !== null && inkFrame !== null) ? inkFrame - clearFrame : null
    return { clearFrame, inkFrame, gap, sequence: after.map((r) => `${r.tick}:${r.event.type}`).join(" → ") }
}

const frames = Number(process.env.FRAMES ?? 240)
const samples = Number(process.env.SAMPLES ?? 8)
if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('SAMPLES must be a positive integer')
const passes = Number(process.env.PASSES ?? 1)
if (!Number.isSafeInteger(passes) || passes < 1) throw new Error('PASSES must be a positive integer')
for (const figure of [false, true]) await drag({ frames, eventsPerFrame: samples, figure, passes })

const a = arrival()
console.log(`\none drag, by frame after the statement: ${a.sequence}`)
console.log(`clear on frame ${a.clearFrame}, first ink on frame ${a.inkFrame}  → ${a.gap} frame(s) of nothing`)
console.log(`\nthe model cannot see geometry churn. In-browser acceptance, while dragging:`)
console.log(`  renderer.info.geometries and .render.calls stay FLAT; matCache does not grow per frame.`)
