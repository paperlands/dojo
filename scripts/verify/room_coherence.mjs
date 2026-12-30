// Room coherence invariants: multi-surface Escape retires one visible intention
// per press (clearing -> River Sky -> Peer Peek), right-pane deck toggle stays
// projected from deckRequested && !outerOpen, focus returns without stealing
// external editables, deck card centers hit-test cleanly, and floating paper
// scrims stay legible in both dark and light themes + narrow viewports.
//
// Runs against a dev server: node scripts/verify/room_coherence.mjs [base URL]
import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://localhost:4000'
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})

const open = async (viewport) => {
    const context = await browser.newContext({ viewport })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(new URL('/shell', base).href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForSelector('#runenv .cm-content', { timeout: 15000 })
    await page.waitForSelector('#commanddeck .deck-card', { timeout: 15000 })
    await page.waitForSelector('#outerenv[data-outer-selection]', { state: 'attached', timeout: 15000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    return { context, page, errors }
}

const openPeerPeek = (page, addr = '//lowe.t/hatch', name = 'lowe', code = 'fw 60\nrt 90') =>
    page.evaluate(({ addr, name, code }) => {
        document.body.dispatchEvent(new CustomEvent('phx:outerSelect', {
            bubbles: true,
            detail: { addr, name },
        }))
        document.body.dispatchEvent(new CustomEvent('phx:seeOuterShell', {
            bubbles: true,
            detail: { addr, origin_name: name, code, view: 'watch', draft_live: true },
        }))
    }, { addr, name, code })

const parseColor = (css) => {
    const ok = css?.match(/ok(?:lch|lab)\(\s*([\d.]+%?)\s+[^/]+(?:\/\s*([\d.]+%?))?\)/)
    if (ok) {
        const l = ok[1].endsWith('%') ? parseFloat(ok[1]) / 100 : Number(ok[1])
        const a = !ok[2] ? 1 : (ok[2].endsWith('%') ? parseFloat(ok[2]) / 100 : Number(ok[2]))
        return { l, a }
    }
    const rgb = css?.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/)
    if (rgb) {
        const l = (0.2126 * Number(rgb[1]) + 0.7152 * Number(rgb[2]) + 0.0722 * Number(rgb[3])) / 255
        const a = rgb[4] === undefined ? 1 : Number(rgb[4])
        return { l, a }
    }
    return { l: 0, a: 0 }
}

try {
    const wide = await open({ width: 1360, height: 860 })
    try {
        // 1. Deck card title centers hit-test above .deck-field tap-target bleed
        const cardHits = await wide.page.evaluate(() => {
            const cards = [...document.querySelectorAll('#commanddeck .deck-card')]
                .filter(c => c.getBoundingClientRect().height > 0 && c.getBoundingClientRect().top < window.innerHeight - 20)
                .slice(0, 10)
            return cards.map(card => {
                const code = card.querySelector('code')
                const r = code.getBoundingClientRect()
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                return {
                    text: code.textContent.trim(),
                    hitTag: hit?.tagName,
                    swallowedByInput: hit?.tagName === 'INPUT' || hit?.tagName === 'SELECT',
                }
            })
        })
        assert.ok(cardHits.length >= 8, `expected at least 8 visible deck cards, saw ${cardHits.length}`)
        assert.deepEqual(
            cardHits.filter(c => c.swallowedByInput),
            [],
            'no deck card title center may be swallowed by a parameter input bleed'
        )

        // 2. Desktop editor bottom clears #nerve-hud
        const clearance = await wide.page.evaluate(() => {
            const run = document.getElementById('runenv').getBoundingClientRect()
            const hud = document.getElementById('nerve-hud').getBoundingClientRect()
            return { runBottom: run.bottom, hudTop: hud.top }
        })
        assert.ok(
            clearance.runBottom <= clearance.hudTop + 2,
            `#runenv bottom (${clearance.runBottom}) must clear #nerve-hud top (${clearance.hudTop})`
        )

        // 3. Multi-surface Escape cascade: clearing audition -> River Sky -> Peer Peek
        const editor = wide.page.locator('#runenv .cm-content')
        await editor.click()
        await wide.page.keyboard.press('Control+a')
        await wide.page.keyboard.press('Backspace')
        await wide.page.keyboard.type('fw 80\nrt ')
        await wide.page.waitForTimeout(350)

        // Aim canvas to arm audition
        await wide.page.mouse.move(740, 380)
        await wide.page.waitForTimeout(250)

        // Open both River Sky and Peer Peek
        await openPeerPeek(wide.page)
        await wide.page.evaluate(() => {
            const flag = document.getElementById('river-state')
            flag?.classList.add('is-open')
            if (flag) flag.dataset.openEpoch = '1'
        })
        await wide.page.waitForTimeout(250)

        // Check #toggle-deck projects peek-hides-deck state
        const duringPeek = await wide.page.evaluate(() => {
            const btn = document.getElementById('toggle-deck')
            return {
                outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
                riverOpen: document.getElementById('river-state')?.classList.contains('is-open'),
                title: btn?.title,
                ariaExpanded: btn?.getAttribute('aria-expanded'),
            }
        })
        assert.equal(duringPeek.outerOpen, true)
        assert.equal(duringPeek.riverOpen, true)
        assert.equal(duringPeek.title, 'open command deck')
        assert.equal(duringPeek.ariaExpanded, 'false')

        // Repeat Escape must be ignored completely
        await wide.page.evaluate(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, cancelable: true }))
        })
        await wide.page.waitForTimeout(100)
        assert.equal(
            await wide.page.evaluate(() => document.getElementById('river-state')?.classList.contains('is-open')),
            true,
            'repeat Escape must not dismiss River Sky'
        )

        // 1st Escape retires clearing audition only (River & Peek remain open)
        await wide.page.keyboard.press('Escape')
        await wide.page.waitForTimeout(150)
        const afterEsc1 = await wide.page.evaluate(() => ({
            riverOpen: document.getElementById('river-state')?.classList.contains('is-open'),
            outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
        }))
        assert.equal(afterEsc1.riverOpen, true, '1st Escape retires clearing audition, leaving River Sky open')
        assert.equal(afterEsc1.outerOpen, true, '1st Escape retires clearing audition, leaving Peer Peek open')

        // With clearing idle, a later-registered native window preventDefault listener
        // must still beat toolbar's room fallback (would fail under queueMicrotask in Chromium)
        await wide.page.evaluate(() => {
            window.__lateEscHits = 0
            window.__lateEsc = (e) => {
                if (e.key !== 'Escape' || e.defaultPrevented) return
                window.__lateEscHits++
                e.preventDefault()
            }
            window.addEventListener('keydown', window.__lateEsc)
        })
        await wide.page.keyboard.press('Escape')
        await wide.page.waitForTimeout(120)
        const afterLateConsumer = await wide.page.evaluate(() => {
            window.removeEventListener('keydown', window.__lateEsc)
            return {
                hits: window.__lateEscHits,
                riverOpen: document.getElementById('river-state')?.classList.contains('is-open'),
                outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
            }
        })
        assert.equal(afterLateConsumer.hits, 1, 'later window Escape listener ran unconsumed on real native keydown')
        assert.equal(afterLateConsumer.riverOpen, true, 'later window preventDefault stops River Sky close')
        assert.equal(afterLateConsumer.outerOpen, true, 'later window preventDefault stops Peer Peek close')

        // 2nd Escape retires River Sky only (Peer Peek remains open)
        await wide.page.keyboard.press('Escape')
        await wide.page.waitForTimeout(150)
        const afterEsc2 = await wide.page.evaluate(() => ({
            riverOpen: document.getElementById('river-state')?.classList.contains('is-open'),
            outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
        }))
        assert.equal(afterEsc2.riverOpen, false, '2nd Escape retires River Sky')
        assert.equal(afterEsc2.outerOpen, true, '2nd Escape leaves Peer Peek open')

        // 3rd Escape retires Peer Peek, restores deck toggle projection and focuses core editor
        await wide.page.keyboard.press('Escape')
        await wide.page.waitForTimeout(200)
        const afterEsc3 = await wide.page.evaluate(() => {
            const btn = document.getElementById('toggle-deck')
            const active = document.activeElement
            return {
                outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
                title: btn?.title,
                ariaExpanded: btn?.getAttribute('aria-expanded'),
                coreFocused: Boolean(document.getElementById('runenv')?.contains(active)),
            }
        })
        assert.equal(afterEsc3.outerOpen, false, '3rd Escape retires Peer Peek')
        assert.equal(afterEsc3.title, 'close command deck')
        assert.equal(afterEsc3.ariaExpanded, 'true')
        assert.equal(afterEsc3.coreFocused, true, 'accepted Peer Peek close returns focus to core editor')

        // 4. External editable owns Escape without closing River Sky
        const deckInputFocused = await wide.page.evaluate(() => {
            document.getElementById('river-state')?.classList.add('is-open')
            const input = document.getElementById('cmdparam-fw-length')
            input?.focus()
            return document.activeElement === input
        })
        assert.equal(deckInputFocused, true, '#cmdparam-fw-length must be focused for external editable test')
        await wide.page.keyboard.press('Escape')
        await wide.page.waitForTimeout(120)
        assert.equal(
            await wide.page.evaluate(() => document.getElementById('river-state')?.classList.contains('is-open')),
            true,
            'Escape inside a deck input must not close River Sky'
        )
        await wide.page.evaluate(() => document.getElementById('river-state')?.classList.remove('is-open'))

        // 5. #toggle-deck closes an open Peer Peek and restores Command Deck
        await openPeerPeek(wide.page)
        await wide.page.waitForTimeout(150)
        await wide.page.evaluate(() => document.getElementById('toggle-deck')?.click())
        await wide.page.waitForTimeout(150)
        const afterDeckToggle = await wide.page.evaluate(() => ({
            outerOpen: document.getElementById('outer-open')?.classList.contains('is-open'),
            deckOpen: document.getElementById('deck-state')?.classList.contains('deck-open'),
            ariaExpanded: document.getElementById('toggle-deck')?.getAttribute('aria-expanded'),
        }))
        assert.equal(afterDeckToggle.outerOpen, false)
        assert.equal(afterDeckToggle.deckOpen, true)
        assert.equal(afterDeckToggle.ariaExpanded, 'true')

        // 6. Paper scrim contrast holds in both dark and light themes
        await openPeerPeek(wide.page)
        const waitSettledThemeBg = async (page, theme, timeoutMs = 2500) => {
            const deadline = Date.now() + timeoutMs
            let bg = ''
            let prev = null
            let stableReads = 0
            while (Date.now() < deadline) {
                const sample = await page.evaluate(() => {
                    const el = document.getElementById('outerenv')
                    const running = el?.getAnimations?.().some(
                        anim => anim.playState === 'running' && (!anim.transitionProperty || anim.transitionProperty === 'background-color')
                    ) ?? false
                    return { bg: el ? getComputedStyle(el).backgroundColor : '', running }
                })
                bg = sample.bg
                const { l, a } = parseColor(bg)
                const settledTarget = a >= 0.75 && (theme === 'light' ? l >= 0.9 : l <= 0.25)
                if (!sample.running && bg === prev && settledTarget) {
                    stableReads += 1
                    if (stableReads >= 2) return bg
                } else {
                    stableReads = 0
                }
                prev = bg
                await page.waitForTimeout(50)
            }
            return bg
        }
        for (const theme of ['dark', 'light']) {
            await wide.page.evaluate((t) => {
                document.documentElement.setAttribute('data-theme', t)
                const el = document.getElementById('outerenv')
                if (el) void getComputedStyle(el).backgroundColor
            }, theme)
            const bg = await waitSettledThemeBg(wide.page, theme)
            const { l, a } = parseColor(bg)
            assert.ok(a >= 0.75, `#outerenv paper scrim in ${theme} theme must stay opaque enough (${bg})`)
            if (theme === 'light') {
                assert.ok(l >= 0.9, `#outerenv paper scrim in light theme must be light paper (${bg})`)
            } else {
                assert.ok(l <= 0.25, `#outerenv paper scrim in dark theme must be dark paper (${bg})`)
            }
        }

        assert.deepEqual(wide.errors, [], `unexpected page errors on wide: ${wide.errors.join('; ')}`)
    } finally {
        await wide.context.close()
    }

    // 7. Narrow viewport check: zero page errors & Escape unwinds cleanly
    const narrow = await open({ width: 390, height: 844 })
    try {
        await openPeerPeek(narrow.page)
        await narrow.page.evaluate(() => document.getElementById('river-state')?.classList.add('is-open'))
        await narrow.page.waitForTimeout(150)
        await narrow.page.keyboard.press('Escape')
        await narrow.page.waitForTimeout(120)
        assert.equal(
            await narrow.page.evaluate(() => document.getElementById('river-state')?.classList.contains('is-open')),
            false,
            'narrow 1st Escape closes River Sky'
        )
        await narrow.page.keyboard.press('Escape')
        await narrow.page.waitForTimeout(150)
        assert.equal(
            await narrow.page.evaluate(() => document.getElementById('outer-open')?.classList.contains('is-open')),
            false,
            'narrow 2nd Escape closes Peer Peek'
        )
        assert.deepEqual(narrow.errors, [], `unexpected page errors on narrow: ${narrow.errors.join('; ')}`)
    } finally {
        await narrow.context.close()
    }

    console.log('room coherence ok: clearing -> river -> peek Escape cascade, deck toggle projection,')
    console.log('                   focus hygiene, deck card hits, dark+light paper scrims, wide+narrow')
} finally {
    await browser.close()
}
