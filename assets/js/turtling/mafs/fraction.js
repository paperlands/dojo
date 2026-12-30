import { isRatio, rationalOfValue, ratioNeg } from './rational.js'
import { accumulate, product, leading, cancel, unit, one, zero } from './polynomial.js'
import { createTower, installAffineFloor, liftBuiltins } from './tower.js'

export { fraction, formal }
export const indeterminate = axis => new Fraction(new Map([[axis, one]]))

class Fraction {
    constructor(n, divisors = []) {
        this.divisors = []
        for (const divisor of divisors) {
            const [top,bottom] = cancel(n,divisor)
            n = top
            if (bottom !== unit) this.divisors.push(bottom)
        }
        this.n = n
        this.d = this.divisors.reduce(product, unit)
    }
}

function fraction(value) {
    if (value instanceof Fraction) return value
    const q = rationalOfValue(value)
    if (!q) throw new Error('Expected a finite scalar measurement')
    return new Fraction(q.numerator ? new Map([['', q]]) : new Map())
}

function combine(op, left, right) {
    const a = fraction(left), b = fraction(right)
    if (op === '/') return combine('*',a,new Fraction(b.d,[b.n]))
    if (op === '*') {
        const top = new Fraction(a.n,b.divisors), bottom = new Fraction(b.n,a.divisors)
        return new Fraction(product(top.n,bottom.n), [...top.divisors,...bottom.divisors])
    }
    const scale = new Fraction(b.d,a.divisors)
    const sum = product(a.n,scale.n)
    for (const [key,q] of product(b.n,scale.d)) accumulate(sum,key,op === '-' ? ratioNeg(q) : q)
    return new Fraction(sum,[...a.divisors,scale.n])
}

function degree(exponent) {
    const { n, d } = fraction(exponent)
    const value = n.get('') ?? zero
    if (leading(n) || leading(d) || value.denominator !== 1n) throw new Error('Expected an integer exponent')
    return Number(value.numerator)
}

function power(base, exponent) {
    const n = degree(exponent)
    if (Math.abs(n) > 6) throw new Error('Power exceeds degree six')
    let result = fraction(1)
    for (let i = 0; i < Math.abs(n); i++) result = combine('*', result, base)
    return n < 0 ? combine('/', 1, result) : result
}

const opaque = Symbol('unresolved')
const scalars = ['number', 'fraction', 'opaque']
const formal = createTower().kind('fraction', x => x instanceof Fraction).kind('opaque', x => x === opaque)
function divisor(cells, _, value) {
    if (value === opaque) unresolved(cells)
    else if (value instanceof Fraction) cells.push('nonzero', value.n)
    else if (value === 0 || value === 0n || value === false || isRatio(value) && !value.numerator)
        cells.push('nonzero', new Map())
}
function inverse(cells, base, exponent) {
    if (degree(exponent) < 0) divisor(cells, 1, base)
}
for (const left of scalars) {
    formal.define('+', [left], x => x)
    formal.define('-', [left], x => x === opaque ? opaque : combine('-', 0, x))
    for (const right of scalars) {
        const unknown = left === 'opaque' || right === 'opaque'
        if (!unknown) formal.define('^', [left, right], power, inverse)
        formal.define('//', [left, right], () => opaque, divisor)
        for (const op of ['+', '-', '*', '/']) {
            const apply = unknown ? () => opaque : (a,b) => combine(op,a,b)
            formal.define(op, [left, right], apply, op === '/' ? divisor : null)
        }
    }
}
const unresolved = cells => cells.push('nonzero', null)
const total = new Set(['sin', 'cos', 'atan', 'exp', 'abs'])
liftBuiltins(formal, scalars, (op, types) => {
    const requires = op === 'mod' || op === 'round' ? divisor : total.has(op) ? null : unresolved
    formal.define(op, types, () => opaque, requires)
})
installAffineFloor(formal, scalars).seal()

export function formalInput(domain, value) {
    if (typeof value !== 'number' || Number.isFinite(value)) return value
    domain.push('nonzero', new Map())
    return opaque
}

export function representable(value, dimensions) {
    const scalar = x => x instanceof Fraction || !!rationalOfValue(x)
    return Array.isArray(value) ? value.slice(0, dimensions).every(scalar) : scalar(value)
}
export function formalOperation(domain, op, ...args) {
    try {
        return formal.applyIn(domain, op, ...args)
    } catch {
        domain.consume(args)
        unresolved(domain)
        return opaque
    }
}
