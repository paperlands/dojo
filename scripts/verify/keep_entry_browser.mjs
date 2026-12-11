import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const url = process.env.DOJO_KEEP_URL
if (!url) throw new Error('Set DOJO_KEEP_URL to a local shared keep URL with a PNG and a delayed drawing')
const target = new URL(url)
assert.match(target.hostname, /^(localhost|127\.0\.0\.1)$/)
const addr = target.searchParams.get('addr')
assert.match(addr, /^\/keeps\/[a-f0-9]{64}$/)
const image = `${addr}/image`
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
const open = async (options = {}) => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, acceptDownloads: true, ...options })
    await page.route(request => request.origin !== target.origin, route => route.fulfill({ status: 204 }))
    return page
}
const preview = '#keep-entry-preview'
const splash = '#shell-first-splash'
const bareURL = new URL('/shell', target).href
const waitForMark = (page, name) => page.waitForFunction(n => performance.getEntriesByName(n).length > 0, name)
const relay = (page, command) => page.evaluate(command => {
    window.dispatchEvent(new CustomEvent('phx:relayCamera', { detail: { command } }))
}, command)

try {
    const offline = await open()
    let blockedSockets = 0
    await offline.routeWebSocket('**/live/websocket?*', socket => {
        blockedSockets++
        return socket.close()
    })
    await offline.route('**/live/longpoll?*', route => route.abort())
    await offline.addInitScript(() => {
        window.keepPreviewPaint = 0
        new PerformanceObserver(list => {
            const shot = list.getEntries().find(entry => entry.identifier === 'keep-preview')
            if (shot) window.keepPreviewPaint = shot.renderTime
        }).observe({ type: 'element', buffered: true })
    })
    const picture = offline.waitForResponse(response => new URL(response.url()).pathname === image)
    await offline.goto(url)
    assert.equal((await picture).status(), 200)
    await offline.waitForFunction(() => window.keepPreviewPaint > 0)
    assert.equal(await offline.locator(preview).isVisible(), true)
    const previewPaint = await offline.evaluate(() => window.keepPreviewPaint)
    assert.ok(blockedSockets > 0)
    assert.equal(await offline.evaluate(() => window.liveSocket.isConnected()), false)
    await offline.goto(bareURL)
    assert.equal(await offline.locator(splash).getAttribute('data-phase'), 'stillness')
    assert.equal(await offline.locator(splash).evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    await offline.close()

    const noJS = await open({ javaScriptEnabled: false })
    await noJS.goto(url)
    assert.equal(await noJS.locator(preview).isVisible(), true)
    assert.equal(await noJS.locator(preview).getAttribute('data-phase'), 'stillness')
    await noJS.locator(`${preview} summary`).click()
    assert.equal(await noJS.locator(preview).isVisible(), false)
    await noJS.close()

    const bare = await open()
    let allowEditor
    const editorGate = new Promise(resolve => { allowEditor = resolve })
    await bare.route(request => request.pathname === '/vendor/cm6.js', async route => {
        await editorGate
        await route.continue()
    })
    try {
        await bare.goto(bareURL, { waitUntil: 'domcontentloaded' })
        await bare.locator(`${splash}[data-phase=assembly]`).waitFor()
        assert.equal(await bare.locator('#lefthird .cm-editor').count(), 0)
        assert.equal(await bare.locator(`${splash} summary`).count(), 0)
    } finally {
        allowEditor()
    }
    await bare.locator(`${splash}[data-phase=kindle]`).waitFor()
    assert.equal(await bare.locator('#lefthird .cm-content').isEditable(), true)
    assert.equal(await bare.locator(preview).count(), 0)
    await bare.locator(splash).waitFor({ state: 'detached' })
    await bare.close()

    const reduced = await open({ reducedMotion: 'reduce' })
    await reduced.goto(url)
    await waitForMark(reduced, 'keep:admitted')
    assert.equal(await reduced.locator(`${preview} .shell-arrival-lift`).first()
        .evaluate(el => getComputedStyle(el).transitionProperty), 'none')
    await waitForMark(reduced, 'keep:first-live-draw')
    assert.equal(await reduced.locator(preview).count(), 0)
    await reduced.close()

    const live = await open()
    const pageErrors = []
    live.on('pageerror', error => pageErrors.push(error.message))
    live.on('console', msg => {
        if (msg.type() === 'error' && /record failed|capture failed|Render loop error/.test(msg.text())) {
            pageErrors.push(msg.text())
        }
    })
    if (process.env.DOJO_CHECK_VIDEO === '1') await live.addInitScript(() => {
        window.testEncodedFrames = 0
        const encode = VideoEncoder.prototype.encode
        VideoEncoder.prototype.encode = function (...args) {
            const result = encode.apply(this, args)
            window.testEncodedFrames++
            return result
        }
    })
    let videoRequests = 0
    const videoAsset = /\/assets\/js\/video(?:-[a-f\d]+)?\.js(?:\?|$)/
    live.on('request', req => { if (videoAsset.test(req.url())) videoRequests++ })
    await live.goto(url)
    await waitForMark(live, 'keep:admitted')
    assert.equal(await live.locator(preview).isVisible(), true, 'source admission is not a rendered drawing')
    await waitForMark(live, 'keep:first-live-draw')
    await live.locator(`${preview}[data-phase=kindle]`).waitFor()
    assert.ok(await live.locator(`${preview} .shell-arrival-sun use`).evaluateAll(
        pieces => pieces.length === 8 && pieces.every(piece => piece.getBBox().width > 0),
    ), 'all eight SVG references resolve on the production route')
    await live.locator(`${preview}[data-phase=clearing]`).waitFor()
    await live.locator(preview).waitFor({ state: 'detached' })
    const marks = await live.evaluate(() => performance.getEntriesByType('mark')
        .filter(entry => entry.name.startsWith('keep:')).map(entry => [entry.name, Math.round(entry.startTime)]))
    assert.deepEqual(marks.map(([name]) => name), ['keep:source-received', 'keep:admitted', 'keep:first-live-draw'])
    assert.equal(videoRequests, 0)

    if (process.env.DOJO_CHECK_VIDEO === '1') {
        const encoder = live.waitForResponse(response => videoAsset.test(response.url()))
        await relay(live, 'record')
        assert.equal((await encoder).ok(), true)
        await live.waitForFunction(() => window.testEncodedFrames >= 2)
        live.once('dialog', dialog => dialog.accept('keep-entry-test'))
        const exported = live.waitForEvent('download')
        await relay(live, 'endrecord')
        assert.equal(await (await exported).failure(), null)
        assert.equal(videoRequests, 1)
    }
    assert.deepEqual(pageErrors, [])
    console.log(JSON.stringify({ previewPaint, marks, videoRequests }))
} finally {
    await browser.close()
}
