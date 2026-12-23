import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisitReel } from '../../../assets/js/editor/visit-reel.js'

function reel({ reduced = false } = {}) {
    const frames = new Map()
    let tick = 0
    const win = {
        matchMedia: () => ({ matches: !reduced }),
        performance: { now: () => 0 },
        requestAnimationFrame(fn) { frames.set(++tick, fn); return tick },
        cancelAnimationFrame(id) { frames.delete(id) },
    }
    const style = new Map()
    const button = {
        ownerDocument: { defaultView: win }, isConnected: true, dataset: {}, setPointerCapture() {},
        style: { setProperty: (name, value) => style.set(name, value), removeProperty: name => style.delete(name) },
    }
    const widget = { term: {}, watching: true, visitIndex: 1, visitCount: 10 }
    const stops = []
    const control = createVisitReel((delta, grip) => {
        widget.visitIndex = grip.visitIndex + delta
        stops.push(widget.visitIndex)
        control.bind(button, widget)
    })
    control.bind(button, widget)
    const pointer = { pointerId: 2, button: 0, clientX: 10, clientY: 100 }
    return {
        stops, frames, button,
        offset: () => style.get('--wind'),
        press: () => button.onpointerdown({ ...pointer, timeStamp: 0, target: { dataset: { visit: widget.visitIndex } } }),
        wind: (dy, timeStamp) => button.onpointermove({ ...pointer, clientY: 100 - dy, timeStamp }),
        release: timeStamp => button.onpointerup({ ...pointer, type: 'pointerup', timeStamp }),
        frame(now) {
            for (const [id, fn] of [...frames]) {
                frames.delete(id)
                fn(now)
            }
        },
        destroy: () => control.unbind(button),
    }
}

test('a slow hand moves between visits without changing the cue until it crosses the midpoint', () => {
    const r = reel()
    r.press()
    r.wind(7, 100)
    assert.ok(r.offset() > 0 && r.offset() < .5)
    assert.deepEqual(r.stops, [])
    r.wind(12, 200)
    assert.ok(r.offset() < 0)
    assert.deepEqual(r.stops, [2])
    r.wind(260, 300)
    assert.ok(r.offset() > 0 && r.offset() <= .32)
    r.wind(500, 400)
    assert.deepEqual(r.stops, [2, 9])
    r.release(480)
    assert.equal(r.frames.size, 0)
    assert.equal(r.offset(), undefined)
})

test('a flick coasts forward, then settles on a recorded visit', () => {
    const r = reel()
    r.press()
    r.wind(18, 20)
    r.release(25)
    assert.equal(r.frames.size, 1)
    for (const time of [25, 50, 90, 160, 240, 400]) r.frame(time)
    assert.equal(r.stops[0], 2)
    assert.equal(r.stops.at(-1), 6)
    assert.deepEqual(r.stops, [...new Set(r.stops)].sort((a, b) => a - b))
    assert.equal(r.frames.size, 0)
    assert.equal(r.button.dataset.winding, undefined)
})

test('a new grip or teardown interrupts momentum and reduced motion uses direct steps only', () => {
    for (const interrupt of ['press', 'destroy']) {
        const r = reel()
        r.press()
        r.wind(18, 20)
        r.release(25)
        r[interrupt]()
        r.frame(400)
        assert.deepEqual(r.stops, [2])
        assert.equal(r.frames.size, 0)
    }
    const r = reel({ reduced: true })
    r.press()
    r.wind(18, 20)
    assert.equal(r.offset(), undefined)
    r.release(25)
    assert.equal(r.frames.size, 0)
    assert.deepEqual(r.stops, [2])
})
