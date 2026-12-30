import test from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { kindOf } from '../../../assets/js/turtling/mafs/tower.js'
import { exactOperator, exactValue, exactToString, isExact } from '../../../assets/js/turtling/laws/exact.js'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { componentUse, constantUse, guardedUse, makeUse, printTree, projectionOfReading, sameUse } from '../../../assets/js/turtling/laws/use.js'
import { bindUse, recordSource } from '../../../assets/js/turtling/bindings.js'
import { lampOccurrences, lampSelect, lampExact, lampFormatExact } from '../../../assets/js/turtling/laws/use_lamp.js'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

function bound(expr) {
    const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
    const reading = readExpr(expr, {}, deps)
    assert.ifError(reading.error)
    return makeUse(expr, reading, deps)
}

test('two calls of one facet expression retain independent subjects, including nested calls', () => {
    for (const args of ['left,right', 'M,N']) {
        const s = buildWorld({ clock: () => 0 })
        const src = `let M
let N
let left=M
let right=N
fn half(p) p.x/2
fn difference(a,b) half(a)-half(b)
let h=difference(${args})
let needle
let needle.facing=(h,3)`
        const host = s.hotSwapChild('host', fork('host', src))
        drive(s)
        assert.deepEqual(s.errors, [])
        const M = host.children.get('M'), N = host.children.get('N')
        const env = host.deps
        const expr = `difference(${args})`
        const use = makeUse(expr, readExpr(expr, {}, env), env)
        const pose = frame => frame === M ? at(8,0) : frame === N ? at(-4,0) : null
        assert.equal(use.readAt(pose).value, 6, args)
        assert.equal(exactToString(use.exactAt(pose).value), '6')
        assert.deepEqual(new Set(use.readIds()), new Set([M.id, N.id]))
        for (const subject of [M, N]) {
            assert.equal(s.requestMotion(subject, pose(subject), s.motionRevision).kind, 'accept')
        }
        s.tick(s.lastTickTime + 1)
        assert.equal(s.readScalar('h').value, 6)
        const expected = Math.atan2(6,3) * 180 / Math.PI
        assert.ok(Math.abs(s.readPlace(['host','needle'], 'heading').value - expected) < 1e-8)
    }
})

test('a refused call cannot reappear as a primitive and a failed read retains its inputs', () => {
    const mathParser = new Parser(), mathEvaluator = new Evaluator()
    mathEvaluator.userFunctions = mathParser.userspace
    mathParser.defineFunction('round(x)', 'x+100')
    const deps = { mathParser, mathEvaluator }
    const scope = { v: null }
    bindUse(scope, 'v', { ...constantUse(5), live: true })
    const stopped = readExpr('round(v)', scope, deps)
    assert.equal(stopped.value, null)
    assert.equal(makeUse('round(v)', stopped, deps).evaluate(() => null).ok, false)
    assert.equal(stopped.reads.functions.get('round:1'), mathParser.userspace.get('round:1'))

    const frame = { id: 7 }
    mathEvaluator.resolveExternal = key => {
        recordSource(mathEvaluator.reads, { kind: 'use', key, use: { frames: [frame] } })
        throw new Error('interrupted')
    }
    for (const expr of ['boom', '1+boom']) {
        const failed = readExpr(expr, {}, deps)
        assert.match(failed.error.message, /interrupted/)
        assert.deepEqual(makeUse(expr, failed, deps).frames, [frame])
        assert.equal(projectionOfReading(failed, mathEvaluator)?.project ?? null, null)
    }
})

test('a live spelling is not erased when a facet resolves, and named inks replay as values', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', 'let M=(1,0)'))
    drive(s)
    const deps = host.deps, M = host.children.get('M')
    const use = (expr, scope = {}) => makeUse(expr, readExpr(expr, scope, deps), deps)
    const scope = { name: 'M' }
    bindUse(scope, 'name', use('"M[M.x]"'))
    assert.equal(use('name.x', scope).unprojectable, true)
    const color = use('mix(red,blue,M.x/10)')
    const explicit = use('mix("#ff0000","#0000ff",M.x/10)')
    const pose = target => target === M ? at(5,0) : null
    assert.equal(color.evaluate(pose).ok, true)
    assert.deepEqual(color.evaluate(pose), explicit.evaluate(pose))
    assert.notEqual(color.evaluate(pose).value, color.initialReading.value)
})

test('a label describes the selected tree, not an algebraic approximation', () => {
    const parser = new Parser()
    const ops = ['+', '-', '*', '/', '//', '^']
    for (const parent of ops) for (const child of ops) {
        for (const expr of [`(7${child}2)${parent}3`, `7${parent}(2${child}3)`]) {
            const tree = parser.parse(expr)
            const label = printTree(tree)
            assert.deepEqual(parser.parse(label), tree, `${expr} printed as ${label}`)
        }
    }
})

test('repeated text is not an occurrence: a child path disambiguates without guessing', () => {
    const use = bound('3+3*2')
    const hits = lampOccurrences(use).filter(hit => hit.text === '3')
    assert.deepEqual(hits.map(hit => hit.path), [[0], [1, 0]])
    assert.equal(lampSelect(use, '3').kind, 'ambiguous')
    assert.equal(lampExact(use, '3').kind, 'ambiguous')
    for (const hit of hits) assert.equal(lampSelect(use, hit.path).node, hit.node)
    assert.equal(lampSelect(use, [2]).kind, 'missing')
    assert.equal(lampSelect(use, []).reading.value, 9)
})

test('retirement cannot be bypassed by enumerating occurrences', () => {
    const token = { alive: true }
    const use = guardedUse(bound('7-(2+1)'), token)
    const before = lampOccurrences(use)
    token.alive = false
    const after = lampOccurrences(use)
    assert.equal(before.length, 5)
    assert.equal(before[0].reading.value, 4)
    assert.equal(after.length, before.length)
    for (const hit of after) {
        assert.equal(hit.reading.kind, 'stale')
        assert.equal(hit.exact.kind, 'stale')
        assert.deepEqual(lampSelect(use, hit.path).reading, hit.reading)
    }
})

test('an opaque sample is not evidence about its subexpressions', () => {
    const use = bound('2+3*random')
    assert.equal(lampOccurrences(use).length, 1)
    assert.equal(lampSelect(use, '3').ok, false)
    assert.equal(lampExact(use, 'random').ok, false)
    assert.equal(lampSelect(use, []).reading.value, use.initialReading.value)
})

test('a point remains a point under capture, substitution and inspection', () => {
    for (const [expr, kind] of [
        ['(2,3)', 'point'], ['[2,3]', 'vector'], ['(random,3)', 'point'],
        ['(1,2)+[4,5]', 'point'], ['(3,4)-(1,2)', 'vector'], ['[2,4]/2', 'vector'],
    ]) {
        const use = bound(expr)
        assert.equal(kindOf(use.initialReading.value), kind)
        assert.equal(kindOf(use.evaluate().value), kind)
        const [root] = lampOccurrences(use)
        assert.equal(kindOf(root.reading.value), kind)
        assert.equal(kindOf(root.exact.value), kind)
    }
})

test('reversing a displacement and taking componentwise absolute values agree in both readings', () => {
    for (const [expr, expected] of [
        ['-((1,2)-(4,6))/3', '[1, 4/3]'],
        ['+[1/3,-2]', '[1/3, -2]'],
        ['abs(-1/3)', '1/3'],
        ['abs([-1/3, -2])', '[1/3, 2]'],
        ['(1,2)+(-[1/3,1])', '(2/3, 1)'],
    ]) {
        const [item] = lampOccurrences(bound(expr))
        assert.equal(lampFormatExact(item.exact), expected)
        assert.equal(exactToString(exactValue(item.reading.value)), expected)
    }
    assert.equal(lampExact(bound('sin(30)'), []).kind, 'unsupported')
})

test('an exact interpretation cannot invent an operation refused by the value algebra', () => {
    const parser = new Parser(), evaluator = new Evaluator()
    for (const expr of ['-(1,2)', '+(1,2)', '2*[(1,2)]', '[(1,2)]+[(3,4)]', '[[1]]/0', '1/[0]', '[1]/[0]', '[1]+[1,2]']) {
        const tree = parser.parse(expr)
        const args = tree.children.map(child => exactValue(evaluator.run(child, {})))
        assert.throws(() => evaluator.run(tree, {}), /no meaning|rank-one|equal lengths/, expr)
        assert.throws(() => exactOperator(tree.value, ...args), err => err.kind === 'unsupported', expr)
    }
})

test('a shared observation memo cannot turn a numeric pole into exact evidence or vice versa', () => {
    const use = bound('[1,2]/0')
    for (const first of ['ordinary', 'exact']) {
        const seen = new Map()
        const ordinary = () => use.evaluate(undefined, seen)
        const exact = () => use.exactAt(undefined, undefined, seen)
        if (first === 'ordinary') ordinary()
        else exact()
        assert.deepEqual(ordinary(), { ok: true, value: [Infinity, Infinity] })
        assert.equal(exact().kind, 'undefined')
        assert.equal(exact().reason, 'zero denominator')
    }
    const sum = bound('0.1+0.2'), seen = new Map()
    assert.equal(sum.evaluate(undefined, seen).value, 0.1+0.2)
    assert.ok(isExact(sum.exactAt(undefined, undefined, seen).value))
})
test('an exact pole does not erase the evidence on either side of the division', () => {
    const use = bound('(7-2)/(3-3)')
    const [whole, numerator, , , denominator] = lampOccurrences(use)
    assert.equal(whole.exact.kind, 'undefined')
    assert.equal(whole.exact.reason, 'zero denominator')
    assert.equal(lampFormatExact(numerator.exact), '5')
    assert.equal(lampFormatExact(denominator.exact), '0')
    assert.equal(lampFormatExact(lampExact(use, [0])), '5')
    assert.equal(lampFormatExact(lampExact(use, [1])), '0')
})
test('one inspection, one supplied pose per being, even across calls, aliases and interpretations', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `fn f[t] t*B.x/90
def rig a m b q do
  let k=f[1]+f[2]-q*2
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig=rig A M B (B.x/90)
let trail=trace B`))
    drive(s)
    assert.deepEqual(s.errors, [])
    const use = s.laws.active().find(l => l.feature === 'affine').expression.live.factors[0]
    for (const x of [30, 60, 30]) {
        let reads = 0
        const rows = lampOccurrences(use, frame => {
            assert.equal(frame, h.children.get('B'))
            reads++
            return at(x, 0)
        })
        assert.equal(reads, 1)
        const expected = x === 30 ? '1/3' : '2/3'
        assert.equal(lampFormatExact(rows[0].exact), expected)
        assert.equal(lampFormatExact(lampExact(use, [], () => { reads++; return at(x, 0) })), expected)
        assert.equal(reads, 2)
        for (const row of rows) {
            const single = lampSelect(use, row.path, () => at(x, 0))
            assert.deepEqual(single.reading, row.reading)
            assert.deepEqual(single.exact, row.exact)
        }
    }
    assert.equal(worldOf(h.children.get('B'))[0], 30)
    assert.equal(h.children.get('fig').runIncarnation, 1)
    assert.deepEqual(s.readScalar('trail').value.runs, [])
})

test('sameSupport and sameUse distinguish swapped occurrences, operators and cross-namespace definitions without descriptors', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `let M
let N
fn sub(a,b) a.x-b.x
fn f(t) t+1
as other do
  fn f(t) t*2+1
end
as twin do
  fn f(t) t+1
end`))
    drive(s)
    assert.deepEqual(s.errors, [])
    const other = host.children.get('other'), twin = host.children.get('twin')
    const capture = (frame, expr) => {
        const reading = readExpr(expr, {}, frame.deps)
        assert.ifError(reading.error)
        return makeUse(expr, reading, frame.deps)
    }

    const subMN = capture(host, 'sub(M,N)')
    const subNM = capture(host, 'sub(N,M)')
    assert.equal(subMN.descriptors, undefined)
    assert.equal(subMN.sameSupport(subNM), false)
    assert.equal(sameUse(subMN, subNM), false)

    const plus = capture(host, 'M.x+N.x')
    const minus = capture(host, 'M.x-N.x')
    assert.equal(plus.sameSupport(minus), false)
    assert.equal(sameUse(plus, minus), false)

    const hostF2 = capture(host, 'f(2)')
    const otherF2 = capture(other, 'f(2)')
    const twinF2 = capture(twin, 'f(2)')
    assert.equal(sameUse(hostF2, otherF2), false)
    assert.equal(hostF2.sameSupport(otherF2), false)
    assert.equal(sameUse(hostF2, twinF2), true)

    const hostFM = capture(host, 'f(M.x)')
    const otherFM = capture(other, 'f(M.x)')
    const twinFM = capture(twin, 'f(M.x)')
    assert.equal(hostFM.initialReading.value, 1)
    assert.equal(otherFM.initialReading.value, 1)
    assert.equal(sameUse(hostFM, otherFM), false)
    assert.equal(hostFM.sameSupport(otherFM), false)
    assert.equal(sameUse(hostFM, twinFM), true)

    host.deps.mathParser.defineFunction('f(t)', 't+10')
    assert.equal(hostFM.current(), false)
    assert.equal(sameUse(hostFM, hostFM), false)
    assert.equal(sameUse(hostFM, twinFM), false)
})

test('guardedUse sameSupport is symmetric across plain, distinct tokens, nested guards and stale tokens', () => {
    const a = bound('2+3'), b = bound('2+3')
    const tokA = { alive: true }, tokB = { alive: true }
    const ga = guardedUse(a, tokA), gb = guardedUse(b, tokA), gc = guardedUse(b, tokB)

    assert.equal(a.sameSupport(ga), false)
    assert.equal(ga.sameSupport(a), false)
    assert.equal(ga.sameSupport(gb), true)
    assert.equal(gb.sameSupport(ga), true)
    assert.equal(ga.sameSupport(gc), false)
    assert.equal(gc.sameSupport(ga), false)

    const nestedA = guardedUse(ga, tokB), nestedB = guardedUse(gb, tokB)
    assert.equal(nestedA.sameSupport(nestedB), true)
    assert.equal(nestedB.sameSupport(nestedA), true)
    assert.equal(nestedA.sameSupport(ga), false)
    assert.equal(ga.sameSupport(nestedA), false)

    assert.equal(sameUse(ga, ga), true)
    tokA.alive = false
    assert.equal(sameUse(ga, ga), false)
    assert.equal(ga.sameSupport(gb), false)
    assert.equal(gb.sameSupport(ga), false)

    const tokC = { alive: true }
    const c = constantUse(5), gc5 = guardedUse(c, tokC)
    assert.equal(c.sameSupport(gc5), false)
    assert.equal(gc5.sameSupport(c), false)

    const v = bound('(1, 2)'), comp = componentUse(v, 0), gcomp = guardedUse(comp, tokC)
    assert.equal(comp.sameSupport(gcomp), false)
    assert.equal(gcomp.sameSupport(comp), false)
})

test('sameSupport distinguishes zero-arity definitions and shadowable builtins vs user overrides', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `let M
fn k 1
as other do
  fn k 2
  fn mod(a, b) a + b
end`))
    drive(s)
    assert.deepEqual(s.errors, [])
    const other = host.children.get('other')
    const capture = (frame, expr) => {
        const reading = readExpr(expr, {}, frame.deps)
        assert.ifError(reading.error)
        return makeUse(expr, reading, frame.deps)
    }

    const hostK = capture(host, 'k + M.x')
    const otherK = capture(other, 'k + M.x')
    assert.equal(hostK.sameSupport(otherK), false)
    assert.equal(sameUse(hostK, otherK), false)

    const hostMod = capture(host, 'mod(M.x, 3)')
    const otherMod = capture(other, 'mod(M.x, 3)')
    assert.equal(hostMod.sameSupport(otherMod), false)
    assert.equal(sameUse(hostMod, otherMod), false)
})

test('sameUse and evaluateArgs preserve omitted, zero-arg, and direct-subject slots without spurious rewire', () => {
    for (const [call, expected] of [
        ['foo', [0, 0]],
        ['foo 5', [5, 0]],
        ['foo 5 0', [5, 0]],
        ['foo M 0', null],
    ]) {
        let now = 0
        const s = buildWorld({ clock: () => now })
        const host = s.hotSwapChild('host', fork('host', `let M
def foo x y do
  fw 2
end
let answer=${call}
wait 1
let answer=${call}`))
        drive(s)
        assert.deepEqual(s.errors, [])
        const answer = host.children.get('answer')
        assert.equal(answer.runIncarnation, 1)
        if (expected) assert.deepEqual(answer.seed.question, expected)
        now = 1000
        drive(s, 1000)
        assert.deepEqual(s.errors, [])
        assert.equal(answer.runIncarnation, 1)
        if (expected) assert.deepEqual(answer.seed.question, expected)
    }
})

test('world-bound Use tracks registry liveness across retirement, warm memo reuse, and same-name rebirth', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', 'let M=(4,0,0)'))
    drive(s)
    assert.deepEqual(s.errors, [])
    const oldM = host.children.get('M')
    const reading = readExpr('M.x + 1', {}, host.deps)
    assert.ifError(reading.error)
    const oldUse = makeUse('M.x + 1', reading, host.deps)

    const seen = new Map()
    assert.equal(oldUse.current(), true)
    assert.equal(sameUse(oldUse, oldUse), true)
    assert.equal(oldUse.evaluate(() => at(4, 0), seen).value, 5)
    assert.equal(oldUse.exactAt(() => at(4, 0), undefined, seen).ok, true)

    s.hotSwapChild('host', fork('host', 'let M=(4,0,0)'))
    drive(s)
    assert.deepEqual(s.errors, [])
    const hostAfter = s.root.children.get('host')
    const newM = hostAfter.children.get('M')
    assert.notEqual(newM, oldM)

    assert.equal(oldUse.current(), false)
    assert.equal(sameUse(oldUse, oldUse), false)
    assert.equal(oldUse.evaluate(() => at(4, 0), seen).kind, 'stale')
    assert.equal(oldUse.readNodeAt(oldUse.tree.children[1], () => at(4, 0), seen).kind, 'stale')
    assert.equal(oldUse.exactAt(() => at(4, 0), undefined, seen).kind, 'stale')

    const freshReading = readExpr('M.x + 1', {}, hostAfter.deps)
    assert.ifError(freshReading.error)
    const newUse = makeUse('M.x + 1', freshReading, hostAfter.deps)
    assert.equal(newUse.current(), true)
    assert.equal(sameUse(oldUse, newUse), false)
    assert.equal(sameUse(newUse, newUse), true)
    assert.equal(newUse.evaluate(() => at(4, 0)).value, 5)
})
