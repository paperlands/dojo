import test from 'node:test'
import assert from 'node:assert/strict'
import { projectAttention } from '../../../assets/js/nerve/sill-attention.js'

const play = { phase: 'paused', originMs: 200, canScrub: true, scrubTo() {} }
const axis = { origin: 3, canSeekVisit: true, selectedAtMs: 1000 / 24 }

test('a visit owns the ruler; the pause is a magnet, not another mode', () => {
    assert.deepEqual(projectAttention({ axis, play }), {
        ruler: 'visits', magnet: 3, seekOffer: 1000 / 24, hasQuestion: true,
    })
    assert.deepEqual(projectAttention({ play }), {
        ruler: 'time', magnet: 200, seekOffer: null, hasQuestion: false,
    })
    assert.equal(projectAttention({}).ruler, 'hidden')
    assert.equal(projectAttention({ axis: {} }).ruler, 'visits')
})

test('a held trace follows play without a second time control', () => {
    const trace = { ...axis, trace() {} }
    assert.equal(projectAttention({ axis: trace, play }).magnet, 200)
    assert.equal(projectAttention({ axis: trace, play }).seekOffer, null)
    assert.equal(projectAttention({ axis: trace, play: { phase: 'running' } }).ruler, 'time')
})

test('only an actionable encounter can move a paused play, including at zero', () => {
    for (const change of [{ phase: 'running' }, { handGrabbing: true }, { canScrub: false }, { scrubTo: null }]) {
        assert.equal(projectAttention({ axis, play: { ...play, ...change } }).seekOffer, null)
    }
    for (const change of [{ canSeekVisit: false }, { selectedAtMs: NaN }, { selectedAtMs: -1 }]) {
        assert.equal(projectAttention({ axis: { ...axis, ...change }, play }).seekOffer, null)
    }
    assert.equal(projectAttention({ axis: { ...axis, selectedAtMs: 0 }, play }).seekOffer, 0)
})
