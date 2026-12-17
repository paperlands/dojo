import test from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { kindOf } from '../../../assets/js/turtling/mafs/tower.js'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { guardedUse, makeUse, printTree } from '../../../assets/js/turtling/laws/use.js'
import { lampOccurrences, lampSelect, lampExact, lampFormatExact } from '../../../assets/js/turtling/laws/use_lamp.js'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

function bound(expr) {
    const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
    const reading = readExpr(expr, {}, deps)
    assert.ifError(reading.error)
    return makeUse(expr, reading, {}, deps)
}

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
