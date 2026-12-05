import test from 'node:test'
import assert from 'node:assert/strict'
import { KeepEntry } from '../../../assets/js/hooks/shell/keep-preview.js'
import { createSelectionIntent, installSelection, releaseSelection } from '../../../assets/js/hooks/shell/selection-intent.js'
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
