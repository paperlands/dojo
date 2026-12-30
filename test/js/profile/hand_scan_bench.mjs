import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { Sheet } from '../../../assets/js/turtling/sheet.js'
import { createGesture } from '../../../assets/js/turtling/laws/gesture.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { worldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { chain, drainAll, expectFixture, find, seat, unrelated } from './movement_fixture.mjs'

const pairs = Number(process.argv[2] ?? 200)
const constrained = !process.argv.includes('--bare')
const steps = Number(process.argv.slice(3).find(arg => !arg.startsWith('--')) ?? 1600)
const pointer = process.argv.includes('--pointer')
const ref = pointer || process.argv.includes('--unstated') ? null : 'world'
const drag = pointer || process.argv.includes('--drag')
const readouts = process.argv.includes('--readouts') ? pairs : 0
const readers = Array.from({ length: readouts }, (_, i) => 'let r' + i + ' = U' + i + 'a.position')
const world = seat([chain(4), unrelated(pairs, constrained), ...readers].join('\n'))
const { scheduler, host, state } = world
expectFixture(world, { laws: 3 + (constrained ? pairs : 0), settled: true, participants: ['P0', 'P1', 'P2', 'P3'] })
const point = find(host, 'P0')
assert.equal(scheduler.readouts.size, readouts)
const full = process.argv.includes('--full')
if (full) {
    assert.equal(ref, null, '--full compares unstated hand admission')
    const readers = scheduler.root._readouts
    const recompute = readers.recompute
    readers.recompute = snapshot => recompute.call(readers, { ...snapshot, committedInputs: null })
}
const noop = () => {}
let index = 0, submitted = 0
const gesture = pointer && createGesture({
    candidates: () => [{ name: point.name, frame: point }],
    anchorOf: frame => frameWorldTransform(frame),
    birthOf: frame => worldTransform(frame),
    registered: frame => scheduler.registry.get(frame.id) === frame,
    revision: () => scheduler.motionRevision,
    homeOf: frame => scheduler.handHome(frame),
    project: p => ({ x: p[0] * 100, y: p[1] * 100 }),
    rayAt: (x, y) => ({ origin: [x / 100, y / 100, 5], direction: [0, 0, -1] }),
    facing: () => [0, 0, -1],
    capture: noop, release: noop, setControls: noop, controlsEnabled: () => true,
    onReadout: noop, wake: noop,
    requestMotion(frame, pose, revision, ref, intent) {
        assert.equal(ref, null)
        assert.equal(intent.drag, true)
        const answer = scheduler.requestMotion(frame, pose, revision, ref, intent)
        assert.equal(answer.kind, 'accept')
        submitted++
        return answer
    },
})
if (pointer) assert.ok(gesture.pointerDown({ pointerId: 1, x: 0, y: 0 }).claimed)

function hand() {
    const x = ++index % 2
    const finished = scheduler.root._finished
    if (full) scheduler.root._finished = false
    if (pointer) gesture.pointerMove({ pointerId: 1, x: x * 100, y: 0 })
    else {
        const pose = { position: [x, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }
        assert.equal(scheduler.requestMotion(point, pose, scheduler.motionRevision, ref, drag ? { drag } : null).kind, 'accept')
    }
    if (full) scheduler.root._finished = finished
}
function tick() {
    scheduler.tick(state.now += 1000)
}
function drain() {
    drainAll(scheduler)
    scheduler.readouts.drain()
}
function cycle() {
    hand()
    tick()
    drain()
    tick()
    drain()
}
const returning = process.argv.includes('--return')
for (let i = 0; i < (returning ? 251 : 250); i++) cycle()
const session = new Session()
session.connect()
await session.post('Profiler.enable')
const result = { pairs, constrained, pointer, ref, drag, returning, readouts, full, frames: scheduler.registry.size }
if (process.argv.includes('--flush')) {
    const { createCompositor } = await import('../../../assets/js/turtling/compositor.js')
    const { createMaterialCache } = await import('../../../assets/js/turtling/render/line/material-cache.js')
    const { createFocus } = await import('../../../assets/js/turtling/focus.js')
    const { Group, Vector3 } = await import('../../../assets/js/utils/three-entry.js')
    const { SE3 } = await import('../../../assets/js/turtling/se3.js')
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
        requestRender: noop, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => assert.fail('fixture has no labels') })
    compositor.flush()
    const registry = scheduler.root._registry
    const pending = registry.pendingPaper
    let sample
    registry.pendingPaper = function* () {
        for (const entry of pending.call(this)) {
            sample.paper.push(entry[1].name)
            yield entry
        }
    }
    for (const frame of registry.values()) {
        const drain = frame.channel.drain
        frame.channel.drain = (...args) => {
            sample.channelDrains++
            return drain(...args)
        }
    }
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
    hand()
    for (const key of ['moved', 'idle']) {
        sample = result[key] = { paper: [], channelDrains: 0 }
        const before = scheduler.readouts.stats().drains
        await session.post('Profiler.takePreciseCoverage')
        compositor.flush()
        const { result: files } = await session.post('Profiler.takePreciseCoverage')
        const store = files.find(file => file.url.endsWith('/laws/readout.js'))
        sample.workChecks = store.functions.find(f => f.functionName === 'work')?.ranges[0].count ?? 0
        sample.readoutDrains = scheduler.readouts.stats().drains - before
        assert.ok(sample.readoutDrains > 0)
        assert.deepEqual(sample.paper, key === 'moved' ? ['P0', 'P1'] : [])
        assert.equal(sample.channelDrains, 0)
        assert.equal(sample.workChecks, 0)
    }
    await session.post('Profiler.stopPreciseCoverage')
    compositor.dispose()
} else if (process.argv.includes('--paper')) {
    const take = () => {
        const sheets = []
        let ink = 0
        for (const frame of scheduler.registry.values()) {
            ink += frame.channel.drain().length
            const pending = Sheet.take(frame.sheet)
            if (pending) sheets.push([frame.name, Object.keys(pending)])
        }
        return { sheets, ink }
    }
    take()
    hand()
    result.hand = take()
    result.pose = { world: frameWorldTransform(point).position, origin: point.origin?.position,
        local: point.transform.deref().position, base: !!point.handBase }
    tick()
    tick()
    result.ticks = take()
} else if (process.argv.includes('--blocks')) {
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
    for (const run of [hand, tick, drain]) {
        await session.post('Profiler.takePreciseCoverage')
        run()
        const { result: files } = await session.post('Profiler.takePreciseCoverage')
        const blocks = []
        for (const { url, functions } of files) {
            if (!url.includes('/assets/js/') && !url.includes('/test/js/profile/')) continue
            for (const { functionName, ranges } of functions) {
                const hottest = ranges.reduce((a, b) => a.count >= b.count ? a : b)
                if (hottest.count < 20 && !['measure', 'proposalRows', 'recompute', 'unchanged', 'affineWitness'].includes(functionName)) continue
                blocks.push([url.split('/').at(-1), functionName, ranges[0].count, hottest.count, hottest.startOffset])
            }
        }
        result[run.name] = blocks.sort((a, b) => b[3] - a[3])
    }
    await session.post('Profiler.stopPreciseCoverage')
} else if (process.argv.includes('--cpu')) {
    await session.post('Profiler.setSamplingInterval', { interval: 100 })
    await session.post('Profiler.start')
    for (let i = 0; i < steps; i++) cycle()
    const { profile } = await session.post('Profiler.stop')
    const nodes = new Map(profile.nodes.map(node => [node.id, node]))
    const counts = {}
    function samples(id) {
        const { callFrame, hitCount, children } = nodes.get(id)
        const count = (children ?? []).reduce((sum, child) => sum + samples(child), hitCount)
        const name = callFrame.functionName
        if (['hand', 'tick', 'drain'].includes(name) && !callFrame.url.endsWith('/hand_scan_bench.mjs')) return count
        if (['hand', 'tick', 'drain', 'proposalRows', 'lawViolation', 'checkHand', 'recompute', '(garbage collector)'].includes(name))
            counts[name] = (counts[name] ?? 0) + count
        return count
    }
    result.steps = steps
    result.samples = samples(profile.nodes[0].id)
    result.inclusive = counts
} else {
    result.steps = steps
    const times = { hand: [], tick: [], drain: [] }
    for (let i = 0; i < steps; i++) {
        const t0 = performance.now()
        hand()
        const t1 = performance.now()
        tick()
        const t2 = performance.now()
        drain()
        const t3 = performance.now()
        tick()
        const t4 = performance.now()
        drain()
        const t5 = performance.now()
        times.hand.push(t1 - t0)
        times.tick.push(t2 - t1 + (t4 - t3))
        times.drain.push(t3 - t2 + (t5 - t4))
    }
    for (const [name, values] of Object.entries(times)) {
        values.sort((a, b) => a - b)
        result[name + 'Us'] = [0.5, 0.95].map(q => Math.round(values[Math.floor(q * (steps - 1))] * 1000))
    }
}
session.disconnect()
if (pointer) assert.equal(submitted, index)
assert.equal(frameWorldTransform(point).position[0], index % 2)
assert.deepEqual(scheduler.errors, [])
console.log(JSON.stringify(result))
