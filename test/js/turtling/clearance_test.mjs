import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClearance } from '../../../assets/js/turtling/clearance.js'

const box = (x, y, w = 20, h = 12) => ({ x0: x, y0: y, x1: x + w, y1: y + h })

test('a reserved pin is the nearest thing a ghost can measure', () => {
    const clearance = createClearance()
    assert.equal(clearance.nearest([10, 10]), null, 'an empty frame offers no distance')
    clearance.reserveCircle({ x: 10, y: 10, r: 18, kind: 'pin' })
    const near = clearance.nearest([14, 13])
    assert.equal(near.kind, 'pin')
    assert.equal(near.r, 18)
    assert.equal(near.distance, 5)
    assert.equal(clearance.nearest([14, 13], ['guide']), null, 'a query can ignore the pins')
})

test('boxes and circles answer the same overlap question', () => {
    const clearance = createClearance()
    clearance.reserveBox(box(40, 40), 'pin-label')
    assert.equal(clearance.overlaps(box(50, 45)), true, 'a label under a label collides')
    assert.equal(clearance.overlaps(box(70, 45)), false, 'an open field admits writing')
    clearance.reserveCircle({ x: 100, y: 100, r: 6, kind: 'guide' })
    assert.equal(clearance.overlaps(box(94, 94, 4, 4), ['guide']), true)
    assert.equal(clearance.overlaps(box(94, 94, 4, 4), ['pin']), false)
})

test('a crowded name steps clear by whole rows, and never flees forever', () => {
    const clearance = createClearance()
    clearance.reserveBox(box(50, 38), 'pin-label')
    assert.equal(clearance.freeSlot(box(50, 38), { step: 13, tries: 2 }), 13)
    assert.equal(clearance.freeSlot(box(50, 60), { step: 13, tries: 2 }), 0, 'air needs no nudge')
    clearance.reserveBox(box(50, 38 + 13), 'pin-label')
    assert.equal(clearance.freeSlot(box(50, 38), { step: 13, tries: 2 }), -13)
    clearance.reserveBox(box(50, 38 - 13), 'pin-label')
    clearance.reserveBox(box(50, 38 + 26), 'pin-label')
    clearance.reserveBox(box(50, 38 - 26), 'pin-label')
    assert.equal(clearance.freeSlot(box(50, 38), { step: 13, tries: 2 }), 0,
        'a name stays put rather than leave its pin')
})

test('a new frame begins with nothing spoken', () => {
    const clearance = createClearance()
    clearance.reserveCircle({ x: 1, y: 2, r: 3 })
    clearance.reserveBox(box(1, 2))
    assert.equal(clearance.size, 2)
    clearance.reset()
    assert.equal(clearance.size, 0)
    assert.equal(clearance.nearest([1, 2]), null)
})
