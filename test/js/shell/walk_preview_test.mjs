import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { createWalkDisplay } from '../../../assets/js/hooks/shell/walk-display.js'
import { applyCheckedSplice, createSourceSnapshot } from '../../../assets/js/turtling/trial_reading.js'

const source = () => createSourceSnapshot('loop 3 do\n fw 5\n wait 1\nend\nfw 2')
const edit = (snapshot, insert) => applyCheckedSplice(snapshot, { from: 5, to: 6, expectedText: '3', insert }).edit

function rig() {
    const frames = new Set(), seen = []
    let time = 0, captures = 0
    const preview = createWalkPreview({
        getAmbients() { captures++; return [] },
        clock: () => time += 10,
        requestFrame(fn) { frames.add(fn); return fn },
        cancelFrame: fn => frames.delete(fn),
        canPreview: () => true,
        publish: (result, edit) => seen.push({ result, edit }),
    })
    const tick = () => {
        assert.equal(frames.size, 1)
        const [fn] = frames
        frames.delete(fn)
        fn()
    }
    return { preview, frames, seen, tick, captures: () => captures }
}

test('only the current measured reading can cross a release; the thread never crosses with it', () => {
    const visibility = []
    let displayed
    const display = createWalkDisplay({
        key: 'test', now: () => 100, reducedMotion: () => false,
        turtle: { setCue: (_, cue) => { displayed = cue } },
        onVisibilityChange: event => visibility.push(event.visible),
    })
    const leg = { from: [0, 0, 0], to: [50, 0, 0] }
    const reading = {
        cue: { segments: [leg] }, measure: { kind: 'distance', ...leg },
        diff: { status: 'ready', ink: { status: 'ready', added: [leg], removed: [] } },
    }
    display.move(10, 10)
    display.show('A', 'fw 50', reading, { hit: [50, 10, 0] })
    const held = display.snapshot()
    assert.equal(held.bufferId, 'A')
    assert.equal(held.cue.passage.light, displayed.passage.light)
    assert.equal(held.cue.passage.measure, reading.measure)
    assert.equal(held.cue.layers.find(l => l.kind === 'measure-layer').aim, null)
    display.show('A', 'fw 51', { ...reading, status: 'partial' })
    assert.equal(display.snapshot(), null)
    display.show('A', 'fw 52', { ...reading, diff: null })
    assert.equal(display.snapshot(), null)
    display.clear()
    display.clear()
    assert.equal(displayed, null)
    assert.deepEqual(visibility, [true, false])
    assert.equal(held.cue.yieldLight(300).focusLight(300), held.cue.focusLight(300))
})

test('paint the candidate before its reference settles; reuse the reference across samples', () => {
    const { preview, frames, seen, tick, captures } = rig()
    const snapshot = source()
    preview.replace(edit(snapshot, '1'), {})
    preview.replace(edit(snapshot, '0'), {})
    assert.equal(captures(), 0)
    tick()
    assert.equal(seen[0].edit.change.insert, '0')
    assert.equal(seen[0].result.cue.segments.length, 1)
    assert.equal(seen[0].result.diff, undefined)
    tick()
    tick()
    assert.equal(seen.length, 1, 'the reference never replaces the candidate on screen')
    tick()
    assert.equal(seen.at(-1).result.diff.status, 'ready')
    preview.replace(null)
    preview.replace(edit(snapshot, '1'), {})
    tick()
    assert.equal(seen.at(-1).result.status, 'partial')
    tick()
    assert.equal(seen.at(-1).result.diff.status, 'ready')
    assert.equal(captures(), 1)
    assert.equal(frames.size, 0)
    preview.clear()
})

test('a held form advances in whole samples, coalesces the hand and drops work on reversal', () => {
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    const move = n => preview.replace(edit(snapshot, String(n)), {})
    const drain = () => {
        for (let i = 0; i < 20 && frames.size; i++) tick()
        assert.equal(frames.size, 0)
    }
    move(0)
    drain()
    seen.length = 0
    move(2)
    tick()
    assert.equal(seen.length, 0, 'a building prefix cannot replace a complete form')
    move(4)
    move(5)
    drain()
    assert.deepEqual(seen.map(({ result, edit }) => [edit.change.insert, result.status, result.cue.segments.length]),
        [['2', 'ready', 3], ['5', 'ready', 6]])
    move(6)
    tick()
    move(7)
    move(5)
    assert.equal(frames.size, 0, 'back at the visible shape, neither outstanding sample is wanted')
    assert.equal(seen.length, 2)
    move(1)
    tick()
    move(2)
    preview.clear()
    assert.equal(frames.size, 0)
    assert.equal(seen.at(-1).result, null)
})

test('a known whole walk need not paint its first sample in pieces', () => {
    const { preview, frames, seen, tick } = rig()
    const snapshot = source()
    preview.replace(edit(snapshot, '2'), { whole: true })
    tick()
    assert.equal(seen.length, 0)
    for (let i = 0; i < 12 && frames.size; i++) tick()
    assert.equal(frames.size, 0)
    assert.ok(seen.length > 0)
    assert.ok(seen.every(({ result }) => result.status === 'ready' && result.cue.segments.length === 3))
    preview.clear()
})
test('retiring a held comparison cannot take the next frame, even with identical source bytes', () => {
    const { preview, frames, seen, tick, captures } = rig()
    preview.replace(edit(source(), '0'), {})
    tick()
    const [stale] = frames
    preview.clear()
    preview.clear()
    assert.equal(frames.size, 0)
    assert.equal(seen.length, 2)
    const next = edit(source(), '1')
    preview.replace(next, {})
    stale()
    assert.equal(seen.at(-1).result, null)
    tick()
    assert.equal(seen.at(-1).edit, next)
    assert.equal(captures(), 2)
    preview.clear()
    assert.equal(frames.size, 0)
})
