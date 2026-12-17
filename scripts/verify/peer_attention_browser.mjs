import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://127.0.0.1:4000'
const addr = 'peer-attention-fixture'
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
try {
    const viewport = process.argv[3] === 'narrow' ? { width: 390, height: 844 } : { width: 1280, height: 900 }
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(url => url.origin !== new URL(base).origin, route => route.abort())
    page.setDefaultTimeout(8000)
    await page.goto(new URL('/shell?perf=1', base).href, { waitUntil: 'commit' })
    await page.waitForFunction(() => window.__probe && document.querySelector('#runenv .cm-editor'))
    await page.addStyleTag({ content: 'body > div[data-raw] { pointer-events: none !important; }' })

    const read = () => page.evaluate(() => ({
        place: window.__probe.read().attendance,
        core: getComputedStyle(document.querySelector('#runenv')).opacity,
        outer: getComputedStyle(document.querySelector('#outerenv .cm-editor')).opacity,
        cues: window.__probe.profileState().cueKeys.filter(k => k.endsWith('-walk-lamp')),
        ghostCount: window.__probe.read().leasedGhosts,
    }))
    const state = (place, ...cues) => page.waitForFunction(({ place, cues }) => {
        if (window.__probe.read().attendance !== place) return false
        const keys = window.__probe.profileState().cueKeys.filter(k => k.endsWith('-walk-lamp'))
        return keys.join() === cues.join()
    }, { place, cues }, { timeout: 6000 }).catch(async error => {
        throw new Error(`expected ${place}: ${cues.join()}; got ${JSON.stringify(await read())}`, { cause: error })
    })
    const attend = line => page.evaluate(({ addr, line }) => {
        window.dispatchEvent(new CustomEvent('phx:outerAttend', { detail: { addr, attend: { line } } }))
    }, { addr, line })
    const core = page.locator('#runenv .cm-content')
    const outer = page.locator('#outerenv .cm-content')
    const circle = page.getByRole('button', { name: 'Follow Ada', exact: true })
    const scroll = () => outer.evaluate(el => el.closest('.cm-scroller').scrollTop)

    await core.evaluate((el, text) => {
        el.focus()
        document.execCommand('selectAll')
        if (!document.execCommand('insertText', false, text)) throw Error('editor refused')
    }, 'fw 16\nrt 90\nfw 9')
    await core.press('Control+Home')
    await core.press('ArrowDown')
    await state('coreshell', 'core-walk-lamp')
    await page.evaluate(({ addr, source }) => {
        window.dispatchEvent(new CustomEvent('phx:seeOuterShell', { detail: {
            addr, source, origin_name: 'Ada', view: 'watch', state: 'success', attend: { line: 2 },
        } }))
    }, { addr, source: Array.from({ length: 80 }, (_, i) => i % 2 ? 'fw 3' : 'rt 15').join('\n') })
    await circle.waitFor()
    await state('coreshell', 'core-walk-lamp')
    assert.equal((await read()).outer, '0.76')
    assert.equal(await circle.getAttribute('aria-pressed'), 'false')
    assert.equal(await circle.getAttribute('data-dir'), null)
    const dot = await circle.boundingBox()
    const line = await outer.locator('.cm-peer-line').boundingBox()
    assert.ok(Math.abs(dot.y + dot.height / 2 - line.y - line.height / 2) < 3, 'the visible control is beside the line')
    assert.ok(dot.width >= 24 && dot.height >= 24, 'the circle is a usable pointer target')

    await circle.focus()
    await circle.press('Space')
    await state('outershell', 'outer-walk-lamp')
    assert.equal(await circle.getAttribute('aria-pressed'), 'true')
    assert.equal(await circle.textContent(), 'Follow Ada', 'the keyboard stop affordance is text, not a circle')
    assert.notEqual(await circle.evaluate(el => getComputedStyle(el).opacity), '0', 'keyboard focus stays visible')
    assert.equal((await read()).core, '0.76')
    assert.equal((await read()).ghostCount, 0)
    assert.equal(await page.locator('#outerenv').getAttribute('data-outer-state'), 'ok', 'keyboard follow does not open a draft')

    await circle.press('Enter')
    await state('outershell')
    assert.equal(await circle.getAttribute('aria-pressed'), 'false')
    const top = await scroll()
    await attend(70)
    await page.waitForFunction(() => document.querySelector('.cm-peer-firefly')?.dataset.dir === 'below')
    assert.equal(await scroll(), top, 'peer movement alone does not chase')
    await circle.click()
    await state('outershell', 'outer-walk-lamp')
    await page.waitForFunction(() => !document.querySelector('.cm-peer-firefly')?.hasAttribute('data-dir'))
    assert.ok(await scroll() > top, 'the same control at the edge goes to the peer')
    const quiet = await circle.evaluate(el => {
        const style = getComputedStyle(el)
        return [style.opacity, style.pointerEvents]
    })
    assert.deepEqual(quiet, ['0', 'none'], 'following removes the circle from the picture and hit-test')
    const paint = await outer.locator('.cm-peer-line').evaluate(el => ({
        image: getComputedStyle(el).backgroundImage,
        editor: el.closest('.cm-editor').className,
    }))
    assert.match(paint.image, /linear-gradient/, `the followed line carries the cue (${paint.editor})`)

    await outer.hover()
    await page.mouse.wheel(0, -250)
    await page.waitForFunction(() => document.querySelector('.cm-peer-firefly')?.getAttribute('aria-pressed') === 'false')
    await state('outershell')
    await circle.click()
    await state('outershell', 'outer-walk-lamp')
    await page.waitForFunction(() => !document.querySelector('.cm-peer-firefly')?.hasAttribute('data-dir'))

    await outer.locator('.cm-peer-line').click({ position: { x: 14, y: 6 } })
    assert.equal(await circle.getAttribute('aria-pressed'), 'false', 'the text stays an ordinary caret target')
    await circle.click()
    await state('outershell', 'outer-walk-lamp')

    await core.click()
    await page.waitForFunction(() => window.__probe.read().attendance === 'coreshell')
    assert.equal(await circle.getAttribute('aria-pressed'), 'false')
    const held = await scroll()
    await attend(2)
    await page.waitForFunction(() => document.querySelector('.cm-peer-firefly')?.dataset.dir === 'above')
    assert.equal(await scroll(), held, 'CoreShell handoff stops peer-driven scrolling immediately')
    assert.ok(!(await read()).cues.includes('outer-walk-lamp'))
    await outer.locator('.cm-line:visible').filter({ hasText: 'fw 3' }).last().click()
    await state('outershell', 'outer-walk-lamp')
    assert.equal(await circle.getAttribute('aria-pressed'), 'false', 'reading OuterShell does not follow automatically')
    assert.deepEqual(errors, [])
    console.log('Peer attention: inline and offscreen button, keyboard toggle, exclusive cues, and symmetric dimming verified.')
} finally {
    await browser.close()
}
