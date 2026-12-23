import { dyadicUnits, roundedDyadicRatio } from './dyadic.js'
import {
    isRatio, rational, rationalOfValue, ratioNumber, ratioCompare,
    ratioAdd, ratioSub, ratioMul, ratioDiv, ratioNeg,
} from './rational.js'
import { ANGULAR_EPS } from '../rigid_precision.js'

export const NUMBER_PATTERN = '\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'
const NUMERIC_VALUE_RE = new RegExp(`^-?${NUMBER_PATTERN}$`)
export const isNumericLiteral = (str) => typeof str === 'string' && NUMERIC_VALUE_RE.test(str)

export const isWide = x => typeof x === 'bigint'
export const finiteScalar = x => Number.isFinite(x) || isWide(x) || isRatio(x)
export const represented = x => Number.isInteger(x) && !Number.isSafeInteger(x) ? BigInt(x) : x

const isInteger = x => Number.isInteger(x) || isWide(x)
const smallPair = (a, b) => Number.isSafeInteger(a) && Number.isSafeInteger(b)
export const projected = x => isWide(x) || isRatio(x) ? Number(x) : x
const exactScalar = x => isInteger(x) || isRatio(x)
export const negate = x => isRatio(x) ? ratioNeg(x) : -x

export function compare(a, b) {
    if (isRatio(a) || isRatio(b)) {
        if (finiteScalar(a) && finiteScalar(b)) return ratioCompare(rationalOfValue(a), rationalOfValue(b))
    }
    return a < b ? -1 : a > b ? 1 : 0
}

const directSweep = ANGULAR_EPS * (180 / Math.PI) / (8 * Number.EPSILON)

export function degreePhase(degrees, progress = 1, gear = 1, interval = null) {
    const start = interval?.start ?? 0
    const end = interval?.end ?? 1
    const duration = interval?.duration ?? 1
    if (progress === 1 && gear === 1 && start === 0 && end === duration) {
        if (isRatio(degrees)) return roundedDyadicRatio(degrees.numerator % (360n * degrees.denominator), degrees.denominator)
        return isWide(degrees) ? Number(degrees % 360n) : degrees % 360
    }
    const speed = ratioNumber(gear)
    if (typeof degrees === 'number' && Math.abs(degrees * speed) <= directSweep) {
        return degrees * speed * progress * ((end - start) / duration) % 360
    }
    let n, d
    if (smallPair(start, end) && Number.isSafeInteger(duration)) {
        n = BigInt(end) - BigInt(start)
        d = BigInt(duration)
    } else {
        n = dyadicUnits(end) - dyadicUnits(start)
        d = dyadicUnits(duration)
    }
    for (const factor of [degrees, gear, progress]) {
        if (factor === 1) continue
        const value = rationalOfValue(factor)
        if (!value) return NaN
        n *= value.numerator
        d *= value.denominator
    }
    return roundedDyadicRatio(n % (360n * d), d)
}

export function readNumber(source) {
    const x = Number(source)
    if (!Number.isFinite(x) || Math.abs(x) <= Number.MAX_SAFE_INTEGER) return x
    const [mantissa, exponent = 0] = source.split(/[eE]/)
    const [whole, fraction = ''] = mantissa.split('.')
    const digits = whole + fraction
    const shift = Number(exponent) - fraction.length
    if (shift < 0 && /[1-9]/.test(digits.slice(shift))) return x
    return BigInt(shift < 0 ? digits.slice(0, shift) : digits + '0'.repeat(shift))
}

function compact(integer) {
    const n = Number(integer)
    return Number.isSafeInteger(n) || !Number.isFinite(n) ? n : integer
}

const FRACTION_BITS = 4096
const LIMIT = 1n << BigInt(FRACTION_BITS)
const fractionLimit = () => new RangeError(`Exact fraction exceeds ${FRACTION_BITS} bits`)

function scalar(value) {
    const { numerator, denominator } = value
    if (denominator === 1n) return compact(numerator)
    const magnitude = numerator < 0n ? -numerator : numerator
    if (denominator >= LIMIT || magnitude >= LIMIT) throw fractionLimit()
    if (magnitude >> 1023n || denominator >> 1074n) {
        const n = ratioNumber(value)
        if (!Number.isFinite(n) || n === 0) return n
    }
    return value
}

const arithmetic = (operation, fractions) => (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') {
        const result = operation(a, b)
        if (Number.isSafeInteger(result) || !Number.isInteger(a) || !Number.isInteger(b)) return result
    } else if (!exactScalar(a) || !exactScalar(b)) {
        return operation(Number(a), Number(b))
    } else if (isRatio(a) || isRatio(b)) {
        return scalar(fractions(rationalOfValue(a), rationalOfValue(b)))
    }
    return compact(operation(BigInt(a), BigInt(b)))
}

export const add = arithmetic((a, b) => a + b, ratioAdd)
export const subtract = arithmetic((a, b) => a - b, ratioSub)
const product = arithmetic((a, b) => a * b, ratioMul)
export const multiply = (a, b) => a === 0 || b === 0 ? Number(a) * Number(b) : product(a, b)

export function divide(a, b) {
    if (!a || !b || !exactScalar(a) || !exactScalar(b)) return Number(a) / Number(b)
    if (smallPair(a, b) && a % b === 0) return a / b
    if (isInteger(a) && isInteger(b)) return scalar(rational(BigInt(a), BigInt(b)))
    return scalar(ratioDiv(rationalOfValue(a), rationalOfValue(b)))
}

export const scalarOperations = Object.freeze({ '+': add, '-': subtract, '*': multiply, '/': divide })
export function power(a, b) {
    if (Number.isNaN(a) || Number.isNaN(b)) return NaN
    const result = isWide(b) && a < 0
        ? (b % 2n ? -1 : 1) * Math.pow(-Number(a), Number(b))
        : Math.pow(Number(a), Number(b))
    if (!a || !exactScalar(a) || !isInteger(b)) return result
    if (isInteger(a) && b >= 0) {
        if (Number.isSafeInteger(result) || !Number.isFinite(result)) return result
        return compact(BigInt(a) ** BigInt(b))
    }
    if (isInteger(a) && (a == 1 || a == -1)) return result
    if (b > FRACTION_BITS || b < -FRACTION_BITS) {
        if (!Number.isFinite(result) || !result) return result
        throw fractionLimit()
    }
    let base = b < 0 ? divide(1, a) : a
    let n = Math.abs(Number(b)), answer = 1
    while (n) {
        if (n % 2) answer = multiply(answer, base)
        n = Math.floor(n / 2)
        if (n) base = multiply(base, base)
    }
    return answer
}

function floorPair(a, b) {
    if (!b) return null
    let scale = 1n
    if (!smallPair(a, b)) {
        if (!exactScalar(a) || !exactScalar(b)) return null
        const x = rationalOfValue(a), y = rationalOfValue(b)
        a = x.numerator * y.denominator
        b = y.numerator * x.denominator
        scale = x.denominator * y.denominator
    }
    let r = a % b, q = (a - r) / b
    if (r && (r < 0) !== (b < 0)) {
        q -= isWide(q) ? 1n : 1
        r += b
    }
    return { q, r, divisor: b, scale }
}

export function integerDiv(a, b) {
    const pair = floorPair(a, b)
    return pair ? compact(pair.q) || 0 : Math.floor(Number(a) / Number(b))
}

export function integerMod(a, b) {
    const pair = floorPair(a, b)
    if (pair) return pair.scale === 1n ? compact(pair.r) || 0 : scalar(rational(pair.r, pair.scale))
    const x = Number(a), y = Number(b)
    if (!Number.isFinite(y)) return NaN
    const r = x % y
    if (r === 0) return 0
    return (r < 0) !== (y < 0) ? (r + y) % y : r
}

export function nearestIndex(x, step = 1) {
    const pair = floorPair(x, step)
    if (!pair) return Math.round(Number(x) / Number(step))
    const { q, r, divisor } = pair
    const up = divisor > 0 ? r + r >= divisor : r + r <= divisor
    const nearest = up ? add(q, 1) : compact(q)
    return nearest === 0 ? 0 * (Number(x) / Number(step)) : nearest
}
