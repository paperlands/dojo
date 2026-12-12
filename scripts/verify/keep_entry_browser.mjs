import assert from 'node:assert/strict'
import { verifyOfflineDesk } from './offline_desk.mjs'
import { chromium, expect } from '../vendor/node_modules/@playwright/test/index.mjs'

const url = process.env.DOJO_KEEP_URL
if (!url) throw new Error('Set DOJO_KEEP_URL to a local shared keep URL with a PNG and a delayed drawing')
const target = new URL(url)
assert.match(target.hostname, /^(localhost|127\.0\.0\.1)$/)
const addr = target.searchParams.get('addr')
assert.match(addr, /^\/keeps\/[a-f0-9]{64}$/)
const image = `${addr}/image`
const options = {
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
}
const browser = await chromium.launch(options)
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
const gateEditor = async page => {
    let release
    const gate = new Promise(resolve => { release = resolve })
    await page.route(request => request.pathname === '/vendor/cm6.js', async route => {
        await gate
        await route.continue()
    })
    return release
}

const observeLandings = page => page.addInitScript(() => {
    window.landedKeeps = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options)
        if (this.matches('[data-entry-keep] > .rim') && frames?.some?.(frame => frame.boxShadow)) {
            window.landedKeeps.push(this.parentElement.dataset.entryKeep)
        }
        return animation
    }
})

try {
    const installed = await chromium.launchPersistentContext('', options)
    try {
        await installed.route(request => request.origin !== target.origin, route => route.fulfill({ status: 204 }))
        await verifyOfflineDesk(await installed.newPage(), bareURL, url)
    } finally {
        await installed.close()
    }
    const offline = await open()
    let blockedSockets = 0
    let refuseSocket = true
    await offline.routeWebSocket('**/live/websocket?*', socket => {
        if (!refuseSocket) return socket.connectToServer()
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
    await expect.poll(() => blockedSockets).toBeGreaterThan(0)
    assert.equal(await offline.evaluate(() => window.liveSocket.isConnected()), false)
    await offline.locator('#lefthird .cm-content').waitFor()
    assert.equal(await offline.locator('#lefthird .cm-content').isEditable(), true)
    await offline.locator(splash).waitFor({ state: 'detached' })
    assert.equal(await offline.locator(preview).isVisible(), true, 'the desk opens without claiming ink')
    await offline.goto(bareURL)
    const editor = offline.locator('#lefthird .cm-content')
    const draft = 'wait 0.4\nfd 18'
    await editor.fill(draft)
    await offline.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span')?.textContent) >= 0.4)
    await offline.locator(splash).waitFor({ state: 'detached' })
    await offline.reload()
    await editor.waitFor()
    assert.equal(await editor.innerText(), draft)
    await offline.locator(splash).waitFor({ state: 'detached' })
    const openEditor = await editor.elementHandle()
    refuseSocket = false
    await offline.evaluate(() => { window.liveSocket.disconnect(); window.liveSocket.connect() })
    await offline.locator('[data-phx-main].phx-connected').waitFor()
    assert.equal(await editor.evaluate((el, prior) => el === prior, openEditor), true, 'late room join keeps the editor')
    assert.equal(await editor.innerText(), draft)
    assert.equal(await offline.locator(splash).count(), 0, 'room join does not replay dawn')
    await offline.close()

    const noJS = await open({ javaScriptEnabled: false, viewport: { width: 390, height: 600 } })
    await noJS.goto(url)
    assert.equal(await noJS.locator(preview).isVisible(), true)
    assert.equal(await noJS.locator(preview).getAttribute('data-phase'), 'stillness')
    const staticCard = await noJS.locator(`${preview} summary`).boundingBox()
    const staticSun = await noJS.locator(`${splash} .shell-arrival-sun`).boundingBox()
    assert.ok(staticSun && staticCard.y + staticCard.height < staticSun.y, 'the kept picture leaves room for the sun on a short phone')
    await noJS.locator(`${preview} summary`).click()
    assert.equal(await noJS.locator(preview).isVisible(), false)
    await noJS.close()

    const failedDesk = await open()
    await failedDesk.route('**/vendor/cm6.js?*', route => route.fulfill({ status: 404 }))
    const installationFailed = failedDesk.waitForEvent('console', msg => msg.text().startsWith('Shell installation failed:'))
    await failedDesk.goto(url)
    await installationFailed
    await failedDesk.locator(splash).waitFor({ state: 'detached' })
    assert.equal(await failedDesk.evaluate(() => document.documentElement.dataset.arrival), 'living', 'installation failure releases desk arrival state')
    assert.equal(await failedDesk.locator(preview).isVisible(), true, 'installation failure does not erase the only picture')
    await failedDesk.locator(`${preview} summary`).click()
    await failedDesk.locator(preview).waitFor({ state: 'hidden' })
    await failedDesk.close()

    const bare = await open()
    await bare.addInitScript(() => {
        window.deskWakeStarts = {}
        window.deskWakeRestarts = 0
        const endedWakes = new WeakSet()
        document.addEventListener('animationend', event => {
            if (event.animationName === 'desk-takes-light' && event.target?.matches?.('[data-desk-wake]')) {
                endedWakes.add(event.target)
            }
        }, true)
        document.addEventListener('animationstart', event => {
            if (event.animationName !== 'desk-takes-light' || !event.target?.matches?.('[data-desk-wake]')) return
            const arrival = document.documentElement.dataset.arrival
            if (arrival !== 'clearing' && arrival !== 'living') return
            const name = event.target.dataset.deskWake
            window.deskWakeStarts[name] = (window.deskWakeStarts[name] ?? 0) + 1
            if (endedWakes.has(event.target)) window.deskWakeRestarts++
        }, true)
        const track = new MutationObserver(() => {
            const dawn = document.getElementById('shell-first-splash')
            const air = dawn?.querySelector('.shell-arrival-dawn')
            if (dawn?.dataset.phase === 'clearing' && !window.deskDusk) {
                const runenv = document.getElementById('runenv')
                const sun = dawn.querySelector('.shell-arrival-sun')
                const lift = sun.querySelector('.shell-arrival-lift')
                const dip = lift.getAnimations().find(a => a.animationName === 'dusk-dip')
                const ink = sun.getAnimations().find(a => a.animationName === 'dusk-ink')
                dip.finished.then(() => {
                    const crest = sun.querySelector('.sun-out').getBoundingClientRect()
                    const horizon = dawn.querySelector('.shell-arrival-horizon').getBoundingClientRect()
                    window.deskDusk.landing = dawn.isConnected ? crest.top - horizon.top : null
                })
                window.deskDusk = {
                    seated: document.documentElement.hasAttribute('data-arrival-seated'),
                    riseAnims: dawn.querySelector('.shell-arrival-rise')?.getAnimations().length ?? 0,
                    editable: runenv.querySelector('.cm-content')?.isContentEditable,
                    sun: sun.getBoundingClientRect().width > 0 && Number(getComputedStyle(sun).opacity) > 0.5,
                    descent: dip.effect.getComputedTiming().endTime,
                    fadeStart: ink.effect.getTiming().delay,
                    fullCanvas: air.clientWidth === innerWidth && air.clientHeight === innerHeight,
                    paths: [...sun.querySelectorAll('use')].filter(piece => piece.getBBox().width > 0).length,
                    air: parseFloat(getComputedStyle(air, '::before').animationDuration),
                    ember: parseFloat(getComputedStyle(air.querySelector('span')).animationDuration),
                    edge: getComputedStyle(runenv, '::before').animationName,
                    cues: Object.fromEntries([...document.querySelectorAll('[data-desk-wake]')].map(el => {
                        const style = getComputedStyle(el)
                        return [el.dataset.deskWake, [style.animationName, parseFloat(style.animationDelay), style.getPropertyValue('--wake-offset').trim()]]
                    })),
                }
                track.disconnect()
                return
            }
            if (dawn?.dataset.phase !== 'kindle' || window.deskKindle) return
            window.deskKindle = {
                wakeOpacities: Object.fromEntries([...document.querySelectorAll('[data-desk-wake]')].map(el => [
                    el.dataset.deskWake,
                    [getComputedStyle(el).opacity, el.matches(':focus-within'), el.matches(':hover')],
                ])),
            }
        })
        track.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-phase'] })
    })
    const allowEditor = await gateEditor(bare)
    try {
        await bare.goto(bareURL, { waitUntil: 'domcontentloaded' })
        const preloadHref = await bare.locator('link[rel="modulepreload"][href^="/vendor/cm6.js?v="]').getAttribute('href')
        assert.ok(preloadHref, 'shell head preloads cm6.js in parallel with app.js')
        assert.equal(await bare.locator('meta[name=dojo-editor]').getAttribute('content'), preloadHref)
        await bare.locator(`${splash}[data-phase=assembly]`).waitFor()
        assert.equal(await bare.locator('#lefthird .cm-editor').count(), 0)
        assert.equal(await bare.locator(`${splash} summary`).count(), 0)
        await bare.locator('#disciple_panels .win').first().waitFor()
        for (const width of [390, 1360, 1000]) {
            await bare.setViewportSize({ width, height: 730 })
            const offset = await bare.evaluate(() =>
                document.querySelector('.shell-arrival-horizon').getBoundingClientRect().top -
                document.querySelector('#disciple_panels .win').getBoundingClientRect().top,
            )
            assert.ok(Math.abs(offset) <= 1, `horizon meets the glass at ${width}px (offset: ${offset})`)
        }
        await bare.waitForFunction(() => {
            const crest = document.querySelector('.shell-arrival-sun .sun-out').getBoundingClientRect()
            const horizon = document.querySelector('.shell-arrival-horizon').getBoundingClientRect()
            return crest.width > 0 && horizon.top - crest.top > 8
        })
        assert.equal(await bare.locator('.shell-arrival-lift').first().evaluate(el => getComputedStyle(el).transform), 'none')
        assert.equal(await bare.evaluate(() => ({
            seated: document.documentElement.hasAttribute('data-arrival-seated'),
            arrival: document.documentElement.dataset.arrival,
        })).then(s => `${s.seated}:${s.arrival}`), 'false:assembly', 'direct /shell enters unseated in assembly')
        const dawnShot = await bare.screenshot()
        const dawnPixels = await bare.evaluate(async (b64) => {
            const img = new Image()
            img.src = `data:image/png;base64,${b64}`
            await img.decode()
            const c = document.createElement('canvas')
            c.width = img.width
            c.height = img.height
            const ctx = c.getContext('2d')
            ctx.drawImage(img, 0, 0)
            const corner = ctx.getImageData(4, 4, 1, 1).data
            const sun = document.querySelector('.shell-arrival-sun').getBoundingClientRect()
            const horizon = document.querySelector('.shell-arrival-horizon').getBoundingClientRect()
            const x = Math.max(0, Math.round(sun.left + sun.width / 2 - 12))
            const y = Math.max(0, Math.round(horizon.top - 48))
            const patch = ctx.getImageData(x, y, 24, 46).data
            let maxWarm = -255
            let maxDelta = 0
            for (let i = 0; i < patch.length; i += 4) {
                const warm = patch[i] - patch[i + 2]
                if (warm > maxWarm) maxWarm = warm
                const delta = Math.abs(patch[i] - corner[0]) + Math.abs(patch[i + 1] - corner[1]) + Math.abs(patch[i + 2] - corner[2])
                if (delta > maxDelta) maxDelta = delta
            }
            return { corner: [...corner.slice(0, 3)], maxWarm, maxDelta }
        }, dawnShot.toString('base64'))
        assert.ok(dawnPixels.maxDelta > 80 && dawnPixels.maxWarm > 60, `dawn must paint warm pixels over ground (${JSON.stringify(dawnPixels)})`)
        const resting = await bare.locator('[data-desk-wake]').evaluateAll(els => els.map(el => getComputedStyle(el).opacity))
        assert.ok(resting.every(opacity => opacity === '0'), 'the first frame belongs to the canvas and dusk horizon')
        const entryLink = bare.locator('#enter-shell a')
        await entryLink.waitFor()
        assert.match(await entryLink.innerText(), /Enter the Shell/)
        assert.equal(await entryLink.getAttribute('href'), '/welcome')
        assert.equal(await bare.locator('#session-tools').isVisible(), false)
        await entryLink.focus()
        assert.equal(await bare.locator('#sessionbox').evaluate(el => getComputedStyle(el).opacity), '1', 'keyboard focus reveals a control immediately')
        await entryLink.blur()
        const horizon = await bare.locator('.shell-arrival-horizon').boundingBox()
        const flag = bare.locator('#pane-state')
        await flag.evaluate(el => el.classList.remove('pane-open'))
        assert.equal(await bare.locator('#disciple_panels').isVisible(), false)
        assert.equal((await bare.locator('.shell-arrival-horizon').boundingBox()).y, horizon.y, 'closing the strip does not move dusk')
        await flag.evaluate(el => el.classList.add('pane-open'))
    } finally {
        allowEditor()
    }
    await bare.waitForFunction(() => window.deskDusk)
    const { dusk, kindle } = await bare.evaluate(() => ({ dusk: window.deskDusk, kindle: window.deskKindle ?? null }))
    assert.equal(dusk.editable, true)
    assert.equal(dusk.sun, true)
    assert.ok(dusk.descent >= 500 && dusk.fullCanvas, 'the poised sun settles downward within a full-canvas sky')
    assert.ok(dusk.fadeStart >= dusk.descent, 'the ink stays until the crest lands')
    assert.equal(dusk.paths, 8, 'all eight SVG references resolve on the production route')
    assert.equal(kindle, null, 'a slow boot that already paid poise enters dusk clearing with zero extra hold')
    assert.equal(await bare.locator(preview).count(), 0)
    assert.ok(dusk.air > dusk.ember, 'the warm seam leaves before the lilac air')
    assert.equal(dusk.edge, 'desk-first-light')
    for (const cue of ['editor', 'deck', 'session', 'instruments', 'strip']) assert.equal(dusk.cues[cue][0], 'desk-takes-light')
    assert.ok(
        dusk.cues.editor[1] > 0 &&
        dusk.cues.editor[1] < dusk.cues.deck[1] &&
        dusk.cues.deck[1] < dusk.cues.session[1] &&
        dusk.cues.session[1] < dusk.cues.instruments[1] &&
        dusk.cues.instruments[1] < dusk.cues.strip[1],
    )
    assert.equal(dusk.cues.editor[2], '-6px 0', 'editor seats from the left edge inward')
    assert.equal(dusk.cues.deck[2], '6px 0', 'deck seats from the right edge inward')
    assert.equal(dusk.cues.strip[2], '', 'disciple strip emerges in place beneath the horizon')
    await bare.locator(splash).waitFor({ state: 'detached' })
    const landing = await bare.evaluate(() => window.deskDusk.landing)
    assert.ok(Number.isFinite(landing) && Math.abs(landing) < 1, `crest meets the horizon before retirement (offset: ${landing})`)
    await bare.waitForFunction(() => [...document.querySelectorAll('[data-desk-wake]')].every(el => {
        const style = getComputedStyle(el)
        return style.opacity === '1' && style.translate === 'none' && el.getAnimations().every(animation => animation.playState === 'finished')
    }), null, { timeout: 2000 })
    const wakeCheck = await bare.evaluate(() => ({
        starts: window.deskWakeStarts,
        restarts: window.deskWakeRestarts,
    }))
    assert.equal(wakeCheck.restarts, 0, `clearing -> living never restarts finished desk-wake animations (${JSON.stringify(wakeCheck)})`)
    assert.ok(Object.values(wakeCheck.starts).every(count => count <= 1), `each desk-wake element wakes at most once (${JSON.stringify(wakeCheck)})`)
    const postSplashDelays = await bare.locator('[data-desk-wake="deck"], [data-desk-wake="strip"]').evaluateAll(
        els => els.map(el => parseFloat(getComputedStyle(el).animationDelay)),
    )
    assert.ok(postSplashDelays.every(delay => delay === 0), 'reopening deck or strip after dusk retires carries zero arrival delay')
    await bare.context().setOffline(true)
    await expect(bare.locator('#enter-shell')).toBeHidden()
    await expect(bare.locator('#change-name')).toBeVisible()
    await expect(bare.locator('#toggle-deck')).toBeVisible()
    await bare.context().setOffline(false)
    await expect(bare.getByRole('link', { name: 'Enter the Shell', exact: true })).toBeVisible()
    await expect(bare.locator('#session-tools')).toBeHidden()
    const destination = new URL(url)
    destination.searchParams.set('clan', 'PaperLand')
    const welcomeURL = new URL(destination)
    welcomeURL.pathname = '/welcome'
    await bare.goto(welcomeURL.href)
    await bare.locator('[data-phx-main].phx-connected').waitFor({ state: 'attached' })
    const rule = await bare.locator('script[type="speculationrules"]').textContent()
    const hinted = new URL(JSON.parse(rule).prefetch[0].urls[0], target)
    assert.equal(hinted.pathname, destination.pathname)
    assert.deepEqual(Object.fromEntries(hinted.searchParams), Object.fromEntries(destination.searchParams))
    const name = bare.locator('#boot [name="username"]')
    await name.fill('Welcome Probe')
    await Promise.all([bare.waitForURL(hinted.href), name.press('Enter')])
    assert.equal(await bare.locator('#change-name').inputValue(), 'Welcome Probe')
    assert.equal(await bare.locator('script[type="speculationrules"]').count(), 0, 'the hint belongs only to the welcome document')
    await waitForMark(bare, 'keep:admitted')
    await bare.waitForFunction(() => window.deskDusk)
    const continued = await bare.evaluate(() => window.deskDusk)
    assert.equal(continued.seated, true, 'welcome -> shell arrives already seated')
    assert.equal(continued.riseAnims, 0, 'welcome -> shell does not replay dawn-rise')
    assert.equal(continued.sun, true, 'the poised sun is carried in from welcome, not hidden')
    assert.ok(continued.descent >= 500 && continued.fadeStart >= continued.descent, 'welcome crosses into the same dusk')
    assert.equal(continued.edge, 'desk-first-light')
    await bare.close()


    const narrow = await open({ viewport: { width: 390, height: 770 } })
    const historical = new URL(url)
    historical.searchParams.set('clan', 'ArrivalWithoutSeat')
    await narrow.goto(historical.href)
    await waitForMark(narrow, 'keep:admitted')
    assert.equal(await narrow.locator('#disciple_panels [data-entry-keep]').count(), 0)
    await waitForMark(narrow, 'keep:first-live-draw')
    await narrow.locator(`${preview}[data-phase=clearing]:not([data-glide])`).waitFor()
    await narrow.locator(preview).waitFor({ state: 'detached' })
    assert.equal(await narrow.locator('#lefthird .cm-content').isEditable(), true)
    await narrow.close()

    const reduced = await open({ reducedMotion: 'reduce' })
    const releaseReduced = await gateEditor(reduced)
    try {
        await reduced.goto(url, { waitUntil: 'domcontentloaded' })
        const staticDawn = reduced.locator(`${splash}[data-phase=assembly]`)
        await staticDawn.locator('.shell-arrival-sun').waitFor()
        assert.equal(await staticDawn.locator('.shell-arrival-lift').first().evaluate(el => getComputedStyle(el).transform), 'none')
        assert.equal(await staticDawn.locator('.shell-arrival-ray').first()
            .evaluate(el => getComputedStyle(el).transitionProperty), 'none')
    } finally {
        releaseReduced()
    }
    await waitForMark(reduced, 'keep:admitted')
    assert.equal(await reduced.locator(`${preview} summary`).evaluate(el => getComputedStyle(el).transitionProperty), 'none')
    assert.ok(await reduced.locator('[data-desk-wake]').evaluateAll(els => els.every(el => {
        const style = getComputedStyle(el)
        return style.opacity === '1' && style.animationName === 'none'
    })), 'reduced motion opens the desk without fading its controls')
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
    await observeLandings(live)
    let videoRequests = 0
    const videoAsset = /\/assets\/js\/video(?:-[a-f\d]+)?\.js(?:\?|$)/
    live.on('request', req => { if (videoAsset.test(req.url())) videoRequests++ })
    await live.goto(url)
    await waitForMark(live, 'keep:admitted')
    assert.equal(await live.locator(preview).isVisible(), true, 'source admission is not a rendered drawing')
    await waitForMark(live, 'keep:first-live-draw')
    assert.equal(await live.locator(splash).count(), 0, 'a slow drawing does not hold the dawn')
    await live.locator(`${preview}[data-phase=clearing][data-glide]`).waitFor({ timeout: 6000 })
    await live.waitForFunction(id => window.landedKeeps.includes(id), addr.split('/').at(-1), { timeout: 3000 })
    assert.deepEqual(await live.evaluate(() => window.landedKeeps), [addr.split('/').at(-1)])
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
    await live.close()

    const keepIsolation = await open()
    await keepIsolation.addInitScript(() => {
        window.isolationTrace = []
        document.addEventListener('animationstart', event => {
            if (!event.animationName.startsWith('helios-')) return
            const host = event.target?.closest?.('#core-sill, #outer-sill, #nerve-hud, #outer-nerve')
            if (!host) return
            window.isolationTrace.push({ host: host.id, name: event.animationName })
        }, true)
    })
    await keepIsolation.goto(new URL('?perf=1', bareURL).href)
    await keepIsolation.locator(splash).waitFor({ state: 'detached' })
    await keepIsolation.locator('#lefthird .cm-content').waitFor()
    await keepIsolation.locator('#disciple_panels button[data-disciple].kept').first().waitFor()
    await keepIsolation.waitForTimeout(400)
    assert.equal(await keepIsolation.locator('#core-sill').isHidden(), true, 'stock non-timed coreshell keeps #core-sill hidden')
    await keepIsolation.evaluate(() => { window.isolationTrace = [] })

    await keepIsolation.locator('#disciple_panels button[data-disciple].kept').first().click()
    await keepIsolation.locator('#outer-open.is-open').waitFor({ state: 'attached' })
    await keepIsolation.locator('#outer-sill.is-finished').waitFor({ timeout: 6000 })
    assert.equal(await keepIsolation.locator('#core-sill').isHidden(), true, 'opening a keep never unhides #core-sill on non-timed coreshell')
    assert.equal(await keepIsolation.locator('#core-sill').evaluate(el => el.classList.contains('has-moon')), false, 'peer cue lease never triggers has-moon')
    const duringStockOpen = await keepIsolation.evaluate(() => window.isolationTrace.slice())
    assert.deepEqual(
        duringStockOpen.filter(e => e.host === 'core-sill' || e.host === 'nerve-hud'),
        [],
        `opening a keep must not animate coreshell chrome (${JSON.stringify(duringStockOpen)})`,
    )

    await keepIsolation.evaluate(() => { window.isolationTrace = [] })
    await keepIsolation.locator('#outer-close').click()
    await keepIsolation.locator('#outer-open.is-open').waitFor({ state: 'detached' })
    await keepIsolation.waitForTimeout(300)
    const afterClose = await keepIsolation.evaluate(() => window.isolationTrace.slice())
    assert.deepEqual(
        afterClose.filter(e => e.host === 'outer-nerve' || e.host === 'nerve-hud' || e.host === 'core-sill'),
        [],
        `closing a keep must not trigger a Helios sunrise (${JSON.stringify(afterClose)})`,
    )

    const coreEditor = keepIsolation.locator('#lefthird .cm-content')
    await coreEditor.fill('wait 0.3\nfd 80')
    await keepIsolation.locator('#core-sill.is-finished').waitFor({ timeout: 4000 })
    await keepIsolation.waitForTimeout(550)
    const coreBefore = await keepIsolation.locator('#core-sill .sill-time span').textContent()
    await keepIsolation.evaluate(() => {
        window.isolationTrace = []
        window.coreHudMutations = 0
        const hud = document.getElementById('nerve-hud')
        window._coreHudObs?.disconnect()
        if (hud) {
            window._coreHudObs = new MutationObserver((records) => { window.coreHudMutations += records.length })
            window._coreHudObs.observe(hud, { childList: true, subtree: true, characterData: true })
        }
    })
    await keepIsolation.locator('#disciple_panels button[data-disciple].kept').first().click()
    await keepIsolation.locator('#outer-open.is-open').waitFor({ state: 'attached' })
    await keepIsolation.locator('#outer-sill.is-finished').waitFor({ timeout: 6000 })
    const coreDuring = await keepIsolation.locator('#core-sill .sill-time span').textContent()
    assert.equal(coreDuring, coreBefore, `settled #core-sill time must stay frozen while keep runs (${coreBefore} -> ${coreDuring})`)
    assert.equal(await keepIsolation.locator('#core-sill').evaluate(el => el.classList.contains('has-moon')), false, 'keep peer cue never adds has-moon to timed coreshell')
    const duringTimedOpen = await keepIsolation.evaluate(() => window.isolationTrace.slice())
    assert.deepEqual(
        duringTimedOpen.filter(e => e.host === 'core-sill' || e.host === 'nerve-hud'),
        [],
        `opening a keep on a timed coreshell must not animate coreshell chrome (${JSON.stringify(duringTimedOpen)})`,
    )
    assert.equal(
        await keepIsolation.evaluate(() => window.coreHudMutations),
        0,
        'opening a keep must not churn unchanged #nerve-hud text nodes',
    )
    const readLamps = () => keepIsolation.evaluate(() => {
        const probe = window.__probe
        const { attendance, leasedGhosts } = probe.read()
        const { run, cueKeys } = probe.profileState()
        return { attendance, leasedGhosts, run, lamps: cueKeys.filter(key => key.endsWith('-walk-lamp')) }
    })
    await keepIsolation.waitForFunction(() => window.__probe?.read().attendance === 'outershell')
    const beforeReader = await readLamps()
    assert.equal(beforeReader.leasedGhosts, 0, 'keep landing cannot pretend to be a peer')
    assert.deepEqual(beforeReader.lamps, [], 'admission gives no reader lamp')
    const outerEditor = keepIsolation.locator('#outerenv .cm-content')
    await outerEditor.focus()
    await keepIsolation.keyboard.press('ArrowDown')
    assert.deepEqual((await readLamps()).lamps, ['outer-walk-lamp'])
    await coreEditor.focus()
    assert.deepEqual((await readLamps()).lamps, [], 'handing off removes the outgoing lamp')
    await outerEditor.focus()
    const returned = await readLamps()
    assert.equal(returned.attendance, 'outershell')
    assert.equal(returned.run, beforeReader.run, 'focus does not replace either run')
    assert.deepEqual(returned.lamps, [], 'returning to the same open keep does not re-mint attention')
    await keepIsolation.keyboard.press('ArrowDown')
    assert.deepEqual((await readLamps()).lamps, ['outer-walk-lamp'], 'a fresh keyboard selection lights it again')

    await keepIsolation.evaluate(() => { window.isolationTrace = [] })
    await keepIsolation.locator('#outer-close').click()
    await keepIsolation.locator('#outer-open.is-open').waitFor({ state: 'detached' })
    await keepIsolation.waitForTimeout(300)
    const coreAfter = await keepIsolation.locator('#core-sill .sill-time span').textContent()
    assert.equal(coreAfter, coreBefore, `settled #core-sill time must stay frozen after keep closes (${coreBefore} -> ${coreAfter})`)
    const afterTimedClose = await keepIsolation.evaluate(() => window.isolationTrace.slice())
    assert.deepEqual(
        afterTimedClose.filter(e => e.host === 'outer-nerve' || e.host === 'nerve-hud' || e.host === 'core-sill'),
        [],
        `closing a keep on a timed coreshell must not trigger a Helios sunrise (${JSON.stringify(afterTimedClose)})`,
    )
    await keepIsolation.evaluate(() => { window._coreHudObs?.disconnect() })
    await keepIsolation.close()

    const fastFade = await open()
    await observeLandings(fastFade)
    await fastFade.addInitScript(() => {
        window.endedGlideProperties = []
        document.addEventListener('transitionend', event => {
            if (event.target.matches('#keep-entry-preview[data-glide] summary')) {
                window.endedGlideProperties.push(event.propertyName)
            }
        }, true)
        document.addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style')
            style.textContent = '#keep-entry-preview[data-glide] summary { transition: transform 1s linear, opacity 100ms linear !important; }'
            document.head.append(style)
        }, { once: true })
    })
    await fastFade.goto(url)
    await waitForMark(fastFade, 'keep:first-live-draw')
    await fastFade.locator(preview).waitFor({ state: 'detached' })
    assert.deepEqual(await fastFade.evaluate(() => window.endedGlideProperties), ['opacity'])
    assert.deepEqual(await fastFade.evaluate(() => window.landedKeeps), [], 'a fade that overtakes the glide is not a landing')
    await fastFade.close()

    const study = await open()
    await study.addInitScript(() => {
        const animate = Element.prototype.animate
        let startY
        Element.prototype.animate = function (frames, timing) {
            const animation = animate.call(this, frames, timing)
            if (this.matches('.shell-arrival-sun')) startY = this.getBoundingClientRect().y
            if (this.matches('#login')) {
                const sink = new DOMMatrix(frames[1].transform)
                sessionStorage.setItem('post-departure', JSON.stringify({
                    startY,
                    sunY: document.querySelector('.shell-arrival-sun').getBoundingClientRect().y,
                    visible: getComputedStyle(document.querySelector('.shell-arrival-desk')).opacity === '1',
                    down: Math.round(sink.f),
                    opacity: Number(frames[1].opacity),
                    sunMoving: document.querySelector('.shell-arrival-sun').getAnimations().some(a => a.playState === 'running'),
                }))
            }
            return animation
        }
        window.horizonPose = () => {
            const sun = document.querySelector('.shell-arrival-sun')
            const horizon = document.querySelector('.shell-arrival-horizon')
            const sky = document.querySelector('.shell-arrival-dawn')
            const { x, y, width } = sun.getBoundingClientRect()
            return [x, y, width, horizon.getBoundingClientRect().top].map(Math.round).concat([
                getComputedStyle(sun).opacity,
                getComputedStyle(horizon).opacity,
                getComputedStyle(sky, '::before').opacity,
                getComputedStyle(sky.firstElementChild).opacity,
            ])
        }
        if (location.pathname === '/welcome') {
            addEventListener('pagehide', () => {
                sessionStorage.setItem('settled-welcome', JSON.stringify(window.horizonPose()))
            }, { once: true })
        }
        addEventListener('pagereveal', event => {
            if (location.pathname !== '/shell') return
            sessionStorage.setItem('cut-transition', JSON.stringify({
                supported: CSS.supports('at-rule(@view-transition)'),
                fired: !!event.viewTransition,
            }))
        })
    })
    const releaseStudy = await gateEditor(study)
    try {
        await study.goto(target.origin)
        await study.locator('a[href="/welcome"]').first().click()
        await study.waitForURL(new URL('/welcome', url).href)
        await study.locator('[data-phx-main].phx-connected').waitFor({ state: 'attached' })
        const studyName = study.locator('#boot [name="username"]')
        assert.equal(await study.locator('#login > span').textContent(), 'welcome to the shell')
        assert.equal(await study.locator('#login > div.absolute').count(), 4, 'four corners bracket the post')
        assert.equal(await studyName.getAttribute('placeholder'), 'enter your name')
        assert.match(await studyName.evaluate(el => getComputedStyle(el).fontFamily), /FiraCode/)
        assert.equal(await study.getByRole('button', { name: 'Enter the shell' }).locator('svg').count(), 1)
        assert.equal(await study.locator('#pAACLOnr9').evaluate(el => getComputedStyle(el).animationName), 'buildUp')
        assert.equal(await study.locator(splash).evaluate(el => getComputedStyle(el).opacity), '0', 'Helios waits for login')
        await studyName.fill('Evening Hand')
        await Promise.all([study.waitForURL(bareURL, { waitUntil: 'commit' }), studyName.press('Enter')])
        await study.locator(`${splash}[data-phase=assembly]`).waitFor()
        const { last, first, post, cut, seated, riseAnims } = await study.evaluate(() => ({
            last: JSON.parse(sessionStorage.getItem('settled-welcome')),
            first: window.horizonPose(),
            post: JSON.parse(sessionStorage.getItem('post-departure')),
            cut: JSON.parse(sessionStorage.getItem('cut-transition')),
            seated: document.documentElement.hasAttribute('data-arrival-seated'),
            riseAnims: document.querySelector('.shell-arrival-rise')?.getAnimations().length ?? 0,
        }))
        assert.equal(seated, true, 'welcome -> shell marks the document seated before body parses')
        assert.equal(riseAnims, 0, 'welcome -> shell does not replay the direct-visit inhale')
        assert.deepEqual(last, first, 'sun, horizon and sky match across the document cut')
        assert.ok(post?.sunY > post?.startY && post.visible, 'the sun travels from the logo to the visible horizon')
        assert.ok(post && post.down > 0 && post.opacity === 0 && !post.sunMoving,
            'the welcome post sinks below the horizon after Helios rests')
        if (cut?.supported) assert.equal(cut.fired, true, 'the cut rides a view transition, not a repaint')
    } finally {
        releaseStudy()
    }
    await study.locator('#lefthird .cm-content').waitFor()
    assert.equal(await study.locator('#change-name').inputValue(), 'Evening Hand')
    await study.goto(new URL('/welcome', url).href, { waitUntil: 'commit' })
    await study.waitForURL(bareURL)
    assert.equal(await study.locator('#change-name').inputValue(), 'Evening Hand', 'a returning hand crosses without a second login')
    await study.close()

    console.log(JSON.stringify({ previewPaint, marks, videoRequests }))
} finally {
    await browser.close()
}
