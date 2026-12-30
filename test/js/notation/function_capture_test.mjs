// A numeric function holds only bindings its operand substitutions can consume.
// Supplied beings stay at the recipe boundary, not in an unused value copy. (id:tower-capture-operands)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Parser, ReadingParser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { buildWorld, fork, drive } from '../laws/harness.mjs'

function algebra() {
    const parser = new Parser(), evaluator = new Evaluator()
    evaluator.userFunctions = parser.userspace
    return { parser, evaluator }
}
const cycle = () => { const value = {}; value.self = value; return value }

test('a repeated spelling keeps its syntax but each reading belongs to its own definition', () => {
    const parser = new ReadingParser()
    const captures = []
    const tokenize = parser.lexer.tokenize.bind(parser.lexer)
    parser.lexer.tokenize = text => { captures.push(text); return tokenize(text) }
    const read = value => {
        parser.defineFunction('angle', value)
        const [write] = parser.recordDefinition('angle', 1)
        const tree = parser.parse('angle+38')
        const operand = tree.children[0]
        const location = parser.positions.get(operand)
        assert.equal(operand.value, value)
        assert.equal(parser.writeOf(operand), write)
        return { ...location, write }
    }
    const first = read(38), second = read(76)
    assert.deepEqual(captures, ['angle', 'angle+38'])
    assert.notEqual(first.write, second.write)
    assert.notEqual(first.tokens, second.tokens)
    assert.deepEqual(first.spans, second.spans)
    parser.reset()
    assert.equal(parser.parse('angle+38').children[0].type, 'operand')
})

test('an unused cyclic context value does not prevent numeric definition', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('square(v)', 'v*v', { unused: cycle() })
    assert.equal(evaluator.applyFunction('square', [3]), 9)
})

test('unused context getters are not acquired', () => {
    const { parser, evaluator } = algebra()
    let reads = 0
    const context = { get unused() { reads++; throw new Error('unused binding acquired') } }
    parser.defineFunction('identity(v)', 'v', context)
    assert.equal(evaluator.applyFunction('identity', [7]), 7)
    assert.equal(reads, 0)
})

test('referenced bindings are sampled once in context order, not once per operand', () => {
    const { parser, evaluator } = algebra()
    const reads = []
    const context = {
        get alpha() { reads.push('alpha'); return 5 },
        get beta() { reads.push('beta'); return 7 },
    }
    parser.defineFunction('sum(v)', 'v+beta+alpha+alpha', context)
    assert.deepEqual(reads, ['alpha', 'beta'])
    assert.equal(evaluator.applyFunction('sum', [1]), 18)
    assert.equal(evaluator.applyFunction('sum', [2]), 19)
    assert.deepEqual(reads, ['alpha', 'beta'])
})

test('formal operands shadow context values without acquiring them', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('plus(v)', 'v+1', { get v() { throw new Error('shadowed binding acquired') } })
    assert.equal(evaluator.applyFunction('plus', [4]), 5)
})

test('referenced scalar and vector values remain definition-time copies', () => {
    const { parser, evaluator } = algebra()
    const context = { amount: 5, offset: [3, 4, 0], unused: cycle() }
    parser.defineFunction('plus(v)', 'v+amount', context)
    parser.defineFunction('shift(v)', 'v+offset', context)
    context.amount = 99
    context.offset[0] = 99
    assert.equal(evaluator.applyFunction('plus', [2]), 7)
    assert.deepEqual(evaluator.applyFunction('shift', [[1, 0, 0]]), [4, 4, 0])
})

test('function names and quoted contents are not operand captures', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('sine(v)', 'sin(v)', { sin: cycle() })
    parser.defineFunction('word(v)', '"unused"', { unused: cycle() })
    parser.defineFunction('call(v)', 'subject.bias(v)', { 'subject.bias': cycle() })
    assert.equal(evaluator.applyFunction('sine', [0]), 0)
    assert.equal(evaluator.applyFunction('word', [0]), 'unused')
    const [body] = parser.userspace.get('call:1')
    assert.equal(body.type, 'function')
    assert.equal(body.value, 'subject.bias')
})

test('a literal payload that resembles an operand is still data', () => {
    const { parser, evaluator } = algebra()
    const payload = { type: 'operand', value: 'unused', children: [{ type: 'operand', value: 'unused' }] }
    parser.defineFunction('data', 'value', { value: payload })
    parser.defineFunction('copy(v)', 'data', { unused: cycle() })
    assert.deepEqual(evaluator.applyFunction('copy', [0]), payload)
})

test('capture follows operands after zero-arity expansion, not the expanded spelling', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('reading', 'outside.x')
    parser.defineFunction('plus(v)', 'v+reading', { 'outside.x': 7, reading: cycle() })
    assert.equal(evaluator.applyFunction('plus', [3]), 10)
})

test('an exact dotted key is held, while an unbound n-ary dotted reading stays live', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('held(v)', 'v+outside.x', { 'outside.x': 7, outside: cycle() })
    parser.defineFunction('live(v)', 'v+outside.x')
    let x = 10
    evaluator.resolveExternal = name => name === 'outside.x' ? x : undefined
    assert.equal(evaluator.applyFunction('held', [3]), 10)
    assert.equal(evaluator.applyFunction('live', [3]), 13)
    x = 20
    assert.equal(evaluator.applyFunction('held', [3]), 10)
    assert.equal(evaluator.applyFunction('live', [3]), 23)
})

test('a referenced unsupported cyclic value is not silently dropped or partly installed', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('kept(v)', 'v+1')
    const epoch = parser.epoch, accepted = parser.userspace.get('kept:1')
    const loop = []
    loop.push(loop)
    for (const used of [cycle(), loop]) {
        assert.throws(() => parser.defineFunction('kept(v)', 'v+used', { used }), /cannot capture a cyclic value/)
    }
    assert.equal(parser.userspace.get('kept:1'), accepted)
    assert.equal(parser.epoch, epoch)
    assert.equal(evaluator.applyFunction('kept', [3]), 4)
})

test('two branches can hold the same source without making a cycle', () => {
    const { parser, evaluator } = algebra()
    const part = { x: 4 }
    parser.defineFunction('kept(v)', 'pair', { pair: [part, part] })
    part.x = 7
    assert.deepEqual(evaluator.applyFunction('kept', [0]), [{ x: 4 }, { x: 4 }])
})

test('an alias is not a numeric snapshot of a participant or its world', () => {
    for (const expression of ['p b', 'p(t) b', 'p [b]', 'p b.x\n  fw p', 'p(w) w.x\n  fw p(b)']) {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', `let A=(7,0,0)
def f b do
  fn ${expression}
end
f A`))
        drive(scheduler)
        if (expression.includes('fw')) {
            assert.deepEqual(scheduler.errors, [])
            assert.equal(host.transform.deref().position[0], 7)
        } else {
            assert.deepEqual(scheduler.errors.map(e => e.span.line), [3])
            assert.match(scheduler.errors[0].message, /cannot capture a being.*explicit inputs/)
        }
    }
})

test('a source recipe can define numeric functions beside an unused supplied being', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', `let A
let B
def compute subject amount do
  fn plus(v) (v+amount)
end
let result = compute A 5`))
    drive(scheduler)
    assert.deepEqual(scheduler.errors, [])
    const A = host.children.get('A'), B = host.children.get('B'), result = host.children.get('result')
    assert.equal(result.seed.question[0], A)
    assert.equal(scheduler.registry.get(A.id), A)
    assert.equal(scheduler.registry.get(B.id), B)
    assert.equal(result.deps.mathEvaluator.applyFunction('plus', [3]), 8)
    assert.deepEqual(A.transform.deref().position, [0, 0, 0])
    assert.deepEqual(B.transform.deref().position, [0, 0, 0])
})

test('free qualified local subjects refuse instead of escaping to ambient lookup', () => {
    for (const body of ['v+subject.x', 'subject.bias(v)']) {
        const { parser } = algebra()
        parser.defineFunction('kept(v)', 'v+1')
        const accepted = parser.userspace.get('kept:1'), epoch = parser.epoch
        assert.throws(() => parser.defineFunction('kept(v)', body, { subject: cycle() }), /qualified binding.*subject/)
        assert.equal(parser.userspace.get('kept:1'), accepted)
        assert.equal(parser.epoch, epoch)
    }
})

test('quoted subjects remain explicit spellings rather than captured context bindings', () => {
    const { parser } = algebra()
    parser.defineFunction('read(v)', '"subject".x+v', { subject: cycle() })
    parser.defineFunction('call(v)', '"subject".bias(v)', { subject: cycle() })
    assert.ok(parser.userspace.has('read:1'))
    assert.ok(parser.userspace.has('call:1'))
})

test('a free supplied alias cannot silently read a different also-permitted namesake', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', `let A=(10,0,0)
let being=(99,0,0)
def make being alternate amount do
  fn sum(v) (v+amount+being.x)
end
let helper=make A being 5`))
    drive(scheduler)
    const helper = host.children.get('helper')
    assert.equal(helper.seed.question[0], host.children.get('A'))
    assert.equal(helper.seed.question[1], host.children.get('being'))
    assert.ok(scheduler.errors.some(e => /qualified binding.*being/.test(e.message)))
    assert.equal(helper.deps.mathParser.userspace.has('sum:1'), false)
})

test('an explicit numeric-function subject parameter keeps the supplied original identity', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', `let A=(10,0,0)
let being=(99,0,0)
def make being alternate amount do
  fn sum(being,v) (v+amount+being.x)
  fw sum[being,3]
end
let helper=make A being 5`))
    drive(scheduler)
    assert.deepEqual(scheduler.errors, [])
    const helper = host.children.get('helper'), A = host.children.get('A')
    assert.equal(helper.seed.question[0], A)
    assert.equal(helper.deps.mathEvaluator.applyFunction('sum', [A, 3]), 18)
    assert.deepEqual(helper.transform.deref().position, [18, 0, 0])
})

test('scalar and tuple formals shadow global facets and base dotted keys without reading externals', () => {
    const { parser, evaluator } = algebra()
    const calls = []
    evaluator.resolveExternal = (name, args) => { calls.push([name, args]); return 100 }
    parser.defineFunction('getX(p)', 'p.x')
    parser.defineFunction('getBias(p,q)', 'p.bias(q)')
    parser.defineFunction('quotedX(p)', '"p".x')
    parser.defineFunction('quotedBias(p,q)', '"p".bias(q)')

    assert.equal(evaluator.applyFunction('getX', [5], { 'p.x': 999 }), null)
    assert.equal(evaluator.applyFunction('getBias', [5, 2], { 'p.x': 999 }), null)
    assert.equal(evaluator.applyFunction('getBias', [[1, 2], 2], { 'p.x': 999 }), null)
    assert.equal(evaluator.applyFunction('getX', [[1, 2]], { 'p.x': 999 }), 1)
    assert.deepEqual(calls, [])

    assert.equal(evaluator.applyFunction('quotedX', [[1, 2]], { 'p.x': 1, p: [1, 2] }), 100)
    assert.equal(evaluator.applyFunction('quotedBias', [[1, 2], 7], { 'p.x': 1, p: [1, 2] }), 100)
    assert.deepEqual(calls, [['p.x', undefined], ['p.bias', [7]]])

    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', `let p=(100,0,0)
fn inner(p) p.x
let bad=inner(5)`))
    drive(scheduler)
    assert.equal(host.children.get('bad'), undefined)
    assert.equal(scheduler.readScalar('bad')?.value ?? null, null)
})

test('nested fn calls keep non-formal base context without leaking caller formals', () => {
    const { parser, evaluator } = algebra()
    parser.defineFunction('probe(v)', 'v+outside')
    parser.defineFunction('probeDot(v)', 'v+outside.x')
    parser.defineFunction('readP(q)', 'p+q')
    parser.defineFunction('outer(p)', 'readP(1)')

    assert.equal(evaluator.applyFunction('probe', [2], { outside: 5 }), 7)
    assert.equal(evaluator.applyFunction('probeDot', [2], { 'outside.x': 7 }), 9)
    assert.equal(evaluator.applyFunction('outer', [999], { p: 10 }), 11)
})

test('unrecorded quoted access fails closed in projectionOfReading instead of reading JS properties', async () => {
    const { projectionOfReading } = await import('../../../assets/js/turtling/laws/use.js')
    const { parser, evaluator } = algebra()
    evaluator.beginReads()
    const tree = parser.parse('"p".length')
    assert.equal(evaluator.run(tree, {}), null)
    assert.equal(projectionOfReading({ reads: { ...evaluator.reads, tree } }, evaluator), null)
})
