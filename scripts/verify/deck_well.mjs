// The deck's parameter wells: each field is one line of code, one hairline, and
// one field's worth of tap target. The study these rules came from is
// design/deck (variant A, ink & hairline); the sheet is assets/css/deck.css.
//
// Runs against a dev server: node scripts/verify/deck_well.mjs [base URL]
import assert from 'node:assert/strict'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://localhost:4000'
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})

const open = async (viewport, extra = {}) => {
    const context = await browser.newContext({ viewport, ...extra })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(new URL('/shell?perf=1', base).href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForFunction(() => document.querySelector('#commanddeck .deck-well input'))
    await page.evaluate(() => document.fonts.ready)
    return { context, page, errors }
}

// Everything the sheet promises, read off the rendered deck.
const measure = page => page.evaluate(() => {
    const groups = [...document.querySelectorAll('#commanddeck .deck-args, #commanddeck .deck-let')]
    const fields = [...document.querySelectorAll('#commanddeck input, #commanddeck select')]
    const shown = fields.filter(f => f.getBoundingClientRect().width > 0)
    const panel = document.getElementById('deckofcards')
    const rowsOf = g => new Set([...g.querySelectorAll('input, select')].map(f => Math.round(f.getBoundingClientRect().y)))
    let overlaps = 0
    for (const g of groups) {
        const b = [...g.querySelectorAll('input, select')].map(f => f.getBoundingClientRect())
        for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
            const ox = Math.min(b[i].right, b[j].right) - Math.max(b[i].left, b[j].left)
            const oy = Math.min(b[i].bottom, b[j].bottom) - Math.max(b[i].top, b[j].top)
            if (ox > 0.4 && oy > 0.4) overlaps++
        }
    }
    const drift = [...document.querySelectorAll('#commanddeck .deck-well')].map(w => {
        const f = w.querySelector('input, select')
        if (!f || f.getBoundingClientRect().width === 0) return 0
        const cs = getComputedStyle(f)
        const box = f.getBoundingClientRect().width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight)
        return +(w.getBoundingClientRect().width - box).toFixed(2)
    })
    return {
        fields: fields.length,
        shown: shown.length,
        clipped: shown.filter(f => f.scrollWidth > f.clientWidth + 1).map(f => f.id),
        overlaps,
        wrapped: groups.filter(g => rowsOf(g).size > 1).length,
        drift: drift.filter(d => Math.abs(d) > 0.2),
        sideways: panel.scrollWidth > panel.clientWidth,
        rowHeight: panel.scrollHeight,
        faceto: [...document.querySelectorAll('[id^="cmdparam-faceto-"]')].map(f => {
            const r = f.getBoundingClientRect()
            return { x: +r.x.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }
        }),
    }
})

// the mouse's own geometry, read off the page: a copy would go stale
const neutralise = d => `:root { --well-air: ${d.air} !important; --well-bleed: ${d.bleed} !important; }`

try {
    // ---- a mouse: the line is the code's, and nothing covers anything ----
    const wide = await open({ width: 1200, height: 900 })
    const m = await measure(wide.page)
    const defaults = await wide.page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement)
        return { air: cs.getPropertyValue('--well-air').trim(), bleed: cs.getPropertyValue('--well-bleed').trim() }
    })

    assert.ok(m.fields > 30, `the deck lost its parameter fields (${m.fields})`)
    assert.ok(m.shown > 20, `the command tab shows too few fields (${m.shown})`)
    assert.deepEqual(m.clipped, [], 'a field must not shear its own glyphs')
    assert.equal(m.overlaps, 0, 'no well may cover its neighbour')
    assert.deepEqual(m.drift, [], 'a well must be exactly its control\'s margin box: the glyphs, nothing more')

    // every field wears its mark, and a choice says so
    const marks = await wide.page.evaluate(() => {
        const fields = [...document.querySelectorAll('#commanddeck input, #commanddeck select')]
            .filter(f => f.getBoundingClientRect().width > 0)
        const pick = document.getElementById('cmdparam-let-attr').closest('.deck-well')
        return {
            bare: fields.filter(f => !f.closest('.deck-well')).map(f => f.id),
            pickRule: getComputedStyle(pick, '::after').borderBottomStyle,
            pickCaret: Boolean(pick.querySelector('.deck-caret')),
        }
    })
    assert.deepEqual(marks.bare, [], 'a parameter without its mark is bare ink')
    assert.equal(marks.pickRule, 'dotted', 'a choice must read as a choice: dotted, not solid')
    assert.ok(marks.pickCaret, 'a choice wears its caret')
    assert.equal(m.sideways, false, 'the panel must not scroll sideways')
    assert.equal(m.faceto[0].h, 26, 'a well is a 26px tap target')
    assert.ok(m.faceto[0].w < 24, 'on a mouse a one-glyph well stays quiet, glyph-wide')

    // focusing a field moves neither the field nor its neighbours
    const before = m.faceto
    await wide.page.focus('#cmdparam-faceto-→')
    await wide.page.waitForTimeout(300)
    const after = (await measure(wide.page)).faceto
    assert.deepEqual(after, before, 'focusing a field must not move the line')

    // the picker's caret sits in its own lane, inside its own well
    const lane = await wide.page.evaluate(() => {
        const pick = document.getElementById('cmdparam-let-attr')
        const caret = document.querySelector('#commanddeck .deck-caret')
        const next = document.getElementById('cmdparam-let-eq')
        const p = pick.getBoundingClientRect(), c = caret.getBoundingClientRect(), n = next.getBoundingClientRect()
        return { inside: c.left >= p.left && c.right <= p.right, clear: p.right <= n.left + 0.1 }
    })
    assert.ok(lane.inside, 'the caret must stand inside the picker it belongs to')
    assert.ok(lane.clear, "the picker's lane must not reach the well after it")

    // an emptied field borrows the width to say what it wants
    await wide.page.evaluate(() => {
        const el = document.getElementById('cmdparam-grid-size')
        el.focus()
        el.value = ''
        el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // the floor is a transitioned length: poll it rather than guess a frame
    const empty = await wide.page.waitForFunction(() => {
        const el = document.getElementById('cmdparam-grid-size')
        const w = el.getBoundingClientRect().width
        return el.matches(':placeholder-shown') && w >= 50 ? w : null
    }, null, { timeout: 4000 })
    assert.ok(await empty.jsonValue() >= 50, 'an emptied field still says what it wants')

    // ---- the wake is a fade the sheet actually contains ----
    // A class Tailwind never emitted fails silently: the payload still names it.
    // So click a card and read the transition off the icon, not the HTML.
    await wide.page.click('#cmdicon-fw')
    await wide.page.waitForTimeout(150)
    const wake = await wide.page.evaluate(() => {
        const icon = document.getElementById('cmdicon-fw')
        const cs = getComputedStyle(icon)
        return { lit: icon.classList.contains('fill-secondary-content'), fade: parseFloat(cs.transitionDuration) }
    })
    assert.ok(wake.lit, 'a clicked card must light its icon')
    assert.ok(wake.fade > 0, `the icon's fade must exist in the sheet, got ${wake.fade}s`)

    // ---- a cramped panel: rows wrap, and the targets still do not overlap ----
    await wide.page.addStyleTag({ content: '#commanddeck { width: 220px !important }' })
    await wide.page.waitForTimeout(200)
    const wrapped = await measure(wide.page)
    assert.ok(wrapped.wrapped > 0, 'a 220px deck was expected to wrap a row')
    assert.equal(wrapped.overlaps, 0, 'a wrapped row must keep its targets apart')

    assert.deepEqual(wide.errors, [], 'the deck raised page errors')
    await wide.context.close()

    // ---- a finger: 24x26, and the row breathes without costing a row ----
    const touch = await open({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
    const t = await measure(touch.page)
    const finger = await touch.page.evaluate(() => ({
        coarse: matchMedia('(any-pointer: coarse)').matches,
        hit: document.querySelector('[id^="cmdparam-faceto-"]').getBoundingClientRect().width,
    }))
    assert.ok(finger.coarse, 'a touch context must match any-pointer: coarse')
    assert.ok(finger.hit >= 24, `a finger gets 24px, measured ${finger.hit}`)
    assert.equal(t.faceto[0].h, 26, 'a finger gets 26px of height')
    assert.equal(t.overlaps, 0, 'no overlap on touch')
    await touch.page.addStyleTag({ content: neutralise(defaults) })
    await touch.page.waitForTimeout(300) // the bleed is a transitioned property
    const bare = await measure(touch.page)
    assert.equal(t.rowHeight, bare.rowHeight, 'the finger block must not cost a row')
    assert.ok(bare.faceto[0].w < 24, 'the finger block is what widens the target')
    assert.deepEqual(touch.errors, [])
    await touch.context.close()

    console.log('deck wells ok: no shear, no overlap, glyph-wide rule, quiet focus,')
    console.log('               a speaking empty field, wrapped rows apart, 24x26 for a finger')
} finally {
    await browser.close()
}
