// probe-status: composted
// probe-composted: readings kept in test/js/profile/turn_hotpaths.org
//
// Spent: it instrumented prod source by regex-replacing it in flight and asserting
// the shape it found (assert.match on pointProjector, solveTurnGuides, querySubtreeCues).
// Both optimizations it measured have landed, so the asserts now fail by construction.
// The reusable part — a browser session against a real editor — lives on in
// test/js/profile/cdp_profiles.mjs; the ledger-side A/B is re-derived by
// test/js/profile/cue_op_plan.mjs.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { chromium } from '../../../vendor/node_modules/@playwright/test/index.mjs'
import {
    launchProfileBrowser,
    pasteEditor,
    verifyHardwareBackend,
} from '../../../test/js/profile/cdp_profiles.mjs'

const rawArgs = process.argv.slice(2)
const posArgs = rawArgs.filter(arg => !arg.startsWith('--'))
const base = posArgs[0] ?? 'http://localhost:4000'
const output = posArgs[1] ?? '/tmp/dojo-turn-hotpaths.json'
const caseFilter = posArgs[2]
const software = rawArgs.includes('--software')
const dpr = Number(rawArgs.find(arg => arg.startsWith('--dpr='))?.slice(6) ?? 1)
assert.ok(Number.isFinite(dpr) && dpr > 0, '--dpr must be a positive number')
const frameCount = 24
const browser = await launchProfileBrowser(chromium, { software, extraArgs: ['--no-sandbox'] })

function instrument(source) {
    function swap(pattern, replacement) {
        assert.match(source, pattern)
        source = source.replace(pattern, replacement)
    }
    swap(/window\.__probe = \{/, 'window.__turnTurtle = turtle; window.__probe = {')
    const finitePoint = source.match(/return \(\w+\) => (\w+)\(\w+\) \? pointInView\(matrix, width, height, \w+\) : null;/)?.[1]
    assert.ok(finitePoint, 'pointProjector must expose the shared clipping path')
    swap(/function combined\(([^)]*)\) \{/, '$&\n        if (window.__turnSample) window.__turnSample.matrixBuilds++;')
    swap(/function pointInView\(([^)]*)\) \{/, (_, args) => `
        function unpreparedTurnPoint(view, world) {
            if (!${finitePoint}(world) || !(view?.width > 0) || !(view?.height > 0)) return null;
            const matrix = combined(view);
            return matrix ? pointInView(matrix, view.width, view.height, world) : null;
        }
        function pointInView(${args}) {
            if (window.__turnSample) window.__turnSample.projections++;`)
    swap(/\(pointProj \?\?= pointProjector\((\w+)\)\)\((\w+)\)/,
        "window.__turnSample?.mode === 'unprepared' ? unpreparedTurnPoint($1, $2) : $&")
    swap(/function solveTurnGuides\(([^)]*)\) \{/, (_, args) => `
        function solveTurnGuides(${args}) {
            const sample = window.__turnSample;
            if (!sample) return rawSolveTurnGuides(${args});
            const start = performance.now();
            const guides = rawSolveTurnGuides(${args});
            sample.layoutMs += performance.now() - start;
            sample.packed = guides.length;
            return guides;
        }
        function rawSolveTurnGuides(${args}) {`)
    swap(/function querySubtreeCues\(([^)]*)\) \{/, (_, args) => `
        function querySubtreeCues(${args}) {
            const start = performance.now();
            const result = rawQuerySubtreeCues(...arguments);
            window.__turnQueries.push({ ms: performance.now() - start, turns: result.turns.length });
            return result;
        }
        function rawQuerySubtreeCues(${args}) {`)
    return source
}

const pick = (values, p) => {
    const sorted = values.toSorted((a, b) => a - b)
    return +sorted[Math.floor((sorted.length - 1) * p)].toFixed(3)
}
const summarize = rows => Object.fromEntries(['frameMs', 'intervalMs', 'cueMs', 'layoutMs', 'cueRestMs', 'projections', 'matrixBuilds', 'packed'].map(key => {
    const values = rows.flatMap(r => r[key] == null ? [] : [r[key]])
    return [key, values.length ? [pick(values, 0.5), pick(values, 0.95)] : null]
}))

const SCENES = {
    spiral: { code: 'def name len do\n  fw len\n  rt 90\n  name len+10\nend\nname', line: 3 },
    pile: { code: 'loop 5200 do\n  rt 90\nend\n', line: 2 },
}

try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', item => { if (item.type() === 'error' && item.text().includes('cue draw error')) errors.push(item.text()) })
    const host = await browser.newBrowserCDPSession()
    const envInfo = await verifyHardwareBackend(host, { software })
    await page.addInitScript(() => { window.__turnQueries = [] })
    await page.route('**/assets/js/app.js*', async route => {
        const response = await route.fetch()
        await route.fulfill({ response, body: instrument(await response.text()) })
    })
    await page.goto(`${base}/shell?perf=trace`)
    await page.waitForFunction(() => window.__turnTurtle && window.__probe.read().done)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await page.evaluate(() => {
        const turtle = window.__turnTurtle
        const draw = turtle._drawCues.bind(turtle), frame = turtle.onFrame.bind(turtle)
        let job = null, previousView = null
        const same = (a, b) => a && b && a.width === b.width && a.height === b.height && a.dpr === b.dpr
            && a.worldToView?.every((x, i) => x === b.worldToView?.[i])
            && a.projection?.every((x, i) => x === b.projection?.[i])
        turtle._drawCues = (...args) => {
            const sample = window.__turnSample
            if (!sample) return draw(...args)
            if (sample.mode === 'quiet') return
            const view = turtle._lastView, start = performance.now()
            if (sample.mode === 'stable') {
                if (!same(view, previousView)) previousView = view
                turtle._lastView = previousView
            }
            try { draw(...args) } finally {
                turtle._lastView = view
                sample.cueMs += performance.now() - start
            }
        }
        turtle.onFrame = t => {
            if (!job) return frame(t)
            const i = job.rows.length, x = job.moving ? 150 * Math.sin(i / 8) : 0
            const cam = turtle.stage.camera
            cam.position.set(x, 0, job.z)
            turtle.stage.controls.target.set(0, 0, 0)
            turtle.stage.controls.update()
            const sample = { mode: job.mode, cueMs: 0, layoutMs: 0, packed: null, projections: 0, matrixBuilds: 0 }
            window.__turnSample = sample
            const start = performance.now()
            try { frame(t) } finally { window.__turnSample = null }
            sample.frameMs = performance.now() - start
            sample.intervalMs = t - (job.last ?? t)
            sample.cueRestMs = sample.cueMs - sample.layoutMs
            job.last = t
            job.rows.push(sample)
            if (job.rows.length < job.n) return turtle.requestRender()
            const finished = job
            job = null
            finished.resolve(finished.rows.slice(4))
        }
        window.__runTurns = (mode, z, moving, n) => new Promise(resolve => {
            previousView = null
            job = { mode, z, moving, n, rows: [], resolve }
            turtle.requestRender()
        })
        window.__hashTurnOverlay = () => {
            const { canvas, ctx } = turtle._overlay
            const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data
            let hash = 2166136261, pixels = 0
            for (let i = 0; i < bytes.length; i += 4) {
                if (!bytes[i + 3]) continue
                hash = Math.imul(hash ^ i, 16777619)
                hash = Math.imul(hash ^ ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]), 16777619)
                pixels++
            }
            return { hash, pixels }
        }
    })
    const editor = page.locator('#runenv .cm-content')
    const run = (mode, z, moving, n = frameCount) => page.evaluate(args => window.__runTurns(...args), [mode, z, moving, n])
    const results = {}
    const profiles = {}
    for (const [scene, { code, line }] of Object.entries(SCENES)) {
        if (caseFilter && !caseFilter.startsWith(`${scene}/`)) continue
        await pasteEditor(editor, code)
        await page.waitForFunction(() => window.__probe.read().done)
        await editor.locator('.cm-line').nth(line - 1).click()
        await page.waitForFunction(min => window.__probe.read().done &&
            window.__turnTurtle._cues.get('core-walk-lamp')?.turns.length >= min, scene === 'spiral' ? 360 : 1024)
        const candidates = await page.evaluate(() => window.__turnTurtle._cues.get('core-walk-lamp').turns.length)
        assert.ok(scene === 'spiral' ? candidates === 360 : candidates >= 1024, `${scene}: ${candidates}`)
        const cases = scene === 'spiral'
            ? [['wide', 9000, false], ['near', 3000, false], ['orbit', 3000, true]]
            : [['still', 3000, false]]
        for (const [name, z, moving] of cases) {
            const key = `${scene}/${name}`
            if (caseFilter && key !== caseFilter) continue
            console.error(`${key}: ${candidates} candidates`)
            results[key] = { candidates, current: [], unprepared: [], ...(moving ? {} : { stable: [] }), quiet: [] }
            for (const mode of Object.keys(results[key]).slice(1)) await run(mode, z, moving, 14)
            for (const order of [['current', 'unprepared'], ['unprepared', 'current']]) {
                for (const mode of order) results[key][mode].push(...await run(mode, z, moving))
            }
            const { current, unprepared } = results[key]
            assert.deepEqual(current.map(r => [r.packed, r.projections]), unprepared.map(r => [r.packed, r.projections]), `${key}/placement`)
            assert.ok(current.every(r => r.matrixBuilds === 1), `${key}/one matrix per redraw`)
            for (const mode of moving ? ['quiet'] : ['stable', 'quiet']) results[key][mode].push(...await run(mode, z, moving))
            if (!moving) {
                await run('current', z, moving, 10)
                const reference = await page.evaluate(() => window.__hashTurnOverlay())
                assert.ok(reference.pixels > 0)
                for (const mode of ['unprepared', 'stable']) {
                    await run(mode, z, moving, 10)
                    assert.deepEqual(await page.evaluate(() => window.__hashTurnOverlay()), reference, `${key}/${mode} pixels`)
                }
            } else {
                for (const mode of ['current', 'unprepared']) {
                    await cdp.send('Profiler.start')
                    await run(mode, z, moving, 48)
                    profiles[mode] = (await cdp.send('Profiler.stop')).profile
                }
            }
        }
    }
    assert.deepEqual(errors, [])
    const meta = { ...envInfo, ...await page.evaluate(() => ({ ua: navigator.userAgent, dpr: devicePixelRatio, queries: window.__turnQueries })) }
    const summaries = Object.fromEntries(Object.entries(results).map(([name, { candidates, ...variants }]) => [name, {
        candidates, modes: Object.fromEntries(Object.entries(variants).map(([mode, rows]) => [mode, summarize(rows)])),
    }]))
    writeFileSync(output, JSON.stringify({ meta, summaries, samples: results, profiles }))
    console.log(JSON.stringify({ summaries, queries: meta.queries }, null, 2))
    console.log(output)
} finally {
    await browser.close()
}
