import test from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { at as pose } from './harness.mjs'
import { study, at, difference, compareRules, fibre, graph, exclusions } from './inquiry.mjs'
import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { openRule } from '../../../assets/js/turtling/inquiry.js'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { makeUse } from '../../../assets/js/turtling/laws/use.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { intersectSections, guideSection, relationship } from '../../../assets/js/turtling/laws/section.js'
import { line, ray } from '../../../assets/js/turtling/laws/meet.js'
import { rational } from '../../../assets/js/turtling/mafs/rational.js'

const runs = (w,name = 'ink') => w.s.readScalar(name).value.runs
const cuts = form => exclusions(form)?.map(Number)
const partition = form => form.restriction.rank
const rail = y => line([0,y,0],[1,0,0])

test('one identity, two domains: the missing point is an extension, not a solution', () => {
    const f = study('(x^2-1)/(x-1)'), g = study('x+1')
    const comparison = compareRules(f,g)
    assert.equal(comparison.identical,true)
    assert.equal(comparison.samePartial,false)
    assert.deepEqual(comparison.agree,{ kind: 'family', except: [rational(1n)] })
    const x = comparison.witness
    assert.deepEqual(at(f,x),{ kind: 'hole', extension: rational(2n) })
    assert.deepEqual(at(g,x),{ kind: 'value', value: rational(2n) })
    assert.deepEqual(fibre(f,2),{ kind: 'finite', inputs: [] })
    assert.deepEqual(fibre(g,2),{ kind: 'finite', inputs: [x] })
    assert.equal(graph(f).check([1,2,0]),false)
    assert.equal(graph(g).check([1,2,0]),true)
    assert.deepEqual(intersectSections([graph(f)],[rail(4)]).at,[3,4,0])
})

test('regrouping a denominator cannot turn a hole into a pole or hide the same graph', () => {
    const forms = ['(x-1)/(x^2-1)','((x-1)/(x-1))/(x+1)','(x^2-2*x+1)/((x-1)^2*(x+1))'].map(study)
    for (const form of forms) {
        assert.deepEqual(at(form,1),{ kind: 'hole', extension: rational(1n,2n) })
        assert.equal(at(form,-1).kind,'undefined')
        assert.equal(graph(form).kind,'section')
        assert.equal(graph(form).check([1,0.5,0]),false)
        assert.equal(graph(form).check([3,0.25,0]),true)
        assert.equal(compareRules(form,forms[0]).samePartial,true)
        assert.equal(compareRules(form,study('1/(x+1)')).samePartial,false)
    }
})

test('cancellation agrees with direct substitution, including coincident zeros, poles and holes', () => {
    const factors = [-3,-2,-1,0,1,2,3]
    const factor = n => `(x-(${n}))`
    for (const i of factors) for (const j of factors) for (const k of factors) {
        const [a,b,c] = [i,j,k].map(factor)
        const forms = [`(${a}*${c})/(${b}*${c})`, `(${a}/${b})*(${c}/${c})`, `(${a}*${c})/${c}/${b}`]
        const reference = study(forms[0])
        for (const expr of forms) {
            const form = study(expr), rank = partition(form)
            assert.equal(compareRules(reference,form).samePartial,true,expr)
            assert.equal(graph(form).kind,'section',expr)
            for (let x=-4; x<=4; x++) {
                const answer = at(form,x)
                const missing = x===j || x===k
                const pole = x===j && i!==j
                assert.equal(rank(x)===null,missing,expr)
                assert.equal(answer.kind,pole ? 'undefined' : missing ? 'hole' : 'value',expr)
                if (!pole) {
                    const expected = i===j ? rational(1n) : rational(BigInt(x-i),BigInt(x-j))
                    assert.deepEqual(answer.value ?? answer.extension,expected,expr)
                }
            }
        }
    }
})

test('agreement does not require naming the excluded roots', () => {
    const one = study('1')
    const forms = ['x^2-2','(x^2-2)^2','(2-x^2)*(x^2+1)','(x^2-2)^3'].map(d => study(`(${d})/(${d})`))
    for (const a of forms) {
        assert.equal(exclusions(a),null)
        assert.equal(compareRules(a,one).samePartial,false)
        assert.equal(compareRules(a,study('(x*x-3)/(x*x-3)')).samePartial,false)
        for (const b of forms) assert.equal(compareRules(a,b).samePartial,true)
    }
    assert.equal(compareRules(study('(x^4+1)/(x^4+1)'),one).samePartial,true)
    assert.equal(compareRules(study('1/(x^5+1)'),study('1/(x^5+1)')).samePartial,true)
})

test('domain refinement is independent of order and can name a witness without naming every hole', () => {
    const a = '((x-1)*(x-2)*(x-3))/((x-1)*(x-2)*(x-3))', b = '(x-1)/(x-1)'
    for (const sum of [a+'+'+b,b+'+'+a]) {
        const form = study(sum)
        assert.deepEqual(cuts(form),[1,2,3])
        assert.deepEqual(fibre(form,2).except.map(Number),[1,2,3])
    }
    const u = study('(x^2-2)/(x^2-2)'), v = study('((x^2-2)*(x-1))/((x^2-2)*(x-1))')
    for (const [left,right] of [[u,v],[v,u]]) {
        const answer = compareRules(left,right)
        assert.equal(answer.samePartial,false)
        assert.deepEqual(answer.agree,{ kind: 'family', exceptCount: 3 })
        assert.equal(Number(answer.witness),1)
    }
    assert.equal(compareRules(study('1/0'),study('(x-x)^-1')).samePartial,true)
    assert.equal(compareRules(study('1/0'),study('1/x')).samePartial,false)
    assert.equal(compareRules(study('sin(x)'),study('1/0')).samePartial,false)
    assert.equal(compareRules(study('1/sin(x)'),study('1/0')).samePartial,undefined)
})

test('the partition counts real exclusions, not sign changes owing to positive factors', () => {
    for (const d of ['x-1','(x-1)*(x^2+1)','(x-1)^2*(x^2+1)^2','(x^2+1)*(x^2+2)*(x-1)']) {
        const side = partition(study(`1/(${d})`))
        assert.deepEqual([-2,0,1,2,3].map(side),[1,1,null,0,0],d)
    }
})

test('conjunction is idempotent even for repeated, scaled and overlapping restrictions', () => {
    const one = study('(x^2-1)/(x^2-1)')
    let joined = difference(one,study('(2*x-2)/(2*x-2)'))
    for (let i=0; i<8; i++) joined = difference(joined,joined)
    assert.deepEqual(cuts(joined),[-1,1])
    const side = partition(joined)
    assert.equal(side(-2)-side(2),2)
    assert.equal(side(-1),null)
    assert.equal(side(1),null)
    assert.equal(side(-2)-side(0),1)
})

test('failure to compute a value cannot revoke a known exclusion', () => {
    for (const expr of ['sin(x)+1/x','1/x']) {
        const a = study(expr), b = study('cos(x)')
        for (const result of [difference(a,b),difference(b,a)]) {
            assert.equal(at(result,0).kind,'undefined')
            assert.equal(at(result,1).kind,'unresolved')
            assert.equal(partition(result)(0),null)
        }
    }
    assert.deepEqual(fibre(difference(study('1/0'),study('sin(x)'))),{ kind: 'finite', inputs: [] })
})

test('the exact point question and the open question agree for multiplication and integer powers', () => {
    const w = walk('let M=(2,0)')
    const deps = w.host.deps
    for (const expr of ['(x*x-1)/(x-1)','(x^2-1)/(x-1)','(x-1)^-2']) {
        const form = study(expr), source = expr.replaceAll('x','M.x')
        const use = makeUse(source,readExpr(source,{},deps),deps)
        for (const x of [-2,0,1,2,3]) {
            const value = at(form,x)
            const exact = use.exactAt(() => pose(x,0))
            if (value.kind === 'value') assert.deepEqual(exact.value,value.value)
            else assert.equal(exact.kind,'undefined')
        }
    }
})

test('asking the same relationship for a value, its preimage, a restricted preimage and a choice', () => {
    const square = study('x^2')
    assert.equal(Number(at(square,-2).value),4)
    assert.deepEqual(fibre(square,4).inputs.map(Number),[-2,2])
    const section = graph(square)
    const both = intersectSections([section],[rail(4)])
    assert.equal(both.kind,'points')
    assert.equal(guideSection(both,[0,4,0]).kind,'unresolved')
    assert.deepEqual(guideSection(both,[-1,4,0]).at,[-2,4,0])
    assert.deepEqual(intersectSections([section],[ray([0,4,0],[1,0,0])]).at,[2,4,0])
    assert.equal(intersectSections([section],[rail(-1)]).kind,'empty')
    assert.deepEqual(fibre(square,-1),{ kind: 'finite', inputs: [] })
    assert.deepEqual(fibre(square,2),{ kind: 'finite', count: 2 })
    assert.equal(intersectSections([section],[rail(2)]).kind,'points')
})

test('the graph of a rule meets a separately authored relationship, in either order', () => {
    const square = graph(study('x*x'))
    const height = relationship(`fn gap(p,q) p.y-q.y
def level p q do
  let gap(p,q) = 0
end`).section([null,[0,4,0]])
    for (const pair of [[square,height],[height,square]]) {
        const result = intersectSections(pair)
        assert.deepEqual(result.at.map(p => p[0]).sort((a,b) => a-b),[-2,2])
    }
})

test('cancelling on a track must not cost a free point a known multivariate factor', () => {
    function section(expr) {
        return relationship(`fn f(p) ${expr}
def zero p do
  let f(p) = 0
end`).section([null])
    }
    const orbit = section('(((p.x^2+p.y^2-4)/(p.y+1))/(p.x+2))*(p.y+1)')
    assert.equal(orbit.kind,'section')
    assert.equal(orbit.check([2,0,0]),true)
    assert.equal(orbit.check([-2,0,0]),false)
    assert.equal(orbit.check([Math.sqrt(3),-1,0]),false)
    const a = 'p.x/(p.x+p.y)', b = 'p.y/((p.x+p.y)*(p.x-p.y))'
    for (const expr of [a+'+'+b,b+'+'+a]) {
        const result = section(expr)
        assert.equal(result.kind,'section')
        assert.equal(result.check([0,0,0]),false)
        assert.equal(result.check([2,4,0]),true)
    }
})

test('a relationship between relationships can be questioned again without forgetting either premise', () => {
    const left = study('(x*x-1)/(x-1)'), right = study('1/(1/x)')
    const gap = difference(left,right)
    assert.deepEqual(cuts(gap),[0,1])
    assert.deepEqual(fibre(gap,1),{ kind: 'family', except: [rational(0n),rational(1n)] })
    assert.deepEqual(fibre(difference(gap,gap)),fibre(gap,1))
    assert.equal(compareRules(gap,study('1')).samePartial,false)
    assert.equal(compareRules(gap,study('(x*(x-1))/(x*(x-1))')).samePartial,true)
    assert.equal(at(study('1/x'),0).kind,'undefined')
    assert.equal(at(study('sin(x)'),0).kind,'unresolved')
    assert.equal(exclusions(study('1/(x^3-1)')),null)
    assert.equal(at(study('1/(x^3-1)'),1).kind,'undefined')
})

test('agreement of partial maps survives repeated roots, forwarding, scaling, projection and reversal', () => {
    const simple = study('(x-0.13)/(x-0.13)')
    for (const d of ['t-0.13','(t-0.13)*(t-0.13)','(t-0.13)^2','(2*t-0.26)^2']) {
        const w = walk(`fn d(t) ${d}
fn voice(t) d(t)/d(t)
fn apply(f,t) f(t)
fn g(t) (t,apply(voice,t))
let h=g+[0,1]
let rule=voice
let ink=path(h,0..1)
let back=path(h,1..0)
let visits=path(h,stops(0,1))`)
        const capture = captureRule(w.host.deps.mathEvaluator,w.s.readScalar('rule').value,0)
        assert.equal(compareRules(simple,openRule(capture)).samePartial,true,d)
        const [a,b] = runs(w)
        assert.equal(runs(w).length,2,d)
        assert.ok(a.every(([x,y]) => x < 0.13 && y === 2))
        assert.ok(b.every(([x,y]) => x > 0.13 && y === 2))
        assert.equal(runs(w,'back').length,2)
        assert.ok(runs(w,'back')[0].every(([x]) => x > 0.13))
        assert.deepEqual(runs(w,'visits'),[[[0,2,0],[1,2,0]]])
    }
})

test('two holes between probes, a near miss, and a discarded lane are different questions', () => {
    const w = walk(`fn d(t) (t-0.13)*(t-0.1308)
fn e(t) (t-0.13)^2+1e-15
fn punctured(t) (t,d(t)/d(t))
fn whole(t) (t,e(t)/e(t))
fn hidden(t) (t,1,0,d(t)/d(t))
let rule=hidden
let ink=path(punctured,0..1)
let safe=path(whole,0..1)
let shadow=path(hidden,0..1)`)
    assert.equal(runs(w).length,3)
    assert.ok(runs(w)[1].every(([x]) => x>0.13 && x<0.1308))
    for (const name of ['safe','shadow']) assert.deepEqual(runs(w,name),[[[0,1,0],[1,1,0]]])
    const capture = captureRule(w.host.deps.mathEvaluator,w.s.readScalar('rule').value,0)
    assert.deepEqual(cuts(openRule(capture,3)),[])
    assert.deepEqual(cuts(openRule(capture,4)),[0.13,0.1308])
})

test('evidence that an interval contains a zero need not name the zero', () => {
    for (const d of ['(t-0.13)^4','(t-0.13)^2-1e-12','(t-0.13)^2-1e-34','(4*t*(1-t)-0.5)^2',
        '(t-0.13)^2*(t-0.67)^2','(t-0.13)^2*(t-0.5)']) {
        const w = walk(`fn d(t) ${d}
fn g(t) (t,d(t)/d(t))
let ink=path(g,0..1)`)
        const form = study(`1/(${d.replaceAll('t','x')})`)
        const rank = partition(form)
        assert.equal(rank(0)-rank(1),d.includes('^4') ? 1 : 2,d)
        for (const r of runs(w)) assert.equal(rank(r[0][0]),rank(r.at(-1)[0]),d)
        assert.ok(runs(w).length >= 2,d)
    }
    const folded = study('1/((4*x*(1-x)-0.5)^2)')
    assert.equal(exclusions(folded),null)
    const side = partition(folded)
    assert.equal(side(0)-side(1),2)
    const repeated = partition(study('1/((x-0.13)^2*(x-0.67)^2)'))
    for (const x of [0.13,0.67]) assert.equal(repeated(x),null)
    assert.equal(repeated(0)-repeated(0.5),1)
    assert.equal(repeated(0.5)-repeated(1),1)
    const tight = partition(study('1/(((x-0.13)^2-1e-100)*((x-0.41)^2-1e-100)*((x-0.79)^2-1e-100))'))
    assert.equal(tight(0)-tight(1),6)
})

test('factoring, sign and multiplicity do not change the partition of a track', () => {
    const roots = [-3,-1,0,2,4,7]
    for (let mask=1; mask<64; mask++) {
        const selected = roots.filter((_,i) => mask & (1 << i))
        const factors = selected.map(x => `(x-(${x}))`)
        if (factors.length < 6) factors.push(factors[0])
        const rank = partition(study(`1/(-2*${factors.join('*')})`))
        assert.ok(rank,mask)
        for (const x of selected) assert.equal(rank(x),null)
        for (let x=-4.5; x<8; x++) {
            assert.equal(rank(x)-rank(x+1),Number(selected.includes(x+0.5)),`${mask} at ${x}`)
        }
    }
})

test('opaque results do not erase established exclusions or contaminate an unrelated component', () => {
    for (const place of ['(t,r(t),0,sin(t))','(t,r(t),0,1/0)','(t,r(t)+sin(t*180))',
        '(t,r(t),0,sin(t))+[0,0,0,1]', '(t,0)+[0,r(t)]*sin(t*180)',
        '(t,sin(t*180)/d(t))','(t,(t-0.13)^-2)']) {
        const w = walk(`fn d(t) (t-0.13)^2
fn r(t) d(t)/d(t)
fn g(t) ${place}
let ink=path(g,0..1)`)
        assert.ok(runs(w).length >= 2,place)
        for (const r of runs(w)) assert.ok(r.at(-1)[0]<0.13 || r[0][0]>0.13,place)
    }
    const partial = study('sin(x)+1/x')
    assert.equal(at(partial,0).kind,'undefined')
    assert.equal(at(partial,1).kind,'unresolved')
    assert.equal(at(study('1/(x-x)'),42).kind,'undefined')
    assert.equal(fibre(study('1/(x-x)')).inputs.length,0)
    assert.equal(exclusions(study('1/(sin(x)-sin(x)+1)')),null)
    const w = walk(`fn d(t) (t-0.13)^2
fn g(t) (t,1/(d(t)-d(t)+1e-10))
let ink=path(g,0..1)`)
    assert.equal(runs(w).length,1)
})

test('a root at the start, middle or end is not counted as an ordinary sample', () => {
    const w = walk(`fn d(t) t^2*(t-0.5)^2*(t-1)^2
fn g(t) (t,d(t)/d(t))
let ink=path(g,0..1)
let back=path(g,1..0)`)
    for (const name of ['ink','back']) {
        const paths = runs(w,name)
        assert.equal(paths.length,2)
        for (const run of paths) {
            assert.ok(run.every(([x]) => 0<x && x<1 && x!==0.5))
            assert.ok(run.every(([x]) => (x-0.5)*(run[0][0]-0.5)>0))
        }
    }
})

test('opaque vector arithmetic carries only the selected lane; powers keep obligations beyond the value budget', () => {
    const w = walk(`fn d(t) (t-0.13)^2
fn r(t) d(t)/d(t)
fn visible(t) abs([t,r(t)])
fn hidden(t) abs([t,0,0,r(t)])
fn shift(t) (t,0)+abs([0,r(t)])
fn deep(t) (t,d(t)^-4)
let a=path(visible,0..1)
let b=path(hidden,0..1)
let c=path(shift,0..1)
let e=path(deep,0..1)`)
    for (const name of ['a','c','e']) assert.equal(runs(w,name).length,2,name)
    assert.equal(runs(w,'b').length,1)
    assert.equal(at(study('1/(x^6)/x^5'),0).kind,'undefined')
    assert.equal(at(study('1/(x^6)/x^5'),2).kind,'unresolved')
})

test('a skipped call in an unused component does not cancel the selected place', () => {
    const w = walk(`fn id(u) u
fn f(p) (p.x,p.y,0,sin(p.w))
fn g(t) (t,0,0,id(t.x))
let a=path(f,path((0,0),(1,1)))
let b=path(g,stops(0,1))`)
    assert.deepEqual(runs(w,'a'),[[[0,0,0],[1,1,0]]])
    assert.deepEqual(runs(w,'b'),[[[0,0,0],[1,0,0]]])
})

test('replayed strings evaluate the slots at each visit, not the template or the first result', () => {
    const w = walk(`fn eq(t) "a[t+1]b[t]" == "a2b1"
fn f(t) (t,eq(t))
let ink=path(f,stops(0,1,2))`)
    assert.deepEqual(runs(w),[[[0,0,0],[1,1,0],[2,0,0]]])
})

test('finite constructors within an eager argument survive replay', () => {
    for (const expr of ['stops(0,t)','steps(0..t,2)','path((0,0),(t,1))','path(g,steps(0..t,2))']) {
        const w = walk(`fn g(p) (p,p)
fn first(a,b) a
fn f(t) first((t,0),${expr})
let ink=path(f,stops(1,2))`)
        assert.deepEqual(runs(w),[[[1,0,0],[2,0,0]]],expr)
    }
})

test('a strict argument excludes the same visit on a span, singleton, stops and recorded path', () => {
    const w = walk(`fn first(a,b) a
fn f(t) first((t,0),1/(t-0.5))
fn g(p) first(p,1/(p.x-0.5))
fn h(t) first((t,0),sqrt(t-0.5))
let a=path(f,0..1)
let b=path(f,0.5..0.5)
let c=path(f,stops(0,0.5,1))
let d=path(g,path((0,0),(0.5,0),(1,0)))
let e=path(h,stops(0,0.5,1))
let back=path(h,1..0)`)
    assert.equal(runs(w,'a').length,2)
    assert.deepEqual(runs(w,'b'),[])
    for (const name of ['c','d']) assert.deepEqual(runs(w,name),[[[0,0,0]],[[1,0,0]]],name)
    assert.deepEqual(runs(w,'e'),[[[0.5,0,0],[1,0,0]]])
    assert.equal(runs(w,'back')[0].at(-1)[0],0.5)
})

test('a zero divisor and a negative power of zero withdraw the same visits', () => {
    for (const expr of ['1/0','1/(t-t)','(t-t)^-2']) {
        const w = walk(`fn first(a,b) a
fn f(t) first((t,0),${expr})
let a=path(f,0..1)
let b=path(f,0..0)
let c=path(f,stops(0,1))`)
        for (const name of ['a','b','c']) assert.deepEqual(runs(w,name),[],expr)
    }
})

test('path resolves its first argument as a value, just as a direct call does', () => {
    for (const [binding,callable] of [['let f=5',false],['let f=[0,0]',false],['let f=(0,0)',true]]) {
        const w = walk(`fn f(t) (t,t)\n${binding}`)
        const read = expr => readExpr(expr,{},w.host.deps)
        assert.equal(!!read('f(1)').value,callable,binding)
        assert.equal(!!read('path(f,0..1)').value,callable,binding)
    }
})

test('division belongs to a selected component, whether it was lifted or written inline', () => {
    for (const [arg, gap] of [
        ['1/(t-0.5)',true], ['1//(t-0.5)',true], ['round(t,t-0.5)',true],
        ['[1,2]/(t-0.5)',false], ['[1/(t-0.5),2/(t-0.5)]',false], ['[1,2]/0',false],
    ]) {
        const w = walk(`fn keep(a,b) (a,0)
fn f(t) keep(t,${arg})
let law=f
let ink=path(f,0..1)
let visits=path(f,stops(0,0.5,1))`)
        assert.equal(runs(w).length,gap ? 2 : 1,arg)
        assert.equal(runs(w,'visits').length,gap ? 2 : 1,arg)
        if (!gap) {
            const held = captureRule(w.host.deps.mathEvaluator,w.s.readScalar('law').value,0)
            assert.deepEqual(cuts(openRule(held)),[],arg)
        }
    }
    const used = walk(`fn fst(p) (p.x,0)
fn f(t) fst([1,2]/(t-0.5))
let ink=path(f,stops(0,0.5,1))`)
    assert.equal(runs(used).length,2)
})

test('the numeric sweep and the open question share captured slots, not a third path argument', () => {
    const w = walk(`jmpto 0.13 0
let M
let c=M.x
fn d(t) t-c
let sq=d*d
let one=sq/sq
fn g(t) (t,one(t))
let ink=path(g,0..1)`)
    const deps = w.host.deps
    const first = readExpr('path(g,0..1)',{},deps)
    assert.equal(first.reads.calc.children.length,2)
    assert.equal(first.value.runs.length,2)
    assert.ok(first.value.runs[0].at(-1)[0] < 0.13)
    assert.equal(w.s.requestMotion(w.point('M'),pose(0.67,0),w.s.motionRevision,'world').kind,'accept')
    w.advance(0)
    assert.equal(runs(w).length,2)
    assert.ok(runs(w)[0].at(-1)[0] > 0.66)
    assert.ok(first.value.runs[0].at(-1)[0] < 0.13)
})

test('an open question about a captured external performs no second read', () => {
    const parser = new Parser(), evaluator = new Evaluator()
    parser.defineFunction('f(t)','1/((t-c)^2)')
    evaluator.userFunctions = parser.userspace
    const rule = evaluator.run(parser.parse('f'),{})
    let reads = 0
    evaluator.resolveExternal = name => { assert.equal(name,'c'); reads++; return 0.13 }
    const capture = captureRule(evaluator,rule,0)
    evaluator.resolveExternal = () => { throw new Error('reacquired') }
    assert.equal(capture.apply(1).value,1/((1-0.13)**2))
    for (let i=0; i<3; i++) assert.deepEqual(cuts(openRule(capture)),[0.13])
    assert.equal(reads,1)
})

test('the domain is local to the captured reading, even after its hand has moved', () => {
    const w = walk(`jmpto 0.13 0
let M
fn d(t) (t-M.x)^2
fn g(t) (t,d(t)/d(t))
let rule=g
let ink=path(rule,0..1)`)
    const capture = () => captureRule(w.host.deps.mathEvaluator,w.s.readScalar('rule').value,0)
    const past = capture(), original = runs(w)
    assert.equal(w.s.requestMotion(w.point('M'),pose(0.67,0),w.s.motionRevision,'world').kind,'accept')
    w.advance(0)
    assert.deepEqual(cuts(openRule(past)),[0.13])
    assert.deepEqual(cuts(openRule(capture())),[0.67])
    assert.ok(original[1][0][0] < 0.14)
    assert.ok(runs(w)[1][0][0] > 0.67)
})

test('play inquiry CLI preserves exact wide integers and scientific targets without Number rounding', async () => {
    const { execFileSync } = await import('node:child_process')
    const { fileURLToPath } = await import('node:url')
    const cli = fileURLToPath(new URL('../../../scripts/play/inquiry.mjs', import.meta.url))
    const wide = execFileSync(process.execPath, [cli, '1/(x-9007199254740993)', 'x', '9007199254740993', '0'], { encoding: 'utf8' })
    assert.match(wide, /At 9007199254740993: undefined/)
    assert.match(wide, /At 9007199254740993: 9007199254740993/)

    const neg = execFileSync(process.execPath, [cli, 'x', '1/(x+9007199254740993)', '-9007199254740993', '1e20'], { encoding: 'utf8' })
    assert.match(neg, /At -9007199254740993: -9007199254740993/)
    assert.match(neg, /At -9007199254740993: undefined/)
    assert.match(neg, /Inputs giving 100000000000000000000: \{100000000000000000000\}/)
})
