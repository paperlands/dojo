import {
    rational, rationalOfNumber, rationalOfValue, isRatio as isExact,
    ratioAdd, ratioSub, ratioNeg, ratioMul, ratioDiv, ratioEqual, ratioSquares,
} from '../mafs/rational.js'
import { kindOf, mapTuple, tupleText } from '../mafs/value.js'
import { createTower, installAffineFloor, liftComponents, TowerRefusal, DomainRefusal } from '../mafs/tower.js'
import { linearForm } from './linear.js'
export { rational, rationalOfNumber, rationalOfValue, isExact }

const tower = createTower().kind('ratio', isExact)
for (const [op, operation] of Object.entries({ '+': ratioAdd, '-': ratioSub, '*': ratioMul, '/': ratioDiv })) {
    tower.define(op, ['ratio', 'ratio'], (a, b) => {
        const result = operation(a, b)
        if (!result) throw { ok: false, kind: 'undefined', reason: 'zero denominator' }
        return result
    })
}
tower.define('^', ['ratio', 'ratio'], (base, exponent) => {
    const n = exponent.numerator
    if (exponent.denominator !== 1n || n < -6n || n > 6n) throw { ok: false, kind: 'unsupported' }
    if (n < 0n && !base.numerator) throw { ok: false, kind: 'undefined', reason: 'zero denominator' }
    const [a,b] = n < 0n ? [base.denominator,base.numerator] : [base.numerator,base.denominator]
    const power = n < 0n ? -n : n
    if (power * BigInt(Math.max(a.toString(2).length,b.toString(2).length)) > 8192n)
        throw { ok: false, kind: 'unsupported' }
    return rational(a ** power, b ** power)
})
tower.define('+', ['ratio'], x => x)
tower.define('-', ['ratio'], ratioNeg)
tower.define('abs', ['ratio'], x => x.numerator < 0n ? ratioNeg(x) : x)
installAffineFloor(tower, ['ratio'])
liftComponents(tower, 'abs', ['vector'])
tower.seal()

export function exactOperator(op, ...args) {
    try { return tower.apply(op, ...args) }
    catch (error) {
        if (error instanceof TowerRefusal || error instanceof DomainRefusal) throw { ok: false, kind: 'unsupported' }
        throw error
    }
}

const optional = op => (...args) => {
    try { return exactOperator(op, ...args) }
    catch (error) {
        if (error?.ok === false) return null
        throw error
    }
}
export const exactAdd = optional('+')
export const exactSub = optional('-')
export const exactMul = optional('*')
export const exactDiv = optional('/')
export const exactNeg = optional('-')

export function exactToString(value) {
    return Array.isArray(value) ? tupleText(value, exactToString) : String(value)
}

export function exactEquals(a, b) {
    if (Array.isArray(a) && Array.isArray(b)) return kindOf(a) === kindOf(b) && a.length === b.length &&
        a.every((x, i) => exactEquals(x, b[i]))
    return ratioEqual(a, b)
}

export function exactMagnitude(value) {
    const parts = Array.isArray(value) ? value : [value]
    return parts.every(isExact) ? { kind: 'exact-magnitude', squared: ratioSquares(parts) } : null
}

export function exactValue(value) {
    if (Array.isArray(value)) return mapTuple(value, exactValue)
    const number = rationalOfValue(value)
    if (number == null) throw { ok: false, kind: 'unsupported' }
    return number
}

const exact = {
    literal: rationalOfValue,
    weight: value => value,
    one: rational(1n),
    zero: rational(0n),
    isZero: x => x?.numerator === 0n,
    scalar: (a, op, b) => exactOperator(op, a, b),
}

export function exactLinearForm(form, readFactor = null) {
    if (!Array.isArray(form) || (form.length !== 1 && form.length !== 2)) return null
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
