import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roundedDyadicRatio } from '../../../assets/js/turtling/mafs/dyadic.js'

test('rounded underflow returns positive zero for either sign', () => {
    for (const numerator of [-1n, 1n]) {
        assert.ok(Object.is(roundedDyadicRatio(numerator, 4n, -1074), 0))
        assert.ok(Object.is(roundedDyadicRatio(numerator, 2n, -1074), 0))
    }
    assert.equal(roundedDyadicRatio(-3n, 4n, -1074), -Number.MIN_VALUE)
    assert.equal(roundedDyadicRatio(3n, 4n, -1074), Number.MIN_VALUE)
})
