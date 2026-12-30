import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { play } from './play_rig.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/play-in-parallel.plang', import.meta.url), 'utf8')

function lever() {
    const p = play()
    p.seat(source)
    const x = name => p.position(name)[0]
    const read = () => {
        assert.deepEqual(p.ink.get('lever'), [p.position('A'), p.position('B')])
        const [tip, end] = p.ink.get('pointer')
        assert.deepEqual(end, p.position('mix'))
        assert.deepEqual(tip.slice(1), end.slice(1))
        return [x('A'), x('B'), tip[0]]
    }
    return {
        ...p, read,
        drive(u) { p.drag('hand', u, -32); return read() },
        mix(y) { p.drag('mix', 48, y); return read() },
    }
}

test('same hand and same pointer, different next answer: the mean is not the state', () => {
    const fresh = lever(), cycled = lever()
    assert.deepEqual(fresh.read(), [0, 0, 0])
    cycled.drive(24)
    cycled.drive(-12)
    assert.deepEqual(cycled.drive(0), [-6, 6, 0])
    assert.deepEqual(cycled.choices(), fresh.choices())
    assert.deepEqual(fresh.drive(12), [6, 0, 3])
    assert.deepEqual(cycled.drive(12), [6, 6, 6])
})

test('the side handle reads the same two memories without driving either', () => {
    const p = lever()
    assert.deepEqual(p.drive(36), [30, 18, 24])
    for (const [y, expected] of [[-16, 30], [-8, 27], [0, 24], [8, 21], [16, 18]]) {
        assert.deepEqual(p.mix(y), [30, 18, expected])
    }
    assert.deepEqual(p.drive(12), [18, 18, 18])
    assert.deepEqual(p.drive(0), [6, 18, 18])
    assert.deepEqual(p.mix(-16), [6, 18, 6])
    assert.deepEqual(p.choices().map(c => c.names), [['mix']])
})

test('the initial slopes change at each clearance; a nested excursion closes at its return point', () => {
    const p = lever()
    assert.deepEqual([0, 6, 12, 18, 24, 30, 36].map(u => p.drive(u)[2]), [0, 0, 3, 6, 12, 18, 24])
    const peak = p.read()
    const trough = p.drive(-12)
    p.drive(12)
    assert.deepEqual(p.drive(-12), trough)
    assert.deepEqual(p.drive(36), peak)
})

test('the recorder sees one point per settled sample, never an intermediate mixture', () => {
    const p = lever()
    for (const u of [36, 0, -36, 0, 36]) p.drive(u)
    assert.deepEqual(p.reading('curve').runs, [[
        [0, 56, 0], [36, 80, 0], [0, 68, 0], [-36, 32, 0], [0, 44, 0], [36, 80, 0],
    ]])
})
