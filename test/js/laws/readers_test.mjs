import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReadouts } from '../../../assets/js/turtling/laws/readout.js'

function fixture() {
    const r = createReadouts()
    const left = { name: 'left' }, right = { name: 'right' }
    const read = frame => { r.readsink(frame); return 1 }
    const moving = frame => r.varyingDrives(() => true, f => f === frame).map(d => d.drive)
    return { r, left, right, read, moving }
}

test('moving membership walks toward consumers, in declaration order, once per diamond', () => {
    const { r, left, right, read } = fixture()
    const a = r.register(1, 'a', () => read(left))
    const b = r.register(1, 'b', () => r.value(a))
    const c = r.register(1, 'c', () => r.value(a))
    for (let i = 0; i < 100; i++) r.register(1, `fixed${i}`, () => read(right), 'fixed')
    r.register(1, 'first', () => r.value(b) + r.value(c), 'first')
    r.register(2, 'second', () => r.value(a), 'second')
    r.recompute()
    const visited = []
    const plan = r.varyingDrives(drive => { visited.push(drive); return true }, frame => frame === left)
    assert.deepEqual(visited, ['first', 'second'])
    assert.deepEqual(plan.map(d => d.drive), visited)
    assert.deepEqual(plan[0].frames, [left])
})

test('only a committed reading changes edges, even when the new answer is equal', () => {
    const { r, left, right, read, moving } = fixture()
    let target = left
    const a = r.register(1, 'a', () => read(target))
    const b = r.register(2, 'b', () => r.value(a), 'mark')
    assert.equal(r.value(b), 1)
    assert.deepEqual(moving(left), ['mark'])
    target = right
    assert.equal(r.sample(b), 1)
    r.preflight(() => r.value(b), left)
    assert.deepEqual(moving(right), [])
    assert.deepEqual(moving(left), ['mark'])
    assert.deepEqual(r.recompute(), [])
    assert.deepEqual(moving(right), ['mark'])
    assert.equal(r.observesName('left'), false)
    assert.equal(r.register(1, 'a', () => read(left)), a)
    assert.deepEqual(moving(right), [])
    r.recompute()
    assert.deepEqual(moving(left), ['mark'])
    r.retire(1, 'a')
    assert.deepEqual(moving(left), [])
    r.release(2)
    r.register(1, 'fresh', () => read(right), 'fresh')
    r.recompute()
    assert.deepEqual(moving(right), ['fresh'])
    r.releaseAll()
    assert.deepEqual(moving(right), [])
    assert.equal(r.observesName('right'), false)
})

test('a retiring computation cannot attach its unfinished reads to its replacement', () => {
    const { r, left, right, read, moving } = fixture()
    let retire = false
    r.register(1, 'old', () => {
        if (!retire) return read(left)
        read(right)
        r.release(1)
        return 9
    }, 'old')
    r.recompute()
    retire = true
    assert.deepEqual(r.recompute(), [])
    assert.deepEqual(moving(left), [])
    assert.deepEqual(moving(right), [])
    assert.equal(r.observesName('right'), false)
})
test('cycles invalidate scalar descendants and recovery reconnects the surviving branch', () => {
    const { r, left, right, read, moving } = fixture()
    let cycle = false
    const a = r.register(1, 'a', () => cycle ? r.value(b) : read(left))
    const b = r.register(1, 'b', () => r.value(a))
    const c = r.register(2, 'c', () => r.value(b), 'c')
    const d = r.register(2, 'd', () => read(right), 'd')
    r.recompute()
    cycle = true
    const changes = r.recompute()
    assert.deepEqual(changes.filter(row => row.cycle).map(row => row.id), [a, b])
    assert.equal(r.value(c), undefined)
    assert.equal(r.value(d), 1)
    assert.deepEqual(moving(left), [])
    cycle = false
    r.recompute()
    assert.equal(r.value(c), 1)
    assert.deepEqual(moving(left), ['c'])
})
