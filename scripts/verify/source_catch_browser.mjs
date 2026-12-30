// Live shell witness: the line catches the drawing, not the Hand.
import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://localhost:4000'
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(new URL('/shell?perf=1', base).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    await page.waitForFunction(() => window.__probe && document.querySelector('.cm-catchNumbers'))
    await page.locator('.cm-content:visible').evaluate(editor => {
        editor.focus()
        document.execCommand('selectAll')
        assertInsert('let B\nlet V = [120, B.x, 0]\nfw 30\nwait 3\nfw 60\nwait 0.6\nfw (40 + B.x)')
        function assertInsert(source) {
            if (!document.execCommand('insertText', false, source)) throw Error('editor refused the fixture')
        }
    })
    const dock = page.locator('#core-source-catch')
    await page.locator('#core-sill').getByRole('button', { name: 'Pause', exact: true }).waitFor()
    await page.locator('.cm-lineNumbers:visible .cm-gutterElement').getByText('5', { exact: true }).click()
    await page.mouse.move(720, 450)
    await page.locator('.cm-catchNumbers .cm-catch-armed').waitFor()
    const armed = await page.evaluate(() => {
        const el = document.querySelector('.cm-catchNumbers .cm-catch-armed')
        const style = getComputedStyle(el)
        return { color: style.color, shadow: style.textShadow, weight: style.fontWeight }
    })
    assert.equal(armed.shadow, 'none', 'an armed breakpoint is poised bone, never a burning lamp')
    assert.equal(Number(armed.weight), 700, 'weight marks the armed line number without chrome')
    try { await page.locator('.cm-catchNumbers .cm-catch-hit').waitFor({ timeout: 13000 }) }
    catch (err) {
        const snapshot = await page.evaluate(() => ({
            dock: document.querySelector('#core-source-catch').textContent,
            simMs: window.__probe.read().simMs,
            next: window.__probe.read().ambients.map(a => [a.name, a.resumeAt, a.done, a.error?.message]),
        }))
        throw new Error(`No catch: ${JSON.stringify(snapshot)}; ${errors.join('; ')}`, { cause: err })
    }
    const read = () => page.evaluate(() => {
        const world = window.__probe.read()
        const root = world.ambients.find(a => a.address === world.children[0])
        const b = world.ambients.find(a => a.name === 'B')
        return { id: root?.id, head: root?.transform.pos[0], turn: root?.transform.rot.w, b: b?.transform.pos[0], simMs: world.simMs, done: world.done }
    })
    const stopped = await read()
    await page.locator('.cm-line.cm-catch-flash').waitFor()
    assert.equal(await page.locator('#core-sill').evaluate(el => el.classList.contains('is-caught')), true)
    const light = await page.evaluate(() => ({
        number: getComputedStyle(document.querySelector('.cm-catchNumbers .cm-catch-hit')).color,
        numberShadow: getComputedStyle(document.querySelector('.cm-catchNumbers .cm-catch-hit')).textShadow,
        needle: getComputedStyle(document.querySelector('#core-sill .sill-head')).stopColor,
        dial: getComputedStyle(document.querySelector('#core-sill')).color,
        light: getComputedStyle(document.querySelector('#core-sill .sill-tail')).stopColor,
        wash: getComputedStyle(document.querySelector('.cm-line.cm-catch-flash')).backgroundImage,
        flash: getComputedStyle(document.querySelector('.cm-line.cm-catch-flash')).animationName,
    }))
    assert.notEqual(armed.color, light.number, 'armed (bone detent) and hit (sun ignition) wear distinct materials')
    assert.notEqual(light.numberShadow, 'none', 'only a hit breakpoint ignites with live bloom on dark')
    assert.equal(light.number, light.needle, 'one amber for the number and the ring')
    assert.equal(light.dial, light.number, 'the whole dial takes the catch light')
    assert.notEqual(light.light, light.number, 'the tail behind it fades, as the study drew it')
    assert.notEqual(light.wash, 'none')
    assert.equal(light.flash, 'none', 'reduced motion retains the wash without flashing')
    // Paper carries a catch as ink density: zero shadow, zero corona haze, and the caught
    // ring keeps --sill-live rather than falling back to resting bone.
    const paperCatch = await page.evaluate(() => {
        const prev = document.documentElement.dataset.theme
        document.documentElement.dataset.theme = 'light'
        try {
            const hit = getComputedStyle(document.querySelector('.cm-catchNumbers .cm-catch-hit'))
            const time = getComputedStyle(document.querySelector('#core-sill .sill-time'))
            const action = getComputedStyle(document.querySelector('#core-sill .sill-action'))
            return {
                number: hit.color,
                numberShadow: hit.textShadow,
                timeShadow: time.textShadow,
                actionFilter: action.filter,
                needle: getComputedStyle(document.querySelector('#core-sill .sill-head')).stopColor,
                corona: getComputedStyle(document.querySelector('#core-sill .sill-corona')).opacity,
            }
        } finally {
            if (prev === undefined) delete document.documentElement.dataset.theme
            else document.documentElement.dataset.theme = prev
        }
    })
    assert.equal(paperCatch.numberShadow, 'none', 'paper emits no shadow on a caught line number')
    assert.equal(paperCatch.timeShadow, 'none', 'paper emits no shadow on caught elapsed time')
    assert.equal(paperCatch.actionFilter, 'none', 'paper emits no drop-shadow on the caught action')
    assert.equal(paperCatch.corona, '0', 'paper carries zero corona haze on catch')
    assert.equal(paperCatch.needle, paperCatch.number, 'paper caught ring takes sun ink, not resting bone')
    assert.equal(stopped.head, 30, 'the line has not executed yet')
    assert.equal(await page.locator('#core-sill .sill-time > span').textContent(), '3.0', 'the dial marks the caught instant')
    const point = await page.evaluate(() => window.__probe.project([0, 0, 0]))
    assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.y))
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    try {
        assert.equal(await page.evaluate(() => window.__probe.read().held), 'B', 'the live point takes the hand')
        await page.mouse.move(point.x + 30, point.y, { steps: 6 })
    } finally { await page.mouse.up() }
    const moved = await read()
    assert.notEqual(moved.b, stopped.b, 'the actual Hand changes the point while caught')
    assert.equal(moved.simMs, stopped.simMs)
    assert.equal(moved.head, stopped.head)
    assert.equal(await dock.textContent(), 'Caught line 5')
    const number = n => page.locator('.cm-catchNumbers .cm-gutterElement:visible').getByText(String(n), { exact: true })
    // Lifting the breakpoint lifts the only reason execution was stopped.
    await number(5).click()
    await page.locator('.cm-catchNumbers .cm-catch-armed').waitFor({ state: 'detached' })
    await page.waitForFunction(() => window.__probe.read().done)
    const finished = await read()
    assert.equal(finished.id, stopped.id, 'lifting the breakpoint continues the incarnation')
    assert.ok(Math.abs(finished.head - (130 + moved.b)) < 1e-6, 'the remaining stroke uses the new Hand input')
    assert.equal(await page.locator('#core-sill').evaluate(el => el.classList.contains('is-caught')), false)
    const stable = await read()
    const text = await page.locator('.cm-content:visible').textContent()
    await number(4).click() // wait 3 is a breakpoint too
    await page.locator('.cm-catchNumbers .cm-catch-armed').filter({ hasText: /^4$/ }).waitFor()
    const untouched = await read()
    assert.equal(untouched.id, stable.id, 'setting a breakpoint does not replace the drawing')
    assert.equal(untouched.done, true, 'setting a breakpoint does not restart the drawing')
    assert.equal(await page.locator('.cm-content:visible').textContent(), text, 'the gutter never edits the source')
    await page.locator('#core-sill').getByRole('button', { name: 'Restart from beginning' }).click()
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^4$/ }).waitFor()
    assert.ok((await read()).head < 100, 'the wait and its suffix have not run')
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^4$/ }).click()
    await page.waitForFunction(() => window.__probe.read().done)
    const afterWait = await read()
    await number(3).click()
    await page.locator('.cm-catchNumbers .cm-catch-armed').filter({ hasText: /^3$/ }).waitFor()
    assert.equal((await read()).id, afterWait.id, 'setting a breakpoint does not start a new run')
    await page.locator('#core-sill').getByRole('button', { name: 'Restart from beginning' }).click()
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^3$/ }).waitFor()
    assert.equal(await dock.textContent(), 'Caught line 3')
    const restarted = await read()
    assert.notEqual(restarted.id, stopped.id)
    assert.equal(restarted.head, 0, 'the selected turn has not run')
    await page.locator('#core-sill').getByRole('button', { name: 'Play', exact: true }).click()
    await page.waitForFunction(() => window.__probe.read().done)
    assert.equal(await page.locator('.cm-catchNumbers .cm-catch-armed').filter({ hasText: /^3$/ }).textContent(), '3',
        'Play keeps the breakpoint for the next run')

    // The selected turn must not share its instant with the suffix it precedes.
    await page.locator('.cm-content:visible').evaluate(editor => {
        editor.focus()
        document.execCommand('selectAll')
        document.execCommand('insertText', false, 'wait 1\nrt 90\nfw 100')
    })
    await page.waitForFunction(id => {
        const world = window.__probe.read()
        const root = world.ambients.find(a => a.address === world.children[0])
        return root && root.id !== id && world.done
    }, restarted.id)
    await number(2).click()
    await page.locator('.cm-catchNumbers .cm-catch-armed').filter({ hasText: /^2$/ }).waitFor()
    await number(3).click()
    await page.waitForFunction(() => document.querySelectorAll('.cm-catchNumbers .cm-catch-armed').length === 2)
    await page.locator('#core-sill').getByRole('button', { name: 'Restart from beginning' }).click()
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^2$/ }).waitFor()
    const turn = async () => (await read()).turn
    assert.equal(await turn(), 1, 'rt 90 has not run at the breakpoint')
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^2$/ }).click()
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^3$/ }).waitFor()
    assert.notEqual(await turn(), 1)
    assert.equal((await read()).head, 0)
    await number(3).click()
    await page.waitForFunction(() => window.__probe.read().done)
    assert.notEqual(await turn(), 1, 'lifting the breakpoint runs the turn once')

    // An uncatchable line (loop header) wears room shadow and explains itself on hover.
    const prevId = (await read()).id
    await page.locator('.cm-content:visible').evaluate(editor => {
        editor.focus()
        document.execCommand('selectAll')
        document.execCommand('insertText', false, 'loop 2 do\n  wait 0.4\n  fw 30\nend')
    })
    await page.waitForFunction(id => {
        const w = window.__probe.read()
        const root = w.ambients.find(a => a.address === w.children[0])
        return root && root.id !== id && w.done
    }, prevId)
    await number(1).click()
    await page.mouse.move(720, 450)
    await page.locator('.cm-catchNumbers .cm-catch-unavailable').filter({ hasText: /^1$/ }).waitFor()
    const unavailable = await page.evaluate(() => {
        const el = document.querySelector('.cm-catchNumbers .cm-catch-unavailable')
        const probe = document.createElement('span')
        probe.style.color = 'var(--sill-cold)'
        document.body.appendChild(probe)
        const cold = getComputedStyle(probe).color
        probe.remove()
        return {
            title: el.querySelector('span')?.title ?? null,
            color: getComputedStyle(el).color,
            cold,
            dock: document.querySelector('#core-source-catch')?.textContent ?? null,
        }
    })
    assert.equal(unavailable.title, 'No catchable command on this line', 'unavailable line keeps its explanatory tooltip')
    assert.equal(unavailable.dock, 'No catchable command on line 1', 'unavailable line announces its refusal')
    assert.equal(unavailable.color, unavailable.cold, 'unavailable site wears room shadow (--sill-cold)')
    await number(1).click()
    const loopId = (await read()).id
    await page.locator('.cm-content:visible').evaluate(editor => {
        editor.focus()
        document.execCommand('selectAll')
        document.execCommand('insertText', false, 'fw 100\nrt 90\nfw 100\nfw 100')
    })
    await page.waitForFunction(id => {
        const world = window.__probe.read()
        return world.done && world.ambients.find(a => a.address === world.children[0])?.id !== id
    }, loopId)
    await number(2).click()
    await page.locator('#core-sill').getByRole('button', { name: 'Restart from beginning' }).click()
    await page.locator('.cm-catchNumbers .cm-catch-hit').filter({ hasText: /^2$/ }).waitFor()
    assert.equal(await page.locator('#core-sill .sill-time').textContent(), 'Step 2')
    assert.equal(await page.locator('#core-sill .sill-rail-wrap').isVisible(), false)
    assert.deepEqual(errors, [])
    console.log({ stopped, moved, finished })
} finally { await browser.close() }
