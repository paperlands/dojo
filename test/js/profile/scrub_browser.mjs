import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from '../../../scripts/vendor/node_modules/@playwright/test/index.mjs'
import { launchProfileBrowser, pasteEditor, readClockSample, verifyHardwareBackend } from './cdp_profiles.mjs'

const args = process.argv.slice(2)
const software = args.includes('--software')
const turns = Number(args.find(a => a.startsWith('--turns='))?.slice(8) ?? 500)
const delay = Number(args.find(a => a.startsWith('--gap='))?.slice(6) ?? 16)
const count = 36
const source = `fn angle\nloop ${turns} do\n  fw 1\n  rt angle\n  fn angle angle+38\nend`

function distribution(values) {
    const xs = values.filter(Number.isFinite).sort((a, b) => a - b)
    const at = p => xs.length ? +xs[Math.floor(p * xs.length)].toFixed(1) : null
    return { count: xs.length, median: at(.5), p90: at(.9) }
}

function report(events, { start, inputs, rows }) {
    const mark = events.find(e => e.name === 'scrub-start')
    const clock = t => (t - mark.ts) / 1000 + start
    const timeline = events.filter(e => e.pid === mark.pid && e.tid === mark.tid)
    const presents = new Map(timeline.filter(e => e.name === 'AnimationFrame::Presentation').map(e => [e.args.id, clock(e.ts)]))
    const frames = []
    for (const e of timeline.filter(e => e.name === 'AnimationFrame').sort((a, b) => a.ts - b.ts)) {
        if (e.ph === 'b') frames.push({ from: clock(e.ts), presented: presents.get(e.args.id) })
        if (e.ph === 'e' && frames.length) frames.at(-1).to = clock(e.ts)
    }
    const styles = timeline.filter(e => e.name === 'UpdateLayoutTree' && e.dur && clock(e.ts) >= start)
    const work = rows.filter(row => row.kind === 'scrub')
    if (args.includes('--rows')) console.table(work.map(r => ({ ...r, at: Math.round(r.at - start) })))
    const latencies = []
    let sameFrame = 0, singleSlice = 0
    for (const r of work) {
        const event = inputs.findLast(i => i.dispatch <= r.at)
        if (!event || r.submitMs == null) continue
        const at = r.at + r.submitMs
        const frame = frames.find(f => f.from <= at && at <= f.to)
        if (r.slices === 1 && frame) {
            singleSlice++
            if (frame.from <= r.at + r.publishMs) sameFrame++
        }
        if (frame?.presented >= at) latencies.push(frame.presented - event.stamp)
    }
    console.log({ turns, delay, sent: count, delivered: inputs.length, requests: work.length,
        singleSlice, sameFrame,
        styleMs: Math.round(styles.reduce((s, e) => s + e.dur, 0) / 1000),
        maxStyled: Math.max(0, ...styles.map(e => e.args.elementCount ?? 0)),
        discardedMs: Math.round(work.reduce((s, r) => s + (r.outcome === 'cancelled' ? r.computeMs : 0), 0)),
        outcomes: Object.fromEntries(Object.entries(Object.groupBy(work, r => r.outcome)).map(([k, v]) => [k, v.length])),
    })
    console.table({
        eventQueue: distribution(inputs.map(e => e.dispatch - e.stamp)),
        ...Object.fromEntries(['startMs', 'computeMs', 'longestMs', 'publishMs', 'editorMs', 'submitMs'].map(k =>
            [k, distribution(work.filter(r => r.slices).map(r => r[k]))])),
        editorToCue: distribution(work.map(r => r.submitMs - r.editorMs)),
        eventToPresentation: distribution(latencies),
    })
    assert.ok(work.at(-1)?.submitMs != null && work.at(-1).outcome === 'ready')
    assert.ok(latencies.length || software, 'no submitted frame matched Chromium presentation feedback')
}

const browser = await launchProfileBrowser(chromium, { software })
try {
    const { backend } = await verifyHardwareBackend(await browser.newBrowserCDPSession(), { software })
    console.log(backend.renderer)
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const url = new URL('/shell?perf=trace', args.find(a => !a.startsWith('--')) ?? 'http://localhost:4000')
    await page.route('**/*', r => new URL(r.request().url()).origin === url.origin ? r.continue() : r.abort())
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    const editor = page.locator('#lefthird .cm-content:visible')
    await editor.waitFor()
    await page.waitForFunction(() => !!window.__probe)
    await pasteEditor(editor, source, { native: true })
    const { x, y } = await editor.evaluate(async (el, pos) => {
        const vendor = performance.getEntriesByType('resource').find(r => r.name.includes('/vendor/cm6'))
        const { EditorView } = await import(vendor.name)
        const view = EditorView.findFromDOM(el)
        view.dispatch({ selection: { anchor: pos + 2 } })
        await new Promise(r => setTimeout(r, 700))
        const { left, top, bottom } = view.coordsAtPos(pos + 1)
        return { x: left, y: (top + bottom) / 2 }
    }, source.indexOf('+38') + 1)
    const panels = page.locator('#shell-desk :is([data-desk-wake="deck"], [data-desk-wake="strip"])')
    const contrast = () => panels.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).opacity))
    const steady = await contrast()
    assert.deepEqual(steady, ['1', '1'])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 9, y)
    await editor.locator('.cm-witness-lens[data-preview]').waitFor()
    await sleep(700)
    assert.deepEqual(await contrast(), steady)
    const clock = readClockSample()
    const cdp = await page.context().newCDPSession(page)
    const events = []
    cdp.on('Tracing.dataCollected', e => events.push(...e.value))
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,blink.user_timing', transferMode: 'ReportEvents' })
    const read = await page.evaluateHandle(() => {
        const inputs = []
        window.addEventListener('pointermove', e => inputs.push({ stamp: e.timeStamp, dispatch: performance.now() }), true)
        window.__probe.hand(true)
        const start = performance.mark('scrub-start').startTime
        return () => ({ inputs, start, rows: window.__probe.hand(false).rows })
    })
    const moves = []
    const start = performance.now()
    for (let i = 0; i < count; i++) {
        await sleep(Math.max(0, start + i * delay - performance.now()))
        moves.push(cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 16 + i * 5, y, button: 'left', buttons: 1 }))
    }
    await Promise.all(moves)
    await sleep(550)
    const snapshot = await read.evaluate(fn => fn())
    const ended = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end')
    await ended
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.ok(!(await page.evaluate(() => __probe.profileState().cueKeys.includes('number-scrub'))))
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    assert.deepEqual(await contrast(), steady)
    console.log('CPU MHz before/after:', clock.cpuMhz, readClockSample().cpuMhz)
    report(events, snapshot)
} finally {
    await browser.close()
}
