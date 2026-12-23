import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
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
