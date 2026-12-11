import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from '../../../vendor/node_modules/@playwright/test/index.mjs'
import {
    launchProfileBrowser,
    pasteEditor,
    verifyHardwareBackend,
} from './cdp_profiles.mjs'

const args = process.argv.slice(2)
const base = args.find(a => !a.startsWith('--')) ?? 'http://localhost:4000'
const msArg = args.find(a => a.startsWith('--ms='))
const MS = Number(msArg?.split('=')[1] ?? 2000)
const software = args.includes('--software')
const nativeEdit = args.includes('--native-edit')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = new URL(`../../../probe/hotpaths/${stamp}/`, import.meta.url)
mkdirSync(outDir, { recursive: true })

const META = new Set(['(program)', '(idle)', '(garbage collector)', '(root)'])
const keyOf = (f) => `${f.functionName || '(anon)'} ${String(f.url ?? '').split('/').pop()}:${(f.lineNumber ?? -1) + 1}`

const browser = await launchProfileBrowser(chromium, {
    software,
    extraArgs: ['--no-sandbox'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
const cdp = await page.context().newCDPSession(page)
const host = await browser.newBrowserCDPSession()
const envInfo = await verifyHardwareBackend(host, { software })
await cdp.send('Performance.enable')
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 200 })

const profileSelf = async (run) => {
    await cdp.send('Profiler.start')
    await run()
    const { profile } = await cdp.send('Profiler.stop')
    const byId = new Map(profile.nodes.map(n => [n.id, n]))
    const self = new Map()
    const samples = profile.samples ?? []
    const deltas = profile.timeDeltas ?? []
    for (let i = 0; i < samples.length; i++) {
        const n = byId.get(samples[i])
        if (!n) continue
        const k = keyOf(n.callFrame)
        self.set(k, (self.get(k) ?? 0) + Math.max(0, deltas[i] ?? 0))
    }
    return { self, profile }
}

const editor = page.locator('#runenv .cm-content')
const text = (t) => pasteEditor(editor, t, { native: nativeEdit })
const wait = (ms) => page.waitForTimeout(ms)
const keystroke = async (s) => {
    await editor.evaluate(el => el.focus())
    await page.keyboard.type(s, { delay: 12 })
}
const openOuter = (addr) => page.evaluate(({ addr }) => window.dispatchEvent(
    new CustomEvent('phx:seeOuterShell', { detail: {
        addr, origin_name: addr, source: 'fw 3\nwait 30\nfw 9', view: 'watch', draft_live: false, state: 'ok',
    } })), { addr })
const seat = (slot, code, name) => page.evaluate(({ slot, code, name }) =>
    window.__probe.paint({ runs: [{ slot, name, code }] }), { slot, code, name })

const SCENARIOS = {
    settle: async () => { await wait(MS) },
    idle: async () => { await wait(MS) },
    type: async () => { await keystroke('fw 5\nrt 90\n'.repeat(4)); await wait(MS) },
    typeLamp: async () => {
        await text('def name len do\n  fw len\n  rt 90\n  name len+10\nend\nname\n')
        await editor.locator('.cm-line').nth(2).click()
        await keystroke(' ')
        await wait(MS)
    },
    run: async () => {
        await text('fw 55\nwait 60\nrt 90\nfw 70')
        await page.locator('#core-sill').getByRole('button', { name: 'Pause', exact: true }).waitFor()
        await wait(MS)
    },
    camera: async () => {
        await page.mouse.move(640, 450)
        await page.mouse.down()
        for (let i = 0; i < 24; i++) { await page.mouse.move(640 + i * 6, 450 + i * 2) }
        await page.mouse.up()
        await page.mouse.wheel(0, -240)
        await page.mouse.wheel(0, 240)
        await wait(MS)
    },
    outer: async () => {
        await openOuter('hot-outer')
        await page.waitForFunction(() => document.getElementById('outerenv')?.dataset?.outerSelection === 'ready')
        await seat('outershell:hot-outer', 'fw 5\nwait 60\nfw 7', 'friend')
        await page.waitForFunction(() => !document.querySelector('#outer-sill')?.hidden)
        await wait(MS)
    },
}

const results = {}
try {
    await page.goto(new URL('/shell?perf=trace', base).href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForFunction(() => window.__probe && document.querySelector('#core-sill .sill-dial'))
    await page.waitForFunction(() => window.__probe.read().done)

    for (const [, run] of Object.entries(SCENARIOS)) {
        try { await run() } catch { }
        await text('fw 1')
        await wait(150)
    }

    for (const [name, run] of Object.entries(SCENARIOS)) {
        const before = await page.evaluate(() => window.__probe.read().simMs)
        const { self, profile } = await profileSelf(run)
        const after = await page.evaluate(() => window.__probe.read().simMs)
        writeFileSync(new URL(`cpu-${name}.cpuprofile`, outDir), JSON.stringify(profile))
        results[name] = {
            windowMs: MS,
            simAdvanced: Math.round(after - before),
            totalUs: [...self.values()].reduce((a, b) => a + b, 0),
            top: [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
            all: Object.fromEntries(self),
        }
        await text('fw 1')
        await wait(150)
    }

    const agg = new Map()
    for (const [name, r] of Object.entries(results)) {
        for (const [k, us] of Object.entries(r.all)) {
            if (META.has(k.split(' ')[0])) continue
            if (!agg.has(k)) agg.set(k, { us: 0, by: {} })
            const rec = agg.get(k)
            rec.us += us
            rec.by[name] = (rec.by[name] ?? 0) + us
        }
    }
    const ranked = [...agg.entries()].sort((a, b) => b[1].us - a[1].us)
    const attributed = ranked.reduce((a, [, r]) => a + r.us, 0)
    const dom = (by) => Object.entries(by).sort((a, b) => b[1] - a[1])[0]

    writeFileSync(new URL('report.json', outDir), JSON.stringify({
        stamp,
        meta: { ...envInfo, nativeEdit, ms: MS },
        errors,
        scenarios: Object.fromEntries(Object.entries(results).map(([n, r]) => [n, { windowMs: r.windowMs, totalUs: r.totalUs, simAdvanced: r.simAdvanced, top: r.top }])),
        ranking: ranked.slice(0, 40).map(([k, r]) => ({ frame: k, selfMs: Math.round(r.us / 100) / 10, share: Math.round((r.us / attributed) * 1000) / 10, dominant: dom(r.by) })),
    }, null, 2))

    console.log(`renderer: ${envInfo.backend.renderer}${software ? ' (software — do not interpret raster timing as hardware)' : ''}`)
    for (const [name, r] of Object.entries(results)) {
        const meta = Object.entries(r.all).filter(([k]) => META.has(k.split(' ')[0])).reduce((a, [, v]) => a + v, 0)
        console.log(`\n== ${name} (${r.windowMs}ms) == attributed ${(Math.round((r.totalUs - meta) / 100) / 10)}ms`)
        for (const [k, us] of r.top.filter(([k]) => !META.has(k.split(' ')[0])).slice(0, 4)) {
            console.log(`   ${(Math.round(us / 100) / 10).toString().padStart(7)}ms  ${k}`)
        }
    }
    console.log('\n== APP-WIDE (self time summed across scenarios, meta excluded) ==')
    for (const [k, r] of ranked.slice(0, 14)) {
        const [n, us] = dom(r.by)
        console.log(`  ${(Math.round(r.us / 100) / 10).toString().padStart(7)}ms  ${(Math.round((r.us / attributed) * 1000) / 10).toString().padStart(5)}%  ${k}   ← ${n}`)
    }
    console.log(`\nartifacts: probe/hotpaths/${stamp}/`)
    if (errors.length) console.log('page errors:', errors.slice(0, 3))
} finally {
    await browser.close()
}
