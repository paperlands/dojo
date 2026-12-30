import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { printTree } from '../../../assets/js/turtling/mafs/print.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { kindOf, sameValue } from '../../../assets/js/turtling/mafs/tower.js'
import { format } from '../../../assets/js/turtling/numerics.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { drainEvents } from '../../../assets/js/turtling/executor.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { formatReading, sameReading } from '../../../assets/js/editor/series-reading.js'

const parser = new Parser(), evaluator = new Evaluator()
const ev = source => evaluator.run(parser.parse(source), {})
const run = source => drainEvents(parseProgram(source), { mathParser: new Parser(), mathEvaluator: new Evaluator() })

test('the same reduced scalar survives inspection, arithmetic and binding', () => {
    const third = ev('1/3')
    assert.equal(kindOf(third), 'number')
    assert.ok(Object.isFrozen(third))
    assert.equal(format(third), '1/3')
    assert.equal(formatReading(third), '1/3')
    assert.ok(sameValue(third, ev('-2/-6')))
    assert.ok(sameReading(third, ev('2/6')))
    assert.equal(ev('1/10+2/10 == 3/10'), 1)
    assert.equal(ev('1/3+1/3+1/3+1/3+1/3+1/3'), 2)
    assert.equal(ev('((2^100+1)/3)*3-2^100'), 1)
    assert.equal(ev('((2^100+1)/3) > ((2^100)/3)'), 1)
    assert.equal(ev('1/2 === 0.5'), 1)
    assert.equal(sameValue(ev('1/2'), 0.5), false)
    assert.equal(format(ev('1/2+1/3')), '5/6')
    assert.equal(ev('1/-0'), -Infinity)
    assert.equal(ev('1/3 > 0.3333333333333333'), 1)
    assert.equal(ev('1/3+0.5'), 1/3+0.5)
    assert.equal(ev('abs(-1/3)*3'), 1)
    assert.equal(ev('(2/3)^-3*8'), 27)
    assert.equal(format(ev('3^-2')), '1/9')
    assert.equal(ev('1/0'), Infinity)
    assert.ok(Number.isNaN(ev('0/0')))
    assert.ok(Number.isNaN(ev('mod(1/3,0)')))
    assert.equal(ev('(-1/3)/0'), -Infinity)
})

test('a ratio close to one cannot be mistaken for one by the power shortcut', () => {
    const x = '((2^100+1)/2^100)'
    assert.equal(ev(`${x}^2 > 1`), 1)
    assert.equal(ev(`${x}^-2 < 1`), 1)
    assert.equal(ev(`${x}^2*${x}^-2`), 1)
    assert.throws(() => ev(`${x}^1000000000`), /4096 bits/)
    assert.throws(() => ev('(12345/12344)^512'), /4096 bits/)
    assert.equal(ev('2^-1075'), 0)
    assert.equal(format(ev('(2^-1024)*2^1023')), '1/2')
})

test('a folded fraction is one operand when a captured tree is printed', () => {
    const p = new Parser()
    p.defineFunction('third', ev('1/3'))
    for (const expr of ['1/third', 'third^2', '-third']) {
        const tree = p.parse(expr)
        assert.deepEqual(ev(printTree(tree)), evaluator.run(tree, {}))
    }
})

test('one interpolation serves scalars, vectors and points; stops carry the same values', () => {
    const source = `fn between(a,b,t) a+(b-a)*t
loop t in stops(1/3,2/3) do
  label between(1,2,t)
  label between([1,2],[2,3],t)
  label between((1,2),(2,3),t)
end`
    assert.deepEqual(run(source).filter(e => e.type === 'label').map(e => e.text), [
        '4/3', '[4/3, 7/3]', '(4/3, 7/3)', '5/3', '[5/3, 8/3]', '(5/3, 8/3)',
    ])
})
test('quotient, remainder and nearest share the signed rational partition', () => {
    for (const a of ['1/3', '-1/3', '(2^70+3)/7', '7']) for (const b of ['2/5', '-2/5', '3', '-3']) {
        const x = '(' + a + ')', y = '(' + b + ')'
        assert.equal(ev(`(${x}//${y})*${y}+mod(${x},${y}) == ${x}`), 1)
        assert.equal(ev(`abs(mod(${x},${y})) < abs(${y})`), 1)
        assert.equal(ev(`mod(${x},${y})*${y} >= 0`), 1)
    }
    assert.equal(format(ev('round(1/2,1/3)')), '2/3')
    assert.equal(format(ev('round(1/2,-1/3)')), '1/3')
})

test('vector operations and comparison compose without first projecting coordinates', () => {
    assert.equal(format(ev('[1,2]/3')), '[1/3, 2/3]')
    assert.equal(ev('[1,2]/3*3 === [1,2]'), 1)
    assert.equal(ev('[1/3,1/2] == [2/6,0.5]'), 1)
    assert.equal(ev('[1/3,1/2] > [1/2,0.3333333333333333]'), 1)
    assert.equal(ev('[1/3,1/2] <= [1/2,1/3]'), 1)
})

test('procedures and folded constants preserve a fraction until motion demands a measure', () => {
    const source = `fn third 1/3
def showpart v do
 label v
 label 'value [v]'
 fw v
end
showpart third`
    const events = run(source)
    assert.deepEqual(events.filter(e => e.type === 'label').map(e => e.text), ['1/3', 'value 1/3'])
    assert.deepEqual(events.at(-1).position, [1/3, 0, 0])
    const replay = v => evaluateCandidate('fw v', { env: { vars: { v } }, witness: { terms: true } })
    const a = replay(ev('1/3')), b = replay(ev('2/6'))
    assert.equal(a.status, 'ready')
    assert.equal(a.basis.digest, b.basis.digest)
    assert.notEqual(a.basis.digest, replay(1/3).basis.digest)
    assert.equal(format(a.witness.sightings[0].vars.v), '1/3')
    assert.equal(format(a.witness.sightings[0].terms[0].value), '1/3')
    assert.equal(a.witness.sightings[0].scalar, 1/3)
    assert.deepEqual(a.terminalPose.position, [1/3, 0, 0])
})

test('angle projection reduces the ratio, never its rounded quotient', () => {
    const large = '1080000000000000000001/3'
    for (const op of ['rt','lt','yaw','roll','pitch']) {
        const pose = expr => {
            const trial = evaluateCandidate(op + ' ' + expr)
            assert.equal(trial.status, 'ready')
            return trial.terminalPose
        }
        assert.deepEqual(pose(large), pose('1/3'), op)
    }
    assert.equal(ev('sin('+large+')'), ev('sin(1/3)'))
})
