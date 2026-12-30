import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '../../../scripts/vendor/node_modules/@playwright/test/index.mjs'
import {
    launchProfileBrowser,
    pasteEditor,
    saveTimeline,
    startAllocationSampling,
    summarizeV8GcTrace,
    verifyHardwareBackend,
} from './cdp_profiles.mjs'

const args = process.argv.slice(2)
const base = args.find(a => !a.startsWith('--')) ?? 'http://localhost:4000'
const windowArg = args.find(a => a.startsWith('--window='))
const outArg = args.find(a => a.startsWith('--out='))
const WINDOW = Number(windowArg?.split('=')[1] ?? 2500)
const software = args.includes('--software')
const nativeEdit = args.includes('--native-edit')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = outArg
    ? pathToFileURL(`${resolve(outArg.slice(6)).replace(/\/?$/, '/')}`)
    : new URL(`../../../probe/gc/${stamp}/`, import.meta.url)
mkdirSync(outDir, { recursive: true })

const browser = await launchProfileBrowser(chromium, {
    software,
    extraArgs: ['--no-sandbox', '--js-flags=--expose-gc'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
const cdp = await page.context().newCDPSession(page)
const host = await browser.newBrowserCDPSession()
const envInfo = await verifyHardwareBackend(host, { software })
await cdp.send('Performance.enable')
await cdp.send('HeapProfiler.enable')
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 200 })

const metricSnapshot = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return Object.fromEntries(metrics.map(m => [m.name, m.value]))
}
const domCounters = async () => (await cdp.send('Memory.getDOMCounters'))
const forceGC = async () => { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(60) }

const selfTime = (profile) => {
    const byId = new Map(profile.nodes.map(n => [n.id, n]))
    const self = new Map()
    const samples = profile.samples ?? []
    const deltas = profile.timeDeltas ?? []
    for (let i = 0; i < samples.length; i++) {
        const n = byId.get(samples[i])
        if (!n) continue
        const f = n.callFrame
        const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`
        self.set(key, (self.get(key) ?? 0) + Math.max(0, deltas[i] ?? 0))
    }
    return [...self.entries()].sort((a, b) => b[1] - a[1])
}

const allocTotal = (profile) => {
    let total = 0
    const walk = (n) => { total += n.selfSize ?? 0; for (const c of n.children ?? []) walk(c) }
    walk(profile.head)
    return total
}

const allocByFunction = (profile) => {
    const self = new Map()
    const walk = (node) => {
        const f = node.callFrame ?? {}
        const key = `${f.functionName || '(anon)'} ${String(f.url ?? '').split('/').pop()}:${(f.lineNumber ?? -1) + 1}`
        if (node.selfSize) self.set(key, (self.get(key) ?? 0) + node.selfSize)
        for (const c of node.children ?? []) walk(c)
    }
    walk(profile.head)
    return [...self.entries()].sort((a, b) => b[1] - a[1])
}

const editCore = (text) => pasteEditor(page.locator('#runenv .cm-content'), text, { native: nativeEdit })

const openOuter = (addr) => page.evaluate(({ addr }) => window.dispatchEvent(
    new CustomEvent('phx:seeOuterShell', { detail: {
        addr, origin_name: addr, source: 'fw 3\nwait 30\nfw 9', view: 'watch', draft_live: false, state: 'ok',
    } })), { addr })

const seat = (slot, code, name) => page.evaluate(({ slot, code, name }) =>
    window.__probe.paint({ runs: [{ slot, name, code }] }), { slot, code, name })
const unseat = (slots) => page.evaluate(({ slots }) => window.__probe.paint({ gone: slots }), { slots })

const CORE = 'fw 55\nwait 60\nrt 90\nfw 70'
const OUTER_ADDR = 'gc-outer'
const OUTER_SLOT = `outershell:${OUTER_ADDR}`

async function phase(name, setup) {
    await setup()
    await page.waitForTimeout(250)
    await forceGC()
    const before = { metrics: await metricSnapshot(), dom: await domCounters() }

    const gcTracePath = fileURLToPath(new URL(`gc-${name}.trace.json.gz`, outDir))
    const gcCapture = await saveTimeline(host, gcTracePath, ['v8.gc', 'disabled-by-default-v8.gc'], async () => {
        await page.waitForTimeout(WINDOW)
    }, { format: 'json' })
    const gcStats = summarizeV8GcTrace(gcTracePath)
    const afterGcWindow = { metrics: await metricSnapshot(), dom: await domCounters() }
    await forceGC()
    const retained = { metrics: await metricSnapshot(), dom: await domCounters() }

    const allocationScope = await startAllocationSampling(cdp)
    await page.waitForTimeout(WINDOW)
    const { profile: alloc } = await cdp.send('HeapProfiler.stopSampling')

    await cdp.send('Profiler.start')
    await page.waitForTimeout(WINDOW)
    const { profile: cpu } = await cdp.send('Profiler.stop')

    const delta = (a, b, k) => Math.round(((a[k] ?? 0) - (b[k] ?? 0)) * 100) / 100
    const record = {
        phase: name,
        windowMs: WINDOW,
        observerIsolation: 'separate-passes',
        gcTracePeakBuffer: gcCapture.peakBufferUse,
        taskMs: delta(afterGcWindow.metrics, before.metrics, 'TaskDuration') * 1000,
        layoutCount: delta(afterGcWindow.metrics, before.metrics, 'LayoutCount'),
        styleCount: delta(afterGcWindow.metrics, before.metrics, 'RecalcStyleCount'),
        heapBefore: before.metrics.JSHeapUsedSize,
        heapAfter: afterGcWindow.metrics.JSHeapUsedSize,
        heapRetained: retained.metrics.JSHeapUsedSize,
        heapGrowthRetained: Math.round(retained.metrics.JSHeapUsedSize - before.metrics.JSHeapUsedSize),
        nodesRetained: retained.dom.nodes - before.dom.nodes,
        listenersRetained: retained.dom.jsEventListeners - before.dom.jsEventListeners,
        documentsRetained: retained.dom.documents - before.dom.documents,
        gcCount: gcStats.count,
        gcSelfMs: Math.round(((selfTime(cpu).find(([k]) => k.startsWith('(garbage collector)'))?.[1] ?? 0) / 1000) * 10) / 10,
        gcPauseMs: gcStats.pauseMs,
        gcByIdentity: gcStats.byName,
        allocTotalBytes: allocTotal(alloc),
        allocationScope,
        topSelf: selfTime(cpu).slice(0, 12),
        topAlloc: allocByFunction(alloc).slice(0, 12),
    }
    writeFileSync(new URL(`cpu-${name}.cpuprofile`, outDir), JSON.stringify(cpu))
    writeFileSync(new URL(`alloc-${name}.heapprofile`, outDir), JSON.stringify(alloc, null, 2))
    return record
}

const results = []
try {
    await page.goto(new URL('/shell?perf=trace', base).href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForFunction(() => window.__probe && document.querySelector('#core-sill .sill-dial'))
    await page.waitForFunction(() => window.__probe.read().done)
    await editCore(CORE)
    await page.locator('#core-sill').getByRole('button', { name: 'Pause', exact: true }).waitFor()

    await phase('warmup', async () => {})

    results.push(await phase('gated', async () => {}))
    results.push(await phase('depict', async () => {
        await openOuter(OUTER_ADDR)
        await page.waitForFunction(() => document.getElementById('outerenv')?.dataset?.outerSelection === 'ready')
        await seat(OUTER_SLOT, 'fw 5\nwait 60\nfw 7', 'friend')
        await page.waitForFunction(() => !document.querySelector('#outer-sill')?.hidden)
    }))
    results.push(await phase('rest', async () => {
        await unseat([OUTER_SLOT])
        await page.waitForFunction(() => document.querySelector('#outer-sill')?.hidden === true)
    }))

    const report = { stamp, meta: { ...envInfo, nativeEdit, windowMs: WINDOW }, errors, results }
    writeFileSync(new URL('report.json', outDir), JSON.stringify(report, null, 2))
    for (const r of results) {
        console.log(`\n== ${r.phase} (${r.windowMs}ms, ${envInfo.backend.renderer}) ==`)
        console.log(`  task ${r.taskMs.toFixed(1)}ms · layout ${r.layoutCount} · style ${r.styleCount}`)
        console.log(`  heap before ${(r.heapBefore / 1e6).toFixed(2)}MB → after ${(r.heapAfter / 1e6).toFixed(2)}MB · retained ${(r.heapRetained / 1e6).toFixed(2)}MB (Δ ${(r.heapGrowthRetained / 1e3).toFixed(1)}kB)`)
        console.log(`  retained: nodes ${r.nodesRetained} · listeners ${r.listenersRetained} · documents ${r.documentsRetained}`)
        console.log(`  gc: ${r.gcSelfMs}ms self · lossless traced ${r.gcCount} (${r.gcPauseMs}ms) · allocated ${(r.allocTotalBytes / 1024).toFixed(0)}kB`)
        console.log(`  gc names: ${r.gcByIdentity.map(([n, c]) => `${n}×${c}`).join(' ')}`)
        console.log(`  top self: ${r.topSelf.slice(0, 5).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}ms`).join(' | ')}`)
        console.log(`  top alloc: ${r.topAlloc.slice(0, 5).map(([k, v]) => `${k} ${(v / 1e3).toFixed(1)}kB`).join(' | ')}`)
    }
    console.log(`\nartifacts: ${fileURLToPath(outDir)}`)
} finally {
    await browser.close()
}
