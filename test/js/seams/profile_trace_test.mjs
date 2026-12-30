import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { startFrameTrace } from '../../../assets/js/turtling/profile/trace_spans.js'
import {
    buildOrbitPoses,
    compareMetricRuns,
    isWindowBandStable,
    readClockSample,
    saveTimeline,
    startAllocationSampling,
    summarizeClockBand,
    summarizeV8GcTrace,
    verifyHardwareBackend,
} from '../profile/cdp_profiles.mjs'

test('frame tracing preserves receiver/return value, clears User Timing entries, and restores the methods', () => {
    const calls = []
    let time = 0
    const clock = {
        now: () => ++time,
        measure: (name, { start, end }) => calls.push([name, start, end]),
        clearMeasures: name => calls.push(['clear', name]),
    }
    const proto = { onFrame(n) { this.compositor.advance(n); return this._drawCues(n) } }
    const turtle = Object.assign(Object.create(proto), {
        compositor: { x: 0, advance(n) { this.x += n }, prepareCueScene(n) { return n * 2 } },
        _drawCues(n) { return this.compositor.prepareCueScene(n) + this.compositor.x },
    })
    const draw = turtle._drawCues
    const stop = startFrameTrace(turtle, clock)
    assert.equal(turtle.onFrame(4), 12)
    assert.deepEqual(calls, [
        ['dojo.scheduler', 2, 3], ['clear', 'dojo.scheduler'],
        ['dojo.cue-scene', 5, 6], ['clear', 'dojo.cue-scene'],
        ['dojo.cue-draw', 4, 7], ['clear', 'dojo.cue-draw'],
        ['dojo.frame', 1, 8], ['clear', 'dojo.frame'],
    ])
    stop()
    assert.equal(Object.hasOwn(turtle, 'onFrame'), false)
    assert.equal(turtle._drawCues, draw)
    assert.equal(turtle.onFrame(2), 10)
    assert.equal(calls.length, 8)
})

test('CDP trace capture keeps the binary stream and refuses data loss', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dojo-cdp-profile-'))
    try {
        const bytes = gzipSync('sample trace')
        for (const lost of [false, true]) {
            const path = join(dir, `${lost}.pftrace.gz`)
            const cdp = new EventEmitter()
            const calls = []
            cdp.send = async (name, options) => {
                calls.push([name, options])
                if (name === 'Tracing.end') {
                    cdp.emit('Tracing.tracingComplete', { stream: 's', dataLossOccurred: lost, traceFormat: 'proto', streamCompression: 'gzip' })
                }
                if (name === 'IO.read') return { data: bytes.toString('base64'), base64Encoded: true, eof: true }
            }
            const run = saveTimeline(cdp, path, ['blink.user_timing'], async () => 42)
            if (lost) await assert.rejects(run, /lossless/)
            else assert.equal((await run).result, 42)
            assert.deepEqual(await readFile(path), bytes)
            assert.equal(calls[0][1].transferMode, 'ReturnAsStream')
            assert.deepEqual(calls.at(-1), ['IO.close', { handle: 's' }])
            assert.equal(cdp.listenerCount('Tracing.tracingComplete'), 0)
        }
    } finally { await rm(dir, { recursive: true, force: true }) }
})

test('allocation capture labels a fallback without claiming collected objects', async () => {
    const calls = []
    const send = async (name, params) => {
        calls.push([name, params])
        if (params.includeObjectsCollectedByMinorGC) throw new Error('Invalid parameters')
    }
    assert.deepEqual(await startAllocationSampling({ send }, 1024), { samplingInterval: 1024, collectedObjectsRequested: false })
    assert.deepEqual(calls.map(([, p]) => p), [
        { samplingInterval: 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true },
        { samplingInterval: 1024 },
    ])
})

test('hardware backend verifier rejects SwiftShader unless software is explicitly requested', async () => {
    const makeHost = (renderer, canvas2d = 'enabled') => ({
        async send(method) {
            if (method === 'Browser.getVersion') return { product: 'Chrome/156', revision: 'abc' }
            return {
                gpu: {
                    auxAttributes: { glRenderer: renderer },
                    featureStatus: { '2d_canvas': canvas2d, gpu_compositing: 'enabled', webgl: 'enabled' },
                },
            }
        },
    })
    const hw = await verifyHardwareBackend(makeHost('ANGLE (Intel, Mesa Intel UHD Graphics)'))
    assert.equal(hw.hardwareVerified, true)
    await assert.rejects(verifyHardwareBackend(makeHost('ANGLE (Google, SwiftShader)')), /No hardware renderer/)
    await assert.rejects(verifyHardwareBackend(makeHost('ANGLE (Intel)', 'unavailable_software')), /2d_canvas is not hardware enabled/)
    const sw = await verifyHardwareBackend(makeHost('ANGLE (Google, SwiftShader)'), { software: true })
    assert.equal(sw.hardwareVerified, false)
    assert.equal(sw.softwareRequested, true)
})

test('lossless V8 GC trace summary counts only top-level complete events', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dojo-gc-trace-'))
    try {
        const path = join(dir, 'gc.trace.json.gz')
        const payload = {
            traceEvents: [
                { name: 'Scavenge', ph: 'X', dur: 1200 },
                { name: 'Scavenge.Roots', ph: 'X', dur: 500 },
                { name: 'MinorGC', ph: 'B', dur: 9999 },
                { name: 'Mark-Compact', ph: 'X', dur: 3800 },
            ],
        }
        await writeFile(path, gzipSync(JSON.stringify(payload)))
        assert.deepEqual(summarizeV8GcTrace(path), {
            count: 2,
            pauseMs: 5,
            byName: [['Scavenge', 1], ['Mark-Compact', 1]],
        })
    } finally { await rm(dir, { recursive: true, force: true }) }
})

test('metric comparator refuses to call a win inside the A/A noise floor', () => {
    assert.equal(compareMetricRuns({ baseline: 30, current: 28.5, noiseFloorPct: 8 }).verdict, 'within-noise')
    assert.equal(compareMetricRuns({ baseline: 30, current: 20, noiseFloorPct: 8 }).verdict, 'faster')
    assert.equal(compareMetricRuns({ baseline: 30, current: 35, noiseFloorPct: 8 }).verdict, 'slower')
})

test('clock band summary detects P-state shifts beyond the drift ceiling', () => {
    const stable = summarizeClockBand([
        { cpuMhz: 3200, gpuMhz: 1100, pkgTempC: 72 },
        { cpuMhz: 3150, gpuMhz: 1050, pkgTempC: 75 },
        { cpuMhz: 3250, gpuMhz: 1100, pkgTempC: 76 },
    ], { maxDriftPct: 10 })
    assert.equal(stable.bandStable, true)
    assert.equal(stable.cpuMedianMhz, 3200)
    assert.equal(stable.gpuMedianMhz, 1100)
    assert.equal(stable.pkgTempMaxC, 76)
    assert.equal(isWindowBandStable({ start: { cpuMhz: 3180, gpuMhz: 1100 }, end: { cpuMhz: 3220, gpuMhz: 1050 } }, stable).bandStable, true)

    const drifted = summarizeClockBand([
        { cpuMhz: 3200, gpuMhz: 1100, pkgTempC: 74 },
        { cpuMhz: 1600, gpuMhz: 450, pkgTempC: 88 },
        { cpuMhz: 3200, gpuMhz: 1100, pkgTempC: 79 },
    ], { maxDriftPct: 10 })
    assert.equal(drifted.bandStable, false)
    assert.ok(drifted.cpuMaxDriftPct >= 50)
    assert.ok(drifted.gpuMaxDriftPct >= 50)
    assert.equal(isWindowBandStable({ start: { cpuMhz: 3200, gpuMhz: 1100 }, end: { cpuMhz: 1600, gpuMhz: 450 } }, drifted).bandStable, false)
    assert.equal(isWindowBandStable({
        start: { cpuMhz: 3200, gpuMhz: 1100 },
        end: { cpuMhz: 3200, gpuMhz: 1100 },
        samples: [
            { cpuMhz: 3200, gpuMhz: 1100 },
            { cpuMhz: 1600, gpuMhz: 450 },
            { cpuMhz: 3200, gpuMhz: 1100 },
        ],
    }, stable).bandStable, false)
})

test('sysfs clock reader handles mock sysfs and missing files gracefully', () => {
    const files = {
        '/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq': '3100000\n',
        '/sys/devices/system/cpu/cpu1/cpufreq/scaling_cur_freq': '3300000\n',
        '/sys/class/drm/card1/gt_cur_freq_mhz': '950\n',
        '/sys/class/thermal/thermal_zone0/type': 'acpitz\n',
        '/sys/class/thermal/thermal_zone1/type': 'x86_pkg_temp\n',
        '/sys/class/thermal/thermal_zone1/temp': '74500\n',
    }
    const dirs = {
        '/sys/devices/system/cpu': ['cpu0', 'cpu1', 'cpufreq'],
        '/sys/class/drm': ['card0', 'card1'],
        '/sys/class/thermal': ['thermal_zone0', 'thermal_zone1'],
    }
    const sample = readClockSample({
        read: p => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
        readdir: p => dirs[p] ?? [],
    })
    assert.equal(sample.cpuMhz, 3100)
    assert.equal(sample.cpuMaxMhz, 3300)
    assert.equal(sample.gpuMhz, 950)
    assert.equal(sample.pkgTempC, 74.5)

    const empty = readClockSample({
        read: () => { throw new Error('ENOENT') },
        readdir: () => { throw new Error('ENOENT') },
    })
    assert.equal(empty.cpuMhz, null)
    assert.equal(empty.gpuMhz, null)
    assert.equal(empty.pkgTempC, null)
})

test('deterministic orbit pose sequence preserves radius and sweeps smoothly from start to finish', () => {
    const poses = buildOrbitPoses({ count: 36, radius: 3000 })
    assert.equal(poses.length, 36)
    for (const pose of poses) {
        const [x, y, z] = pose.position
        const r = Math.hypot(x, y, z)
        assert.ok(Math.abs(r - 3000) < 0.05, `expected radius 3000, got ${r}`)
        assert.deepEqual(pose.target, [0, 0, 0])
    }
    assert.ok(poses[0].position[0] > 0 && poses.at(-1).position[0] > 1500)
    assert.deepEqual(poses, buildOrbitPoses({ count: 36, radius: 3000 }))
})
