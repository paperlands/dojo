import test from 'node:test'
import assert from 'node:assert/strict'
import { KeepEntry } from '../../../assets/js/hooks/shell/keep-preview.js'
import { createSelectionIntent, installSelection, releaseSelection } from '../../../assets/js/hooks/shell/selection-intent.js'
import { STIRRING_CADENCE } from '../../../assets/js/hooks/shell/arrival.js'
import { registerWorld } from '../../../assets/js/weave/world.js'

const addr = '/keeps/' + 'a'.repeat(64)
const source = intent => intent.arrive('seeOuterShell', { addr, state: 'success', source: 'fd 1' })

function entry(t, open = true) {
    performance.clearMarks()
    const saved = Object.assign(new EventTarget(), {
        open, dataset: { addr }, removed: false,
        remove() { this.removed = true },
    })
    const hook = { ...KeepEntry, el: { querySelector: () => saved.open ? saved : null } }
    const intent = createSelectionIntent()
    installSelection(intent)
    t.after(() => {
        hook.destroyed()
        releaseSelection(intent)
        intent.release()
    })
    return { saved, hook, intent }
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
    const { saved, hook, intent } = entry(t)
    source(intent)
    const { receipts } = playback(t)
    hook.mounted()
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
    const { saved, hook, intent } = entry(t)
    hook.mounted()
    const first = playback(t)
    source(intent)
    assert.equal(first.receipts.length, 1)
    hook.disconnected()
    first.release()
    assert.equal(first.receipts[0].cancelled, true)
    assert.equal(saved.removed, false)
    const second = playback(t)
    hook.reconnected()
    first.receipts[0].draw()
    assert.equal(saved.removed, false)
    second.receipts[0].draw()
    assert.equal(saved.removed, true)
    hook.reconnected()
    assert.equal(second.receipts.length, 1)
})

test('switching or closing cancels an armed preview without waiting for another frame', async t => {
    for (const [name, move] of [
        ['switch', intent => intent.open({ addr: '/keeps/' + 'b'.repeat(64) })],
        ['close', intent => intent.arrive('outerClose', { local: true })],
    ]) await t.test(name, t => {
        const { saved, hook, intent } = entry(t)
        hook.mounted()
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

test('native dismissal before mount or during playback never waits for the socket', async t => {
    await t.test('already closed', t => {
        const { hook, intent } = entry(t, false)
        const { receipts } = playback(t)
        hook.mounted()
        source(intent)
        assert.equal(receipts.length, 0)
    })
    await t.test('armed', t => {
        const { saved, hook, intent } = entry(t)
        const { receipts } = playback(t)
        hook.mounted()
        source(intent)
        saved.open = false
        saved.dispatchEvent(new Event('toggle'))
        assert.equal(saved.removed, true)
        assert.equal(receipts[0].cancelled, true)
    })
})

test('teardown cancels immediately, and a late callback cannot remove the saved view', t => {
    const { saved, hook, intent } = entry(t)
    const { receipts } = playback(t)
    hook.mounted()
    source(intent)
    hook.destroyed()
    assert.equal(receipts[0].cancelled, true)
    receipts[0].draw()
    assert.equal(saved.removed, false)
})

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })

function stage(saved, target) {
    const glide = new Map()
    saved.dataset.keepId = 'exact'
    saved.ownerDocument = {
        hidden: false,
        defaultView: { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingLeft: '16px' }) },
        documentElement: { clientWidth: 800, clientHeight: 600 },
        getElementById: () => ({
            querySelectorAll: () => [target],
            getBoundingClientRect: () => box(50, 450, 700, 125),
        }),
    }
    saved.querySelector = () => ({ getBoundingClientRect: () => box(200, 100, 320, 200) })
    saved.style = { setProperty: (name, value) => glide.set(name, value), removeProperty: name => glide.delete(name) }
    saved.toggleAttribute = (_name, value) => { saved.glides = value }
    return glide
}

test('only first live draw starts the crown, and Clearing flies to the exact visible keep', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, hook, intent } = entry(t)
    const glide = stage(saved, { dataset: { entryKeep: 'exact' }, getBoundingClientRect: () => box(80, 455, 160, 100) })
    const { receipts } = playback(t)
    hook.mounted()
    source(intent)
    t.mock.timers.tick(2000)
    assert.equal(saved.dataset.phase, 'assembly')
    receipts[0].draw()
    assert.equal(saved.dataset.phase, 'kindle')
    t.mock.timers.tick(STIRRING_CADENCE.kindle)
    assert.equal(saved.dataset.phase, 'clearing')
    assert.equal(saved.glides, true)
    assert.equal(glide.get('--keep-arrival-glide'), 'translate(-120px, 355px) scale(0.5, 0.5)')
    t.mock.timers.tick(STIRRING_CADENCE.clearing)
    assert.equal(saved.dataset.phase, 'living')
    assert.equal(saved.removed, true)
    assert.equal(receipts[0].cancelled, true)
})

test('a wrong or clipped seat is not a destination', async t => {
    for (const [name, target] of [
        ['wrong', { dataset: { entryKeep: 'other' }, getBoundingClientRect: () => box(80, 455, 160, 100) }],
        ['clipped', { dataset: { entryKeep: 'exact' }, getBoundingClientRect: () => box(60, 455, 160, 100) }],
    ]) await t.test(name, t => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const { saved, hook, intent } = entry(t)
        const glide = stage(saved, target)
        const { receipts } = playback(t)
        hook.mounted()
        source(intent)
        receipts[0].draw()
        t.mock.timers.tick(STIRRING_CADENCE.kindle)
        assert.equal(saved.dataset.phase, 'clearing')
        assert.equal(saved.glides, false)
        assert.equal(glide.size, 0)
    })
})

test('losing the witnessed world during Kindle revokes the reveal and cancels its clock', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { saved, hook, intent } = entry(t)
    stage(saved, {})
    const first = playback(t)
    hook.mounted()
    source(intent)
    first.receipts[0].draw()
    assert.equal(saved.dataset.phase, 'kindle')
    first.release()
    const second = playback(t)
    first.receipts[0].draw()
    t.mock.timers.tick(2000)
    assert.equal(saved.dataset.phase, 'assembly')
    assert.equal(saved.removed, false)
    second.receipts[0].draw()
    assert.equal(saved.dataset.phase, 'kindle')
})
