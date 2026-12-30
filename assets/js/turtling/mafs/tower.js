import { dyadicParts } from './dyadic.js'
import { isRatio, ratioSquares, ratioCompare } from './rational.js'
import { asKind, Multivector, Translation, kindOf, snapshotValue, tupleKind } from './value.js'
import { installClifford, multivectorKinds } from './clifford.js'
import { Rule } from './rule.js'
import { formatRgb, formatRgba, formatHsl, formatHsla, formatOklch, formatOklcha, mixOklab } from '../color_ink.js'

import {
    scalarOperations, multiply, power, integerDiv, integerMod,
    nearestIndex, degreePhase, isWide, finiteScalar, compare, negate,
} from './number.js'

export { KIND, asKind, kindOf, sameValue } from './value.js'

const toRadians = degrees => degreePhase(degrees) * (Math.PI / 180)
const toDegrees = radians => radians * (180 / Math.PI)
const sideOf = value => Math.sign(Number(value)) || null
const divisor = (cells, a, b) => cells.push('side', sideOf(b))
const quotient = (cells, a, b) => cells.push('side', sideOf(b), 'choice', integerDiv(asNum(a), asNum(b)))
const nearest = (cells, x, step = 1) => cells.push('side', sideOf(step), 'choice', nearestIndex(asNum(x), asNum(step)))
const phase = (cells, x) => cells.push('phase', Number(x))
const tangent = (cells, x) => cells.push('side', Math.floor((Number(x) + 90) / 180))

export function boundaryBetween(a, b) {
    if (a === b) return null
    if (!a || !b || a.length !== b.length) return 'gap'
    let cut = null
    for (let i = 0; i < a.length; i += 2) {
        if (a[i] !== b[i]) return 'gap'
        if (a[i + 1] === b[i + 1]) continue
        if (a[i] === 'phase') {
            if (Math.abs(a[i + 1] - b[i + 1]) > 22.5) cut ??= 'refine'
            continue
        }
        if (a[i] !== 'choice') return 'gap'
        cut = 'visits'
    }
    return cut
}

const equalNumbers = (a, b) => {
    if (isRatio(a) || isRatio(b)) return finiteScalar(a) && finiteScalar(b) && compare(a, b) === 0
    return (isWide(a) && typeof b === 'number' || isWide(b) && typeof a === 'number') && a == b
}
const equivalent = (a, b) => isRatio(a) || isRatio(b) ? equalNumbers(a, b) : a == b
const equal = (a, b) => a === b || equalNumbers(a, b)

export class TowerRefusal extends Error {
    constructor(op, types, detail) {
        super(detail ?? `no meaning for ${op} over ${types.join(' and ')}`)
        this.name = 'TowerRefusal'
        this.op = op
        this.types = types
    }
}

export class DomainRefusal extends Error {
    constructor(op, wanted, got) {
        super(`${op} needs ${wanted}, got ${got}`)
        this.name = 'DomainRefusal'
        this.op = op
        this.wanted = wanted
        this.got = got
    }
}

export class KindAmbiguity extends Error {
    constructor(kinds) {
        super(`value belongs to two kinds at once: ${kinds.join(' and ')}`)
        this.name = 'KindAmbiguity'
        this.kinds = kinds
    }
}

export class RegistrySealed extends Error {
    constructor(what) {
        super(`registry is sealed; ${what} after installation would reinterpret an existing computation`)
        this.name = 'RegistrySealed'
    }
}

export function createTower() {

    const table = new Map()
    const unary = new Map()
    const binary = new Map()
    const names = new Set()
    const kinds = []
    let sealed = false

    const api = {
        get sealed() { return sealed },

        seal() { sealed = true; return api },

        kind(name, is) {
            if (sealed) throw new RegistrySealed('kind')
            kinds.push([name, is])
            return api
        },

        typeOf(value) {
            let found = null
            for (let i = 0; i < kinds.length; i++) {
                if (kinds[i][1](value)) {
                    if (found !== null) {
                        const claimed = [found]
                        for (let j = i; j < kinds.length; j++) if (kinds[j][1](value)) claimed.push(kinds[j][0])
                        throw new KindAmbiguity(claimed)
                    }
                    found = kinds[i][0]
                }
            }
            return found ?? (Array.isArray(value) ? 'vector' : kindOf(value))
        },

        define(op, types, fn, domain) {
            if (sealed) throw new RegistrySealed('define')
            const row = { fn, domain }
            table.set(`${op}:${types.join(':')}`, row)
            if (types.length === 1) {
                let byT0 = unary.get(op)
                if (!byT0) unary.set(op, byT0 = new Map())
                byT0.set(types[0], row)
            } else if (types.length === 2) {
                let byT0 = binary.get(op)
                if (!byT0) binary.set(op, byT0 = new Map())
                let byT1 = byT0.get(types[0])
                if (!byT1) byT0.set(types[0], byT1 = new Map())
                byT1.set(types[1], row)
            }
            names.add(op)
            return api
        },

        known(op) { return names.has(op) },

        keys() { return [...table.keys()] },
        get(op, types) { return table.get(`${op}:${types.join(':')}`)?.fn },

        applyIn(cells, op, ...args) { return dispatch(cells, op, args) },
        apply(op, ...args) { return dispatch(null, op, args) },
    }

    function dispatch(cells, op, args) {
        let row, types
        if (args.length === 1) {
            const a = api.typeOf(args[0])
            row = unary.get(op)?.get(a)
            if (!row) types = [a]
        } else if (args.length === 2) {
            const a = api.typeOf(args[0]), b = api.typeOf(args[1])
            row = binary.get(op)?.get(a)?.get(b)
            if (!row) types = [a, b]
        } else {
            types = args.map(api.typeOf)
            row = table.get(`${op}:${types.join(':')}`)
        }
        if (!row) {
            if (names.has(op) && pointwise.has(op) && types.includes('rule')) return Rule.lift(op, snapshotValue(args))
            throw new TowerRefusal(op, types)
        }
        const { fn, domain } = row
        if (cells) {
            if (domain?.perComponent) return domain.perComponent(args, cells)
            cells.consume?.(args)
            domain?.(cells, ...args)
        }
        return fn(...args)
    }
    return api
}

const builtin = (name, arity, fn, shadowable = false, domain) => Object.freeze({
    name,
    arity: Array.isArray(arity) ? Object.freeze([...arity]) : arity,
    fn,
    shadowable,
    ...(domain && { domain }),
})

export const SCALAR_BUILTINS = Object.freeze([
    builtin('sin', 1, (x) => Math.sin(toRadians(x)), false, phase),
    builtin('cos', 1, (x) => Math.cos(toRadians(x)), false, phase),
    builtin('tan', 1, (x) => Math.tan(toRadians(x)), false, tangent),
    builtin('asin', 1, (x) => toDegrees(Math.asin(Number(x)))),
    builtin('acos', 1, (x) => toDegrees(Math.acos(Number(x)))),
    builtin('atan', 1, (x) => toDegrees(Math.atan(Number(x)))),
    builtin('sqrt', 1, (x) => Math.sqrt(Number(x))),
    builtin('log', 1, (x) => Math.log(Number(x))),
    builtin('exp', 1, (x) => Math.exp(Number(x))),
    builtin('abs', 1, x => typeof x === 'number' ? Math.abs(x) : x < 0 ? negate(x) : x),
    builtin('atan2', 2, (y, x) => toDegrees(Math.atan2(Number(y), Number(x)))),
    builtin('round', [1, 2], (x, to = 1) => multiply(nearestIndex(x, to), to), true, nearest),
    builtin('mod', 2, integerMod, true, quotient),
])

export const COLOR_BUILTIN_SPECS = Object.freeze([
    Object.freeze({ name: 'rgb', arity: 3, shadowable: true }),
    Object.freeze({ name: 'rgba', arity: 4, shadowable: true }),
    Object.freeze({ name: 'hsl', arity: 3, shadowable: true }),
    Object.freeze({ name: 'hsla', arity: 4, shadowable: true }),
    Object.freeze({ name: 'oklch', arity: 3, shadowable: true }),
    Object.freeze({ name: 'oklcha', arity: 4, shadowable: true }),
    Object.freeze({ name: 'mix', arity: Object.freeze([2, 3]), shadowable: true }),
])

export const COLOR_BUILTINS = Object.freeze(COLOR_BUILTIN_SPECS.map((b) => b.name))

export const MATH_BUILTINS = Object.freeze([
    ...SCALAR_BUILTINS,
    ...['dot', 'cross'].map(name => builtin(name, 2, undefined, true)),
    ...['act', 'flip'].map(name => builtin(name, [2,3], undefined, true)),
    builtin('cast', [2,3,4], undefined, true),
    builtin('inverse', 1, undefined, true),
])

export const TOWER_BUILTINS = Object.freeze([
    ...MATH_BUILTINS,
    ...COLOR_BUILTIN_SPECS,
])

const pointwise = new Set([...Object.keys(scalarOperations), '^', '//', ...TOWER_BUILTINS.map(b => b.name)])

export const SHADOWABLE_BUILTINS = Object.freeze(
    TOWER_BUILTINS.filter((b) => b.shadowable).map((b) => b.name)
)

const SCALAR_KINDS = ['number', 'boolean']
const VALUE_KINDS = ['number', 'boolean', 'string']
const TEXT_KINDS = ['string']
const asNum = (value) => typeof value === 'boolean' ? (value ? 1 : 0) : value

const arithmetic = operation => (a, b) => operation(asNum(a), asNum(b))
const bits = x => isWide(x) ? Number(BigInt.asIntN(32, x)) : x

const tuplesOf = (kinds, arity) => {
    let tuples = [[]]
    for (let i = 0; i < arity; i++) tuples = tuples.flatMap((prefix) => kinds.map((kind) => [...prefix, kind]))
    return tuples
}
const across = (tower, op, kinds, fn, domain) => {
    for (const types of tuplesOf(kinds, 2)) tower.define(op, types, fn, domain)
}
const acrossUnary = (tower, op, kinds, fn) => {
    for (const types of tuplesOf(kinds, 1)) tower.define(op, types, fn)
}

export function installScalarFloor(tower) {
    tower.define('..', ['number','number'], (a, b) => {
        const start = Number(a), end = Number(b)
        if (!Number.isFinite(start) || !Number.isFinite(end)) throw new DomainRefusal('span', 'two finite bounds', 'an unbounded interval')
        return Object.freeze({ kind: 'span', start, end })
    })
    for (const [op, fn] of Object.entries(scalarOperations)) {
        across(tower, op, SCALAR_KINDS, arithmetic(fn), op === '/' ? divisor : undefined)
    }
    across(tower, '^', SCALAR_KINDS, arithmetic(power), (cells, base, exponent) => {
        if (exponent < 0 && !Number(base)) cells.push('side', null)
    })
    across(tower, '//', SCALAR_KINDS, arithmetic(integerDiv), quotient)

    across(tower, '&&', VALUE_KINDS, (a, b) => Number.isNaN(a) ? a : a && b)
    across(tower, '||', VALUE_KINDS, (a, b) => Number.isNaN(a) ? a : a || b)
    across(tower, '&', SCALAR_KINDS, (a, b) =>
        Number.isNaN(a) || Number.isNaN(b) ? NaN : bits(a) & bits(b))
    across(tower, '|', SCALAR_KINDS, (a, b) =>
        Number.isNaN(a) || Number.isNaN(b) ? NaN : bits(a) | bits(b))

    const nanEither = (a, b) => Number.isNaN(a) || Number.isNaN(b)
    const order = holds => (a, b) => {
        if (nanEither(a, b)) return NaN
        return holds(compare(asNum(a), asNum(b))) ? 1 : 0
    }
    across(tower, '===', VALUE_KINDS, (a, b) => nanEither(a, b) ? NaN : equal(a, b) ? 1 : 0)
    across(tower, '!==', VALUE_KINDS, (a, b) => nanEither(a, b) ? NaN : !equal(a, b) ? 1 : 0)
    across(tower, '==', VALUE_KINDS, (a, b) => nanEither(a, b) ? NaN : equivalent(a, b) ? 1 : 0)
    across(tower, '!=', VALUE_KINDS, (a, b) => nanEither(a, b) ? NaN : !equivalent(a, b) ? 1 : 0)
    across(tower, '>=', SCALAR_KINDS, order(s => s >= 0))
    across(tower, '>', SCALAR_KINDS, order(s => s > 0))
    across(tower, '<=', SCALAR_KINDS, order(s => s <= 0))
    across(tower, '<', SCALAR_KINDS, order(s => s < 0))

    across(tower, '>=', TEXT_KINDS, (a, b) => a >= b ? 1 : 0)
    across(tower, '>', TEXT_KINDS, (a, b) => a > b ? 1 : 0)
    across(tower, '<=', TEXT_KINDS, (a, b) => a <= b ? 1 : 0)
    across(tower, '<', TEXT_KINDS, (a, b) => a < b ? 1 : 0)

    acrossUnary(tower, '+', SCALAR_KINDS, asNum)
    acrossUnary(tower, '-', SCALAR_KINDS, (x) => negate(asNum(x)))

    acrossUnary(tower, '!', VALUE_KINDS, (x) =>
        typeof x === 'number' && Number.isNaN(x) ? x : !x)

    for (const { name, arity, fn, domain } of SCALAR_BUILTINS) {
        for (const n of (Array.isArray(arity) ? arity : [arity])) {
            for (const types of tuplesOf(SCALAR_KINDS, n)) {
                const allNum = types.every((t) => t === 'number')
                const handler = allNum ? fn
                    : n === 1 ? (a) => fn(asNum(a))
                    : n === 2 ? (a, b) => fn(asNum(a), asNum(b))
                    : (...args) => fn(...args.map(asNum))
                tower.define(name, types, handler, domain)
            }
        }
    }

    return tower
}

const squareUnits = (x) => {
    const { significand, shift } = dyadicParts(x)
    return (significand * significand) << (2n * shift)
}

const pointKinds = ['point', '-point']
export const affineOperators = Object.freeze([
    ['*', 'number', 'vector', 'vector'],
    ['*', 'vector', 'number', 'vector'],
    ['/', 'vector', 'number', 'vector'],
    ['+', 'vector', 'vector', 'vector'],
    ['+', 'point', 'vector', 'point'],
    ['+', 'vector', 'point', 'point'],
    ['-', 'vector', 'vector', 'vector'],
    ['-', 'point', 'point', 'vector'],
    ['-', 'point', 'vector', 'point'],
    ['+', 'vector', undefined, 'vector'],
    ['-', 'vector', undefined, 'vector'],
].map(Object.freeze))

export function liftComponents(tower, op, types, kind = 'vector', componentOp = op) {
    const tuples = types.map(type => type === 'vector' || pointKinds.includes(type))
    if (!tuples.includes(true)) throw new TypeError('a component operation needs a point or vector')
    function apply(args, cells) {
        let size
        for (let i = 0; i < args.length; i++) {
            if (!tuples[i]) continue
            const arg = args[i]
            if (!Array.isArray(arg)) throw new DomainRefusal(op, 'a vector', tower.typeOf(arg))
            if (!arg.length) throw new DomainRefusal(op, 'a nonempty vector', 'an empty vector')
            if (size && arg.length !== size) throw new DomainRefusal(op, 'equal lengths', `${size} and ${arg.length}`)
            size = arg.length
        }
        function component(i) {
            const lane = args.map((arg, j) => {
                if (!tuples[j]) return arg
                const value = cells?.select ? cells.select(arg, i) : arg[i]
                if (Array.isArray(value)) throw new DomainRefusal(op, 'rank-one vectors', 'a vector element')
                return value
            })
            if (typeof componentOp === 'function') return componentOp(cells, ...lane)
            return cells?.operation ? cells.operation(componentOp, ...lane) : tower.applyIn(cells, componentOp, ...lane)
        }
        if (cells?.lanes) return cells.lanes(size, component, kind === 'vector' ? undefined : kind)
        const values = Array.from({ length: size }, (_, i) => component(i))
        return kind === 'vector' ? values : asKind(values, kind)
    }
    tower.define(op, types, (...args) => apply(args), { perComponent: apply })
}

const MAX_AREA_COMPONENTS = 100_000

function vectorProduct(tower, op, scalars) {
    function apply([a,b], cells) {
        const n = a.length
        if (!n || n !== b.length) throw new DomainRefusal(op, 'equal nonempty lengths', `${n} and ${b.length}`)
        if (op === 'cross' && n !== 3) throw new DomainRefusal(op, 'two 3D vectors', `dimension ${n}`)
        if (op === '^' && n*(n-1)/2 > MAX_AREA_COMPONENTS)
            throw new DomainRefusal(op, 'at most ' + MAX_AREA_COMPONENTS + ' area components', `dimension ${n}`)

        const scalar = (operator, x, y) => cells?.operation
            ? cells.operation(operator, x, y) : tower.applyIn(cells, operator, x, y)
        const components = vector => {
            const values = new Array(n)
            for (let i = 0; i < n; ++i) {
                const x = vector[i]
                const type = tower.typeOf(x)
                if (!scalars.includes(type)) throw new DomainRefusal(op, 'rank-one vectors of scalars', type)
                values[i] = x
            }
            cells?.carry?.(vector, values)
            return values
        }
        const left = components(a), right = a === b ? left : components(b)
        const lane = (v, i) => cells?.select ? cells.select(v, i) : v[i]
        const product = (i, j) => scalar('*', lane(left, i), lane(right, j))
        const area = (i, j) => scalar('-', product(i,j), product(j,i))
        if (op === 'dot') {
            let sum = product(0,0)
            for (let i = 1; i < n; ++i) sum = scalar('+', sum, product(i,i))
            return sum
        }
        if (op === 'cross') {
            const axis = i => area((i+1)%3, (i+2)%3)
            return cells?.lanes ? cells.lanes(3, axis) : [axis(0), axis(1), axis(2)]
        }
        const coefficients = []
        for (let i = 0; i < n; ++i) {
            for (let j = i+1; j < n; ++j) coefficients.push(area(i,j))
        }
        return new Multivector('bivector', n, coefficients)
    }
    tower.define(op, ['vector','vector'], (a,b) => apply([a,b]), { perComponent: apply })
}


function installProducts(tower, scalars) {
    for (const op of ['dot', 'cross', '^']) vectorProduct(tower, op, scalars)
    installClifford(tower, scalars, DomainRefusal)
    for (const s of scalars) {
        liftComponents(tower, '^', [s, 'vector'], 'vector', '*')
        liftComponents(tower, '^', ['vector', s], 'vector', '*')
    }
}

function installPointActions(tower) {
    const add = (a,b) => tower.apply('+', a,b)
    const sub = (a,b) => tower.apply('-', a,b)
    const half = t => tower.apply('/', t.offset, 2)

    const apply = (cells,op,a,b) => cells?.operation ? cells.operation(op,a,b) : tower.applyIn(cells,op,a,b)
    const midpoint = (cells,a,b) => apply(cells,'/',apply(cells,'+',a,b),2)
    const backwards = (cells,a,b) => apply(cells,'-',b,a)
    for (const a of pointKinds) {
        for (const b of pointKinds) {
            const same = a === b
            liftComponents(tower, same ? '+' : '-', [a,b], 'point', midpoint)
            if (a === 'point' && b === 'point') continue
            liftComponents(tower, same ? '-' : '+', [a,b], 'vector', a === 'point' ? '-' : backwards)
        }
    }
    for (const op of ['act','flip'])
        tower.define(op, ['point','point'], (a,p) => add(a, sub(a,p)))
    tower.define('act', ['translation','point'], (t,p) => add(p,t.offset))
    tower.define('*', ['point','point'], (a,b) => new Translation(tower.apply('*', 2, sub(a,b))))
    tower.define('*', ['translation','point'], (t,p) => add(p,half(t)))
    tower.define('*', ['point','translation'], (p,t) => sub(p,half(t)))
    tower.define('*', ['translation','translation'], (a,b) => new Translation(add(a.offset,b.offset)))
    tower.define('inverse', ['point'], p => p)
    tower.define('inverse', ['translation'], t => new Translation(tower.apply('-', t.offset)))
}
export function installAffineFloor(tower, scalars = ['number']) {
    for (const kind of pointKinds) tower.kind(kind, value => Array.isArray(value) && tupleKind(value) === kind)
    installProducts(tower, scalars)
    installPointActions(tower)
    for (const [op, a, b, kind] of affineOperators) {
        const types = b === undefined ? [a] : [a, b]
        const slot = types.indexOf('number')
        if (slot < 0) liftComponents(tower, op, types, kind)
        else for (const scalar of scalars) liftComponents(tower, op, types.with(slot, scalar), kind)
    }
    return tower
}

export function liftBuiltins(tower, scalars, defineScalar) {
    for (const { name, arity } of SCALAR_BUILTINS) {
        for (const n of (Array.isArray(arity) ? arity : [arity])) {
            for (const types of tuplesOf([...scalars, 'vector'], n)) {
                if (types.includes('vector')) liftComponents(tower, name, types)
                else defineScalar?.(name, types)
            }
        }
    }
}

export function installVectorFloor(tower, scalars) {
    installAffineFloor(tower, scalars)
    liftBuiltins(tower, SCALAR_KINDS)

    const captureFiniteVector = (op, v) => {
        const stable = new Array(v.length)
        for (let i = 0; i < v.length; i++) {
            const component = v[i]
            if (Array.isArray(component)) throw new DomainRefusal(op, 'rank-one vectors', 'a vector element')
            if (!finiteScalar(component)) {
                const got = component === null ? 'null'
                    : typeof component !== 'number' ? typeof component : 'a non-finite number'
                throw new DomainRefusal(op, 'primitive finite numbers', got)
            }
            stable[i] = component
        }
        return stable
    }
    const compareMagnitude = (a, b) => {
        if (a.some(isRatio) || b.some(isRatio)) {
            return ratioCompare(ratioSquares(a), ratioSquares(b))
        }
        let greater = false, less = false
        for (let i = 0; i < a.length; i++) {
            const left = a[i] < 0 ? -a[i] : a[i], right = b[i] < 0 ? -b[i] : b[i]
            if (left > right) greater = true
            else if (left < right) less = true
            if (greater && less) break
        }
        if (!greater || !less) return Number(greater) - Number(less)
        let difference = 0n
        for (let i = 0; i < a.length; i++) difference += squareUnits(a[i]) - squareUnits(b[i])
        return difference > 0n ? 1 : difference < 0n ? -1 : 0
    }
    const vectorShape = (op, v) => {
        if (!Array.isArray(v)) throw new DomainRefusal(op, 'a vector', tower.typeOf(v))
        if (v.length === 0) throw new DomainRefusal(op, 'a nonempty vector', 'an empty vector')
    }
    for (const [op, holds] of [['<', (s) => s < 0], ['<=', (s) => s <= 0],
        ['>', (s) => s > 0], ['>=', (s) => s >= 0]]) {
        tower.define(op, ['vector', 'vector'], (a, b) => {
            vectorShape(op, a)
            vectorShape(op, b)
            if (a.length !== b.length) throw new DomainRefusal(op, 'equal lengths', `${a.length} and ${b.length}`)
            const left = captureFiniteVector(op, a), right = captureFiniteVector(op, b)
            return holds(compareMagnitude(left, right)) ? 1 : 0
        })
    }

    const sameCoordinates = (a, b) => a.length === b.length && a.every((x, i) => equal(x, b[i]))
    for (const [op, want] of [['==', true], ['===', true], ['!=', false], ['!==', false]]) {
        for (const kind of multivectorKinds) {
            tower.define(op, [kind, kind], (a,b) => {
                const left = captureFiniteVector(op, a.coefficients), right = captureFiniteVector(op, b.coefficients)
                return (a.dimension === b.dimension && sameCoordinates(left, right)) === want ? 1 : 0
            })
        }
        tower.define(op, ['vector', 'vector'], (a, b) => {
            vectorShape(op, a)
            vectorShape(op, b)
            const left = captureFiniteVector(op, a), right = captureFiniteVector(op, b)
            return sameCoordinates(left, right) === want ? 1 : 0
        })
    }

    return tower
}

const COLOR_INPUT_KINDS = ['string', 'vector', 'number']

export function installColorFloor(tower) {
    const defScalar = (name, arity, fn) => {
        for (const types of tuplesOf(SCALAR_KINDS, arity)) {
            tower.define(name, types, (...args) => fn(...args.map(Number)))
        }
    }

    defScalar('rgb', 3, (r, g, b) => formatRgb(r, g, b))
    defScalar('rgba', 4, (r, g, b, a) => formatRgba(r, g, b, a))
    defScalar('hsl', 3, (h, s, l) => formatHsl(h, s, l))
    defScalar('hsla', 4, (h, s, l, a) => formatHsla(h, s, l, a))
    defScalar('oklch', 3, (l, c, h) => formatOklch(l, c, h))
    defScalar('oklcha', 4, (l, c, h, a) => formatOklcha(l, c, h, a))

    const mixPair = (a, b, t) => {
        const out = mixOklab(a, b, Number(t))
        if (out == null) throw new DomainRefusal('mix', 'valid colors', `${a} and ${b}`)
        return out
    }
    for (const ta of COLOR_INPUT_KINDS) {
        for (const tb of COLOR_INPUT_KINDS) {
            tower.define('mix', [ta, tb], (a, b) => mixPair(a, b, 0.5))
            for (const tt of SCALAR_KINDS) {
                tower.define('mix', [ta, tb, tt], (a, b, t) => mixPair(a, b, t))
            }
        }
    }

    return tower
}
