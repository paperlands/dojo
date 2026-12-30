import { Multivector } from './value.js'
import { isRatio } from './rational.js'

const basis = { vector: [1,2,4], bivector: [3,5,6], even: [0,3,5,6], odd: [1,2,4,7] }
export const multivectorKinds = Object.freeze(['bivector', 'even', 'odd'])
const odd = kind => kind === 'vector' || kind === 'odd'
const zero = x => x === 0 || x === 0n || isRatio(x) && !x.numerator
const dimension = x => Array.isArray(x) ? x.length : x instanceof Multivector ? x.dimension : undefined

// Each bit names an axis. Repeated axes cancel; each out-of-order pair changes the sign.
function negative(a, b) {
    let sign = false
    for (let i = 2; i <= a; i *= 2) {
        if (a & i) for (let j = 1; j < i; j *= 2) if (b & j) sign = !sign
    }
    return sign
}

function blades(kind, x) {
    if (!Object.hasOwn(basis, kind)) return [[0,x]]
    const values = kind === 'vector' ? x : x.coefficients
    return values.map((value, i) => [basis[kind][i], value])
}

function product(left, right, apply) {
    const result = new Map()
    for (const [a,x] of left) for (const [b,y] of right) {
        const mask = a ^ b
        const xy = apply('*', x, y)
        const term = negative(a,b) ? apply('-', xy) : xy
        result.set(mask, result.has(mask) ? apply('+', result.get(mask), term) : term)
    }
    return result
}

function pack(n, isOdd, terms, nil, grade) {
    const at = i => terms.get(i) === 0 ? 0 : terms.get(i) ?? nil
    const components = kind => basis[kind].filter(i => i < (1 << n)).map(at)
    if (isOdd) {
        if (grade === 'vector' || n < 3 || zero(at(7))) return components('vector')
        return new Multivector('odd', n, components('odd'))
    }
    const area = components('bivector')
    if (grade === 'bivector') return new Multivector('bivector', n, area)
    if (area.every(zero)) return at(0)
    if (zero(at(0))) return new Multivector('bivector', n, area)
    return new Multivector('even', n, [at(0), ...area])
}

function linear(op, args, apply) {
    const value = args.find(x => x instanceof Multivector)
    const parts = value.coefficients.map((_, i) => apply(op === '^' ? '*' : op,
        ...args.map(x => x instanceof Multivector ? x.coefficients[i] : x)))
    return new Multivector(value.kind, value.dimension, parts)
}

function combine(op, [a,b], apply, [l,r], n, DomainRefusal) {
    if (n > 3) throw new DomainRefusal(op, 'Euclidean dimensions 1–3', n)
    const left = blades(l,a)
    const sample = left[0]?.[1] ?? blades(r,b)[0]?.[1]
    const nil = sample == null ? 0 : apply('-', sample, sample)
    if (op === '*') return pack(n, odd(l) !== odd(r), product(left, blades(r,b), apply), nil)
    if (op === '+' || op === '-') {
        const sum = new Map(left)
        for (const [i,x] of blades(r,b)) sum.set(i, apply(op, sum.get(i) ?? nil, x))
        return pack(n, odd(l), sum, nil)
    }
    let norm = nil
    const reverse = left.map(([i,x]) => {
        norm = apply('+', norm, apply('*', x, x))
        return [i, negative(i,i) ? apply('-', x) : x]
    })
    if (zero(norm) || typeof norm === 'number' && !Number.isFinite(norm))
        throw new DomainRefusal(op, 'a nonzero finite versor norm', norm)
    const action = op === 'act'
    if (action && (!Object.hasOwn(basis, r) || !Object.hasOwn(basis, l))) {
        apply('/', norm, norm)
        return b
    }
    const result = action ? product(product(left, blades(r,b), apply), reverse, apply) : new Map(reverse)
    const flip = action && odd(l) && odd(r)
    for (const [i,x] of result) result.set(i, apply('/', flip ? apply('-',x) : x, norm))
    const target = action ? r : l
    return pack(n, odd(target), result, nil, target)
}

export function installClifford(tower, scalars, DomainRefusal) {
    function define(operation, op, ...types) {
        function evaluate(args, cells) {
            const n = dimension(args[0]) ?? dimension(args[1]) ?? 0
            for (const x of args) {
                const size = dimension(x)
                if (size !== undefined && (!size || size !== n))
                    throw new DomainRefusal(op, 'equal nonempty dimensions', `${n} and ${size}`)
                if (Array.isArray(x) && !x.every(y => scalars.includes(tower.typeOf(y))))
                    throw new DomainRefusal(op, 'rank-one vectors of scalars', 'a non-scalar component')
            }
            cells?.consume?.(args)
            const apply = (name, ...xs) => cells?.operation ? cells.operation(name, ...xs) : tower.applyIn(cells, name, ...xs)
            return operation(op, args, apply, types, n, DomainRefusal)
        }
        tower.define(op, types, (...args) => evaluate(args), { perComponent: evaluate })
    }

    const kinds = [...scalars, ...Object.keys(basis)]
    for (const a of kinds) {
        define(combine, 'inverse', a)
        for (const b of kinds) define(combine, 'act', a, b)
    }
    for (const a of Object.keys(basis)) {
        for (const b of Object.keys(basis)) define(combine, '*', a, b)
        if (a === 'vector') continue
        for (const op of ['+', '-']) define(linear, op, a)
        for (const s of scalars) {
            define(linear, '/', a, s)
            for (const op of ['*', '^']) {
                define(linear, op, a, s)
                define(linear, op, s, a)
            }
        }
    }
    for (const a of kinds) for (const b of kinds) {
        if (odd(a) !== odd(b) || ![a,b].some(k => multivectorKinds.includes(k))) continue
        const sum = a === 'bivector' && b === 'bivector' ? linear : combine
        for (const op of ['+', '-']) define(sum, op, a, b)
    }
}
