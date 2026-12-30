import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk, near } from './walk.mjs'
import { buildWorld, drive, fork, at, worldOf } from './harness.mjs'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { makeUse } from '../../../assets/js/turtling/laws/use.js'
import { exactToString } from '../../../assets/js/turtling/laws/exact.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { createTower } from '../../../assets/js/turtling/mafs/tower.js'
import { compareReadingForms, formatDiagnostic, runReadingQuestions } from './reading_transformations.mjs'

const scalar = (w, name) => w.s.readScalar(name)?.value
const points = `fn bird(t) (t,2*t)
fn shadow(t) (t,0)`

test('a sum can be named, scaled, passed to a function, returned and applied', () => {
    const w = walk(`fn f(t) t+1
fn g(t) 2*t
fn apply(f,x) f(x)
fn twice(p) 2*p
let h=f+g
let k=twice(h)
let a=k(3)
let b=apply(k,3)
let c=apply(f+g,3)
let d=apply(sin,30)`)
    assert.equal(scalar(w,'a'),20)
    assert.equal(scalar(w,'b'),20)
    assert.equal(scalar(w,'c'),10)
    assert.ok(Math.abs(scalar(w,'d')-0.5)<1e-12)
})

test('a drawing parameter can receive a rule, not just a sampled answer', () => {
    const w = walk(`fn double(t) 2*t
let extra=double+1
def step rule do
  fw rule(3)
end
step double
step extra`)
    near(worldOf(w.host),[13,0,0])
})

test('a drawing formal shadows a namesake and can be captured by a later unary definition', () => {
    const w = walk(`fn f(t) 2*t
fn g(t) 3*t
def install f do
  fw f(3)
  fn later(t) f(t)
end
install g
fw later(2)`)
    near(worldOf(w.host),[15,0,0])
})

test('a cached call does not export a drawing parameter or acquire an unrelated getter', () => {
    const s = buildWorld()
    s.hotSwapChild('host',fork('host',`fn f(t) t
def use p do
  let x=p(3)
end
use f
let bad=p(3)`))
    drive(s)
    assert.match(s.errors[0]?.message ?? '', /Unknown function: p/)
    const w = walk('fn f(t) t')
    const ctx = { get sin() { throw new Error('acquired a getter') } }
    w.host.deps.mathParser.defineFunction('voice(t)','sin(t)',ctx)
})

test('direct, supplied and lifted calls choose the same lexical rule before a namesake', () => {
    const w = walk(`fn f(t) t
fn apply(p,x) p(x)
let h=f
fn h(t) 10*t
let direct=h(3)
let supplied=apply(h,3)
let lift=h+0
let lifted=lift(3)`)
    for (const name of ['direct','supplied','lifted']) assert.equal(scalar(w,name),3)
})

test('a captured rule converts its coefficients at the exact interpretation boundary', () => {
    const w = walk(`let M=(3,0)
fn f(t) 2*t
fn apply(p,x) p(x)
let h=f+1
def install r do
  fn direct(x) r(x)
  fn supplied(x) apply(r,x)
end
install h`)
    const deps = w.host.deps
    for (const expr of ['direct(M.x)','supplied(M.x)']) {
        const use = makeUse(expr,readExpr(expr,{},deps),deps)
        assert.equal(use.evaluate(() => at(3,0)).value,7)
        assert.equal(exactToString(use.exactAt(() => at(3,0)).value),'7')
    }
})

test('one affine operation draws the same midpoint inline, through a name and through a formal', () => {
    const w = walk(`${points}
fn sweep(p) path(p,steps(0..4,4))
let separation=bird-shadow
let middle=shadow+separation/2
let named=path(middle,steps(0..4,4))
let inline=path(shadow+(bird-shadow)/2,steps(0..4,4))
let summed=path(bird+shadow,steps(0..4,4))
let passed=sweep(middle)`)
    const expected = [0,1,2,3,4].map(t => [t,t,0])
    for (const name of ['named','inline','passed','summed']) assert.deepEqual(scalar(w,name).runs, [expected])
})

test('an invalid point scale is refused at application, not when its argument is still unknown', () => {
    const s = buildWorld({clock: () => 0})
    const host = s.hotSwapChild('host',fork('host',`${points}
let bad=bird*2
fw 3
fw bad(2)`))
    drive(s)
    near(host.transform.deref().position,[3,0,0])
    assert.match(s.errors[0]?.message ?? '', /point.*number/)
})

test('a lifted calculation retains the same numerical, exact and proposed reading', () => {
    const source = `let M
fn f(t) 2*t
fn g(t) t/2
let h=f-g`
    const w = walk(source), deps = w.host.deps
    const expr = 'h(M.x)'
    const use = makeUse(expr,readExpr(expr,{},deps),deps)
    assert.equal(Number(use.evaluate(() => at(3,0)).value),4.5)
    assert.equal(exactToString(use.exactAt(() => at(3,0)).value),'9/2')
    const result = compareReadingForms({baseline: `${source}\nlet Q=(f(M.x)-g(M.x),0)`,
        variants: { lifted: `${source}\nlet Q=(h(M.x),0)` },
        questions: [3,-1,3].map(x => ({ supplied: { M: [x,0] }, targets: ['Q'] })) })
    assert.equal(result.ok,true,formatDiagnostic(result.diagnostic))
})

test('one rule, four interpretations: number, ratio, symbolic form and tangent', () => {
    const w = walk('fn square(t) t*t\nlet law=(square+1)*square\nlet y=law(3)')
    const rule = scalar(w,'law')
    assert.equal(scalar(w,'y'),90)
    const deps = w.host.deps, expr = 'law(3/2)'
    const use = makeUse(expr,readExpr(expr,{},deps),deps)
    assert.equal(exactToString(use.exactAt(() => null).value),'117/16')

    const evaluator = new Evaluator()
    evaluator.tower = createTower()
        .kind('symbol', x => x?.form !== undefined)
        .define('*', ['symbol','symbol'], (a,b) => ({ form: ['*',a.form,b.form] }))
        .define('+', ['symbol','number'], (a,b) => ({ form: ['+',a.form,b] }))
        .kind('dual', x => x?.tangent !== undefined)
        .define('*', ['dual','dual'], (a,b) => ({
            value: a.value*b.value, tangent: a.value*b.tangent + a.tangent*b.value,
        }))
        .define('+', ['dual','number'], (a,b) => ({ value: a.value+b, tangent: a.tangent }))
        .seal()
    const x2 = ['*','x','x']
    assert.deepEqual(evaluator.applyRule(rule,[{ form: 'x' }],{}).form, ['*',['+',x2,1],x2])
    for (const x of [-2,0,3]) {
        const result = evaluator.applyRule(rule,[{ value: x, tangent: 1 }],{})
        assert.equal(result.value,x**4 + x**2)
        assert.equal(result.tangent,4*x**3 + 2*x)
    }
})

test('between-rules: the curve and its marked point follow the hand in both directions', () => {
    const path = new URL('../../../scripts/play/rungs/between-rules.plang', import.meta.url)
    const w = walk(readFileSync(path, 'utf8'))
    const middle = scalar(w,'ink').runs
    const slide = x => {
        assert.equal(w.s.requestMotion(w.point('hand'),at(x,-140),w.s.motionRevision,'world').kind,'accept')
        w.advance(0)
        const u = (x+100)/200
        near(worldOf(w.point('P')),[(1-u)*50*Math.sqrt(3), (1-u)*50+u*45*Math.sqrt(3), 0])
        const run = scalar(w,'ink').runs[0]
        if (x === 0) assert.deepEqual([run],middle)
        if (x === -100) assert.ok(run.every(([a,b]) => Math.abs(Math.hypot(a,b)-100) < 1e-8))
        if (x === 100) {
            assert.ok(run.some(([a,b]) => Math.hypot(a,b) < 30))
            for (const [a,b] of run) {
                const s = b/90, c = a/100
                assert.ok(Math.abs((2*c*c-1)**2 + (3*s-4*s**3)**2 - 1) < 1e-8)
            }
        }
    }
    slide(-100)
    slide(100)
    slide(0)
})

test('captured coefficients and free facets move independently in a call, a proposal and a sweep', () => {
    const source = (rule, call) => `let hand
fn bird(t) (t+hand.x,0)
fn rise(t) [0,hand.y]
fn shift(g,a) g+[0,a]
fn apply(p,x) p(x)
let h=${rule}
let Q=${call}
let ink=path(h,0..10)`
    for (const rule of ['bird+rise','bird+[0,hand.y]','shift(bird,hand.y)']) {
        for (const call of ['h(3)','apply(h,3)']) {
            const program = source(rule,call)
            const proposal = runReadingQuestions(program,[{
                targets: ['Q'], supplied: { hand: [5,9] },
            }]).observations[0]
            assert.deepEqual(proposal.answers.Q,[8,9,0],program)
            assert.deepEqual(proposal.actual.Q,[3,0,0])
            const w = walk(program)
            const move = w.s.requestMotion(w.point('hand'),at(5,9),w.s.motionRevision,'world')
            assert.equal(move.kind,'accept')
            w.advance(0)
            near(worldOf(w.point('Q')),[8,9,0])
            near(scalar(w,'ink').runs[0].at(-1),[15,9,0])
        }
    }
})

test('revising a leaf of a lifted rule retires authority but preserves historical answers', () => {
    const source = `let M=(3,0)
fn f(t) (t,t)
let h=f+[0,1]
let Q=h(M.x)
let ink=path(h,0..10)
wait 0.5
fn f(t) (t,2*t)`
    const { observations } = runReadingQuestions(source,['fresh','previous','fresh'].map((plan,i) => ({
        time: i ? 600 : 0, plan, supplied: { M: [7,1] }, targets: ['Q'],
    })))
    assert.deepEqual(observations.map(o => [o.answers.Q, o.current.Q]), [
        [[7,8,0],true], [[7,8,0],false], [[7,15,0],true],
    ])
    const w = walk(source)
    w.advance(600)
    near(scalar(w,'ink').runs[0].at(-1),[10,21,0])
})

test('one sweep body distinguishes its supplied rules and carries their domain evidence', () => {
    const w = walk(`fn sweep(p) path(p,-1..1)
fn line(t) (t,t)
fn rise(t) [0,1]
fn pole(t) [0,1/(t-0.13)]
let h=line+rise
fn across(t) h(1/(t-0.13))
let a=sweep(h)
let b=sweep(line+pole)
let c=sweep(across)`)
    near(scalar(w,'a').runs[0].at(-1),[1,2,0])
    for (const [name,cut] of [['b',0.13],['c',0]]) {
        const runs = scalar(w,name).runs
        assert.equal(runs.length,2)
        assert.ok(runs[0].every(([x]) => x < cut) && runs[1].every(([x]) => x > cut))
    }
})

test('a sample holds the declaration that drew, not every later use of its answer', () => {
    for (const [coefficient, delta] of [['random',0], ['r',1]]) {
        const w = walk(`let M=(3,0)
fn f(t) (t,t)
let r=random
let h=f+[0,${coefficient}]
let Q=h(M.x)
let ink=path(h,0..10)
wait 0.5
fn f(t) (t,2*t)`)
        const sample = () => [worldOf(w.point('Q'))[1], scalar(w,'ink').runs[0].at(-1)[1], 0]
        const [q,end] = sample()
        w.advance(600)
        near(sample(),[q+3*delta,end+10*delta,0])
    }
})

test('a draw in a coefficient is held once; a draw inside the rule is refused per sample', () => {
    const w = walk(`fn f(t) (t,0)
let h=f+[0,random]
let A=h(0)
let B=h(1)
let ink=path(h,0..10)`)
    const y = worldOf(w.point('A'))[1]
    assert.equal(worldOf(w.point('B'))[1],y)
    assert.ok(scalar(w,'ink').runs[0].every(p => p[1] === y))
    const s = buildWorld()
    s.hotSwapChild('host',fork('host','fn f(t) (t,0)\nfn g(t) [0,random]\nlet ink=path(f+g,0..10)'))
    drive(s)
    assert.match(s.errors[0]?.message ?? '', /deterministic/)
})

test('a call that never entered its body cannot replay the callee as its answer', () => {
    const w = walk('let M=(2,0)\nfn f(t) 2*t\nlet h=f+1\nfn bad(g,p) g(p.z)\nfn z(p) p.z')
    const deps = w.host.deps
    for (const expr of ['bad(f,(M.x,1))','bad(h,(M.x,1))','h(z((M.x,1)))']) {
        const reading = readExpr(expr,{},deps)
        assert.equal(reading.value,null)
        assert.equal(makeUse(expr,reading,deps).evaluate(() => at(4,0)).ok,false)
    }
})

test('only unary rule values are callable; data, comparisons and spans keep their meanings', () => {
    for (const expr of ['a(2)','str(2)','f..g','f<g','f==g','f&&g','h(1,2)','h()']) {
        const s = buildWorld()
        s.hotSwapChild('host',fork('host',`let a=1
let str="sin"
fn f(t) t
fn g(t) t+1
let h=f+g
let answer=${expr}`))
        drive(s)
        assert.match(s.errors[0]?.message ?? '', /unary function|no meaning|Unknown function/, expr)
    }
})
