// Exercise the live editor, compositor, and actual Helios together.
// Run against a dev server: node scripts/verify/sill_browser.mjs [base URL]
import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'
import { parseArgs } from 'node:util'
import { withFlow } from '../play/flow.mjs'

const { positionals: [base = 'http://localhost:4000'], values: options } = parseArgs({
    allowPositionals: true, options: {
        watch: { type: 'boolean' }, flow: { type: 'boolean' }, paper: { type: 'boolean' }, narrow: { type: 'boolean' },
        target: { type: 'string', multiple: true },
    },
})
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})

async function open(options, probe = true) {
    const page = await browser.newPage(options)
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(new URL(probe ? '/shell?perf=1' : '/shell', base).href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForFunction(probe => (!probe || window.__probe) && document.querySelector('#core-sill .sill-dial'), probe)
    // Colours are compared by the channels a browser paints, never by notation: one
    // gold written as hex, rgb or oklch is one gold; an unresolved token is not.
    await page.evaluate(() => {
        window.__sillPhase = el => el?.className.match(/\bis-(running|paused|finished|fault)\b/)?.[1] ?? null
        window.__paint = color => {
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 1
            const context = canvas.getContext('2d')
            context.fillStyle = '#000'
            context.fillStyle = color
            context.fillRect(0, 0, 1, 1)
            return [...context.getImageData(0, 0, 1, 1).data].join()
        }
    })
    return { page, errors }
}

async function edit(page, source) {
    await page.locator('.cm-content:visible').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(source)
}

// The channels each lamp resolves to in the built theme: the acknowledgement gold, the
// same gold at paper's ink density, and the room's shadow a waiting verb wears. A token
// that fails to resolve paints black. A finished play wears TWO lights, never one.
const GOLD = 'rgb(254, 230, 133)'        // ack-core, the dark room's completion
const GOLD_INK = 'rgb(111, 92, 0)'       // ack-core × .52/.86: what paper's ground can hold
const COLD = 'rgb(147, 135, 153)'        // --sill-cold: the ground's hue, lifted

async function verifyFinishLight(page, { reduced = false } = {}) {
    // A finished play has TWO lights and must never wear one for both: the ring settles to
    // the completion gold — as much of it as this ground can hold — while the just-woken
    // Restart takes the very sun the glyph beside it wears.
    const paper = await page.evaluate(() => document.documentElement.dataset.theme === 'light')
    const gold = await page.evaluate(color => window.__paint(color), paper ? GOLD_INK : GOLD)
    await page.waitForFunction(gold => {
        const sill = document.querySelector('#core-sill.is-finished')
        const head = sill?.querySelector('.sill-head')
        const winder = sill?.querySelector('.sill-winder:enabled')
        const glyph = document.querySelector('#nerve-hud .nerve-helios .nerve-msg')
        const paint = window.__paint
        return head && winder && glyph && paint(getComputedStyle(head).stopColor) === gold &&
            paint(getComputedStyle(winder).color) === paint(getComputedStyle(glyph).color)
    }, gold)
    const haze = page.locator('#core-sill .sill-corona')
    assert.equal(await haze.evaluate(el => getComputedStyle(el).animationName),
        reduced ? 'none' : 'sill-settle', 'the finish cue only blooms when motion is allowed')
}

async function verifyBottomLayout(page, { stacked }) {
    const { empty, open, tall, closed, viewportBottom } = await page.locator('#disciple_panels').evaluate(strip => {
        const stack = document.querySelector('.core-instruments')
        const flag = document.querySelector('#pane-state')
        const read = () => ({ stack: stack.getBoundingClientRect().toJSON(), strip: strip.getBoundingClientRect().toJSON() })
        // Isolate layout from room presence; restore the live nodes and flag before yielding.
        const original = [...strip.childNodes]
        const wasOpen = flag.classList.contains('pane-open')
        const seat = document.createElement('button')
        seat.className = 'win'
        seat.dataset.disciple = ''
        try {
            flag.classList.add('pane-open')
            strip.replaceChildren()
            const empty = read()
            strip.append(seat)
            const open = read()
            seat.style.height = '150px'
            const tall = read()
            flag.classList.remove('pane-open')
            return { empty, open, tall, closed: read(), viewportBottom: innerHeight }
        } finally {
            strip.replaceChildren(...original)
            flag.classList.toggle('pane-open', wasOpen)
        }
    })
    assert.equal(empty.strip.height, 0, 'an empty strip does not occupy a row')
    assert.equal(closed.strip.height, 0, 'a closed strip does not occupy a row')
    assert.equal(empty.stack.bottom, closed.stack.bottom)
    assert.ok(viewportBottom - empty.stack.bottom <= 24, 'the stack rests near the bottom without a strip')
    assert.ok(open.stack.left > 0 && open.stack.left < open.strip.left, 'the stack stays on the left')
    assert.ok(tall.strip.height > open.strip.height)
    if (stacked) {
        assert.ok(open.stack.bottom <= open.strip.top, 'the stack clears the open strip')
        assert.equal(open.strip.top - open.stack.bottom, tall.strip.top - tall.stack.bottom,
            'the stack tracks the strip’s actual height')
    } else {
        assert.ok(open.stack.right <= open.strip.left, 'the stack fits beside the strip')
        assert.equal(open.stack.bottom, open.strip.bottom, 'wide screens share the bottom edge')
        assert.equal(open.stack.bottom, tall.stack.bottom)
    }
}

async function verifyWatch() {
    const viewport = options.narrow ? { width: 390, height: 844 } : { width: 1000, height: 690 }
    const { page, errors } = await open({ viewport }, false)
    page.setDefaultTimeout(12000)
    if (options.paper) await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    const targets = {
        expression: '.cm-witness-term', answer: 'button.cm-witness-lens', input: '.cm-witness-input',
        current: '.cm-witness-now', previous: '.cm-witness-before',
        sill: '#core-sill', dial: '#core-sill .sill-dial', ruler: '#core-sill .sill-rail', editor: '.cm-editor',
        ...Object.fromEntries((options.target ?? []).map(selector => [selector, selector])),
    }
    await withFlow(page, { out: options.flow && 'tmp/flows', targets }, mark => watchJourney(page, errors, mark))
    await page.close()
    console.log('Live watch: late start, pause, step, edit, compare, play, return and release passed.')
}

async function watchJourney(page, errors, mark) {
    const sill = page.locator('#core-sill')
    const rail = sill.locator('.sill-rail')
    const dial = sill.locator('.sill-dial')
    const button = page.locator('button.cm-witness-lens')
    const pin = async () => Number(await rail.getAttribute('aria-valuenow'))
    const input = async () => Number((await button.locator('.cm-witness-input').innerText()).split('=')[1])
    const reading = async () => {
        const pair = await button.locator('.cm-witness-before, .cm-witness-now').allTextContents()
        assert.deepEqual(await rail.locator('.sill-rail-before, .sill-rail-now').allTextContents(), pair)
        const missed = await button.evaluate(el => {
            const cells = [el, ...el.querySelectorAll('.cm-witness-before, .cm-witness-now, .cm-witness-input')]
            return cells.filter(cell => {
                const { left, right, top, height } = cell.getBoundingClientRect()
                return [left + 2, (left + right) / 2, right - 2].some(x =>
                    !el.contains(document.elementFromPoint(x, top + height / 2)))
            }).map(cell => cell.className)
        })
        assert.deepEqual(missed, [], 'both readings and their input must be reachable')
        return pair
    }
    const walk = 'fn x 0\nloop 360 do\n  fw 50sin[x]\n  rt 3\n  fn x x+1\n  wait 1/24\nend'
    await edit(page, 'wait 30')
    await page.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span').textContent) >= 1)
    await edit(page, walk)
    await page.waitForFunction(() => {
        const s = document.querySelector('#core-sill.is-running')
        const t = Number(s?.querySelector('.sill-time span').textContent)
        return t > 0 && t < 1
    })
    await mark('Walking')
    await dial.click()
    await page.locator('#core-sill.is-paused').waitFor()
    await page.locator('.cm-content:visible').getByText('fw', { exact: true }).click()
    await button.waitFor()
    const resting = await button.boundingBox()
    await mark('Pause on distance')
    await button.click()
    const initial = await input()
    assert.deepEqual(await button.boundingBox(), resting, 'taking hold must not move the answer')
    if (!options.narrow) assert.ok(resting.height < 40, 'room for the answer and input on one line')
    await mark('Hold the answer')
    await rail.press('ArrowRight')
    await page.waitForFunction(x => document.querySelector('.cm-witness-input')?.textContent.trim() === 'x = ' + x, initial + 1)
    const at = await pin()
    assert.ok(Math.abs(at - (initial + 1) / 24) < 1e-9, 'the ruler counts from the walk, not the room')
    const before = await button.locator('.cm-witness-now').innerText()
    await mark('One step forward')
    await page.locator('.cm-content:visible').getByText('sin', { exact: true }).evaluate(word => {
        word.closest('.cm-content').focus()
        const selection = window.getSelection()
        selection.selectAllChildren(word)
    })
    await page.waitForFunction(() => getSelection().toString() === 'sin')
    await page.keyboard.type('c')
    await button.filter({ hasText: '…' }).waitFor()
    assert.equal(await rail.getAttribute('aria-label'), 'Scrub time')
    assert.equal(await pin(), at)
    await mark('While typing')
    await page.keyboard.type('os')
    await rail.locator('.sill-rail-memory[d^="M"]').waitFor({ state: 'attached' })
    assert.equal(await input(), initial + 1)
    assert.equal((await reading())[0], before)
    assert.equal(await pin(), at)
    await mark('Cosine at the same instant')

    await dial.click()
    await page.waitForFunction(x => {
        const input = document.querySelector('.cm-witness-input')?.textContent
        return document.querySelector('#core-sill.is-running') && Number(input?.split('=')[1]) >= x + 3
    }, initial)
    assert.equal(await rail.getAttribute('aria-disabled'), 'false')
    await mark('Playing both readings')
    await rail.click()
    await page.locator('#core-sill.is-paused').waitFor()
    const origin = await pin(), pass = await input(), pair = await reading()
    await mark('Catch time')
    assert.ok(origin > at && pass > initial + 1 && pair.length === 2)
    await rail.press('ArrowLeft')
    if (origin > pass / 24 + 1e-9) {
        assert.ok(Math.abs(await pin() - pass / 24) < 1e-9, 'from between visits, first land on the visible visit')
        assert.equal(await input(), pass)
        await rail.press('ArrowLeft')
    }
    assert.equal(await input(), pass - 1)
    await mark('One step back')
    await rail.press('ArrowRight')
    assert.equal(await input(), pass)
    assert.deepEqual(await reading(), pair)
    await rail.press('Enter')
    assert.equal(await pin(), origin)
    await mark('Return to the catch')
    await button.click()
    await button.waitFor({ state: 'detached' })
    assert.equal(await pin(), origin)
    assert.equal(await rail.locator('.sill-rail-values').getAttribute('d'), '')
    assert.deepEqual(errors, [])
    await mark('Release')
}
const timed = 'fw 55\nwait 3\nrt 90\nfw 70'
try {
    await verifyWatch()
    if (!options.watch && !options.flow) {
        await verifyDialGrip()
        await verifyTabReturn()
        await verifySill()
    }
} finally {
    await browser.close()
}

async function verifyDialGrip() {
    const { page, errors } = await open({ viewport: { width: 1000, height: 750 } })
    await edit(page, 'speed 10\nfw 180\nwait 1')
    const dial = page.locator('#core-sill.is-running .sill-dial[data-time-grip]')
    const mark = page.locator('#core-sill.is-paused .sill-rail')
    const pin = async () => Number(await mark.getAttribute('aria-valuenow'))
    await dial.waitFor()
    await page.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span').textContent) >= 1.4)
    const { x, y, width, height } = await dial.boundingBox()
    const start = x + width / 2, at = y + height / 2
    await page.mouse.move(start, at)
    await page.mouse.down()
    await page.mouse.move(start + 14, at, { steps: 3 })
    const earlier = await pin()
    const cut = () => page.evaluate(() => {
        const { simMs, observedMs } = window.__probe.read()
        return { simMs, observedMs }
    })
    const back = await cut()
    assert.ok(back.observedMs < back.simMs, 'the dial can look behind the live frontier')
    await page.mouse.move(start + 24, at)
    const farther = await cut()
    assert.equal(farther.simMs, back.simMs, 'inspection never rewinds the execution')
    assert.ok(farther.observedMs < back.observedMs)
    await page.mouse.move(start - 12, at, { steps: 4 })
    const later = await pin()
    assert.ok(later > earlier)
    await page.mouse.up()
    await page.waitForTimeout(120)
    assert.equal(await pin(), later, 'the synthetic click must not release the pause')
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await dial.waitFor()
    assert.deepEqual(errors, [])
    await page.close()
    console.log('A pull on the running clock caught, reversed and resumed a moving stroke.')
}

async function verifyTabReturn() {
    const { page, errors } = await open({ viewport: { width: 1280, height: 840 } })
    const sill = page.locator('#core-sill')
    const time = () => sill.locator('.sill-time span').textContent()
    const first = page.locator('.tab-instance:visible').first()
    const pause = sill.getByRole('button', { name: 'Pause', exact: true })
    const source = 'fw 50\nwait 60\nrt 90'
    await edit(page, source)
    await pause.waitFor()
    await page.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span').textContent) >= 0.4)
    await pause.click()
    await page.locator('#core-sill.is-paused').waitFor()
    const held = await time()
    await edit(page, source.replace('50', '85'))
    await page.locator('#core-sill.is-paused.is-dirty').waitFor()
    await page.getByRole('button', { name: '+', exact: true }).click()
    await page.locator('.tab-instance:visible').nth(1).waitFor()
    await edit(page, 'wait 30')
    await pause.waitFor()
    await first.click()
    await page.locator('#core-sill.is-paused.is-dirty').waitFor()
    assert.equal(await time(), held)
    await sill.getByRole('button', { name: 'Revert to baseline' }).click()
    await page.waitForFunction(() => document.querySelector('#runenv .cm-line')?.textContent === 'fw 50')
    assert.equal(await time(), held)
    await sill.getByRole('button', { name: 'Play', exact: true }).click()
    await pause.waitFor()
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Returning to a paused tab restored its time and editable baseline.')
}
async function verifySill() {
    const { page, errors } = await open({ viewport: { width: 1440, height: 900 } })
    const sill = page.locator('#core-sill')
    const pause = sill.getByRole('button', { name: 'Pause', exact: true })
    const play = sill.getByRole('button', { name: 'Play', exact: true })
    const restart = sill.getByRole('button', { name: 'Restart from beginning' })
    // The elapsed NUMBER, not the whole cluster: the unit and the action mark
    // are siblings inside .sill-time (their SVG whitespace is not a readout).
    const clock = sill.locator('.sill-time span')
    const sun = page.locator('#nerve-hud .nerve-helios .nerve-msg')
    const count = page.locator('#nerve-hud .nerve-helios-count')
    const cut = () => page.evaluate(() => {
        const { simMs, layers } = window.__probe.read()
        return { simMs, layers }
    })
    await page.waitForFunction(() => window.__probe.read().done)
    assert.equal(await sill.isVisible(), false, 'static work does not acquire a clock')
    await edit(page, timed)
    await pause.waitFor()
    await page.locator('#core-sill .sill-dial').focus()
    await page.keyboard.press('Space')
    await play.waitFor()
    const held = await cut()
    const glyph = await sun.textContent()
    await page.waitForTimeout(950)
    assert.equal(await sun.textContent(), glyph, 'Helios holds its rung while execution is paused')
    assert.equal(await sun.evaluate(el => el.closest('.nerve-helios').classList.contains('helios-held')), true)
    assert.deepEqual(await cut(), held, 'the paused scene does not advance')
    assert.equal(await sill.locator('.sill-play').isVisible(), true, 'keyboard focus reveals the action')
    assert.equal(await sill.locator('.sill-phase').evaluate(el => getComputedStyle(el).visibility), 'hidden',
        'the action replaces the phase mark instead of overlapping it')
    const turnHold = await sill.evaluate(el => [...el.querySelectorAll('.sill-turn')].map(t => ({
        anim: getComputedStyle(t).animationName,
        running: t.getAnimations().length,
        transform: t.style.transform,
    })))
    assert.equal(turnHold.length, 2, 'band and corona both turn')
    assert.equal(turnHold[0].transform, turnHold[1].transform, 'band and corona stay in lockstep')
    for (const t of turnHold) {
        assert.equal(t.anim, 'none', 'no perpetual keyframe drives the ring')
        assert.equal(t.running, 0, 'a held ring coasts to zero active transitions')
    }
    assert.match(await count.textContent(), /^\d+$/, 'the command count is a separate caption')
    assert.equal(await count.evaluate(el => getComputedStyle(el).textShadow), 'none', 'only the glyph radiates')
    assert.ok(await sill.locator('.sill-action').evaluate(el => {
        const hint = el.getBoundingClientRect(), ring = el.closest('.sill-ring').getBoundingClientRect()
        return hint.left >= ring.left && hint.right <= ring.right && hint.top >= ring.top && hint.bottom <= ring.bottom
    }), 'the action hint takes the ring\'s interior')
    const dialLayout = await sill.evaluate(el => {
        const box = selector => el.querySelector(selector).getBoundingClientRect()
        const ring = box('.sill-ring'), time = box('.sill-time'), winder = box('.sill-winder svg')
        return {
            equator: Math.abs(ring.top + ring.bottom - time.top - time.bottom) / 2,
            winderEquator: Math.abs(ring.top + ring.bottom - winder.top - winder.bottom) / 2,
            leftGap: ring.left - winder.right,
            gap: time.left - ring.right,
            hitHeight: Math.min(...[...el.querySelectorAll('button')].map(button => parseFloat(getComputedStyle(button).height))),
        }
    })
    // ONE RAIL, ONE MERIDIAN. The count above and the reading beside the ring share a left
    // edge, and the glyph between them stands on the axis they are read against: three
    // columns, or the eye reads a stumble where a column should be. (id:nav-core-sill)
    const rail = await page.evaluate(() => {
        const stack = document.querySelector('#nerve-hud').closest('.core-instruments').getBoundingClientRect()
        const line = document.querySelector('#nerve-hud .nerve-helios .nerve-msg')
        const inkBox = document.createRange()
        inkBox.selectNodeContents(line)
        const ink = inkBox.getBoundingClientRect()
        const count = document.querySelector('#nerve-hud .nerve-helios-count').getBoundingClientRect()
        const time = document.querySelector('#core-sill .sill-time').getBoundingClientRect()
        return {
            lines: inkBox.getClientRects().length,
            skew: Math.abs(count.left - time.left),
            meridian: (ink.left + ink.right) / 2 - stack.left,
            rail: time.left - stack.left,
        }
    })
    assert.equal(rail.lines, 1, `the Helios glyph stays on one line (got ${rail.lines})`)
    assert.ok(rail.skew < .5, `the count and the reading share one rail (skew ${rail.skew.toFixed(2)}px)`)
    assert.ok(Math.abs(rail.meridian - 54) < .5, `the glyph stands on the meridian (${rail.meridian.toFixed(2)}px)`)
    assert.ok(Math.abs(rail.rail - 80) < .5, `the rail sits 26px past the axis (${rail.rail.toFixed(2)}px)`)
    assert.ok(dialLayout.equator < 1, 'the reading stands on the ring\'s equator')
    assert.ok(dialLayout.winderEquator < 1, 'the winder stands on the ring\'s equator')
    assert.ok(dialLayout.gap >= 0 && dialLayout.gap <= 8, 'the reading sits close to the ring')
    assert.ok(Math.abs(dialLayout.leftGap - dialLayout.gap) <= 1.5,
        `winder and reading flank the ring symmetrically (left ${dialLayout.leftGap.toFixed(1)}px, right ${dialLayout.gap.toFixed(1)}px)`)
    assert.ok(dialLayout.hitHeight >= 44, 'the visual spacing does not shrink the hit targets')
    await verifyBottomLayout(page, { stacked: false })
    const restarted = restart.evaluate(el => new Promise(resolve => {
        el.addEventListener('click', () => resolve({
            animation: getComputedStyle(el).animationName,
            time: Number(document.querySelector('#core-sill .sill-time span').textContent),
            phase: window.__sillPhase(document.querySelector('#core-sill')),
        }), { once: true })
    }))
    await restart.click()
    assert.deepEqual(await restarted, { animation: 'sill-rewind', time: 0, phase: 'running' },
        'the winder acknowledges, resets and runs even from a hold')
    await page.waitForFunction(() => Number(document.querySelector('#core-sill .sill-time span').textContent) > 0)
    await page.waitForFunction(() => window.__probe.read().done)
    const replay = sill.getByRole('button', { name: 'Replay from beginning', exact: true })
    await replay.waitFor()
    assert.equal(await sill.evaluate(el => window.__sillPhase(el)), 'finished')
    const zenith = await sill.evaluate(el => [...el.querySelectorAll('.sill-turn')]
        .map(t => Number(t.style.transform.match(/rotate\((-?[\d.]+)deg\)/)?.[1])))
    assert.equal(zenith[0], zenith[1], 'band and corona settle together')
    assert.equal(((zenith[0] % 360) + 360) % 360, 0, 'settlement rests at zenith')
    const finalTime = await clock.textContent()
    assert.ok(parseFloat(finalTime) >= 3)
    await page.mouse.move(600, 400)
    await page.mouse.wheel(0, -110)
    await page.waitForTimeout(300)
    assert.equal(await clock.textContent(), finalTime, 'camera frames do not advance the settled clock')
    await verifyFinishLight(page)
    await page.evaluate(() => window.__probe.paint({
        runs: [{ slot: 'sill-browser-neighbour', name: 'neighbour', code: 'wait 1' }],
    }))
    // A neighbour's run ends the story but not this seat: the ring settles gold, and a
    // Restart that cannot act keeps the shadow glyph — no bloom, no sun, no gold.
    const paints = await page.evaluate(colors => colors.map(color => window.__paint(color)), [GOLD, COLD])
    const [gold, cold] = paints
    await page.waitForFunction(([gold, cold]) => {
        const sill = document.querySelector('#core-sill.is-finished')
        const head = sill?.querySelector('.sill-head')
        const winder = sill?.querySelector('.sill-winder:disabled')
        const paint = window.__paint
        return head && winder && paint(getComputedStyle(head).stopColor) === gold &&
            getComputedStyle(winder).filter === 'none' && paint(getComputedStyle(winder).color) === cold
    }, [gold, cold])
    await page.evaluate(() => window.__probe.paint({ gone: ['sill-browser-neighbour'] }))
    await replay.click()
    await pause.waitFor()
    assert.ok(parseFloat(await clock.textContent()) < 1, 'Play after settlement starts a new run')
    await pause.click()
    await edit(page, 'fw 23\nrt 45\nfw 21')
    await page.waitForFunction(() => window.__probe.read().done && document.querySelector('#core-sill.is-paused.is-dirty'))
    assert.equal(await play.isEnabled(), true, 'a static replacement preserves the pause until Play')
    await play.click()
    await sill.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.__probe.read().done)

    await edit(page, 'loop 5 do\n  fw 100\n  rt 90\n  wait 1\nend')
    await pause.waitFor()
    await replay.waitFor()
    await verifyFinishLight(page)
    const loopEnd = await clock.textContent()
    assert.ok(parseFloat(loopEnd) >= 5, 'the finish includes the fifth wait')
    const corona = sill.locator('.sill-corona')
    await corona.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished))
    })
    assert.equal(await sill.evaluate(el => window.__sillPhase(el)), 'finished')
    assert.equal(await clock.textContent(), loopEnd, 'the bloom does not change the settled time')
    assert.equal(await restart.isEnabled(), true)
    assert.equal(await corona.evaluate(el => getComputedStyle(el).opacity), '0.32')
    await verifyFinishLight(page)
    const palette = await sill.evaluate(async el => {
        const head = el.querySelector('.sill-head')
        const winder = el.querySelector('.sill-winder')
        const colors = () => [getComputedStyle(head).stopColor, getComputedStyle(winder).color]
        const before = colors()
        for (const name of el.getAttributeNames()) {
            if (name.startsWith('data-') && !name.startsWith('data-phx-')) el.removeAttribute(name)
        }
        colors()
        await Promise.all([...head.getAnimations(), ...winder.getAnimations()].map(a => a.finished))
        return { before, after: colors() }
    })
    assert.deepEqual(palette.after, palette.before, 'an ignored LiveView host merge cannot erase the finish palette')
    // A faulted seat replays ITS source, not the healthy predecessor in the slot.
    await edit(page, 'fw 55\nwait 0.4\nfw 70')
    await replay.waitFor()
    await edit(page, 'as Kid do\n wait 0.4\n fw 1\nend\nnope')
    const stopped = sill.getByRole('button', { name: 'Execution stopped. Replay from beginning', exact: true })
    await stopped.waitFor()
    await stopped.click()
    await page.waitForFunction(() => {
        const e = document.querySelector('#core-sill')
        return !e.hidden && ['fault', 'finished'].includes(window.__sillPhase(e)) ? window.__sillPhase(e) : null
    })
    assert.equal(await sill.evaluate(el => window.__sillPhase(el)), 'fault', 'replay runs the faulted source')
    await edit(page, timed)
    await pause.click()
    const single = await cut()
    // A SHARED STAGE REFUSES THE HAND; IT DOES NOT ERASE THE PLAY. Adding a second
    // seat used to hide the dial (visibility was derived from `alone`). Now the seat's
    // play is still depicted and every control that cannot act says so, and a painted
    // Replay still owns no right to the shared clock. (id:nav-core-sill)
    const shared = await page.evaluate(() => {
        const sill = document.querySelector('#core-sill')
        const winder = sill.querySelector('.sill-winder')
        const dial = sill.querySelector('.sill-dial')
        window.__probe.paint({
            runs: [{ slot: 'sill-browser-neighbour', name: 'neighbour', code: 'fw 17' }],
        })
        const before = window.__probe.read().simMs
        winder.click()
        dial.click()
        return {
            showed: !sill.hidden,
            leaving: sill.classList.contains('is-leaving'),
            playback: window.__sillPhase(sill),
            winderDisabled: winder.disabled,
            dialDisabled: dial.disabled,
            before,
            after: window.__probe.read().simMs,
        }
    })
    await sill.waitFor({ state: 'visible' })
    assert.equal(shared.showed, true, 'a shared stage still depicts this seat\'s play')
    assert.equal(shared.leaving, false, 'a shared stage is not an absent play')
    assert.equal(shared.playback, 'running')
    assert.equal(shared.winderDisabled, true, 'the winder cannot act when the stage is shared')
    assert.equal(shared.dialDisabled, true, 'the dial cannot hold when the stage is shared')
    assert.ok(shared.after >= shared.before, 'a refused Replay does not reset the shared clock')
    // A FINISHED SEAT BESIDE A LONGER SIBLING: completion is the play's, elapsed is the
    // stage's. The clock keeps running; the word does not. (id:outer-sill)
    const concise = await page.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        window.__probe.paint({ gone: ['sill-browser-neighbour'] })
        await wait(150)
        // A short play of our own, beside a long neighbour that keeps the stage awake.
        window.__probe.paint({ runs: [{ slot: 'sill-browser-long', name: 'long', code: 'wait 30\nfw 1' }] })
        await wait(150)
        const sill = document.querySelector('#core-sill')
        const start = window.__probe.read().simMs
        await wait(400)
        return {
            word: window.__sillPhase(sill),
            advanced: window.__probe.read().simMs > start,
            stageDone: !!window.__probe.read().done,
        }
    })
    assert.equal(concise.stageDone, false, 'the stage is still awake (a sibling is waiting)')
    assert.equal(concise.advanced, true, 'the stage clock keeps running')
    await page.evaluate(() => window.__probe.paint({ gone: ['sill-browser-long'] }))

    // The neighbour goes; the same node comes back to life without a sunset first.
    const alone = await page.evaluate(() => {
        const sill = document.querySelector('#core-sill')
        window.__probe.paint({ gone: ['sill-browser-neighbour'] })
        return new Promise(done => setTimeout(() => done({
            showed: !sill.hidden,
            leaving: sill.classList.contains('is-leaving'),
            winderDisabled: sill.querySelector('.sill-winder').disabled,
            dialDisabled: sill.querySelector('.sill-dial').disabled,
        }), 250))
    })
    assert.equal(alone.showed, true)
    assert.equal(alone.leaving, false, 'the play never left, so nothing sunset')
    assert.equal(alone.dialDisabled, false, 'the hand is offered the hold again')
    assert.equal(alone.winderDisabled, false)

    // PROJECTION OUTRUNS SCHEDULING. A -> B inside the quiet window publishes new
    // sources at once and re-seats through a COALESCED render. The dial must follow
    // the play that exists: never absent while one stands, never blind once the next
    // is seated. A test of the read path, not of keystroke timing. (id:nav-core-sill)
    await page.evaluate(() => {
        window.__dialSamples = []
        const sill = document.querySelector('#core-sill')
        window.__dialTimer = setInterval(() => window.__dialSamples.push({
            phase: window.__sillPhase(sill),
            hidden: sill.hidden,
            leaving: sill.classList.contains('is-leaving'),
        }), 20)
    })
    await edit(page, 'fw 1\nwait 0.2\nnope')   // B runs a beat, then faults: the dial must say so
    await page.waitForFunction(() => window.__dialSamples.length > 5 && window.__dialSamples.at(-1).phase === 'fault')
    const dialAcross = await page.evaluate(() => {
        clearInterval(window.__dialTimer)
        return window.__dialSamples
    })
    assert.ok(dialAcross.length > 5, 'the sampler observed the coalesced window')
    assert.equal(dialAcross.some(s => s.hidden), false, 'the projection never went absent across the reseat')
    assert.equal(dialAcross.some(s => s.leaving), false, 'and nothing sunset while a play was only replaced')
    assert.equal(dialAcross.at(-1).phase, 'fault', 'the dial sensed the new play as soon as it was seated')
    await page.waitForFunction(ms => window.__probe.read().simMs > ms, single.simMs)
    assert.deepEqual(errors, [])

    const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }, false)
    await phone.page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    await edit(phone.page, timed)
    const mobileSill = phone.page.locator('#core-sill')
    await mobileSill.waitFor()
    const phoneHead = mobileSill.locator('.sill-head')
    const lit = await phoneHead.evaluate(el => getComputedStyle(el).stopColor)
    const phoneSun = phone.page.locator('#nerve-hud .nerve-helios .nerve-msg')
    assert.equal(lit, await phoneSun.evaluate(el => getComputedStyle(el).color), 'one sun hue in the light theme')
    assert.equal(await mobileSill.locator('.sill-corona').evaluate(el => getComputedStyle(el).opacity),
        '0', 'paper carries the ring as ink, never as light')
    await verifyBottomLayout(phone.page, { stacked: true })
    await mobileSill.getByRole('button', { name: 'Pause', exact: true }).tap()
    assert.equal(await mobileSill.locator('.sill-action').isVisible(), false)
    assert.ok(await mobileSill.locator('.sill-time').isVisible())
    assert.equal(await mobileSill.evaluate(e => getComputedStyle(e).animationName), 'none')
    assert.equal(await phoneSun.evaluate(el => getComputedStyle(el).animationName), 'none')
    assert.notEqual(await phoneHead.evaluate(el => getComputedStyle(el).stopColor), lit,
        'a held ring wears the moon, not the sun')
    await mobileSill.getByRole('button', { name: 'Play', exact: true }).tap()
    await verifyFinishLight(phone.page, { reduced: true })
    assert.deepEqual(phone.errors, [])
    console.log('Live sill: static, real Helios, hold, restart, settlement, edit and touch passed.')
}
