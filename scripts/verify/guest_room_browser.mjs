import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = new URL(process.argv[2] ?? 'http://paperland.test:4000')
const signed = process.argv.includes('--signed')
const clan = `Guest_${Date.now()}`
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--host-resolver-rules=MAP paperland.test 127.0.0.1', '--enable-unsafe-swiftshader'],
})

async function join(name) {
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => console.error(error.message))
    await page.route(url => url.origin !== base.origin, route => route.abort())
    await page.goto(new URL(`/welcome?clan=${clan}`, base).href)
    assert.deepEqual(await page.evaluate(() => [isSecureContext, !!crypto.subtle]), [signed, signed],
        'use --signed on localhost or HTTPS; otherwise use a non-loopback HTTP origin')
    await page.waitForSelector('.phx-connected #boot')
    await page.fill('#boot input[name=username]', name)
    await page.press('#boot input[name=username]', 'Enter')
    await page.waitForURL(url => url.pathname === '/shell')
    return page
}

async function seats(page) {
    const strip = page.locator('#disciple_panels [data-disciple]')
    await strip.nth(1).waitFor()
    const badge = page.locator('#session-tools').getByText('live only', { exact: true })
    await badge.waitFor({ state: signed ? 'detached' : 'visible' })
    const rows = await strip.evaluateAll(buttons => buttons.map(b => [
        b.querySelector('.name').textContent.trim(), b.getAttribute('phx-value-addr'),
    ]).sort())
    assert.deepEqual(rows.map(([name]) => name), ['antoine', 'ppman'])
    for (const [, addr] of rows) {
        const prefix = `class:shell:${clan}:`
        assert.ok(addr.startsWith(prefix))
        assert.match(addr.slice(prefix.length), signed ? /^[0-9a-f]{64}$/ : /^guest-[\w-]{43}$/)
    }
    assert.notEqual(rows[0][1], rows[1][1])
    return rows
}

try {
    const [a, b] = await Promise.all(['antoine', 'ppman'].map(join))
    const before = await seats(a)
    assert.deepEqual(await seats(b), before)
    await b.reload()
    assert.deepEqual(await seats(b), before)
    assert.deepEqual(await seats(a), before)
    console.log(`Two fresh ${signed ? 'journal' : 'guest'} seats see each other and survive reload.`)
} finally {
    await browser.close()
}
