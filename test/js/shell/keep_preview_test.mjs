import test from 'node:test'
import assert from 'node:assert/strict'
import { mountKeepPreview } from '../../../assets/js/hooks/shell/keep-preview.js'
import { createSelectionIntent, installSelection, releaseSelection } from '../../../assets/js/hooks/shell/selection-intent.js'
import { KEEP_CADENCE } from '../../../assets/js/hooks/shell/arrival.js'
import { createArena } from '../../../assets/js/kernel/arena.js'
import { registerWorld } from '../../../assets/js/weave/world.js'

const addr = '/keeps/' + 'a'.repeat(64)
const source = intent => intent.arrive('seeOuterShell', { addr, state: 'success', source: 'fd 1' })

function entry(t) {
    performance.clearMarks()
    const saved = Object.assign(new EventTarget(), {
        open: true, dataset: { addr }, removed: false,
        querySelector: () => null,
        remove() { this.removed = true },
    })
    const life = createArena()
    const intent = createSelectionIntent()
    installSelection(intent)
    t.after(() => {
        life.destroy()
        releaseSelection(intent)
        intent.release()
    })
    return { saved, life, intent, mount: () => mountKeepPreview(saved, life) }
}

function playback(t) {
    const receipts = []
    const release = registerWorld({
        watchOuterDraw(drawing, draw) {
            assert.equal(drawing, addr)
            const receipt = { draw, cancelled: false }
            receipts.push(receipt)
            return () => { receipt.cancelled = true }
        },
    })
    t.after(release)
    return { release, receipts }
}

test('a late preview mount reads the accepted selection and binds the current playback', t => {
    const { saved, mount, intent } = entry(t)
    source(intent)
    const { receipts } = playback(t)
    mount()
    assert.equal(saved.removed, false)
    assert.equal(receipts.length, 1)
    receipts[0].draw()
    assert.equal(saved.removed, true)
    assert.equal(receipts[0].cancelled, true)
    assert.deepEqual(performance.getEntriesByType('mark').map(entry => entry.name), [
        'keep:source-received', 'keep:admitted', 'keep:first-live-draw',
    ])
})

test('a lost world leaves the picture standing and a new world replaces the draw receipt', t => {
    const { saved, mount, intent } = entry(t)
    mount()
    const first = playback(t)
    source(intent)
    first.release()
    assert.equal(first.receipts[0].cancelled, true)
    assert.equal(saved.removed, false)
    const second = playback(t)
    first.receipts[0].draw()
    assert.equal(saved.removed, false)
    assert.equal(second.receipts.length, 1)
    second.receipts[0].draw()
    assert.equal(saved.removed, true)
})

test('switching or closing cancels an armed preview without waiting for another frame', async t => {
    for (const [name, move] of [
        ['switch', intent => intent.open({ addr: '/keeps/' + 'b'.repeat(64) })],
        ['close', intent => intent.arrive('outerClose', { local: true })],
    ]) await t.test(name, t => {
        const { saved, mount, intent } = entry(t)
        mount()
        const { receipts } = playback(t)
        source(intent)
        move(intent)
        assert.equal(receipts[0].cancelled, true)
        assert.equal(saved.removed, true)
        source(intent)
        receipts[0].draw()
        assert.equal(receipts.length, 1)
        assert.equal(performance.getEntriesByName('keep:first-live-draw').length, 0)
    })
})

test('native dismissal and teardown cancel the witness without waiting for the socket', async t => {
    for (const reason of ['dismiss', 'destroy']) await t.test(reason, t => {
        const { saved, life, mount, intent } = entry(t)
        const { receipts } = playback(t)
        mount()
        source(intent)
        if (reason === 'destroy') life.destroy()
        else {
            saved.open = false
            saved.dispatchEvent(new Event('toggle'))
        }
        assert.equal(receipts[0].cancelled, true)
        receipts[0].draw()
        assert.equal(saved.removed, reason === 'dismiss')
    })
})

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const element = (props = {}) => Object.assign(new EventTarget(), {
    attrs: new Map(), style: new Map(),
    setAttribute(key, value) { this.attrs.set(key, value) },
    removeAttribute(key) { this.attrs.delete(key) },
}, props)

function stage(saved, { id = 'exact', left = 80, loaded = true } = {}) {
    const pulses = []
    const rim = { animate: frames => pulses.push(frames) }
    const seat = {
        dataset: { entryKeep: id }, left,
        getBoundingClientRect() { return box(this.left, 455, 160, 120) },
        querySelector(name) {
            if (name === '.rim') return rim
            return {
                naturalWidth: loaded ? 160 : 0,
                naturalHeight: loaded ? 120 : 0,
                getBoundingClientRect: () => box(this.left, 455, 160, 120),
            }
        },
    }
    const strip = element({
        isConnected: true,
        querySelectorAll: () => [seat],
        getBoundingClientRect: () => box(50, 450, 700, 125),
    })
    const doc = element({
        hidden: false,
        documentElement: { clientWidth: 800, clientHeight: 600 },
        defaultView: element({
            matchMedia: () => ({ matches: false }),
            getComputedStyle: () => ({ paddingLeft: '16px', paddingRight: '16px', transform: 'matrix(1, 0, 0, 1, 10, 20)' }),
        }),
        getElementById: () => strip,
    })
    const image = {
        naturalWidth: 320,
        naturalHeight: 200,
        getBoundingClientRect: () => box(200, 100, 320, 200),
    }
    const card = element({
        getBoundingClientRect: () => box(200, 100, 320, 200),
        querySelector: () => image,
    })
    card.style.removeProperty = name => delete card.style[name]
    const { attrs, style, setAttribute, removeAttribute } = element()
    style.setProperty = style.set.bind(style)
    style.removeProperty = style.delete.bind(style)
    Object.assign(saved, {
        attrs, style, setAttribute, removeAttribute, ownerDocument: doc,
        querySelector: () => card,
    })
    saved.dataset.keepId = 'exact'
    const landed = (propertyName = 'transform') => card.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName }))
    return { card, doc, landed, pulses, seat, strip }
}

test('owned ink releases immediately; only the complete exact image can catch light', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, mount, intent } = entry(t)
    const { landed, pulses } = stage(saved)
    const { receipts } = playback(t)
    mount()
    source(intent)
    t.mock.timers.tick(2000)
    assert.equal(saved.dataset.phase, 'assembly')
    receipts[0].draw()
    assert.equal(saved.dataset.phase, 'clearing')
    assert.equal(saved.style.get('--keep-arrival-origin'), '0px 0px')
    assert.equal(saved.style.get('--keep-arrival-glide'), 'translate(-120px, 365px) scale(0.5)')
    assert.equal(pulses.length, 0)
    landed()
    landed()
    assert.equal(pulses.length, 1)
    t.mock.timers.tick(KEEP_CADENCE.clearing)
    assert.equal(saved.removed, true)
    assert.equal(receipts[0].cancelled, true)
})

test('a fade that ends before the glide retires without lighting the window', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, mount, intent } = entry(t)
    const { landed, pulses } = stage(saved)
    const { receipts } = playback(t)
    mount()
    source(intent)
    receipts[0].draw()
    landed('opacity')
    assert.equal(saved.removed, true)
    assert.equal(pulses.length, 0)
    landed()
    assert.equal(pulses.length, 0)
})

test('a wrong, clipped or undecoded seat is not a destination', async t => {
    for (const [name, target] of [['wrong', { id: 'other' }], ['clipped', { left: 60 }], ['undecoded', { loaded: false }]]) {
        await t.test(name, t => {
            t.mock.timers.enable({ apis: ['setTimeout'] })
            const { saved, mount, intent } = entry(t)
            const { landed, pulses } = stage(saved, target)
            const { receipts } = playback(t)
            mount()
            source(intent)
            receipts[0].draw()
            assert.equal(saved.dataset.phase, 'clearing')
            assert.equal(saved.attrs.has('data-glide'), false)
            landed()
            assert.equal(pulses.length, 0)
        })
    }
})

test('scrolling away freezes the likeness in place and does not light another seat', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, mount, intent } = entry(t)
    const { card, landed, pulses, seat, strip } = stage(saved)
    const { receipts } = playback(t)
    mount()
    source(intent)
    receipts[0].draw()
    assert.ok(saved.attrs.has('data-glide'))
    seat.left = 30
    strip.dispatchEvent(new Event('scroll'))
    assert.equal(card.style.transform, 'matrix(1, 0, 0, 1, 10, 20)')
    assert.equal(saved.attrs.has('data-glide'), false)
    landed()
    assert.equal(pulses.length, 0)
})

test('losing the witnessed world during flight restores the still and revokes its clock', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, mount, intent } = entry(t)
    const { landed, pulses } = stage(saved)
    const first = playback(t)
    mount()
    source(intent)
    first.receipts[0].draw()
    assert.equal(saved.dataset.phase, 'clearing')
    first.release()
    const second = playback(t)
    landed()
    first.receipts[0].draw()
    t.mock.timers.tick(2000)
    assert.equal(saved.dataset.phase, 'assembly')
    assert.equal(saved.removed, false)
    assert.equal(pulses.length, 0)
    second.receipts[0].draw()
    assert.equal(saved.dataset.phase, 'clearing')
})

test('the saved view stays put while its dismiss button has focus', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, mount, intent } = entry(t)
    const { card, doc } = stage(saved)
    const { receipts } = playback(t)
    mount()
    source(intent)
    doc.activeElement = card
    receipts[0].draw()
    assert.equal(saved.dataset.phase, 'assembly')
    doc.activeElement = null
    saved.dispatchEvent(new Event('focusout'))
    await Promise.resolve()
    assert.equal(saved.dataset.phase, 'clearing')
})
