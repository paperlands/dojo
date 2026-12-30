// The gateway lifecycles, frame by frame — a storystrip for posterity.
//
// A shell boot is a sequence of readiness edges, not one splash: stillness
// (SSR), assembly, kindle, clearing, living — and a kept gateway adds its own
// preview (stillness → assembly → clearing, with its glide to a seat). This
// harness watches the page with CDP screencast while those phases turn, keeps
// the real painted frames, and composes a labelled storystrip + timing manifest
// so a future hand can readjust and study any boot splash of this class
// without re-deriving the rig.
//
//   node scripts/verify/gateway_story.mjs [url] [--out DIR] [--frames N]
//        [--span MS] [--width W] [--height H] [--cols N] [--keep-frames]
//        [--title TEXT]
//
// Default url: http://localhost:4000/shell (needs the dev server up). With a
// keep URL (/shell?addr=/keeps/<id>) the strip also carries the saved-preview
// lifecycle and the glide. The boot script is held until the stillness frames
// are painted, so the SSR document is captured as it really is, never a race.
//
// Output (default tmp/gateway-story):
//   storystrip.png  — selected frames in time order; phase edges are marked
//   manifest.json   — every phase event, marks, per-frame states, viewport, url
//   frames/         — selected frame PNGs, only with --keep-frames
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { positionals: [positional], values: flags } = parseArgs({
    allowPositionals: true,
    options: {
        url: { type: 'string' },
        out: { type: 'string', default: 'tmp/gateway-story' },
        frames: { type: 'string', default: '12' },
        span: { type: 'string', default: '8000' },
        width: { type: 'string', default: '1000' },
        height: { type: 'string', default: '640' },
        cols: { type: 'string', default: '4' },
        title: { type: 'string', default: 'Gateway lifecycle — storystrip' },
        'keep-frames': { type: 'boolean', default: false },
    },
})

const url = positional ?? flags.url ?? 'http://localhost:4000/shell'
const out = flags.out
const maxFrames = Math.max(2, Number(flags.frames))
const span = Number(flags.span)
const width = Number(flags.width)
const height = Number(flags.height)
const cols = Number(flags.cols)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const target = new URL(url)

await mkdir(out, { recursive: true })
if (flags['keep-frames']) await mkdir(`${out}/frames`, { recursive: true })

function recorder() {
    const read = () => {
        const det = document.getElementById('keep-entry-preview')
        const splash = document.getElementById('shell-first-splash')
        return {
            t: Math.round(performance.now()),
            arrival: document.documentElement?.dataset.arrival ?? null,
            splash: splash?.dataset.phase ?? null,
            preview: det?.dataset.phase ?? null,
            glide: det ? det.hasAttribute('data-glide') : false,
            previewLive: !!det,
            splashLive: !!splash,
            marks: performance.getEntriesByType('mark')
                .filter(entry => entry.name.startsWith('keep:'))
                .map(entry => [entry.name, Math.round(entry.startTime)]),
        }
    }
    const keyOf = state => [state.arrival, state.splash, state.preview, state.glide, state.splashLive, state.previewLive].join('|')
    window.__gateway = { read, events: [] }
    let last = null
    const sample = () => {
        const state = read()
        const key = keyOf(state)
        if (key === last) return
        last = key
        window.__gateway.events.push(state)
    }
    let attached = false
    const attach = () => {
        if (attached || !document.documentElement) return false
        attached = true
        new MutationObserver(sample).observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['data-arrival', 'data-phase', 'data-glide'],
        })
        sample()
        return true
    }
    if (!attach()) {
        const timer = setInterval(() => { if (attach()) clearInterval(timer) }, 1)
        document.addEventListener('DOMContentLoaded', attach, { once: true })
    }
}

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})

const shots = []
const events = []
let timeOrigin = 0
let bootHeld = false

try {
    const page = await browser.newPage({ viewport: { width, height } })
    await page.route(request => request.origin !== target.origin, route => route.fulfill({ status: 204 }))
    let releaseBoot
    const bootGate = new Promise(resolve => { releaseBoot = resolve })
    await page.route(url => url.pathname.endsWith('/assets/js/app.js'), async route => {
        bootHeld = true
        await bootGate
        await route.continue()
    })
    await page.addInitScript(recorder)
    await page.goto(url, { waitUntil: 'commit' })

    const cdp = await page.context().newCDPSession(page)
    cdp.on('Page.screencastFrame', async frame => {
        shots.push({ at: frame.metadata.timestamp * 1000, png: Buffer.from(frame.data, 'base64') })
        try { await cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }) } catch {}
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: width, maxHeight: height })

    await page.locator('#shell-first-splash, #keep-entry-preview').first().waitFor({ state: 'attached', timeout: 15000 })
    await sleep(220)
    timeOrigin = await page.evaluate(() => performance.timeOrigin)
    releaseBoot()

    const started = Date.now()
    let quietSince = null
    while (Date.now() - started < span) {
        const state = await page.evaluate(() => window.__gateway.read())
        const settled = state.arrival === 'living' && !state.splashLive && !state.previewLive
        if (settled) {
            quietSince ??= Date.now()
            if (Date.now() - quietSince >= 450) break
        } else quietSince = null
        await sleep(60)
    }
    events.push(...await page.evaluate(() => window.__gateway.events))
    await cdp.send('Page.stopScreencast').catch(() => {})
} finally {
    await browser.close()
}

const liveAt = events.find(event => event.splash != null || event.preview != null || (event.arrival && event.arrival !== 'stillness'))?.t ?? events[0]?.t ?? 0
const liveEvents = events.filter(event => event.t >= liveAt)
events.length = 0
events.push(...liveEvents)
shots.sort((a, b) => a.at - b.at)
const seen = new Set()
const frames = []
for (const shot of shots) {
    const at = shot.at - timeOrigin
    if (at < liveAt - 10 || seen.has(at)) continue
    seen.add(at)
    frames.push({ at, png: shot.png })
}


const stateKey = state => [state.arrival, state.splash, state.preview, state.glide, state.splashLive, state.previewLive].join('|')
const stateOfShot = at => {
    let matched = events[0] ?? null
    for (const event of events) {
        if (event.t <= at) matched = event
        else break
    }
    return matched
}

// Select the first painted frame at/after every phase edge, then fill the
// timeline evenly to the requested frame budget.
const selected = new Set()
if (frames.length) selected.add(0)
for (const event of events.slice(1)) {
    const i = frames.findIndex(frame => frame.at >= event.t - 8)
    if (i >= 0) selected.add(i)
}
const targetCount = Math.min(maxFrames, frames.length)
const lastAt = frames.at(-1)?.at ?? 0
for (let k = 0; k < targetCount; k++) {
    const want = lastAt * (k / Math.max(1, targetCount - 1))
    let best = 0
    let gap = Infinity
    frames.forEach((frame, i) => {
        const d = Math.abs(frame.at - want)
        if (d < gap) { gap = d; best = i }
    })
    selected.add(best)
}
const order = [...selected].sort((a, b) => a - b)
const picked = order.map(i => ({ i, ...frames[i], state: stateOfShot(frames[i].at) }))

const hadPreview = frames.some(frame => stateOfShot(frame.at)?.previewLive)
const hadSplash = frames.some(frame => stateOfShot(frame.at)?.splashLive)

function describe(state) {
    if (!state) return '—'
    const bits = []
    if (state.arrival) bits.push(`room ${state.arrival}`)
    if (state.splashLive) bits.push(`splash ${state.splash}`)
    else if (hadSplash) bits.push('splash →')
    if (state.previewLive) bits.push(`keep ${state.preview}${state.glide ? ' · glide' : ''}`)
    else if (hadPreview) bits.push('keep →')
    return bits.join('  ·  ')
}

function marksOf(state) {
    return (state?.marks ?? []).map(([name]) => name.replace('keep:', '')).join(' → ')
}

const origin = frames[0]?.at ?? 0
const atOf = at => `${Math.round(Math.max(0, at - origin))} ms`

// Compose the sheet in Chromium itself so there is no image dependency.
const sheetBrowser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
let sheet
try {
    sheet = await sheetBrowser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
    await sheet.setContent(`<!doctype html><meta charset="utf-8"><style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 36px 40px; background: #0c0714; color: #e8dcc4;
    font: 13px/1.45 ui-monospace, "Fira Code", monospace; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 24px;
    border-bottom: 1px solid #ff993328; padding-bottom: 14px; margin-bottom: 18px; }
  h1 { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: 0.02em; color: #ffb36e; }
  .meta { font-size: 11px; color: #9d8fb0; text-align: right; overflow-wrap: anywhere; }
  .events { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
  .event { border: 1px solid #ff993326; border-radius: 4px; padding: 3px 7px; font-size: 10px; color: #bfae86; }
  .event b { color: #ffb36e; font-weight: 600; }
  .strip { display: grid; grid-template-columns: repeat(${cols}, minmax(0, 1fr)); gap: 14px; }
  figure { margin: 0; background: #120a1e; border: 1px solid #ff99331c; border-radius: 6px;
    overflow: hidden; }
  figure.edge { border-color: #ffb36e88; box-shadow: 0 0 0 1px #ffb36e33; }
  figure img { display: block; width: 100%; height: auto; }
  figcaption { padding: 7px 9px 8px; display: flex; flex-direction: column; gap: 2px; }
  .row { display: flex; justify-content: space-between; gap: 8px; color: #ffb36e; font-size: 11px; }
  .row .t { color: #9d8fb0; white-space: nowrap; }
  .marks { color: #8f7fa6; font-size: 9.5px; min-height: 13px; }
  .edge .row .t::after { content: " · phase edge"; color: #ffb36e; }
  .empty { color: #9d8fb0; font-size: 11px; }
</style>
<header>
  <h1>${escapeHtml(flags.title)}</h1>
  <div class="meta">${escapeHtml(url)}<br>${width}×${height} · ${frames.length} painted frames · ${picked.length} shown</div>
</header>
<div class="events">${events.length
        ? events.map(event => `<span class="event"><b>${atOf(event.t)}</b> ${escapeHtml(describe(event))}</span>`).join('')
        : '<span class="empty">no phase events observed</span>'}</div>
<div class="strip">${picked.map((frame, i) => {
        const prev = picked[i - 1]?.state
        const edge = i === 0 || !prev || stateKey(prev) !== stateKey(frame.state)
        return `<figure class="${edge ? 'edge' : ''}">
      <img src="data:image/png;base64,${frame.png.toString('base64')}" alt="">
      <figcaption>
        <div class="row"><span>${String(i).padStart(2, '0')} · ${escapeHtml(describe(frame.state))}</span><span class="t">${atOf(frame.at)}</span></div>
        <div class="marks">${escapeHtml(marksOf(frame.state))}</div>
      </figcaption>
    </figure>`
    }).join('')}</div>`)
    await sheet.screenshot({ path: `${out}/storystrip.png`, fullPage: true })
} finally {
    await sheet?.close().catch(() => {})
    await sheetBrowser.close()
}

if (flags['keep-frames']) {
    for (const [i, frame] of picked.entries()) {
        await writeFile(`${out}/frames/${String(i).padStart(2, '0')}.png`, frame.png)
    }
}

await writeFile(`${out}/manifest.json`, JSON.stringify({
    url,
    viewport: { width, height },
    span,
    capturedAt: new Date().toISOString(),
    bootHeld,
    paintedFrames: frames.length,
    events: events.map(event => ({ ...event, at: event.t - (events[0]?.t ?? 0) })),
    frames: picked.map(frame => ({
        at: frame.at - origin,
        shot: frame.i,
        state: frame.state,
    })),
}, null, 2))

console.log(JSON.stringify({
    out,
    url,
    painted: frames.length,
    shown: picked.length,
    events: events.length,
    storystrip: `${out}/storystrip.png`,
}))

function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}
