import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisitReel, paintReel } from '../../../assets/js/editor/visit-reel.js'
import { visitDrag, visitWheel } from '../../../assets/js/editor/visit-motion.js'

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
    function select(index) {
        widget.visitIndex = index
        stops.push(index)
        control.bind(button, widget)
    }
    const control = createVisitReel((delta, grip) => select(grip.visitIndex + delta), null, (_, index) => select(index))
    control.bind(button, widget)
    const pointer = { pointerId: 2, button: 0, clientX: 10, clientY: 100 }
    return {
        stops, frames, button, select,
        offset: () => style.get('--wind'),
        press: (visit = widget.visitIndex) => button.onpointerdown({ ...pointer, timeStamp: 0, target: { dataset: { visit } } }),
        click: () => control.activate(button, { ...pointer, target: button, detail: 1 }),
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

test('a dense drag takes up the grip before counting visits from the touched neighbor', () => {
    const drag = visitDrag({ visitIndex: 1, visitCount: 500 }, 2, 0)
    assert.equal(drag.move(5, 0, 100), null)
    assert.equal(drag.move(6, 0, 200).index, 2)
    assert.equal(drag.move(7, 0, 300).index, 3)
    assert.equal(drag.move(-7, 0, 400).index, 1)
})

test('a wheel burst begins on the pointed visit, then steps from the new center', () => {
    const wheel = visitWheel()
    const grip = visitIndex => ({ visitIndex, visitCount: 500 })
    assert.equal(wheel(12, 0, 0, grip(2), 3), null)
    assert.equal(wheel(24, 0, 20, grip(2), 3), 4)
    assert.equal(wheel(36, 0, 50, grip(4), 5), 5)
    assert.equal(wheel(-36, 0, 280, grip(5), 4), 3)
})

test('a spark retraces the same fraction of a scrub, with no independent clock', () => {
    for (const reduced of [false, true]) {
        const r = reel({ reduced })
        const style = new Map()
        r.button.nextElementSibling = {
            dataset: { source: 'beacon' },
            getBoundingClientRect: () => ({ left: 240, top: 10, bottom: 30 }),
            style: { setProperty: (k, v) => style.set(k, v), removeProperty: k => style.delete(k) },
        }
        r.button.closest = () => ({ querySelector: () => ({
            getBoundingClientRect: () => ({ left: 120, top: 70, bottom: 90 }),
        }) })
        r.press()
        r.wind(9, 100)
        const middle = style.get('--flight')
        assert.equal(middle, reduced ? undefined : '-60px 30px')
        r.wind(18, 200)
        assert.equal(style.has('--flight'), false)
        r.wind(9, 300)
        assert.equal(style.get('--flight'), middle)
        assert.equal(r.frames.size, 0)
        r.release(400)
        assert.equal(style.has('--flight'), false)
    }
})
test('a captured click focuses the pressed visit; a drag there starts from the new center', () => {
    const r = reel()
    r.press(2)
    r.release(100)
    assert.equal(r.click(), true)
    assert.deepEqual(r.stops, [2])
    r.press(3)
    r.wind(18, 200)
    r.release(300)
    assert.equal(r.click(), true)
    assert.deepEqual(r.stops, [2, 3], 'the neighbor slid under the pointer; the drag did not click it')
    r.button.onpointerleave()
    r.press(4)
    r.wind(18, 400)
    r.release(500)
    assert.deepEqual(r.stops, [2, 3, 5])
})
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

test('an independent visit takes the wheel, even from a queued flick on the same term', () => {
    const r = reel()
    r.press()
    r.wind(18, 20)
    r.release(25)
    const [alreadyQueued] = r.frames.values()
    r.select(8)
    alreadyQueued(400)
    r.button.onpointerleave()
    assert.deepEqual(r.stops, [2, 8])
    assert.equal(r.frames.size, 0)
    assert.equal(r.offset(), undefined)
})

test('returning over the same visit is a new position, not permission to restore the old grip', () => {
    const { button } = reel()
    const walk = { steps: [{ index: 0 }, { index: 1 }, { index: 0 }], outward: [0, 1], retracing: true }
    const start = { term: {}, watching: false, walk, visitIndex: 0, walkIndex: 0, visitCount: 2 }
    const moves = []
    const control = createVisitReel((delta, grip) => {
        const walkIndex = grip.origin + delta
        moves.push(walkIndex)
        control.bind(button, { ...start, walkIndex, visitIndex: walk.steps[walkIndex].index })
    })
    const wheel = timeStamp => button.onwheel({ deltaY: 36, preventDefault() {}, stopPropagation() {}, timeStamp })
    control.bind(button, start)
    wheel(10)
    wheel(40)
    button.onpointerleave()
    assert.deepEqual(moves, [1, 2, 0], 'leaving restores uninterrupted exploration')
    wheel(200)
    wheel(230)
    control.bind(button, { ...start, walkIndex: null })
    button.onpointerleave()
    assert.deepEqual(moves, [1, 2, 0, 1, 2], 'another selection owns the very same visit')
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

test('an overview reel separates values instead of fusing them', () => {
    const cells = []
    const reelEl = {
        dataset: {}, get children() { return cells },
        appendChild(node) { cells.push(node); return node },
        parentElement: { dataset: {} },
    }
    const doc = {
        defaultView: {},
        createElement: () => ({ dataset: {}, style: { setProperty() {} }, className: '', textContent: '', title: '' }),
    }
    paintReel(reelEl, { samples: [-1, 1], visitIndex: null, visitCount: 2, reading: { number: '-1 · 1' }, following: false }, doc)
    assert.deepEqual(cells.filter(c => c.dataset.visit != null).map(c => c.textContent), ['-1', ' · 1'])
})
