import test from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { printTree } from '../../../assets/js/turtling/mafs/print.js'
import { numericDomain } from '../../../assets/js/turtling/mafs/projection.js'
import { rational } from '../../../assets/js/turtling/mafs/rational.js'
import { kindOf, sameValue, snapshotValue, valueText } from '../../../assets/js/turtling/mafs/value.js'
import { DomainRefusal, TowerRefusal } from '../../../assets/js/turtling/mafs/tower.js'
import { toSpace } from '../../../assets/js/turtling/space.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { walk } from '../laws/walk.mjs'
import { readFileSync } from 'node:fs'

const parser = new Parser(), evaluator = new Evaluator()
evaluator.userFunctions = parser.userspace
const ev = (source, context = {}) => evaluator.run(parser.parse(source), context)

test('dot is a call; a period never chooses an algebraic operation', () => {
    const scope = { a: [1,0,0], b: [0,1,0], c: [0,0,1], 'bird.x': 9 }
    assert.equal(ev('2 + dot(a,cross(b,c))', scope), 3)
    assert.equal(ev('dot([2,3],[5,7])'), 31)
    assert.equal(ev('dot(a+b,b)', scope), 1)
    assert.equal(ev('a.b', scope), null)
    assert.throws(() => ev('a . b', scope), /Unknown token/)
    assert.throws(() => ev('[2,3].[5,7]'), /Unknown token/)
    assert.equal(ev('a.x', scope), 1)
    assert.equal(ev('bird.x', scope), 9)
    assert.equal(ev('"bird".x', scope), 9)
    assert.deepEqual(ev('1.5..3.5'), { kind: 'span', start: 1.5, end: 3.5 })
    assert.equal(ev(printTree(parser.parse('dot(a,cross(b,c))')), scope), 1)
    assert.equal(ev('2^3^2'), 512)
    for (const op of ['*', '^']) {
        assert.deepEqual(ev(`3 ${op} [1,2]`), [3,6])
        assert.deepEqual(ev(`[1,2] ${op} 3`), [3,6])
    }
})

test('dot contracts all components and products use the existing exact scalar arithmetic', () => {
    assert.equal(ev('dot([2],[3])'), 6)
    assert.equal(ev('dot([1,2,3,4],[2,3,4,5])'), 40)
    assert.equal(ev('dot([9007199254740993,1],[2,1])'), 18014398509481987n)
    assert.deepEqual(ev('dot([1/2,1/3],[1/2,1/3])'), rational(13n,36n))
    assert.deepEqual(ev('cross([1/2,0,0],[0,1/3,0])'), [0,0,rational(1n,6n)])
    assert.deepEqual(ev('([1/2,0]^[0,1/3])').coefficients, [rational(1n,6n)])
})

test('the cross is right-handed; the wedge retains oriented coordinate areas, not an arrow', () => {
    assert.deepEqual(ev('cross([1,0,0],[0,1,0])'), [0,0,1])
    const scope = { a: [1,2,3], b: [4,5,6] }
    const area = ev('a^b', scope)
    assert.equal(kindOf(area), 'bivector')
    assert.equal(area.dimension, 3)
    assert.deepEqual(area.coefficients, [-3,-6,-3])
    assert.equal(valueText(area), 'bivector(x∧y: -3, x∧z: -6, y∧z: -3)')
    assert.equal(toSpace(area), null)
    assert.ok(Object.isFrozen(area) && Object.isFrozen(area.coefficients))
    assert.ok(sameValue(snapshotValue(area), ev('-(b^a)', scope)))
    assert.ok(!sameValue(area, area.coefficients))
    assert.deepEqual(ev('cross(a,b)', scope), [-3,6,-3])
    assert.equal(ev('dot(cross(a,b),a)', scope), 0)
    assert.deepEqual(ev('cross(a,a)', scope), [0,0,0])
    assert.deepEqual(ev('a^a', scope).coefficients, [0,0,0])
    assert.deepEqual(ev('a^b+b^a', scope).coefficients, [0,0,0])
    assert.deepEqual(ev('2*(a^b)/2', scope), area)
    assert.deepEqual(ev('[1,2,3,4]^[4,3,2,1]').coefficients, [-5,-10,-15,-5,-10,-5])
    assert.deepEqual(ev('[2]^[3]').coefficients, [])
})

test('products never pad, truncate, coerce nested vectors or confuse points with directions', () => {
    assert.throws(() => ev('dot(1,2)'), TowerRefusal)
    assert.throws(() => ev('dot([1,2],2)'), TowerRefusal)
    for (const apply of [(a,b) => `dot(${a},${b})`, (a,b) => a+'*'+b, (a,b) => a+'^'+b]) {
        assert.throws(() => ev(apply('[1,2]', '[1,2,3]')), DomainRefusal)
        assert.throws(() => ev(apply('[[1],2,3]', '[1,2,3]')), DomainRefusal)
        assert.throws(() => ev(apply('(1,2,3)', '[1,2,3]')), TowerRefusal)
    }
    assert.throws(() => ev('cross([1,2],[3,4])'), /3D vectors/)
    assert.throws(() => ev('([1,2]^[3,4])+([1,2,3]^[3,4,5])'), DomainRefusal)
    assert.throws(() => ev('([1,2]^[3,4])+[2]'), TowerRefusal)
    assert.throws(() => ev('u^u', { u: Array(500).fill(1) }), DomainRefusal)
})

test('a captured rule recomputes both operands and keeps a bivector as a bivector', () => {
    parser.defineFunction('pair(a,b)', 'dot(a,b)')
    parser.defineFunction('length2(v)', 'pair(v,v)')
    const square = captureRule(evaluator, ev('length2'), [1,2])
    assert.equal(square.apply([3,4]).value, 25)
    const area = ev('[1,0]^[0,3]')
    parser.defineFunction('scaleArea(t)', 't*A', { A: area })
    assert.deepEqual(captureRule(evaluator, ev('scaleArea'), 1).apply(4).value, ev('[4,0]^[0,3]'))
})

test('renaming a vector parameter to x cannot turn a dot into a selector', () => {
    parser.defineFunction('first(a,b)', 'dot(a,b)')
    parser.defineFunction('second(a,x)', 'dot(a,x)')
    for (const name of ['first','second']) assert.equal(ev(name+'([1,0],[0,1])'), 0)
})

test('a lexical vector on either side of dot is captured by value', () => {
    const u = [4,5]
    parser.defineFunction('left(v)', 'dot(u,v)', { u })
    parser.defineFunction('right(v)', 'dot(v,u)', { u })
    parser.defineFunction('component(v)', 'u.x+v', { u })
    u[0] = -20
    assert.equal(ev('left([1,2])'), 14)
    assert.equal(ev('right([1,2])'), 14)
    assert.equal(ev('component(3)'), 7)
})

test('dot and cross survive a path reading rather than being sampled once', () => {
    const w = walk(`fn f(t) (t,dot([t,t+1],[2,3]))
fn g(t) cross([t,t+1,0],[1,0,0])
let a = path(f,0..1)
let b = path(g,0..1)`)
    assert.deepEqual(w.s.readScalar('a','host').value.runs, [[[0,3,0],[1,8,0]]])
    assert.deepEqual(w.s.readScalar('b','host').value.runs, [[[0,0,-1],[0,0,-2]]])
})
test('only the two relevant component pairs contribute evidence to a cross axis', () => {
    const domain = numericDomain(new WeakMap())
    const left = domain.lanes(3, i => { domain.push('choice', i); return i+1 })
    const cross = evaluator.tower.applyIn(domain, 'cross', left, [4,5,6])
    assert.equal(domain.select(cross, 0), -3)
    assert.deepEqual([...domain.cells], [['choice',1],['choice',2]])
})

test('ordinary Paperlang declarations follow motion and do not introduce a wedge as a place', () => {
    const w = walk(`let P
let u = [P.x,2,3]
let v = [4,5,6]
fn along(a,b) dot(a,b)
let short = dot(u,v)
let long = along(u,v)
let axis = cross(u,v)
let area = u ^ v
let Q = (short,axis.z,u.x)
let ink = trace Q
as P do
  fw 10
end`)
    const read = name => w.s.readScalar(name, 'host').value
    assert.equal(read('short'), 68)
    assert.equal(read('long'), 68)
    assert.deepEqual(read('axis'), [-3,-48,42])
    assert.equal(kindOf(read('area')), 'bivector')
    assert.deepEqual(read('area').coefficients, [42,48,-3])
    assert.equal(w.point('area'), undefined)
    assert.deepEqual(read('ink').runs, [[[28,-8,0],[68,42,10]]])
})

test('one product contains both dot and wedge; exchanging factors reverses only the area', () => {
    const scope = { u: [1,2,3], v: [4,5,6] }
    const product = ev('u*v', scope)
    assert.equal(kindOf(product), 'even')
    assert.equal(ev('u*v == dot(u,v)+(u^v)', scope), 1)
    assert.equal(ev('u*v != v*u', scope), 1)
    assert.equal(toSpace(product), null)
    assert.deepEqual(product, ev('dot(u,v)+(u^v)', scope))
    assert.deepEqual(ev('v*u', scope), ev('dot(u,v)-(u^v)', scope))
    assert.equal(ev('(u*v+v*u)/2', scope), 32)
    assert.deepEqual(ev('(u*v-v*u)/2', scope), ev('u^v', scope))
    assert.equal(ev('u*u', scope), 14)
    assert.equal(ev('(u^v)*(u^v)', scope), -54)
    assert.deepEqual(ev('[1/2,1/3]*[1/2,1/3]'), rational(13n,36n))
    assert.deepEqual(ev('[1,0]*[0,1]'), ev('[1,0]^[0,1]'))
    assert.equal(ev('([1,0]*[0,1])*([1,0]*[0,1])'), -1)
})

test('composition is associative on all eight 3D basis blades', () => {
    const times = (a,b) => evaluator.tower.apply('*', a, b)
    const x = [1,0,0], y = [0,1,0], z = [0,0,1]
    const volume = times(times(x,y),z)
    const basis = [1, x, y, z, times(x,y), times(x,z), times(y,z), volume]
    assert.equal(kindOf(volume), 'odd')
    assert.equal(times(volume,volume), -1)
    for (const a of basis) for (const b of basis) for (const c of basis)
        assert.equal(valueText(times(times(a,b),c)), valueText(times(a,times(b,c))), [a,b,c].join(' * '))
})

test('the action of a product is composition, not scaling by the versor norm', () => {
    const s = { a: [1,0,0], b: [1,1,0], c: [2,3,4], v: [3,4,5] }
    assert.deepEqual(ev('act(a,v)', s), [-3,4,5])
    assert.deepEqual(ev('act(b*a,v)', s), [-4,3,5])
    assert.deepEqual(ev('act(a*b,v)', s), [4,-3,5])
    assert.deepEqual(ev('act(-7*b*a,v)', s), [-4,3,5])
    assert.deepEqual(ev('act(b*a,[0,0,9])', s), [0,0,9])
    assert.deepEqual(ev('act(1,v)', s), s.v)
    for (const g of ['a','b*a','c*b*a','a^b','1-(a^b)','c*b*a*b']) {
        const scope = { ...s, g: ev(g,s) }
        assert.equal(ev('inverse(g)*g', scope), 1)
        assert.deepEqual(ev('act(inverse(g),act(g,v))', scope), s.v)
        assert.deepEqual(ev('act(g*b,v)', scope), ev('act(g,act(b,v))', scope))
        assert.deepEqual(ev('dot(act(g,b),act(g,v))', scope), ev('dot(b,v)', scope))
        assert.deepEqual(ev('act(g,b^v)', scope), ev('act(g,b)^act(g,v)', scope))
        assert.equal(ev('act(g,b^v) == (act(g,b)^act(g,v))', scope), 1)
    }
})

test('an origin belongs to the construction; a point is not a vector', () => {
    const s = { o: ev('(10,20,30)'), p: ev('(13,24,35)'), g: ev('[1,1,0]*[1,0,0]') }
    assert.deepEqual(ev('o+act(g,p-o)',s), ev('(6,23,35)'))
    assert.deepEqual(ev('o+2*(o-o)',s), s.o)
    assert.deepEqual(ev('o+2*(p-o)',s), ev('(16,28,40)'))
    assert.throws(() => ev('act(g,p)',s), TowerRefusal)
    assert.throws(() => ev('act(g,[1,2])',s), DomainRefusal)
    assert.throws(() => ev('act([0,0],[2,3])'), DomainRefusal)
    assert.throws(() => ev('inverse(0)'), DomainRefusal)
    assert.throws(() => ev('[1,2,3,4]*[1,2,3,4]'), DomainRefusal)
})

test('a captured versor acts through a path and two live images follow one walk', () => {
    const w = walk(`let g = [1,1,0]*[1,0,0]
fn sweep(t) act(g,[t,0,0])
let line = path(sweep,0..1)`)
    assert.deepEqual(w.s.readScalar('line','host').value.runs, [[[0,0,0],[0,1,0]]])
    const source = readFileSync(new URL('../../../scripts/play/rungs/symmetry.plang', import.meta.url),'utf8')
    const play = walk(source)
    const runs = name => play.s.readScalar(name,'host').value.runs
    assert.deepEqual(runs('orbit'), [[[0,0,0],[0,60,0],[-30,60,0]]])
    assert.deepEqual(runs('enlarged'), [[[0,0,0],[120,0,0],[120,60,0]]])
})

test('a plane and a half angle give the same turn as the turtle frame', () => {
    const axes = [[1,0,0],[0,1,0],[0,0,1]]
    const turn = parser.parse('act(cos(t/2)-sin(t/2)*(a^b),v)')
    for (const [i, [x,y,z]] of axes.entries()) {
        const a = axes[(i+1)%3], b = axes[(i+2)%3]
        for (let t = -360; t <= 360; t += 5) {
            const target = Versor.fromAxisAngle({x,y,z}, t).rotate({x:3,y:4,z:5})
            const [u,v,w] = evaluator.run(turn, { a, b, t, v:[3,4,5] })
            assert.ok(Math.hypot(u-target.x, v-target.y, w-target.z) < 1e-12)
        }
    }
})

test('an existing user-defined dot still owns its call', () => {
    const w = walk(`fn dot(u,v) u.x*v.x+u.y*v.y
let answer = dot([1,2,3],[4,5,6])`)
    assert.equal(w.s.readScalar('answer','host').value, 14)
})
