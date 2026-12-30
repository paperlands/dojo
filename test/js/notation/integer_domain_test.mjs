
import { test, describe } from "node:test"
import assert from "node:assert/strict"

import { Parser } from "../../../assets/js/turtling/mafs/parse.js"
import { Evaluator } from "../../../assets/js/turtling/mafs/evaluate.js"

const ev = (s) => new Evaluator().run(new Parser().parse(s), {})

describe("integer state across the binary64 precision boundary", () => {
    test("spelling, folding and cancellation choose the same value", () => {
        const n = 14472334024676221n
        for (const source of [String(n), "14472334024676221.0", "1.4472334024676221e16", "8944394323791464+5527939700884757"]) {
            assert.equal(ev(source), n)
            assert.equal(ev(`(${source})-14472334024676220`), 1)
        }
        assert.equal(ev("1e16 === 10000000000000000"), 1)
        assert.equal(ev("1e16+1 > 1e16"), 1)
        assert.equal(ev("[1e16+1,0] > [1e16,1]"), 1)
        assert.equal(ev("[1e16,0] === [10000000000000000,0]"), 1)
        assert.equal(ev("2^53+1"), 9007199254740993n)
        assert.equal(ev("round(2^53+1, 2)"), 9007199254740994n)
        assert.equal(ev("((2^53+1)*7)/7"), 9007199254740993n)
        assert.equal(ev("(2^53+1) & 1"), 1)
        assert.equal(ev("abs(-14472334024676221)"), n)
        assert.equal(ev("sin(14472334024676221)"), ev("sin(301)"))
    })

    test("floor division reconstructs the integer with either sign of divisor", () => {
        for (const a of [1n, -1n, 14472334024676221n, -14472334024676221n]) {
            for (const b of [360n, -360n, 9007199254740993n, -9007199254740993n]) {
                const q = BigInt(ev(`${a} // ${b}`)), r = BigInt(ev(`mod(${a}, ${b})`))
                assert.equal(q * b + r, a)
                assert.ok(b > 0 ? 0n <= r && r < b : b < r && r <= 0n)
            }
        }
    })

    test("equal represented integers have the same arithmetic, regardless of storage", () => {
        const inputs = ["1e16", "(1e16+0.5)", "sqrt(1e32)"]
        for (const x of inputs) {
            assert.equal(ev(`${x} === 1e16`), 1)
            assert.equal(ev(`${x}+1-1e16`), 1)
            assert.equal(ev(`mod(1,${x})`), 1)
            assert.equal(ev(`mod(${x}*3+1,3)`), 1)
            assert.equal(ev(`[${x}+1,1] > [1e16,1]`), 1)
        }
    })

    test("round makes its choice from the remainder, including negative steps and ties", () => {
        for (const n of [1n, 2n, 3n, 9007199254740991n, 9007199254180702n, 9007199254740993n]) {
            for (const x of [n, -n]) for (const step of [2n, 3n, 5n, -2n, -3n, -5n]) {
                const actual = BigInt(ev(`round(${x},${step})`))
                const gap = x - actual
                assert.equal(actual % step, 0n)
                assert.ok(4n * gap * gap <= step * step)
                if (4n * gap * gap === step * step) assert.ok(gap * step < 0n)
            }
        }
        for (const x of ['-1', '-0', '0', '1']) for (const step of [-3, 3, -2, 2]) {
            assert.ok(Object.is(ev(`round(${x},${step})`), Math.round(Number(x) / step) * step))
        }
        assert.equal(ev("mod(0.5, 1e16)"), 0.5)
        assert.ok(Number.isNaN(ev("round(1,0)")))
    })
    test("inexact operands project; finite range and non-answers retain their previous contract", () => {
        assert.equal(typeof ev("1e16+0.5"), "number")
        assert.equal(ev("2^1023"), 2n ** 1023n)
        assert.equal(ev("2^1024"), Infinity)
        assert.equal(ev("2^10000000000000000"), Infinity)
        assert.equal(ev("1e308*1e308"), Infinity)
        assert.equal(ev("1e16/0"), Infinity)
        assert.ok(Number.isNaN(ev("mod(1e16, 0)")))
    })
})
describe("integer division and remainder", () => {
    test("the measured boundary case no longer overflows", () => {
        assert.equal(ev("mod(9007199254740990, 9007199254740991)"), 9007199254740990)
    })

    test("the remainder follows the divisor (a ring remainder)", () => {
        assert.equal(ev("mod(-7, 3)"), 2)
        assert.equal(ev("mod(7, -3)"), -2)
        assert.equal(ev("mod(-1, 4)"), 3)
        assert.equal(ev("mod(7, 4)"), 3)
    })

    test("division floors toward minus infinity", () => {
        assert.equal(ev("7 // 3"), 2)
        assert.equal(ev("-7 // 3"), -3)
        assert.equal(ev("7 // -3"), -3)
    })

    test("the identity holds across the safe domain", () => {
        for (const a of [-5000, -1000, -7, -1, 0, 1, 7, 999, 5000]) {
            for (const b of [-9, -3, 4, 7]) {
                assert.equal(ev(`(${a} // ${b}) * ${b} + mod(${a}, ${b})`), a, `${a} // ${b}`)
            }
        }
    })

    test("the identity holds at the boundary pair (zero quotient)", () => {
        assert.equal(ev("9007199254740990 // 9007199254740991 * 9007199254740991 + mod(9007199254740990, 9007199254740991)"), 9007199254740990)
    })

    // An oracle OUTSIDE our arithmetic: BigInt is exact, so quotient and remainder
    // are checked independently rather than through a reconstruction that could
    // share a mistake with the operation under test.
    test("quotient and remainder match an exact BigInt oracle across the boundary", () => {
        const floorDiv = (a, b) => {
            const A = BigInt(a), B = BigInt(b)
            let q = A / B
            if (A % B !== 0n && (A < 0n) !== (B < 0n)) q -= 1n
            return Number(q)
        }
        const floorMod = (a, b) => {
            const A = BigInt(a), B = BigInt(b)
            let m = A % B
            if (m !== 0n && (m < 0n) !== (B < 0n)) m += B
            return Number(m)
        }
        const values = [0, 1, -1, 7, -7, 4503599627370495, 9007199254740990, 9007199254740991, -9007199254740990, -9007199254740991]
        const divisors = [1, -1, 2, -2, 3, -3, 7, -7, 9007199254740991, -9007199254740991]
        for (const a of values) {
            for (const b of divisors) {
                assert.equal(ev(`${a} // ${b}`), floorDiv(a, b), `${a} // ${b}`)
                assert.equal(ev(`mod(${a}, ${b})`), floorMod(a, b), `mod(${a}, ${b})`)
            }
        }
    })
})
