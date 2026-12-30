import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openWatch, step } from '../../../assets/js/editor/watch-law.js'

const peer = line => ({ kind: 'peerLine', line, docLines: 40 })
const resume = head => ({ kind: 'resume', head })
const hand = (caret, spendCaret) => ({ kind: 'hand', caret, spendCaret })
const send = (state, ...events) => events.reduce((s, e) => step(s, e).state, state)

test('a fresh OuterShell can see the peer without following them', () => {
    const watch = openWatch()
    assert.deepEqual(watch, { user_attention: 'reader', peerAt: null, ownCaret: null })
    assert.deepEqual(step(watch, resume(5)), { state: watch }, 'no line, no follow')
    const first = step(watch, peer(12))
    assert.equal(first.state.user_attention, 'reader')
    assert.equal(first.mark, 12)
    assert.equal(first.claim, undefined)
    assert.equal(first.viewport, undefined)
    assert.equal(step(first.state, peer(12)).state, first.state, 'repeated line is a no-op')
})

test('explicit follow goes to the current peer line, then follows subsequent movement', () => {
    const watch = send(openWatch(), peer(4), peer(12))
    const follow = step(watch, { ...resume(100), line: 4 })
    assert.equal(follow.state.user_attention, 'peer')
    assert.equal(follow.state.ownCaret, 100)
    assert.equal(follow.claim, 12)
    assert.equal(follow.viewport, 12)
    const moved = step(follow.state, peer(19))
    assert.equal(moved.mark, 19)
    assert.equal(moved.viewport, 19)
    assert.equal(moved.claim, 19)
    assert.equal(moved.state.ownCaret, 100)
    assert.equal(step(moved.state, { kind: 'reassert', caret: 2 }).claim, 19)
})

test('leaving follow stops the glide without forgetting the peer; re-entry is explicit', () => {
    const following = send(openWatch(), peer(12), resume(100))
    const left = step(following, hand())
    assert.equal(left.halt, true)
    assert.equal(left.claim, null)
    assert.equal(left.state.user_attention, 'reader')
    assert.equal(left.state.peerAt, 12)
    const later = step(left.state, peer(19))
    assert.equal(later.mark, 19)
    assert.equal(later.viewport, undefined)
    assert.equal(step(later.state, { kind: 'reassert', caret: 3 }).claim, 3)
    assert.equal(step(later.state, resume(3)).viewport, 19)
})

test('a follow caret is never the insertion point of a new draft', () => {
    const watching = send(openWatch(), peer(5), resume(100))
    const typed = send(watching, hand(5))
    const draft = step(typed, { kind: 'draftEnter' })
    assert.equal(draft.caret, 100)
    assert.equal(step(draft.state, { kind: 'draftEnter' }).caret, undefined)
    assert.equal(send(watching, hand(5, true)).ownCaret, null, 'a click places a new caret')
    assert.equal(send(watching, hand(), hand(27, true)).ownCaret, null, 'a click after handoff also places a new caret')
})

test('draft and subject replacement remove the follow control and its viewport rights', () => {
    const watching = send(openWatch(), peer(5), resume(100))
    const draft = step(watching, { kind: 'draftView' })
    assert.equal(draft.state.peerAt, null)
    assert.equal(draft.state.user_attention, 'reader')
    assert.equal(draft.mark, null)
    assert.equal(draft.halt, true)
    assert.deepEqual(step(watching, { kind: 'open' }), { state: openWatch(), halt: true, mark: null })
    assert.deepEqual(step(openWatch(), { kind: 'land', line: 1 }), { state: openWatch(), viewport: 1 })
})

test('invalid lines cannot claim, scroll, or replace a good position', () => {
    const watching = send(openWatch(), peer(5), resume(100))
    for (const bad of [0, -1, 1.5, '5', NaN, 41]) {
        assert.deepEqual(step(watching, peer(bad)), { state: watching })
    }
    const gone = step(watching, peer(null))
    assert.equal(gone.mark, null)
    assert.equal(gone.halt, true)
    assert.equal(gone.viewport, undefined)
    assert.throws(() => step(watching, { kind: 'wheel' }), /unknown event/)
})
