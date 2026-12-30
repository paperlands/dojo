import { isBeing } from '../reference.js'
import { replay } from '../mafs/calculation.js'
import { formal, fraction, indeterminate } from '../mafs/fraction.js'
import { finiteScalar } from '../mafs/number.js'
import { kindOf, Multivector } from '../mafs/value.js'
import { zero } from '../mafs/polynomial.js'
import { rationalOfValue, ratioAdd, ratioCompare, ratioDiv, ratioMul, ratioNeg } from '../mafs/rational.js'
import { exactOperator } from './exact.js'
import { AXES } from './relationships.js'
import { finite3 } from './vec3.js'
import { EMPTY, SPACE, plane } from './meet.js'

const coordinate = source => source.kind === 'facet' && AXES[source.axis] !== undefined

export function selfCoordinate(target, reads, evaluator) {
    if (!reads?.sources?.some(coordinate) || reads.samples.length) return null
    const being = isBeing(target) ? target : evaluator.resolveSubject?.(target)
    return being && reads.sources.some(s => coordinate(s) && s.target === being) ? being : null
}

const key = (slot, axis) => String.fromCharCode(256 + 3*slot + axis)
const variable = (slot, axis) => ({
    form: indeterminate(key(slot, axis)),
    read: positions => rationalOfValue(positions[slot][axis]),
    cost: 1,
})

const wholeVector = new WeakMap()
const varies = x => !!x?.form || Array.isArray(x) && x.some(v => v?.form)
const vector = x => Array.isArray(x) && kindOf(x) === 'vector' && x.length > 0 && x.length <= 3 &&
    x.every(v => finiteScalar(v) || v?.form)

const geometric = x => Array.isArray(x) || x instanceof Multivector
function operand(x) {
    if (finiteScalar(x)) {
        const q = rationalOfValue(x)
        return { form: q, read: () => q, cost: 1 }
    }
    if (vector(x)) {
        const whole = wholeVector.get(x)
        if (whole) return whole
        const parts = x.map(operand)
        return { form: parts.map(p => p.form), read: at => parts.map(p => p.read(at)), cost: weight(parts) }
    }
    if (x instanceof Multivector && x.coefficients.every(finiteScalar)) {
        const form = new Multivector(x.kind, x.dimension, x.coefficients.map(rationalOfValue))
        return { form, read: () => form, cost: 1 }
    }
    if (!x?.form) throw new Error('An equality needs scalar measurements')
    return x
}

function weight(parts) {
    const cost = 1 + parts.reduce((n,p) => n + p.cost, 0)
    if (cost > 256) throw new Error('The equality is too large')
    return cost
}

const components = {
    operation(op, ...args) {
        return args.every(finiteScalar) ? exactOperator(op, ...args) : formal.apply(op, ...args)
    },
}

const scales = (s,v) => finiteScalar(s) || s?.form && vector(v) && !varies(v)
function combine(op, ...args) {
    const [a,b] = args
    const affine = op === '+' || op === '-' ||
        op === '*' && (scales(a,b) || scales(b,a)) ||
        op === '/' && finiteScalar(b) ||
        op === 'dot' && vector(a) && vector(b) && a.every((v,i) => !varies(v) || !varies(b[i])) ||
        op === 'act' && !varies(a) && vector(b)
    if (!affine || op !== 'act' && args.some(x => x instanceof Multivector))
        throw new Error('Expected an affine measurement of coordinates')
    const parts = args.map(operand)
    const cost = weight(parts)
    const form = formal.applyIn(components, op, ...parts.map(p => p.form))
    const readers = parts.map(p => p.read)
    const read = at => exactOperator(op, ...readers.map(f => f(at)))
    if (!Array.isArray(form)) return { form: fraction(form), read, cost }
    const result = form.map((f,i) => ({ form: fraction(f), read: at => read(at)[i], cost }))
    wholeVector.set(result, { form, read, cost })
    return result
}

function measurement({ reads, value }, resolve, evaluator) {
    if (!finiteScalar(value) || !reads.calc || reads.samples.length || reads.requiresConstruction)
        throw new Error('An equality needs finite, repeatable scalar measurements')
    let coefficients
    const remember = (v,exact) => (coefficients ??= new WeakMap()).set(v,exact)
    const coefficient = x => coefficients?.get(x) ?? x
    function input(source) {
        const v = resolve(source)
        if (source.kind === 'use' && geometric(v)) {
            const exact = source.use.exactAt?.()
            if (exact?.ok) remember(v,exact.value)
        }
        return v
    }
    const result = replay(reads.calc, input, { evaluator, operation(op, ...args) {
        if (args.some(varies)) return combine(op, ...coefficients ? args.map(coefficient) : args)
        const v = evaluator.tower.apply(op, ...args)
        if (finiteScalar(v)) return v
        if (!geometric(v)) throw new Error('A coefficient must be finite')
        remember(v,exactOperator(op, ...args.map(x => operand(coefficient(x)).form)))
        return v
    } })
    if (!result.ok) throw new Error(result.message ?? 'Cannot bind this measurement')
    return result.value
}

const bindings = new WeakSet()
export const isBoundEquality = value => bindings.has(value)
export function bindEquality(left, right, axis, evaluator) {
    const subjects = axis ? [left] : []
    function resolve(source) {
        if (coordinate(source)) {
            let slot = subjects.indexOf(source.target)
            if (slot < 0) slot = subjects.push(source.target) - 1
            if (slot >= 16) throw new Error('An equality may read at most sixteen points')
            return variable(slot, source.axis)
        }
        if (source.kind === 'constant') return source.value
        if (source.kind === 'use' && !source.use.live && !source.use.unprojectable)
            return source.use.initialReading.value
        throw new Error('An equality needs fixed parameters and coordinate measurements')
    }
    const a = axis ? variable(0, AXES.indexOf(axis)) : measurement(left, resolve, evaluator)
    const b = measurement(right, resolve, evaluator)
    if (!subjects.length) throw new Error('An equality needs a coordinate of an introduced point')
    const { form, read } = combine('-', a, b)
    const blocks = subjects.map((_, i) => Object.freeze(AXES.map((_, j) => form.n.get(key(i,j)) ?? zero)))
    const constant = form.n.get('') ?? zero
    const value = new Equality(blocks, constant, read)
    bindings.add(value)
    return { subjects, target: subjects[0], value }
}

class Equality {
    constructor(blocks, constant, read) {
        this.blocks = Object.freeze(blocks)
        this.constant = constant
        const { pivot, length } = scaleOf(blocks.flat())
        this.residual = pivot.numerator ? positions => Number(ratioDiv(read(positions), pivot)) / length
            : () => constant.numerator ? Infinity : 0
        if (!pivot.numerator) this.locus = constant.numerator ? EMPTY : SPACE
        else if (blocks.length === 1) this.locus = chart(blocks[0], constant).locus
        Object.freeze(this)
    }

    slice(references, { writerId, worldOf }) {
        if (this.locus) return this.locus
        const index = references.indexOf(writerId)
        if (index < 0) return null
        let c = this.constant
        for (const [slot, id] of references.entries()) {
            if (slot === index) continue
            const at = worldOf(id)
            if (!finite3(at)) return null
            for (const [j,q] of this.blocks[slot].entries()) {
                if (q.numerator && at[j] !== 0) c = ratioAdd(c, ratioMul(q, rationalOfValue(at[j])))
            }
        }
        return chart(this.blocks[index], c, false)?.locus ?? null
    }
}
export const isEquality = value => value instanceof Equality

export function scaleOf(coefficients) {
    const magnitude = q => q.numerator < 0n ? ratioNeg(q) : q
    const pivot = coefficients.reduce((a, b) => ratioCompare(magnitude(a), magnitude(b)) < 0 ? b : a)
    if (!pivot.numerator) return { pivot }
    const row = coefficients.map(q => !q.numerator ? 0 : q === pivot ? 1 : Number(ratioDiv(q, pivot)))
    return { pivot, row, length: Math.hypot(...row) }
}

export function affineChart(terms) {
    return chart(AXES.map(axis => terms.get(axis) ?? zero), terms.get('') ?? zero)
}

export function chart(coefficients, constant, required = true) {
    const { pivot, row, length } = scaleOf(coefficients)
    if (!pivot.numerator) {
        const locus = constant.numerator ? EMPTY : SPACE
        return { locus, distance: () => locus === SPACE ? 0 : Infinity }
    }
    const d = ratioNeg(constant)
    const normal = row.map(x => x / length)
    const intercept = Number(ratioDiv(d, pivot))
    const point = [0, 0, 0].with(coefficients.indexOf(pivot), intercept)
    if (!finite3(point) || !finite3(normal) || normal.some((x, i) => !x && coefficients[i].numerator)) {
        if (!required) return null
        throw new Error('The plane is outside the representable range')
    }
    const locus = plane(point, normal)
    Object.freeze(locus.point)
    Object.freeze(locus.normal)
    return { locus, distance: error => Number(ratioDiv(error, pivot)) / length }
}
