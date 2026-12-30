import { dyadicParts, roundedDyadicRatio } from './dyadic.js'

const abs = n => n < 0n ? -n : n

export function gcd(a, b) {
    a = abs(a); b = abs(b)
    while (b) { const t = a % b; a = b; b = t }
    return a || 1n
}

class Ratio {
    constructor(numerator, denominator) {
        this.kind = 'rational'
        this.numerator = numerator
        this.denominator = denominator
        Object.freeze(this)
    }

    valueOf() { return ratioNumber(this) }
    toString() {
        return this.denominator === 1n ? String(this.numerator) : `${this.numerator}/${this.denominator}`
    }
}

export function rational(numerator, denominator = 1n) {
    if (denominator === 0n) return null
    if (denominator < 0n) { numerator = -numerator; denominator = -denominator }
    const divisor = denominator === 1n ? 1n : gcd(numerator, denominator)
    return new Ratio(numerator / divisor, denominator / divisor)
}

export function rationalOfNumber(value) {
    if (typeof value === 'bigint') return rational(value)
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    if (Number.isInteger(value)) return rational(BigInt(value))
    const { significand, shift } = dyadicParts(value)
    return rational(significand, 1n << (1074n - shift))
}

export const isRatio = value => value instanceof Ratio
export const rationalOfValue = value => isRatio(value) ? value : rationalOfNumber(value)

export const ratioNeg = a => new Ratio(-a.numerator, a.denominator)

export function ratioAdd(a, b) {
    const common = gcd(a.denominator, b.denominator)
    const left = b.denominator / common, right = a.denominator / common
    return rational(a.numerator * left + b.numerator * right, a.denominator * left)
}

export const ratioSub = (a, b) => ratioAdd(a, ratioNeg(b))

export const ratioEqual = (a, b) => isRatio(a) && isRatio(b) &&
    a.numerator === b.numerator && a.denominator === b.denominator
export function ratioMul(a, b) {
    const left = gcd(a.numerator, b.denominator), right = gcd(b.numerator, a.denominator)
    return new Ratio((a.numerator / left) * (b.numerator / right),
        (a.denominator / right) * (b.denominator / left))
}

export function ratioDiv(a, b) {
    return b.numerator === 0n ? null : ratioMul(a, rational(b.denominator, b.numerator))
}

export function ratioCompare(a, b) {
    const difference = a.numerator * b.denominator - b.numerator * a.denominator
    return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

export function ratioSquares(values) {
    let sum = rational(0n)
    for (const value of values) {
        const x = rationalOfValue(value)
        sum = ratioAdd(sum, ratioMul(x, x))
    }
    return sum
}
export function ratioNumber(ratio) {
    if (typeof ratio === 'number') return ratio
    const { numerator, denominator } = ratio
    const a = Number(numerator), b = Number(denominator)
    return Number.isSafeInteger(a) && Number.isSafeInteger(b) ? a / b : roundedDyadicRatio(numerator, denominator)
}
