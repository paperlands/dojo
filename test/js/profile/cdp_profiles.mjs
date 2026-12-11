import assert from 'node:assert/strict'
import { createWriteStream, readdirSync, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { gunzipSync } from 'node:zlib'

const TOP_GC_EVENTS = new Set(['Scavenge', 'MinorGC', 'Mark-Compact', 'MajorGC', 'IncrementalMark-Compact'])

function medianOf(values) {
    if (!values.length) return null
    const sorted = values.toSorted((a, b) => a - b)
    return sorted[Math.floor((sorted.length - 1) * 0.5)]
}

function readNum(path, read = readFileSync) {
    try {
        const value = Number(String(read(path, 'utf8')).trim())
        return Number.isFinite(value) ? value : null
    } catch {
        return null
    }
}

export function readClockSample({ read = readFileSync, readdir = readdirSync } = {}) {
    let cpuMhz = null
    let cpuMaxMhz = null
    try {
        const cpus = readdir('/sys/devices/system/cpu').filter(name => /^cpu\d+$/.test(name))
        const freqs = []
        for (const cpu of cpus) {
            const khz = readNum(`/sys/devices/system/cpu/${cpu}/cpufreq/scaling_cur_freq`, read)
            if (khz != null && khz > 0) freqs.push(khz / 1000)
        }
        if (freqs.length) {
            cpuMhz = +medianOf(freqs).toFixed(1)
            cpuMaxMhz = +Math.max(...freqs).toFixed(1)
        }
    } catch {
        const khz = readNum('/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq', read)
        if (khz != null && khz > 0) {
            cpuMhz = +(khz / 1000).toFixed(1)
            cpuMaxMhz = cpuMhz
        }
    }

    let gpuMhz = null
    try {
        const cards = readdir('/sys/class/drm').filter(name => /^card\d+$/.test(name)).toSorted()
        for (const card of cards) {
            const mhz = readNum(`/sys/class/drm/${card}/gt_cur_freq_mhz`, read)
            if (mhz != null && mhz > 0) {
                gpuMhz = +mhz.toFixed(1)
                break
            }
        }
    } catch {}

    let pkgTempC = null
    try {
        const zones = readdir('/sys/class/thermal').filter(name => /^thermal_zone\d+$/.test(name))
        for (const zone of zones) {
            try {
                const type = String(read(`/sys/class/thermal/${zone}/type`, 'utf8')).trim()
                if (type !== 'x86_pkg_temp') continue
                const milli = readNum(`/sys/class/thermal/${zone}/temp`, read)
                if (milli != null) {
                    pkgTempC = +(milli / 1000).toFixed(1)
                    break
                }
            } catch {}
        }
    } catch {}

    return { cpuMhz, cpuMaxMhz, gpuMhz, pkgTempC, ts: Date.now() }
}

export function summarizeClockBand(samples, { maxDriftPct = 10 } = {}) {
    const list = (samples ?? []).filter(Boolean)
    const cpus = list.map(s => s.cpuMhz).filter(Number.isFinite)
    const gpus = list.map(s => s.gpuMhz).filter(Number.isFinite)
    const temps = list.map(s => s.pkgTempC).filter(Number.isFinite)
    const cpuMedianMhz = cpus.length ? +medianOf(cpus).toFixed(1) : null
    const gpuMedianMhz = gpus.length ? +medianOf(gpus).toFixed(1) : null
    const driftOf = (vals, med) => (vals.length && med > 0)
        ? +Math.max(...vals.map(v => (Math.abs(v - med) / med) * 100)).toFixed(2)
        : null
    const cpuMaxDriftPct = driftOf(cpus, cpuMedianMhz)
    const gpuMaxDriftPct = driftOf(gpus, gpuMedianMhz)
    const maxObservedDriftPct = Math.max(cpuMaxDriftPct ?? 0, gpuMaxDriftPct ?? 0)
    const readable = cpuMedianMhz != null || gpuMedianMhz != null
    const bandStable = readable
        && (cpuMaxDriftPct == null || cpuMaxDriftPct <= maxDriftPct)
        && (gpuMaxDriftPct == null || gpuMaxDriftPct <= maxDriftPct)
    return {
        samples: list.length,
        readable,
        maxDriftPct,
        cpuMedianMhz,
        gpuMedianMhz,
        pkgTempMaxC: temps.length ? +Math.max(...temps).toFixed(1) : null,
        cpuMaxDriftPct,
        gpuMaxDriftPct,
        maxObservedDriftPct: readable ? +maxObservedDriftPct.toFixed(2) : null,
        bandStable,
    }
}

export function startClockSampler(intervalMs = 200, sampleFn = readClockSample) {
    const samples = [sampleFn()]
    const timer = setInterval(() => { samples.push(sampleFn()) }, intervalMs)
    timer.unref?.()
    return {
        stop() {
            clearInterval(timer)
            samples.push(sampleFn())
            return { start: samples[0], end: samples.at(-1), samples }
        },
    }
}

export function isWindowBandStable(windowClocks, runBand, maxDriftPct = runBand?.maxDriftPct ?? 10) {
    const samples = Array.isArray(windowClocks?.samples) && windowClocks.samples.length
        ? windowClocks.samples.filter(Boolean)
        : [windowClocks?.start, windowClocks?.end].filter(Boolean)
    if (!samples.length || !runBand?.readable) {
        return { bandStable: null, cpuDriftPct: null, gpuDriftPct: null }
    }
    const maxRel = (key, med) => {
        if (!Number.isFinite(med) || med <= 0) return null
        const vals = samples.map(s => s[key]).filter(Number.isFinite)
        if (!vals.length) return null
        return +Math.max(...vals.map(v => (Math.abs(v - med) / med) * 100)).toFixed(2)
    }
    const cpuDriftPct = maxRel('cpuMhz', runBand.cpuMedianMhz)
    const gpuDriftPct = maxRel('gpuMhz', runBand.gpuMedianMhz)
    const bandStable = (cpuDriftPct == null || cpuDriftPct <= maxDriftPct)
        && (gpuDriftPct == null || gpuDriftPct <= maxDriftPct)
    return { bandStable, cpuDriftPct, gpuDriftPct }
}

export function buildOrbitPoses({
    count = 36,
    radius = 3000,
    target = [0, 0, 0],
    yawSpan = 0.72,
    pitchSpan = 0.24,
} = {}) {
    assert.ok(Number.isSafeInteger(count) && count > 0, 'pose count must be a positive integer')
    const [tx, ty, tz] = target
    const poses = []
    for (let i = 1; i <= count; i++) {
        const u = i / count
        const yaw = yawSpan * u
        const pitch = pitchSpan * u
        const cosP = Math.cos(pitch)
        const x = +(tx + radius * cosP * Math.sin(yaw)).toFixed(3)
        const y = +(ty + radius * Math.sin(pitch)).toFixed(3)
        const z = +(tz + radius * cosP * Math.cos(yaw)).toFixed(3)
        poses.push({ position: [x, y, z], target: [tx, ty, tz] })
    }
    return poses
}

export function launchProfileBrowser(chromium, {
    software = false,
    extraArgs = [],
    executablePath = process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
} = {}) {
    const baseArgs = software
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
        : ['--enable-gpu', '--use-angle=gl', '--ozone-platform=x11']
    return chromium.launch({
        executablePath,
        args: [...baseArgs, ...extraArgs],
    })
}

export async function verifyHardwareBackend(host, { software = false } = {}) {
    const { gpu } = await host.send('SystemInfo.getInfo')
    const { product, revision } = await host.send('Browser.getVersion')
    const renderer = gpu.auxAttributes?.glRenderer ?? gpu.devices?.[0]?.deviceString ?? 'unknown'
    const featureStatus = gpu.featureStatus ?? {}
    const hardwareVerified = !/swiftshader|llvmpipe|software|unknown/i.test(renderer)
        && ['2d_canvas', 'gpu_compositing', 'webgl'].every(f => /^enabled/.test(featureStatus[f] ?? ''))
    if (!software) {
        assert.doesNotMatch(renderer, /swiftshader|llvmpipe|software|unknown/i, 'No hardware renderer; retry explicitly with --software')
        for (const feature of ['2d_canvas', 'gpu_compositing', 'webgl']) {
            assert.match(featureStatus[feature] ?? '', /^enabled/, `${feature} is not hardware enabled; retry explicitly with --software`)
        }
    }
    return {
        product,
        revision,
        backend: { renderer, featureStatus },
        hardwareVerified,
        softwareRequested: software,
    }
}

export async function pasteEditor(editor, text, { native = false } = {}) {
    if (!native) {
        await editor.evaluate(el => el.focus())
        await editor.page().keyboard.press('Control+a')
    }
    await editor.evaluate((el, { value, useNative }) => {
        if (useNative) {
            el.focus()
            document.execCommand('selectAll')
            if (!document.execCommand('insertText', false, value)) throw Error('editor refused native edit')
            return
        }
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', value)
        const handled = !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
        if (!handled) throw Error('CodeMirror did not handle paste')
    }, { value: text, useNative: native })
}

export async function startAllocationSampling(cdp, samplingInterval = 32768) {
    try {
        await cdp.send('HeapProfiler.startSampling', {
            samplingInterval,
            includeObjectsCollectedByMajorGC: true,
            includeObjectsCollectedByMinorGC: true,
        })
        return { samplingInterval, collectedObjectsRequested: true }
    } catch (error) {
        if (!/invalid parameters|invalid params/i.test(error.message)) throw error
        await cdp.send('HeapProfiler.startSampling', { samplingInterval })
        return { samplingInterval, collectedObjectsRequested: false }
    }
}

export async function saveTimeline(cdp, path, categories, run, { format = 'proto' } = {}) {
    let peakBufferUse = 0
    const readUse = ({ percentFull, value }) => {
        peakBufferUse = Math.max(peakBufferUse, percentFull ?? value ?? 0)
    }
    let complete
    const finished = new Promise(resolve => { complete = resolve })
    cdp.on('Tracing.bufferUsage', readUse)
    cdp.once('Tracing.tracingComplete', complete)
    try {
        await cdp.send('Tracing.start', {
            traceConfig: { includedCategories: categories, excludedCategories: ['*'] },
            transferMode: 'ReturnAsStream',
            streamFormat: format,
            streamCompression: 'gzip',
            bufferUsageReportingInterval: 250,
        })
        let result
        try {
            result = await run()
        } finally {
            await cdp.send('Tracing.end')
            const { stream, dataLossOccurred, traceFormat, streamCompression } = await finished
            if (!stream) throw new Error('Tracing completed without a stream')
            async function* chunks() {
                let eof = false
                while (!eof) {
                    const part = await cdp.send('IO.read', { handle: stream, size: 262144 })
                    eof = part.eof
                    if (part.data) yield Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8')
                }
            }
            try {
                if (traceFormat !== format || streamCompression !== 'gzip') {
                    throw new Error(`Expected ${format}/gzip trace stream; got ${traceFormat}/${streamCompression}`)
                }
                await pipeline(Readable.from(chunks()), createWriteStream(path, { mode: 0o600 }))
            } finally {
                await cdp.send('IO.close', { handle: stream })
            }
            if (dataLossOccurred !== false) throw new Error(`Chrome did not confirm a lossless trace (buffer peak ${peakBufferUse}); retained ${path}`)
        }
        return { result, peakBufferUse }
    } finally {
        cdp.off('Tracing.bufferUsage', readUse)
        cdp.off('Tracing.tracingComplete', complete)
    }
}

export function summarizeV8GcTrace(gzPath) {
    const raw = JSON.parse(gunzipSync(readFileSync(gzPath)).toString('utf8'))
    const events = Array.isArray(raw) ? raw : (raw.traceEvents ?? [])
    const byName = new Map()
    let count = 0
    let pauseUs = 0
    for (const event of events) {
        if (!TOP_GC_EVENTS.has(event.name) || event.ph !== 'X') continue
        count++
        byName.set(event.name, (byName.get(event.name) ?? 0) + 1)
        pauseUs += Math.max(0, event.dur ?? 0)
    }
    return {
        count,
        pauseMs: Math.round(pauseUs / 100) / 10,
        byName: [...byName.entries()],
    }
}

export function compareMetricRuns({ baseline, current, noiseFloorPct = 0, minEffectPct = 1 }) {
    if (!Number.isFinite(baseline) || !Number.isFinite(current)) {
        return { baseline, current, delta: null, deltaPct: null, thresholdPct: null, verdict: 'invalid' }
    }
    const delta = +(current - baseline).toFixed(3)
    const denom = Math.max(Math.abs(baseline), 1e-6)
    const deltaPct = +((delta / denom) * 100).toFixed(2)
    const thresholdPct = +Math.max(Math.abs(noiseFloorPct || 0), minEffectPct).toFixed(2)
    let verdict = 'within-noise'
    if (Math.abs(deltaPct) > thresholdPct) verdict = delta < 0 ? 'faster' : 'slower'
    return { baseline, current, delta, deltaPct, thresholdPct, verdict }
}
