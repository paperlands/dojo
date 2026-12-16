import { dyadicUnits } from '../mafs/dyadic.js'
import { asKind, kindOf } from '../mafs/tower.js'
import { affineKind, linearForm } from './linear.js'
const abs = n => n < 0n ? -n : n

function gcd(a, b) {
    a = abs(a); b = abs(b)
    while (b) { const t = a % b; a = b; b = t }
    return a || 1n
}

export function rational(numerator, denominator = 1n) {
    if (denominator === 0n) return null
    if (denominator < 0n) { numerator = -numerator; denominator = -denominator }
    const divisor = gcd(numerator, denominator)
    return Object.freeze({ kind: 'rational', numerator: numerator / divisor, denominator: denominator / divisor })
}

export function rationalOfNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    if (Number.isInteger(value)) return rational(BigInt(value))
    return rational(dyadicUnits(value), 1n << 1074n)
}

export function rationalOfValue(value) {
    if (value && value.kind === 'rational') return value
    if (typeof value === 'number') return rationalOfNumber(value)
    return null
}

export const isExact = value => !!(value && value.kind === 'rational')

export function exactAdd(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return null
        return a.map((x, i) => exactAdd(x, b[i]))
    }
    if (!isExact(a) || !isExact(b)) return null
    return rational(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator)
}

export function exactSub(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return null
        return a.map((x, i) => exactSub(x, b[i]))
    }
    if (!isExact(a) || !isExact(b)) return null
    return rational(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator)
}

export function exactMul(a, b) {
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return null
        return a.map((x, i) => exactMul(x, b[i]))
    }
    if (Array.isArray(a)) return a.map(x => exactMul(x, b))
    if (Array.isArray(b)) return b.map(x => exactMul(a, x))
    if (!isExact(a) || !isExact(b)) return null
    return rational(a.numerator * b.numerator, a.denominator * b.denominator)
}

export function exactDiv(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
        if (Array.isArray(a) && Array.isArray(b)) {
            if (a.length !== b.length) return null
            return a.map((x, i) => exactDiv(x, b[i]))
        }
        if (Array.isArray(a)) return a.map(x => exactDiv(x, b))
        const scalar = isExact(b) && b.numerator !== 0n ? rational(b.denominator, b.numerator) : null
        if (!scalar) return null
        return exactMul(a, scalar)
    }
    if (!isExact(a) || !isExact(b) || b.numerator === 0n) return null
    return rational(a.numerator * b.denominator, a.denominator * b.numerator)
}

export function exactNeg(a) {
    if (Array.isArray(a)) return a.map(exactNeg)
    if (!isExact(a)) return null
    return rational(-a.numerator, a.denominator)
}

export function exactToString(value) {
    if (Array.isArray(value)) {
        const body = value.map(exactToString).join(', ')
        return kindOf(value) === 'point' ? '(' + body + ')' : '[' + body + ']'
    }
    if (!isExact(value)) return String(value)
    return value.denominator === 1n ? `${value.numerator}` : `${value.numerator}/${value.denominator}`
}

export function exactEquals(a, b) {
    if (Array.isArray(a) && Array.isArray(b)) return kindOf(a) === kindOf(b) && a.length === b.length &&
        a.every((x, i) => exactEquals(x, b[i]))
    return isExact(a) && isExact(b) && a.numerator === b.numerator && a.denominator === b.denominator
}

export function exactMagnitude(value) {
    if (Array.isArray(value)) {
        let sum = rational(0n)
        for (const x of value) {
            if (!isExact(x)) return null
            const square = rational(x.numerator * x.numerator, x.denominator * x.denominator)
            sum = exactAdd(sum, square)
        }
        return { kind: 'exact-magnitude', squared: sum }
    }
    return isExact(value) ? { kind: 'exact-magnitude', squared: rational(value.numerator * value.numerator, value.denominator * value.denominator) } : null
}

const OPS = [
    ['+', exactAdd],
    ['-', exactSub],
    ['*', exactMul],
    ['/', exactDiv],
]

function combine(node, left, right) {
    const row = OPS.find(([symbol]) => symbol === node)
    if (!row) return null
    return row[1](left, right)
}

export function exactValue(value) {
    if (Array.isArray(value)) return asKind(value.map(exactValue), kindOf(value))
    const number = rationalOfValue(value)
    if (number == null) throw { ok: false, kind: 'unsupported' }
    return number
}

export function exactOperator(op, left, right) {
    if (op === '/' && (Array.isArray(right) ? right : [right]).some(x => x?.numerator === 0n))
        throw { ok: false, kind: 'undefined', reason: 'zero denominator' }
    const value = right !== undefined ? combine(op, left, right)
        : op === '-' ? exactNeg(left) : op === '+' ? left : null
    if (value == null || (Array.isArray(value) && value.some(x => x == null)))
        throw { ok: false, kind: 'unsupported' }
    if (!Array.isArray(value)) return value
    const type = x => isExact(x) ? 'number' : kindOf(x)
    const kind = right === undefined ? type(left) : affineKind(type(left), op, type(right))
    if (!kind) throw { ok: false, kind: 'unsupported' }
    return asKind(value, kind)
}

const exact = {
    literal: rationalOfNumber,
    one: rational(1n),
    zero: rational(0n),
    isZero: x => x?.numerator === 0n,
    scalar: (a, op, b) => combine(op, a, b),
}

export function exactLinearForm(form, readFactor = null) {
    if (!Array.isArray(form) || form.length !== 2) return null
    const read = name => {
        const value = rationalOfValue(readFactor?.(name))
        if (!value) throw new Error('unavailable factor')
        return value
    }
    try {
        const row = linearForm(form, read, null, exact)
        return row && { ...row, exact: true }
    } catch { return null }
}

export function exactScale(weights, factor) {
    if (!Array.isArray(weights) || !isExact(factor)) return null
    const scaled = weights.map(w => exactMul(w, factor))
    return scaled.some(x => !x) ? null : scaled
}

export function exactWeightsEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((w, i) => exactEquals(w, b[i]))
}

export const exactWeightsScale = exactScale
