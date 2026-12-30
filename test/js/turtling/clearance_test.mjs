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

test('tiles agree with a complete scan across seams, huge guides, kind filters and resets', () => {
    const c = createClearance()
    let seed = 341
    const int = n => (seed = seed * 16807 % 2147483647) % n
    for (let round = 0; round < 3; round++) {
        c.reset()
        const occupied = []
        for (let i = 0; i < 350; i++) {
            const x = int(1100)-550, y = int(900)-450, r = int(20)
            const b = box(x,y,int(80),int(30))
            const kinds = [null,['pin'],['label'],['hidden']][int(4)]
            const overlaps = dy => occupied.some(o => (!kinds || kinds.includes(o.kind)) &&
                o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1+dy && b.y0+dy < o.y1)
            assert.equal(c.overlaps(b,kinds),overlaps(0))
            assert.equal(c.freeSlot(b,{kinds}),[0,13,-13,26,-26].find(dy => !overlaps(dy)) ?? 0)
            if (int(2)) {
                c.reserveCircle({x,y,r})
                occupied.push({...box(x-r,y-r,2*r,2*r),kind:'pin'})
            } else {
                c.reserveBox(b)
                occupied.push({...b,kind:'label'})
            }
        }
        assert.ok(c.reserveCircle({x:0,y:0,r:Number.MAX_VALUE,kind:'large'}))
        assert.equal(c.overlaps(box(1e16,0,20),['large']),true)
        assert.equal(c.overlaps(box(0,0),['large']),true)
        c.reset()
        c.reserveBox(box(-32,-32,32,32))
        assert.equal(c.overlaps(box(0,-10)),false)
        assert.equal(c.overlaps(box(-1,-10)),true)
    }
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
