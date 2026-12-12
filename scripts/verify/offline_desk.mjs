import assert from 'node:assert/strict'
import { expect } from '../vendor/node_modules/@playwright/test/index.mjs'

export async function verifyOfflineDesk(page, shell, shared) {
    const context = page.context()
    const editor = page.locator('#lefthird .cm-content')
    const room = page.locator('[data-phx-main].phx-connected')
    const online = page.locator('html[data-conn=online]')
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(10000)

    const sw = await context.request.get(new URL('/sw.js', shell).href)
    assert.match(sw.headers()['cache-control'], /no-store/)
    assert.match(sw.headers()['content-type'], /javascript/)
    const video = /\/assets\/js\/video(?:-[a-f0-9]{32})?\.js/
    const failedVideo = context.waitForEvent('response', response => video.test(response.url()))
    await context.route(video, route => route.fulfill({ status: 503 }))
    const gate = Promise.withResolvers()
    let renewals = 0
    let visits = 0
    await page.route(shell, async route => {
        if (route.request().headers()['x-dojo-lv-id']) {
            renewals++
            await gate.promise
            return route.continue()
        }
        visits++
        const response = await route.fetch()
        const body = (await response.text()).replace(/name="csrf-token" content="[^"]+"/, 'name="csrf-token" content="expired"')
        await route.fulfill({ response, body })
    })
    await page.goto(shell)
    await editor.waitFor()
    const first = await editor.elementHandle()
    assert.equal(await editor.isEditable(), true)
    gate.resolve()
    await room.waitFor()
    await online.waitFor()
    assert.notEqual(await page.locator('meta[name="csrf-token"]').getAttribute('content'), 'expired')
    assert.equal(renewals, 1)
    assert.equal(visits, 1)
    assert.ok(await editor.evaluate((el, before) => el === before, first))
    await page.unroute(shell)

    await expect.poll(() => page.evaluate(async () => !!await caches.match('/shell'))).toBe(true)
    const offlineHTML = await page.evaluate(async () => (await caches.match('/shell')).text())
    assert.equal((await failedVideo).status(), 503)
    assert.match(offlineHTML, /name="csrf-token" content=""/)
    assert.match(offlineHTML, /data-phx-session=""/)
    assert.match(offlineHTML, /data-phx-static=""/)
    assert.doesNotMatch(offlineHTML, /id="keep-entry-preview"/)
    const cdp = await context.newCDPSession(page)
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    assert.deepEqual(installabilityErrors, [])
    const { boot, declared, cached, missing } = await page.evaluate(async () => {
        const paths = selector => [...document.querySelectorAll(selector)]
            .map(el => el.getAttribute('href') ?? el.getAttribute('src') ?? el.content)
        const desk = await caches.match('/shell')
        const graph = document.querySelector('meta[name="dojo-assets"]')
        const urls = graph.content.split(' ')
        const boot = paths('[phx-track-static], link[rel=modulepreload], meta[name=keep-journal-worker]').sort()
        const manifest = await (await fetch('/favicon/site.webmanifest')).json()
        const more = paths('link[rel~=icon], link[rel=apple-touch-icon], link[rel=manifest], meta[name=dojo-label-font], meta[name=dojo-video]')
        const missing = [...boot, ...more, ...manifest.icons.map(icon => icon.src)].filter(url => !urls.includes(url))
        return { boot, declared: graph.dataset.boot, cached: desk.headers.get('x-dojo-boot'), missing }
    })
    assert.equal(declared, boot.join(' '))
    assert.equal(cached, declared, 'the worker parsed the rendered boot set')
    assert.deepEqual(missing, [], 'the graph covers the boot and lazy bundles')
    assert.equal(await page.evaluate(async () =>
        !!await caches.match(document.querySelector('meta[name=dojo-video]').content)), false)
    await context.unroute(video)
    await page.goto(shared)
    await page.locator('#keep-entry-preview').waitFor()
    await expect.poll(() => page.evaluate(async () =>
        !!await caches.match(document.querySelector('meta[name=dojo-video]').content))).toBe(true)
    assert.ok(await page.locator('head meta[property="og:title"]').count())
    assert.equal(await page.evaluate(async () => (await caches.match('/shell')).text()), offlineHTML)

    const stamp = await page.locator('head').getAttribute('data-desk-template')
    assert.ok(stamp)
    await page.evaluate(async stamp => {
        const cache = await caches.open('dojo-desk-v1')
        const desk = await cache.match('/shell')
        const stale = (await desk.text()).replace(stamp, 'obsolete')
        await cache.put('/shell', new Response(stale, { headers: desk.headers }))
    }, stamp)
    await page.reload()
    await expect.poll(() => page.evaluate(async () => (await caches.match('/shell')).text()))
        .toContain(`data-desk-template="${stamp}"`)
    assert.doesNotMatch(await page.evaluate(async () => (await caches.match('/shell')).text()), /id="keep-entry-preview"/)

    await page.goto('about:blank')
    await page.setViewportSize({ width: 390, height: 700 })
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 600, downloadThroughput: 1_000_000, uploadThroughput: 500_000,
    })
    await page.goto(shell)
    const { paint, start, end } = await page.evaluate(() => ({
        paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        start: performance.getEntriesByType('navigation')[0].responseStart,
        end: performance.getEntriesByType('navigation')[0].responseEnd,
    }))
    assert.ok(end >= 390 && paint < end, `dawn ${paint}ms precedes the bounded tail ${end}ms`)
    await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    })

    await page.evaluate(() => {
        const session = JSON.parse(localStorage.getItem('session') || '{}')
        localStorage.setItem('session', JSON.stringify({ ...session, name: 'liu bai' }))
    })
    await context.setOffline(true)
    await context.clearCookies()
    await page.goto(shared)
    assert.equal(await page.locator('#keep-entry-preview').count(), 0, 'offline links cannot borrow a saved likeness')
    const journal = page.waitForEvent('worker', worker => worker.url().includes('/keep/journal.worker'))
    await page.goto(shell)
    await editor.waitFor()
    assert.ok(await (await journal).evaluate(() => !!self.indexedDB), 'the offline journal worker runs')
    assert.equal(await page.locator('#keep-entry-preview').count(), 0)
    assert.equal(await page.locator('meta[name="csrf-token"]').getAttribute('content'), '')
    await page.locator('#conn-dot[data-conn=offline]').waitFor()
    const box = page.locator('#sessionbox')
    assert.equal(await box.locator('#change-name').inputValue(), 'liu bai')
    assert.match(await box.textContent(), /PaperLand's shell/)
    assert.equal(await box.locator('a, .langpicker, [data-hotspot]').filter({ visible: true }).count(), 0)
    await box.locator('#toggle-deck').click()
    await expect(page.locator('#commanddeck')).toBeHidden()
    await box.locator('#toggle-deck').click()
    await expect(page.locator('#commanddeck')).toBeVisible()
    await box.locator('#riverbutton').click()
    await expect(page.locator('#keep-river')).toBeVisible()
    await box.locator('#riverbutton').click()
    await box.locator('#centering').click({ button: 'right' })
    await box.locator('#centered').click({ button: 'right' })
    await page.locator('#cmdicon-fw').click()
    await expect(editor).toContainText('fw')
    const field = page.locator('.deck-card:has(#cmdicon-fw) input').first()
    await field.fill('47')
    await field.press('Enter')
    await expect(editor).toContainText('fw 47')
    const draft = 'wait 0.5\nfd 42'
    await editor.fill(draft)
    await page.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span')?.textContent) >= 0.5)
    await page.reload()
    await editor.waitFor()
    assert.equal(await editor.innerText(), draft)
    const before = await editor.elementHandle()
    let attempts = 0
    await page.route(shell, route => {
        if (!route.request().headers()['x-dojo-lv-id']) return route.continue()
        attempts++
        if (attempts === 1) return route.fulfill({ status: 503 })
        return route.continue()
    })
    await context.setOffline(false)
    await room.waitFor()
    await online.waitFor()
    assert.equal(attempts, 2, 'a failed renewal retries without restarting the editor')
    await expect(box.locator('#change-name')).toHaveValue('liu bai')
    await expect(box.locator('#locale-picker-toggle')).toBeVisible()
    await box.locator('#toggle-deck').click()
    await expect(page.locator('#commanddeck')).toBeHidden()
    await box.locator('#toggle-deck').click()
    await page.unroute(shell)
    assert.ok(await editor.evaluate((el, prior) => el === prior, before))
    assert.equal(await editor.innerText(), draft)

    await page.route(shell, async route => {
        if (!route.request().headers()['x-dojo-lv-id']) return route.continue()
        const response = await route.fetch()
        const body = (await response.text()).replace('/assets/js/app', '/assets/js/app-new')
        await route.fulfill({ response, body })
    })
    await context.clearCookies()
    await page.evaluate(() => {
        document.querySelector('meta[name="csrf-token"]').content = 'expired'
        window.liveSocket.disconnect(() => window.liveSocket.connect())
    })
    await page.waitForFunction(() => document.querySelector('meta[name="csrf-token"]').content !== 'expired')
    await room.waitFor()
    await online.waitFor()
    await page.unroute(shell)
    assert.ok(await editor.evaluate((el, prior) => el === prior, before), 'asset drift alone does not block rejoin')
    await page.evaluate(() => {
        const live = window.liveSocket
        const params = live.params
        live.params = el => ({ ...params(el), dojo_room: 999 })
        live.disconnect(() => live.connect())
    })
    await page.locator('#conn-dot[title*="Update"]').waitFor()
    assert.ok(await editor.evaluate((el, prior) => el === prior, before))
    assert.equal(await editor.innerText(), draft)
    assert.equal(await page.evaluate(() => window.liveSocket.isConnected()), false)
    await page.locator('#desk-update').click()
    await online.waitFor()
    await editor.waitFor()
    assert.equal(await editor.innerText(), draft)
    assert.equal(await page.locator('#desk-update').isVisible(), false)

    const origin = new URL(shell).origin
    await context.setOffline(true)
    for (const path of ['/', '/welcome']) {
        await page.goto(origin + path)
        await editor.waitFor()
        assert.equal(page.url(), shell, `${path} opens the parked desk at its own URL`)
        assert.equal(await page.locator('meta[name="csrf-token"]').getAttribute('content'), '')
    }
    const refusal = await page.goto(`${origin}/shell/update`).then(() => 'answered', () => 'network')
    assert.equal(refusal, 'network', 'a refusal stays outside the cache')
    await context.setOffline(false)
    assert.deepEqual(errors, [])
    await page.close()
    console.log({ firstByte: Math.round(start), dawnPaint: paint, tail: Math.round(end), installabilityErrors, renewals, offlineBoots: 4 })
    assert.ok(paint < 100, `dawn took ${paint}ms`)
}
