import assert from 'node:assert/strict'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '../../../vendor/node_modules/@playwright/test/index.mjs'
import {
    buildOrbitPoses,
    compareMetricRuns,
    isWindowBandStable,
    launchProfileBrowser,
    pasteEditor,
    saveTimeline,
    startAllocationSampling,
    startClockSampler,
    summarizeClockBand,
    verifyHardwareBackend,
} from './cdp_profiles.mjs'

const [mode, base = 'http://localhost:4000'] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
assert.ok(
    mode === 'trace' || mode === 'soak',
    'usage: orbit_profile.mjs trace|soak [base] [--software] [--dpr=1] [--rounds=2] [--poses=36] [--radius=3000] [--yaw-span=0.72] [--pitch-span=0.24] [--interval-ms=0] [--mouse-orbit] [--interleaved] [--max-clock-drift=10] [--control] [--ablate-clear-only] [--ablate-turn-gpu] [--ablate-caps] [--ablate-half-width] [--ablate-stroke] [--ablate-gradient] [--ablate-paint] [--ablate-overlay] [--paced] [--compare=REPORT.json] [--out=DIR] [--snapshots] [--native-memory]',
)
const has = arg => process.argv.includes(`--${arg}`)
const option = key => process.argv.find(arg => arg.startsWith(`--${key}=`))?.slice(key.length + 3)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = option('out') ?? `probe/orbit-profile/${stamp}-${mode}`
mkdirSync(out, { recursive: true, mode: 0o700 })
const write = (name, data) => writeFileSync(join(out, name), JSON.stringify(data, null, 2), { mode: 0o600 })
const software = has('software')
const dpr = Number(option('dpr') ?? 1)
assert.ok(Number.isFinite(dpr) && dpr > 0, '--dpr must be a positive number')
const viewport = { width: 1280, height: 900 }
const browser = await launchProfileBrowser(chromium, { software })
const SPIRAL = 'def name len do\n  fw len\n  rt 90\n  name len+10\nend\nname\n# quiet'
const PACED_SPIRAL = 'speed 120\nloop 4 do\n  fw 80\n  rt 90\nend\n# quiet'
const ERASE = 'erase\n# quiet'
const CATEGORIES = ['benchmark', 'blink.user_timing', 'devtools.timeline', 'cc', 'viz', 'graphics.pipeline',
    'gpu', 'skia', 'v8.gc', 'input', 'input.scrolling',
    ...(has('skia-detail') ? ['disabled-by-default-skia'] : [])]
const format = has('json') ? 'json' : 'proto'
const rounds = Number(option('rounds') ?? 2)
assert.ok(Number.isSafeInteger(rounds) && rounds > 0, '--rounds must be a positive integer')
const poseCount = Number(option('poses') ?? 36)
assert.ok(Number.isSafeInteger(poseCount) && poseCount > 5, '--poses must be an integer > 5')
const radius = Number(option('radius') ?? 3000)
const yawSpan = Number(option('yaw-span') ?? 0.72)
const pitchSpan = Number(option('pitch-span') ?? 0.24)
assert.ok(Number.isFinite(radius) && radius > 0, '--radius must be positive')
assert.ok(Number.isFinite(yawSpan) && Number.isFinite(pitchSpan), '--yaw-span and --pitch-span must be finite')
const mouseOrbit = has('mouse-orbit')
const interleaved = has('interleaved')
const intervalMs = Number(option('interval-ms') ?? 0)
assert.ok(Number.isFinite(intervalMs) && intervalMs >= 0, '--interval-ms must be >= 0')
const interleavedIntervalMs = Number(option('interval-ms') ?? 100)
const maxClockDriftPct = Number(option('max-clock-drift') ?? 10)
assert.ok(Number.isFinite(maxClockDriftPct) && maxClockDriftPct > 0, '--max-clock-drift must be > 0')
const comparePath = option('compare') ?? null
const ORBIT_POSES = buildOrbitPoses({ count: poseCount, radius, yawSpan, pitchSpan })

function median(values) {
    if (!values.length) return null
    const sorted = values.toSorted((a, b) => a - b)
    return sorted[Math.floor((sorted.length - 1) * 0.5)]
}

function percentile(values, q) {
    if (!values.length) return null
    const sorted = values.toSorted((a, b) => a - b)
    return sorted[Math.floor((sorted.length - 1) * q)]
}

try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: dpr, reducedMotion: 'reduce' })
    page.setDefaultTimeout(20_000)
    const errors = []
    let armedReloadGuard = false
    page.on('load', () => { if (armedReloadGuard) errors.push('unexpected page reload during profiling run') })
    page.on('pageerror', err => errors.push(err.message))
    page.on('console', msg => {
        if (msg.type() === 'error' && /(?:cue draw|Compositor advance|overlay draw) error/.test(msg.text())) errors.push(msg.text())
    })
    const cdp = await page.context().newCDPSession(page)
    const host = await browser.newBrowserCDPSession()
    const envInfo = await verifyHardwareBackend(host, { software })
    const meta = {
        ...envInfo,
        viewport,
        requestedDpr: dpr,
        mode,
        format,
        driver: mouseOrbit ? 'mouse' : 'poses',
        poseCount,
        radius,
        yawSpan,
        pitchSpan,
        intervalMs,
        pinned: intervalMs > 0,
        interleaved,
        maxClockDriftPct,
        nativeEdit: has('native-edit'),
        paced: has('paced'),
        control: has('control'),
        skiaDetail: has('skia-detail'),
    }
    console.log(`${envInfo.backend.renderer}${software ? ' (software — raster numbers are non-hardware)' : ''}`)
    await page.goto(new URL('/shell?perf=trace', base).href)
    await page.waitForFunction(() => window.__probe?.profileState().done)
    armedReloadGuard = true
    Object.assign(meta, await page.evaluate(() => ({ dpr: devicePixelRatio, theme: document.documentElement.dataset.theme ?? null })))
    const editor = page.locator('#runenv .cm-content')
    const state = () => page.evaluate(() => window.__probe.profileState())
    async function edit(code, { waitDone = true } = {}) {
        const before = await state()
        await pasteEditor(editor, code, { native: meta.nativeEdit })
        await page.waitForFunction(({ run, frame, needDone }) => {
            const next = window.__probe.profileState()
            return (!needDone || next.done) && next.run && next.run !== run && next.frame > frame
        }, { run: before.run, frame: before.frame, needDone: waitDone })
    }
    async function select(lamp, quietLine = 7, expectedTurns = 360) {
        await editor.locator('.cm-line').nth((lamp ? 3 : quietLine) - 1).click()
        await page.waitForFunction(turns => window.__probe.profileState().turns === turns, lamp ? expectedTurns : 0)
    }
    await edit(SPIRAL)
    if (mode === 'trace') {
        const results = []
        await page.evaluate(() => {
            window.__applyOrbitPaint = (cfg = {}) => {
                window.__restoreOrbitPaint?.()
                window.__probe.guideAblation(Boolean(cfg.forceTurn2d))
                const el = document.querySelector('#core-overlay')
                el.style.visibility = cfg.hidden ? 'hidden' : ''
                const ctx = el.querySelector('canvas').getContext('2d')
                const skip = cfg.skip ?? []
                const wrapStroke = Boolean(cfg.solidStroke || cfg.buttMiter || cfg.halfWidth)
                const methods = wrapStroke ? [...new Set([...skip, 'stroke'])] : skip
                const own = methods.map(method => [method, Object.getOwnPropertyDescriptor(ctx, method)])
                const stroke = ctx.stroke
                for (const method of skip) ctx[method] = () => {}
                if (wrapStroke && !skip.includes('stroke')) {
                    ctx.stroke = function (...args) {
                        const style = this.strokeStyle
                        const cap = this.lineCap
                        const join = this.lineJoin
                        const width = this.lineWidth
                        if (cfg.solidStroke && style instanceof CanvasGradient) this.strokeStyle = '#edd5a2'
                        if (cfg.buttMiter) {
                            this.lineCap = 'butt'
                            this.lineJoin = 'miter'
                        }
                        if (cfg.halfWidth) this.lineWidth = Math.max(0.5, width * 0.5)
                        try {
                            return stroke.apply(this, args)
                        } finally {
                            this.strokeStyle = style
                            this.lineCap = cap
                            this.lineJoin = join
                            this.lineWidth = width
                        }
                    }
                }
                window.__restoreOrbitPaint = () => {
                    window.__probe.guideAblation(false)
                    el.style.visibility = ''
                    for (const [method, descriptor] of own) {
                        if (descriptor) Object.defineProperty(ctx, method, descriptor)
                        else delete ctx[method]
                    }
                }
            }
        })

        async function orbit(mark, { clearOnly = false } = {}) {
            const before = await state()
            assert.equal(before.hatching, false, 'orbit window must start without active hatch')
            assert.equal(before.recording, false, 'orbit window must start without active recording')
            const clockSampler = startClockSampler(200)
            let sample
            let clocks
            try {
                if (mouseOrbit) {
                    await page.evaluate(mark => {
                        const s = { active: true, times: [], startMs: performance.now() }
                        window.__orbitSamples = s
                        if (mark) performance.mark('dojo.orbit.start')
                        const tick = t => {
                            if (!s.active) return
                            s.times.push(t)
                            requestAnimationFrame(tick)
                        }
                        requestAnimationFrame(tick)
                    }, mark)
                    await page.mouse.move(820, 430)
                    await page.mouse.down()
                    try {
                        for (let i = 1; i <= 36; i++) {
                            await page.mouse.move(820 + i * 4, 430 + Math.round(i * 1.3))
                            await page.waitForTimeout(12)
                        }
                    } finally {
                        await page.mouse.up()
                    }
                    await page.waitForTimeout(120)
                    sample = await page.evaluate(mark => {
                        const s = window.__orbitSamples
                        s.active = false
                        delete window.__orbitSamples
                        const elapsed = performance.now() - s.startMs
                        if (mark) {
                            performance.mark('dojo.orbit.end')
                            performance.clearMarks('dojo.orbit.start')
                            performance.clearMarks('dojo.orbit.end')
                        }
                        return { times: s.times, stepLatenciesMs: [], windowMs: elapsed }
                    }, mark)
                } else {
                    sample = await page.evaluate(async ({ poses, mark, intervalMs, clearOnly }) => {
                        const canvas = clearOnly ? document.querySelector('#core-overlay canvas') : null
                        const ctx = canvas?.getContext('2d') ?? null
                        const dprNow = window.devicePixelRatio || 1
                        const times = []
                        const stepLatenciesMs = []
                        const startMs = performance.now()
                        if (mark) performance.mark('dojo.orbit.start')
                        for (let i = 0; i < poses.length; i++) {
                            const prevFrame = window.__probe.profileState().frame
                            const stepStart = performance.now()
                            window.__probe.look(poses[i])
                            const frameTime = await new Promise(resolve => {
                                const onRaf = t => {
                                    if (window.__probe.profileState().frame <= prevFrame) {
                                        requestAnimationFrame(onRaf)
                                        return
                                    }
                                    if (ctx) {
                                        ctx.setTransform(1, 0, 0, 1, 0, 0)
                                        ctx.clearRect(0, 0, canvas.width, canvas.height)
                                        ctx.setTransform(dprNow, 0, 0, dprNow, 0, 0)
                                    }
                                    resolve(t)
                                }
                                requestAnimationFrame(onRaf)
                            })
                            times.push(frameTime)
                            const stepElapsed = performance.now() - stepStart
                            stepLatenciesMs.push(+stepElapsed.toFixed(3))
                            if (intervalMs > 0 && i + 1 < poses.length) {
                                const wait = intervalMs - stepElapsed
                                if (wait > 1) await new Promise(resolve => setTimeout(resolve, wait))
                            }
                        }
                        const windowMs = performance.now() - startMs
                        if (mark) {
                            performance.mark('dojo.orbit.end')
                            performance.clearMarks('dojo.orbit.start')
                            performance.clearMarks('dojo.orbit.end')
                        }
                        return { times, stepLatenciesMs, windowMs }
                    }, { poses: ORBIT_POSES, mark, intervalMs, clearOnly })
                }
            } finally {
                clocks = clockSampler.stop()
            }
            const after = await state()
            assert.equal(after.hatching, false, 'hatch contaminated orbit window')
            assert.equal(after.recording, false, 'recording contaminated orbit window')
            assert.ok(after.frame > before.frame + 5 && sample.times.length > 5, 'orbit did not produce a frame window')
            assert.ok(after.camera.some((v, i) => Math.abs(v - before.camera[i]) > 1), 'camera did not orbit')
            assert.equal(after.turns, before.turns, 'gesture must not change cursor selection')
            const drawn = after.frame - before.frame
            if (!mouseOrbit) {
                const expectedFinal = ORBIT_POSES.at(-1).position
                const maxPosErr = Math.max(...after.camera.map((v, i) => Math.abs(v - expectedFinal[i])))
                assert.ok(maxPosErr < 1, `final camera pose drifted by ${maxPosErr}`)
                assert.ok(drawn <= Math.ceil(poseCount * 1.2), `pose driver drew ${drawn} frames for ${poseCount} poses (>1.2x; check damping/animations)`)
            }
            const gaps = sample.times.slice(1).map((t, i) => +(t - sample.times[i]).toFixed(3))
            return {
                poses: mouseOrbit ? null : poseCount,
                drawn,
                pinned: intervalMs > 0,
                windowMs: +sample.windowMs.toFixed(2),
                msPerDrawnFrame: +(sample.windowMs / drawn).toFixed(3),
                turns: after.turns,
                drawCalls: after.drawCalls,
                guideInstances: after.guideInstances ?? 0,
                rafGapsMs: gaps,
                rafP50Ms: +percentile(gaps, 0.5).toFixed(3),
                rafP95Ms: +percentile(gaps, 0.95).toFixed(3),
                ...(sample.stepLatenciesMs.length ? {
                    stepP50Ms: +percentile(sample.stepLatenciesMs, 0.5).toFixed(3),
                    stepP95Ms: +percentile(sample.stepLatenciesMs, 0.95).toFixed(3),
                } : {}),
                clocks,
            }
        }

        async function prepare(arm) {
            await select(arm.lamp)
            await page.evaluate(cfg => window.__applyOrbitPaint(cfg), arm)
            await page.mouse.move(820, 430)
            await page.evaluate(r => window.__probe.look({ position: [0, 0, r], target: [0, 0, 0] }), radius)
            await page.waitForFunction(() => {
                const s = window.__probe?.profileState()
                return s && s.idle && !s.hatching && !s.recording
            })
            if (mouseOrbit) {
                const hits = await page.evaluate(() => [document.elementFromPoint(820, 430)?.id, document.elementFromPoint(964, 477)?.id])
                assert.deepEqual(hits, ['core-canvas', 'core-canvas'], 'gesture must stay on the canvas')
            }
        }

        const arms = [{ arm: 'quiet', lamp: false }, { arm: 'lamp', lamp: true }]
        if (has('control')) arms.push({ arm: 'lamp-control', lamp: true })
        if (has('ablate-clear-only')) arms.push({ arm: 'clear-only', lamp: false, clearOnly: true })
        if (has('ablate-turn-gpu')) arms.push({ arm: 'turn-2d', lamp: true, forceTurn2d: true })
        if (has('ablate-overlay')) arms.push({ arm: 'hidden', lamp: true, hidden: true })
        if (has('ablate-paint')) arms.push(
            { arm: 'no-fill', lamp: true, skip: ['fill'] },
            { arm: 'no-paint', lamp: true, skip: ['fill', 'stroke'] },
        )
        if (has('ablate-stroke')) arms.push({ arm: 'no-stroke', lamp: true, skip: ['stroke'] })
        if (has('ablate-gradient')) arms.push({ arm: 'solid-stroke', lamp: true, solidStroke: true })
        if (has('ablate-caps')) arms.push({ arm: 'butt-miter', lamp: true, buttMiter: true })
        if (has('ablate-half-width')) arms.push({ arm: 'half-width', lamp: true, halfWidth: true })

        for (const arm of arms) { await prepare(arm); await orbit(false, arm) }
        for (let i = 0; i < rounds; i++) {
            const order = i % 2 ? arms.toReversed() : arms
            for (const arm of order) {
                await prepare(arm)
                results.push({ ...arm, traced: false, ...await orbit(false, arm) })
                await prepare(arm)
                const file = `orbit-${arm.arm}-${i + 1}.${format === 'json' ? 'trace.json' : 'pftrace'}.gz`
                const capture = await saveTimeline(host, join(out, file), CATEGORIES, async () => {
                    await page.evaluate(() => window.__probe.trace(true))
                    try { return await orbit(true, arm) } finally { await page.evaluate(() => window.__probe.trace(false)) }
                }, { format })
                results.push({ ...arm, traced: true, file, peakBufferUse: capture.peakBufferUse, ...capture.result })
            }
        }

        let interleavedSummary = null
        if (interleaved) {
            const lampArms = arms.filter(a => a.lamp)
            if (lampArms.length >= 2) {
                await prepare(lampArms[0])
                const file = `orbit-interleaved.${format === 'json' ? 'trace.json' : 'pftrace'}.gz`
                const clockSampler = startClockSampler(200)
                let clocks
                let capture
                try {
                    capture = await saveTimeline(host, join(out, file), CATEGORIES, async () => {
                        await page.evaluate(() => window.__probe.trace(true))
                        try {
                            return await page.evaluate(async ({ poses, lampArms, stepIntervalMs }) => {
                                const byArm = Object.fromEntries(lampArms.map(a => [a.arm, []]))
                                const startMs = performance.now()
                                performance.mark('dojo.orbit.start')
                                for (let p = 0; p < poses.length; p++) {
                                    const order = p % 2 ? lampArms.toReversed() : lampArms
                                    for (const arm of order) {
                                        window.__applyOrbitPaint(arm)
                                        const prevFrame = window.__probe.profileState().frame
                                        const stepStart = performance.now()
                                        window.__probe.look(poses[p])
                                        await new Promise(resolve => {
                                            const onRaf = () => {
                                                if (window.__probe.profileState().frame <= prevFrame) {
                                                    requestAnimationFrame(onRaf)
                                                    return
                                                }
                                                resolve()
                                            }
                                            requestAnimationFrame(onRaf)
                                        })
                                        const elapsed = performance.now() - stepStart
                                        byArm[arm.arm].push(+elapsed.toFixed(3))
                                        if (stepIntervalMs > 0) {
                                            const wait = stepIntervalMs - elapsed
                                            if (wait > 1) await new Promise(resolve => setTimeout(resolve, wait))
                                        }
                                    }
                                }
                                const windowMs = +(performance.now() - startMs).toFixed(2)
                                performance.mark('dojo.orbit.end')
                                performance.clearMarks('dojo.orbit.start')
                                performance.clearMarks('dojo.orbit.end')
                                window.__restoreOrbitPaint?.()
                                return { byArm, windowMs }
                            }, { poses: ORBIT_POSES, lampArms, stepIntervalMs: interleavedIntervalMs })
                        } finally {
                            await page.evaluate(() => window.__probe.trace(false))
                        }
                    }, { format })
                } finally {
                    clocks = clockSampler.stop()
                }
                const perArm = Object.entries(capture.result.byArm).map(([arm, latencies]) => ({
                    arm,
                    frames: latencies.length,
                    stepP50Ms: +percentile(latencies, 0.5).toFixed(3),
                    stepP95Ms: +percentile(latencies, 0.95).toFixed(3),
                }))
                interleavedSummary = {
                    file,
                    pinned: interleavedIntervalMs > 0,
                    intervalMs: interleavedIntervalMs,
                    windowMs: capture.result.windowMs,
                    peakBufferUse: capture.peakBufferUse,
                    clocks,
                    perArm,
                }
            }
        }

        const allClockSamples = results.flatMap(r => r.clocks?.samples ?? [r.clocks?.start, r.clocks?.end]).filter(Boolean)
        if (interleavedSummary?.clocks) {
            allClockSamples.push(...(interleavedSummary.clocks.samples ?? [interleavedSummary.clocks.start, interleavedSummary.clocks.end]).filter(Boolean))
        }
        const clockBand = summarizeClockBand(allClockSamples, { maxDriftPct: maxClockDriftPct })
        for (const r of results) {
            Object.assign(r, isWindowBandStable(r.clocks, clockBand, maxClockDriftPct))
        }
        if (interleavedSummary) {
            Object.assign(interleavedSummary, isWindowBandStable(interleavedSummary.clocks, clockBand, maxClockDriftPct))
        }

        const quietUntraced = median(results.filter(r => r.arm === 'quiet' && !r.traced).map(r => r.rafP50Ms))
        const quietAnchor = {
            pinned: intervalMs > 0,
            untracedRafP50Ms: quietUntraced,
            healthy: intervalMs > 0 ? true : (quietUntraced != null && quietUntraced <= 22),
        }

        let clearOnlyDelta = null
        if (has('ablate-clear-only')) {
            const qU = median(results.filter(r => r.arm === 'quiet' && !r.traced).map(r => r.msPerDrawnFrame))
            const cU = median(results.filter(r => r.arm === 'clear-only' && !r.traced).map(r => r.msPerDrawnFrame))
            const qT = median(results.filter(r => r.arm === 'quiet' && r.traced).map(r => r.msPerDrawnFrame))
            const cT = median(results.filter(r => r.arm === 'clear-only' && r.traced).map(r => r.msPerDrawnFrame))
            clearOnlyDelta = {
                note: 'clear-only minus quiet (post-frame 2D clear + upload estimate)',
                untracedDeltaMs: (qU != null && cU != null) ? +(cU - qU).toFixed(3) : null,
                tracedDeltaMs: (qT != null && cT != null) ? +(cT - qT).toFixed(3) : null,
            }
        }

        let controlNoise = null
        if (has('control')) {
            const a = median(results.filter(r => r.arm === 'lamp' && !r.traced).map(r => r.rafP50Ms))
            const b = median(results.filter(r => r.arm === 'lamp-control' && !r.traced).map(r => r.rafP50Ms))
            const ta = median(results.filter(r => r.arm === 'lamp' && r.traced).map(r => r.rafP50Ms))
            const tb = median(results.filter(r => r.arm === 'lamp-control' && r.traced).map(r => r.rafP50Ms))
            const pct = (x, y) => (x != null && y != null) ? +((Math.abs(x - y) / Math.max(x, y, 1e-6)) * 100).toFixed(2) : null
            controlNoise = {
                untraced: { lamp: a, control: b, spreadPct: pct(a, b) },
                traced: { lamp: ta, control: tb, spreadPct: pct(ta, tb) },
                noiseFloorPct: Math.max(pct(a, b) ?? 0, pct(ta, tb) ?? 0),
            }
        }

        let comparison = null
        if (comparePath) {
            const prior = JSON.parse(readFileSync(comparePath, 'utf8'))
            const noiseFloorPct = Math.max(controlNoise?.noiseFloorPct ?? 0, prior.controlNoise?.noiseFloorPct ?? 0)
            comparison = []
            for (const traced of [false, true]) {
                for (const { arm } of arms) {
                    const prev = median((prior.results ?? []).filter(r => r.arm === arm && r.traced === traced).map(r => r.rafP50Ms))
                    const curr = median(results.filter(r => r.arm === arm && r.traced === traced).map(r => r.rafP50Ms))
                    if (prev == null || curr == null) continue
                    comparison.push({
                        arm,
                        traced,
                        ...compareMetricRuns({ baseline: prev, current: curr, noiseFloorPct }),
                    })
                }
            }
        }

        write('report.json', { meta, clockBand, quietAnchor, clearOnlyDelta, controlNoise, comparison, interleaved: interleavedSummary, results, errors })
        if (!software) {
            console.table(results.map(({ arm, traced, poses, drawn, msPerDrawnFrame, rafP50Ms, stepP50Ms, drawCalls, guideInstances, clocks, bandStable, pinned }) => ({
                arm,
                traced,
                poses,
                drawn,
                msPerDrawnFrame,
                ...(pinned ? { stepP50Ms, pinned } : { rafP50Ms }),
                drawCalls,
                guideInstances,
                cpuMhz: clocks?.end?.cpuMhz ?? null,
                gpuMhz: clocks?.end?.gpuMhz ?? null,
                samples: clocks?.samples?.length ?? 0,
                bandStable,
            })))
            console.log('clockBand:', JSON.stringify(clockBand))
            console.log('quietAnchor:', JSON.stringify(quietAnchor))
            if (clearOnlyDelta) console.log('clearOnlyDelta:', JSON.stringify(clearOnlyDelta))
            if (controlNoise) console.log('controlNoise:', JSON.stringify(controlNoise))
            if (interleavedSummary) console.table(interleavedSummary.perArm)
            if (comparison?.length) console.table(comparison)
        } else {
            console.log(`software trace saved to ${out} (raster timings suppressed on stdout; inspect report.json)`)
        }
    } else {
        await cdp.send('HeapProfiler.enable')
        const memoryTrace = has('native-memory') ? 'replay-memory.pftrace.gz' : null
        const heap = async () => {
            const { usedSize, totalSize, backingStorageSize, embedderHeapUsedSize } = await cdp.send('Runtime.getHeapUsage')
            return { usedSize, totalSize, backingStorageSize, embedderHeapUsedSize }
        }
        const checkpoint = async cycles => {
            await page.waitForFunction(() => window.__probe.profileState().idle)
            await cdp.send('HeapProfiler.collectGarbage')
            const row = { cycles, heap: await heap(), dom: await cdp.send('Memory.getDOMCounters'), world: await state() }
            if (memoryTrace) {
                const dump = await host.send('Tracing.requestMemoryDump', { deterministic: true, levelOfDetail: 'detailed' })
                assert.ok(dump.success, `MemoryInfra dump failed at cycle ${cycles}`)
                row.dumpGuid = dump.dumpGuid
            }
            return row
        }
        const cycle = async () => {
            if (meta.paced) {
                await edit(PACED_SPIRAL, { waitDone: false })
                await page.waitForTimeout(350)
                await page.waitForFunction(() => window.__probe.profileState().done, { timeout: 15_000 })
                await edit(ERASE)
                await select(false, 2)
                return
            }
            await edit(SPIRAL)
            await select(true)
            await edit(ERASE)
            await select(false, 2)
        }
        const snapshot = async name => {
            if (!has('snapshots')) return
            const fd = openSync(join(out, `${name}.heapsnapshot`), 'w', 0o600)
            const chunk = ({ chunk }) => writeSync(fd, chunk)
            cdp.on('HeapProfiler.addHeapSnapshotChunk', chunk)
            try { await cdp.send('HeapProfiler.takeHeapSnapshot', { exposeInternals: true }) } finally {
                cdp.off('HeapProfiler.addHeapSnapshotChunk', chunk)
                closeSync(fd)
            }
        }
        await edit(ERASE)
        for (let i = 0; i < 3; i++) await cycle()
        async function checkpointsOfReplay() {
            const rows = [await checkpoint(0)]
            await snapshot('before')
            for (let batch = 1; batch <= 4; batch++) {
                for (let i = 0; i < 6; i++) await cycle()
                rows.push(await checkpoint(batch * 6))
            }
            await snapshot('after')
            return rows
        }
        const checkpoints = memoryTrace
            ? (await saveTimeline(host, join(out, memoryTrace), ['disabled-by-default-memory-infra'], checkpointsOfReplay)).result
            : await checkpointsOfReplay()
        const allocationScope = await startAllocationSampling(cdp)
        let allocation
        try { for (let i = 0; i < 4; i++) await cycle() } finally {
            allocation = (await cdp.send('HeapProfiler.stopSampling')).profile
            write('replay.heapprofile', allocation)
        }
        write('report.json', { meta, memoryTrace, checkpoints, allocationScope, allocationSamples: allocation.samples?.length, errors })
        console.table(checkpoints.map(({ cycles, heap, world, dom }) => ({
            cycles, jsBytes: heap.usedSize, backingBytes: heap.backingStorageSize,
            nodes: dom.nodes, listeners: dom.jsEventListeners, frames: world.frames,
            geometries: world.renderer?.geometries, textures: world.renderer?.textures,
        })))
    }
    assert.deepEqual(errors, [])
    console.log(out)
} finally {
    await browser.close()
}
