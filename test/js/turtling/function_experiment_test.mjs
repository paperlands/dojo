import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, lend, observe } from '../../../assets/js/turtling/function_experiment.js'
import { asKind, kindOf, DomainRefusal, TowerRefusal } from '../../../assets/js/turtling/mafs/tower.js'

const near = compile('fn near[a,b,t] a+(b-a)*t')
const point = (...coordinates) => asKind(coordinates, 'point')

test('one term, three algebras: input kind survives capture and the selected gap is a vector', () => {
    const domain = [0, .5, 1]
    const a = point(20, 10), b = point(80, 60)
    const places = lend(near, { input: 't', domain, bindings: { a, b } })
    const arrows = lend(near, { input: 't', domain, bindings: { a: [...a], b: [...b] } })
    const numbers = lend(near, { input: 't', domain, bindings: { a: 20, b: 80 } })
    a[0] = 55
    domain[1] = .75
    assert.deepEqual(numbers.ask(near), [20, 50, 80])
    const middle = places.ask(near)[1]
    assert.deepEqual(middle, [50, 35])
    assert.equal(kindOf(middle), 'point')
    assert.equal(kindOf(arrows.ask(near)[1]), 'vector')
    const gap = near.terms.find(t => t.text === '(b-a)')
    assert.ok(gap)
    const vector = places.ask(near, gap)[1]
    assert.equal(kindOf(vector), 'vector')
    assert.deepEqual(vector, [60, 50])
    assert.equal(places.domain[1], .5)
    assert.throws(() => { places.bindings.a[0] = 100 })
    assert.throws(() => { middle[0] = 100 })
    const whole = compile('fn near[a,b,t] (a+(b-a))*t')
    assert.equal(numbers.ask(whole)[1], 40)
    assert.deepEqual(arrows.ask(whole)[1], [40, 30])
    assert.ok(places.ask(whole)[1].refusal instanceof TowerRefusal)
    assert.throws(() => places.ask(whole, gap), /term/)
})

test('the caller chooses what varies, not the position of a parameter in the signature', () => {
    const walk = lend(near, { input: 'a', domain: [-2, 0, 40], bindings: { t: .5, b: 80 } })
    assert.deepEqual(walk.ask(near), [39, 40, 60])
    assert.throws(() => walk.ask(compile('fn near[b,a,t] a+(b-a)*t')), /signature/)
    assert.throws(() => walk.ask(compile('fn far[a,b,t] a+(b-a)*t')), /signature/)
    assert.throws(() => lend(near, { input: 't', domain: [0], bindings: { a: 20 } }), /Supply b/)
    assert.throws(() => lend(near, { input: 'z', domain: [0] }), /declared/)
    for (const domain of [[], [Infinity], [NaN], Array(4097).fill(0)]) {
        assert.throws(() => lend(near, { input: 't', domain, bindings: { a: 0, b: 1 } }))
    }
})

test('non-finite arithmetic and local refusals never erase neighbouring cases', () => {
    const rule = compile('fn f[x] 1/x')
    const caller = lend(rule, { input: 'x', domain: [-1, 0, 1] })
    assert.deepEqual(caller.ask(rule), [-1, Infinity, 1])
    assert.deepEqual(caller.ask(compile('fn f[x] 1/(1/x)')), [-1, 0, 1])
    assert.deepEqual(caller.ask(compile('fn f[x] x/x')), [1, NaN, 1])
    const [left, pole, right] = caller.ask(compile('fn f[x] [1/x,1]>[0,0]'))
    assert.deepEqual([left, right], [1, 1])
    assert.ok(pole.refusal instanceof DomainRefusal)
    assert.equal(pole.refusal.op, '>')
})

test('a definition can name what is missing without supplying it or sampling the world', () => {
    const open = compile('fn f[x] x+y+y')
    assert.deepEqual(open.free, ['y'])
    const caller = lend(open, { input: 'x', domain: [0, .5, 1] })
    assert.throws(() => caller.ask(open, open.terms.find(t => t.text === 'x')), /Supply y/)
    assert.throws(() => compile('fn f[x] 50random'), /repeatable/)
    assert.throws(() => observe(compile('fn f[x] x'), {}), /Supply x/)
    const ink = compile('fn f[x] mix(coral,indigo,x)')
    assert.deepEqual(ink.free, [])
    assert.deepEqual(caller.ask(ink), ['#ff7f50', '#b3367a', '#4b0082'])
    assert.equal(observe(compile('fn amount 20+20'), {}), 40)
})
