import test from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { numericDomain } from '../../../assets/js/turtling/mafs/projection.js'
import { openRule } from '../../../assets/js/turtling/inquiry.js'
import { at, compareRules, exclusions, study } from './inquiry.mjs'
import { product, splitCommon, zerosOf } from '../../../assets/js/turtling/mafs/polynomial.js'
import { rational, rationalOfValue, ratioCompare } from '../../../assets/js/turtling/mafs/rational.js'
import { walk } from './walk.mjs'

function rules(f, g) {
    const parser = new Parser(), evaluator = new Evaluator()
    evaluator.userFunctions = parser.userspace
    parser.defineFunction('keep(a,b)','a')
    parser.defineFunction('f(t)',f)
    parser.defineFunction('g(t)',g)
    parser.defineFunction('rf(t)','keep(t,f(t))')
    parser.defineFunction('rg(t)','keep(t,g(t))')
    return expr => {
        parser.defineFunction('subject(t)',expr)
        return captureRule(evaluator,evaluator.run(parser.parse('subject'),{}),3)
    }
}

test('only tuples carrying evidence enter the component index', () => {
    const parts = new WeakMap(), domain = numericDomain(parts)
    const plain = domain.lanes(3, i => i)
    assert.equal(parts.has(plain),false)
    const marked = domain.lanes(3, i => {
        if (i === 1) domain.push('choice', 2)
        return i
    })
    assert.equal(parts.has(marked),true)
    assert.equal(domain.select(marked,0),0)
    assert.equal(domain.select(marked,2),2)
    assert.equal(domain.cells.size,0)
    assert.equal(domain.select(marked,1),1)
    assert.deepEqual([...domain.cells],[['choice',2]])
})

test('nested selection survives a failed lane, but later observations inherit only explicitly shared parts', () => {
    const parts = new WeakMap(), first = numericDomain(parts)
    first.push('side',1)
    assert.throws(() => first.lanes(1, () => {
        first.push('side',null)
        throw new Error('abandon this lane')
    }),/abandon/)
    const value = first.lanes(2, i => {
        if (i) first.push('choice',4)
        return i
    })
    const held = [...value]
    first.carry(value,held)
    assert.deepEqual([...first.cells],[['side',1]])
    const second = numericDomain(parts), isolated = numericDomain()
    second.select(held,1)
    isolated.select(held,1)
    assert.deepEqual([...second.cells],[['choice',4]])
    assert.equal(isolated.cells.size,0)
})

test('signed primitive remainders keep distinct roots and reconstruct rational factors', () => {
    const linear = x => new Map([['x',rational(1n)],['',rational(-x.numerator,x.denominator)]])
    const factors = [rational(-7n,11n),rational(-1n,3n),rational(1n,3n),rationalOfValue(0.5),rationalOfValue(0.5+Number.EPSILON/2)]
    const make = roots => roots.reduce((p,x) => product(p,linear(x)),new Map([['',rational(-5n,13n)]]))
    for (const roots of [factors, factors.slice(1), [factors[1],factors[3]], [factors[0],factors[4]]]) {
        const a = make([...roots,roots[0]]), b = make([...roots,roots[1]])
        const [left,right,common] = splitCommon(a,b)
        assert.deepEqual(product(left,common),a)
        assert.deepEqual(product(right,common),b)
        for (const terms of [a,b,common]) {
            const z = zerosOf(terms)
            assert.equal(z.count,roots.length)
            for (const x of [...factors,rational(-1n),rational(0n),rational(1n)]) {
                const expected = roots.includes(x) ? null : roots.filter(root => ratioCompare(root,x)>0).length
                assert.equal(z.rank(x),expected)
            }
        }
    }
})

test('exact span certificates never fill a hole or assume that nearby cuts coincide', () => {
    for (const expr of ['-1/(x^5-x)','1/(x^6-2*x^2+1)','1/((x-0.5)^2-1e-100)','1/((x-0.5)^2*(x-0.75)^2)']) {
        const r = study(expr).restriction
        for (const [start,end] of [[-2,2],[1,0],[0.5,0.75],[-1,-1]]) {
            const filtered = r.onSpan(start,end)
            for (const x of [0.5-Number.EPSILON/4,0.5,0.5+Number.EPSILON/2,0.75,rational(1n,3n),-4,4])
                assert.equal(filtered(x),r.rank(x),expr)
            for (let i=0; i<=192; i++) {
                const x = start+(end-start)*i/192
                assert.equal(filtered(x),r.rank(x),expr)
            }
        }
    }
})

test('four restriction identities survive composition, including irrational and empty domains', () => {
    const forms = ['t','2','t*t','1/t','(t^2-1)/(t-1)','(t^2-2)/(t^2-2)','1/(t-t)','(t-1)/(t+1)']
    const laws = [
        ['f(rf(t))','f(t)'],
        ['rf(rg(t))','rg(rf(t))'],
        ['keep(t,g(rf(t)))','rg(rf(t))'],
        ['rg(f(t))','f(keep(t,g(f(t))))'],
    ]
    for (const f of forms) for (const g of forms) {
        const capture = rules(f,g)
        for (const [left,right] of laws) {
            const a = openRule(capture(left)), b = openRule(capture(right))
            assert.equal(compareRules(a,b).samePartial,true,`${left} = ${right} for f=${f}, g=${g}`)
        }
    }
})

test('a fold pulls one exclusion back to two without changing extended-real arithmetic', () => {
    const capture = rules('(t^2-1)/(t-1)','t*t')
    const folded = capture('keep(t,f(g(t)))')
    const original = openRule(capture('rf(t)')), pullback = openRule(folded)
    assert.deepEqual(exclusions(original).map(Number),[1])
    assert.deepEqual(exclusions(pullback).map(Number),[-1,1])
    for (const x of [-1,1]) {
        assert.equal(folded.apply(x).value,x)
        assert.equal(at(pullback,x).kind,'hole')
    }
    assert.equal(Number(at(pullback,2).value),2)
})

test('a restriction can answer a point question even without a formula for the value', () => {
    const capture = rules('sin(t)+1/t','1/sin(t)')
    const f = openRule(capture('f(t)')), g = openRule(capture('g(t)'))
    const common = f.restriction.meet(g.restriction)
    assert.equal(f.restriction.allows(0),false)
    assert.equal(f.restriction.allows(2),true)
    assert.equal(g.restriction.allows(2),null)
    assert.equal(common.allows(0),false)
    assert.equal(common.allows(2),null)
    assert.equal(common.excludedCount,null)
    assert.equal(common.rank(0),null)
    const same = compareRules(f,openRule(capture('1/t')))
    assert.equal(same.sameDomain,true)
    assert.equal(same.samePartial,undefined)
    const different = compareRules(f,openRule(capture('sin(t)')))
    assert.equal(different.sameDomain,false)
    assert.equal(different.samePartial,false)
    assert.equal(Number(different.witness),0)
})

test('a non-real coefficient has no real input, whether inline, named or lifted', () => {
    const w = walk(`let c=1/0
fn id(t) t
fn direct(t) t+1/0
fn named(t) t+c
fn constant(t) c
let a=direct
let b=named
let d=constant
let lifted=id+1/0`)
    for (const name of ['a','b','d','lifted']) {
        const held = captureRule(w.host.deps.mathEvaluator,w.s.readScalar(name).value,3)
        assert.equal(held.apply(3).value,Infinity,name)
        const form = openRule(held)
        assert.equal(form.restriction.excludedCount,Infinity,name)
        assert.equal(at(form,3).kind,'undefined',name)
        assert.equal(held.apply(3).value,Infinity,name)
    }
})

test('an opaque value need not have an opaque domain, but an opaque divisor does', () => {
    const capture = rules('sin(t)+1/t','1/sin(t)')
    const f = openRule(capture('f(t)')), rf = openRule(capture('rf(t)'))
    assert.equal(at(f,2).kind,'unresolved')
    assert.deepEqual(exclusions(f).map(Number),[0])
    assert.deepEqual(exclusions(rf).map(Number),[0])
    assert.equal(at(rf,0).kind,'hole')
    assert.equal(Number(at(rf,2).value),2)
    assert.equal(at(openRule(capture('rg(t)')),0).kind,'unresolved')
    const both = openRule(capture('rg(rf(t))'))
    assert.equal(at(both,0).kind,'undefined')
    assert.equal(exclusions(both),null)
})

test('a scalar operation supplies its restriction even when the value is outside the algebra', () => {
    for (const expr of ['t//(t-2)','mod(t,t-2)','round(t,t-2)']) {
        const capture = rules(expr,'t')
        const value = openRule(capture('f(t)'))
        const identity = openRule(capture('rf(t)'))
        assert.deepEqual(exclusions(value).map(Number),[2],expr)
        assert.equal(at(value,3).kind,'unresolved',expr)
        assert.equal(at(identity,2).kind,'hole',expr)
        assert.equal(Number(at(identity,3).value),3,expr)
    }
})

const dual = {
    convert: x => ({ value: x, tangent: 0 }),
    operation(op,a,b) {
        if (op === '+') return { value: a.value+b.value, tangent: a.tangent+b.tangent }
        if (op === '*') return { value: a.value*b.value, tangent: a.value*b.tangent+a.tangent*b.value }
        throw new Error(op)
    },
}

const interval = {
    convert: x => ({ lo: x, hi: x }),
    operation(op,a,b) {
        if (op === '+') return { lo: a.lo+b.lo, hi: a.hi+b.hi }
        if (op !== '*') throw new Error(op)
        const products = [a.lo*b.lo,a.lo*b.hi,a.hi*b.lo,a.hi*b.hi]
        return { lo: Math.min(...products), hi: Math.max(...products) }
    },
}

test('one capture admits another interpretation without teaching it about syntax, lifting or sources', () => {
    const w = walk(`let c=1
fn square(t) t*t
fn direct(t) (t*t+1)*t*t
fn named(t) (square(t)+c)*square(t)
let lifted=(square+1)*square
let first=direct
let second=named`)
    for (const name of ['first','second','lifted']) {
        const capture = captureRule(w.host.deps.mathEvaluator,w.s.readScalar(name).value,3)
        assert.equal(capture.apply(3).value,90,name)
        assert.deepEqual(capture.apply({ value: 3, tangent: 1 },dual).value,{ value: 90, tangent: 114 },name)
        assert.deepEqual(capture.apply({ lo: 2, hi: 3 },interval).value,{ lo: 20, hi: 90 },name)
        assert.deepEqual(capture.apply({ lo: -1, hi: 1 },interval).value,{ lo: -2, hi: 2 },name)
        assert.equal(Number(at(openRule(capture),3).value),90,name)
        assert.equal(capture.apply(3).value,90,name)
    }
})
