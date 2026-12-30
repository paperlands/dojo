import test from 'node:test'
import assert from 'node:assert/strict'
import { atTurn, openTurn } from '../profile/open_turn.mjs'
import { walk } from '../laws/walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'

test('a second author chooses which rate survives, leaving the first reading intact', () => {
    for (const [a, b, gap, middle] of [
        [-10, -8, 2, 'corner'],
        [3, 5, 2, 'corner'],
        [-10, 32, 'corner', 11],
        [-10, 8, 'corner', 'corner'],
        [10, 12, 2, 11],
    ]) {
        const { before, choose } = openTurn()
        const saved = atTurn(before)
        assert.deepEqual(saved.gap, [2, 'insufficient', 'not observed'])
        assert.deepEqual(saved.midpoint, [11, 'insufficient', 'not observed'])
        assert.deepEqual(before.map(h => h.observe(1).position[0]), [10, 15])
        const next = atTurn(choose(a, b))
        assert.deepEqual(next.A, [10, a === 10 ? 10 : 'corner', a])
        assert.deepEqual(next.B, [12, b === 12 ? 12 : 'corner', b])
        assert.deepEqual(next.gap, [2, gap, b-a])
        assert.deepEqual(next.midpoint, [11, middle, (a+b)/2])
        assert.deepEqual(atTurn(before), saved)
        assert.throws(() => choose(10, 12), /already|taken/)
    }
})

test('a prewritten continuation and an invitation give identical evidence at the turn', () => {
    const w = walk(`as A do
  speed 10
  fw 20
end
as B do
  jmp 3
  speed 12
  fw 24
end
wait 2`)
    function at(ms) {
        w.advance(ms)
        return createObservation(w.s, ms).histories(['A', 'B'].map(w.point))
    }
    const fixed = at(1000)
    const { before, choose } = openTurn()
    assert.deepEqual(atTurn(fixed), atTurn(before))
    assert.deepEqual(atTurn(at(1500)).gap, [2, 2, 2])
    assert.deepEqual(atTurn(choose(-10, 8)).gap, [2, 'corner', 18])
    assert.deepEqual(atTurn(fixed).gap, [2, 'insufficient', 'not observed'])
})

test('giving the learners time to think is different from making the walkers rest', () => {
    const { before, choose } = openTurn()
    assert.throws(() => choose(0, 0), /nonzero/)
    const next = atTurn(choose(-10, -8, true))
    assert.deepEqual(next.gap, [2, 'corner', 0])
    assert.deepEqual(atTurn(before).gap, [2, 'insufficient', 'not observed'])
})
