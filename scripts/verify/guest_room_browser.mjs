import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

async function draw(page, source) {
    await page.locator('#runenv .cm-content').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(source)
}

async function openPaper(page, name, ink) {
    await page.getByRole('button', { name: `open ${name}'s window` }).click()
    await page.locator('#outerenv .cm-line').filter({ hasText: `color ${ink}` }).waitFor()
    return page.getByRole('button', { name: `Follow ${name}`, exact: true })
}

async function pointTogether(author, reader) {
    const fan = readFileSync(new URL('../play/rungs/half-a-flower.plang', import.meta.url), 'utf8').trim()
    const answer = fan.replace('rt 0', 'rt 180').replace('coral', 'turquoise')
    await Promise.all([draw(author, answer), draw(reader, fan)])
    const [followReader, followAuthor] = await Promise.all([
        openPaper(author, 'ppman', 'coral'), openPaper(reader, 'antoine', 'turquoise'),
    ])
    const see = (page, text) => page.locator('#outerenv .cm-peer-line').filter({ hasText: text }).waitFor()
    await followAuthor.click()
    await author.keyboard.press('Control+Home')
    assert.equal(await author.locator('#shell-attendance').evaluate(el => el.classList.contains('is-core')), true)
    await see(reader, 'rt 180')
    await author.locator('#runenv .cm-content').getByText('fw', { exact: true }).click()
    await see(reader, 'fw 11')
    assert.equal(await followAuthor.getAttribute('aria-pressed'), 'true')

    const number = reader.locator('#runenv .cm-content').getByText('11', { exact: true })
    const { x, y, width, height } = await number.boundingBox()
    await reader.mouse.move(x + width / 2, y + height / 2)
    await reader.mouse.down()
    await reader.mouse.move(x + width / 2 + 24, y + height / 2, { steps: 3 })
    await reader.locator('#runenv .cm-number-scrub-ghost').waitFor()
    assert.equal(await followAuthor.getAttribute('aria-pressed'), 'false')
    await author.locator('#outerenv .cm-line').filter({ hasText: 'fw 11' }).waitFor()
    await reader.keyboard.press('Escape')
    await reader.mouse.up()
    await number.waitFor()

    await followReader.click()
    await reader.keyboard.press('Control+Home')
    await see(author, 'rt 0')
    assert.equal(await followReader.getAttribute('aria-pressed'), 'true')
    assert.equal(await followAuthor.getAttribute('aria-pressed'), 'false')
}

try {
    const [a, b] = await Promise.all(['antoine', 'ppman'].map(join))
    const before = await seats(a)
    assert.deepEqual(await seats(b), before)
    await pointTogether(a, b)
    await b.reload()
    assert.deepEqual(await seats(b), before)
    assert.deepEqual(await seats(a), before)
    console.log(`Two fresh ${signed ? 'journal' : 'guest'} seats trade turns on Half a flower and survive reload.`)
} finally {
    await browser.close()
}
