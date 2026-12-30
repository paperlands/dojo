import assert from 'node:assert/strict'
import test from 'node:test'
import { captureFrames, startFrameTrace } from '../../../assets/js/turtling/profile/trace_spans.js'

function rig() {
    const turtle = {
        scheduler: { root: {} }, compositor: { advance() {} }, _frameSeq: 5,
        onFrame(fn) {
            this.compositor.advance()
            return fn?.(this)
        },
        _drawCues() {},
    }
    let t = 0
    const original = turtle.onFrame
    const frames = captureFrames(turtle, () => ++t)
    return { turtle, frames, original }
}

test('nested rendering never gives the inner frame ID to its parent', () => {
    const { turtle, frames } = rig()
    turtle.onFrame(t => {
        t._frameSeq++
        t.onFrame(u => { u._frameSeq++; u._drawCues() })
        t._drawCues()
    })
    const [outer, inner] = frames.read().recent
    assert.equal(outer.id, null)
    assert.equal(inner.id, 7)
    assert.deepEqual(outer.spans, { scheduler: 1, 'cue-draw': 1 })
    assert.deepEqual(outer.spans, inner.spans)
    assert.ok(outer.duration > inner.duration)
    assert.equal(turtle.onFrame(() => 'early'), 'early')
    assert.equal(frames.read().recent[0].id, null)
    assert.throws(() => turtle.onFrame(() => { throw Error('original') }), /original/)
    assert.equal(frames.read().recent[0].id, null)
    frames.stop()
})

test('mid-render stop or replacement seals the original frame window', () => {
    for (const action of ['stop', 'scheduler', 'root']) {
        const { turtle, frames, original } = rig()
        turtle.onFrame(t => ++t._frameSeq)
        const held = frames.read()
        turtle.onFrame(t => {
            if (action === 'stop') frames.stop()
            else if (action === 'root') t.scheduler.root = {}
            else t.scheduler = { root: {} }
            t._frameSeq++
        })
        assert.equal(turtle.onFrame, original)
        assert.deepEqual(frames.read(), held)
        frames.stop()
    }
})

test('capture is bounded and a stale stop does not replace a newer method', () => {
    const { turtle, frames } = rig()
    for (let i = 0; i < 130; i++) turtle.onFrame(t => ++t._frameSeq)
    const held = frames.read()
    assert.equal(held.total, 130)
    assert.equal(held.recent.length, 120)
    assert.equal(held.recent[0].id, 135)
    assert.equal(held.recent.at(-1).id, 16)
    assert.throws(() => { held.recent[0].spans.scheduler = 0 }, TypeError)
    const newer = () => {}
    turtle.onFrame = newer
    frames.stop()
    assert.equal(turtle.onFrame, newer)
})

test('installation is atomic if a later target rejects its wrapper', () => {
    const parent = { onFrame() {} }
    for (const capture of [captureFrames, startFrameTrace]) {
        const t = Object.create(parent)
        t.compositor = Object.freeze({ advance() {} })
        assert.throws(() => capture(t), TypeError)
        assert.equal(Object.hasOwn(t, 'onFrame'), false)
        assert.equal(t.onFrame, parent.onFrame)
    }
})
