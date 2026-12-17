import { test } from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { deps, worldOf } from './harness.mjs'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { reactiveReading } from '../../../assets/js/turtling/laws/reactive.js'

function passage(ordinate, edit, prefix = '') {
    const w = walk(`fn offset 1
let M
${prefix}
let A = (M.x,${ordinate},0)
let ink = trace A
as M do
  speed 12
  fw 12
end
wait 0.25
${edit}`)
    let draws = 0
    w.host.deps.mathEvaluator.constants.random = () => { draws++; return .75 }
    const subject = w.point('A')
    const [trace] = subject.plots
    w.advance(100)
    assert.equal(trace.preview(100).at(-1)[1], 1)
    w.advance(300)
    return { preview: () => trace.preview(300), position: () => worldOf(subject), draws: () => draws,
        land() {
            w.advance(1000)
            return w.s.readScalar('ink').value.runs
        } }
}

for (const replacement of ['2', 'random']) {
    test(`changing a bare or called definition to ${replacement} withdraws the same borrowed passage`, () => {
        const expected = replacement === '2' ? 2 : .75
        const called = passage('offset()', 'fn offset ' + replacement)
        assert.equal(called.preview(), null)
        const original = called.land()
        for (const [expression, uses] of [['offset', 1], ['offset+0', 1], ['offset*offset/offset', 3]]) {
            const w = passage(expression, 'fn offset ' + replacement)
            const draws = w.draws()
            assert.equal(w.preview(), null, expression)
            assert.equal(w.draws(), draws)
            assert.deepEqual(w.position(), [0, expected, 0])
            assert.deepEqual(w.land(), original)
            assert.deepEqual(w.position(), [12, expected, 0])
            assert.equal(w.draws(), replacement === '2' ? 0 : 2 * uses)
        }
    })
}

test('a named scalar cannot hide the loss of its definition', () => {
    const w = passage('height', 'fn offset 2', 'let height = offset')
    assert.equal(w.preview(), null)
    w.land()
    assert.deepEqual(w.position(), [12, 2, 0])
})

test('a change outside the actual definition does not revoke the trip or thaw a frozen capture', () => {
    for (const [ordinate, edit, prefix] of [
        ['offset', 'fn another 2', ''],
        ['fixed', 'fn offset 2', 'fn fixed offset'],
        ['lift[M.x]', 'fn offset 2', 'fn lift[t] offset+0*t'],
    ]) {
        const w = passage(ordinate, edit, prefix)
        assert.equal(w.preview().at(-1)[1], 1)
        assert.deepEqual(w.land(), [[[0, 1, 0], [12, 1, 0]]])
        assert.equal(w.draws(), 0)
    }
})

test('replaying a changed draw count cannot feed a made-up coordinate into another reading', () => {
    const env = deps()
    const { mathParser: parser, mathEvaluator: evaluator } = env
    evaluator.userFunctions = parser.userspace
    const seen = []
    evaluator.resolveExternal = (name, [v]) => { seen.push(v); return v }
    let draws = 0
    evaluator.constants.random = () => ++draws / 10
    const evaluate = sample => readExpr('P.lookup[offset]', {}, env, 'measure', sample)
    parser.defineFunction('offset', 'random')
    const binding = reactiveReading(evaluate(), evaluate)
    assert.deepEqual(seen, [.1])
    parser.defineFunction('offset', 'random+random')
    const next = binding.capture()
    assert.notDeepEqual(next, binding.initial.question)
    assert.deepEqual(seen, [.1])
    assert.equal(draws, 1)
    const answer = binding.compute()
    assert.equal(answer.value, .5)
    assert.deepEqual(binding.capture(), answer.question)
    assert.equal(draws, 3)
})
test('a private projection cannot turn a newly encountered draw into zero', () => {
    const initial = { value: 1, reads: { inputs: [], samples: [] } }
    const read = sample => {
        try { return { value: sample('random') } }
        catch (error) { return { error } }
    }
    const { projection } = reactiveReading(initial, read)
    assert.equal(projection.project(() => null, []), undefined)
})
