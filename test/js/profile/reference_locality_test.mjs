import test from 'node:test'
import assert from 'node:assert/strict'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { walk, near } from '../laws/walk.mjs'
import { at } from '../laws/harness.mjs'

const source = `fn read(p) p.x
fn ident(p) p
let A
let B
let C
let alias=B
let moved=A.x
let direct=B.x
let named=alias.x
let passed=read(B)
let nested=read(ident(alias))`

function instrument(t, program = source) {
    const w = walk(program)
    const { s, point, host } = w
    const observer = startObservatory({ scheduler: s })
    t.after(() => observer.stop())
    const value = name => s.readouts.value(s.bindings.readoutId(host, name))
    const answers = () => ['direct', 'named', 'passed', 'nested'].map(value)
    const bind = (name, target) => assert.ok(s.bindings.bindStatic(host, name, point(target)))
    return { ...w, observer, value, answers, bind }
}

test('an alias and a parameter keep the same motion neighbourhood as the direct facet', t => {
    const { move, observer, value, answers } = instrument(t)
    for (const x of [1,2,3]) move('A', x, 0)
    assert.equal(value('moved'), 3)
    assert.deepEqual(affected(observer), [1,1,1])
    move('B', 7, 0)
    assert.deepEqual(answers(), [7,7,7,7])
})

test('a nearer name changes a lookup but cannot steal an alias; a replaced alias changes its own readers', t => {
    const { move, answers, bind } = instrument(t)
    move('B', 7, 0)
    move('C', 91, 0)
    bind('B', 'C')
    assert.deepEqual(answers(), [91,7,91,7])
    move('B', 5, 0)
    assert.deepEqual(answers(), [91,5,91,5])
    bind('alias', 'C')
    assert.deepEqual(answers(), [91,91,91,91])
    move('C', 11, 0)
    assert.deepEqual(answers(), [11,11,11,11])
})

const gate = `let A
let B
let C
let alias=B
as gate do
  fn read(p) p.x
  fn outer(p) read(p)
end
let g=gate
let moved=A.x`

function affected(observer) {
    const { events, gaps } = observer.read()
    assert.deepEqual(gaps, [])
    return events.filter(e => e.stage === 'invalidate').map(e => e.affected)
}

test('the chart and a call know their neighbours without claiming a position-only replay', t => {
    const terms = ['gate.read(alias)', 'g.outer(B)', '"gate".read(B)', 'gate.local(B)', 'g.local(alias)', '"gate".local(B)']
    const { s, host, point, move, observer, value } = instrument(t, gate + '\n' +
        terms.map((expr,i) => `let answer${i}=${expr}`).join('\n'))
    for (const x of [1,2,3]) move('A', x, 0)
    assert.deepEqual(affected(observer), [1,1,1])
    move('B', 7, 2)
    for (const [i, expr] of terms.entries()) {
        const name = `answer${i}`
        assert.deepEqual(value(name), i < 3 ? 7 : [7,2,0], expr)
        const id = s.bindings.readoutId(host, name)
        assert.deepEqual(new Set(s.readouts.framesOf(id)), new Set([point('gate'), point('B')]))
        assert.equal(s.readouts.projectionOf(id)?.project ?? null, null)
    }
})

test('editing a nested helper or shadowing the chart wakes a distant reader on the next disjoint move', t => {
    const { point, move, value, observer } = instrument(t, `${gate}
let first=g.outer(alias)
let second=gate.local(B)
let twice=first*2`)
    move('B', 7, 0)
    move('A', 1, 0)
    assert.deepEqual([value('first'),value('second'),value('twice')], [7,[7,0,0],14])
    const parser = point('gate').deps.mathParser
    parser.defineFunction('read(p)', 'p.x+100')
    parser.defineFunction('local(p)', 'p.x+10')
    move('A', 2, 0)
    assert.deepEqual([value('first'),value('second'),value('twice')], [107,17,214])
    move('A', 3, 0)
    assert.equal(affected(observer).at(-1), 1)
    move('B', 9, 0)
    assert.deepEqual([value('first'),value('second'),value('twice')], [109,19,218])
})

test('a new receiver binding, a new argument and a helper shadow have independent authority', t => {
    const { s, bind, move, point, value } = instrument(t, `${gate}
as other do
  fn outer(p) p.x+10
end
fn higher(p) p.x+100
let next=higher
let answer=g.outer(alias)
let direct=gate.outer(B)`)
    move('B', 7, 0)
    move('C', 91, 0)
    bind('alias', 'C')
    assert.deepEqual([value('answer'),value('direct')], [91,7])
    bind('g', 'other')
    assert.deepEqual([value('answer'),value('direct')], [101,7])
    s.bindings.bindStatic(point('gate'), 'read', s.readScalar('next').value)
    assert.deepEqual([value('answer'),value('direct')], [101,107])
})

test('a free coefficient remains sensitive to a new binding inside the receiver', t => {
    const { s, move, point, value } = instrument(t, `let bias=10
${gate.replace('fn read(p) p.x','fn read(p) p.x+bias')}
let answer=g.outer(B)
let combined=gate.local(B)+[answer,0,0]
let mixed=gate.local(B)+[gate.read(B),0,0]`)
    move('B', 7, 0)
    assert.equal(value('answer'), 17)
    for (const n of [91,81]) {
        s.bindings.bindStatic(point('gate'), 'bias', n)
        assert.deepEqual(value('mixed'), [14+n,0,0])
        assert.deepEqual(value('combined'), [14+n,0,0])
        assert.equal(value('answer'), 7+n)
    }
})

test('forwarding a chart or a helper through another receiver preserves all three inputs', t => {
    const { s, host, point, move, value, observer } = instrument(t, `${gate}
as relay do
  fn seen(p,w) w.local(p)
  fn twice(p,w) w.outer(p)+p.x
end
let here=relay.seen(B,gate)
let via=relay.twice(alias,g)`)
    move('A', 1, 0)
    assert.deepEqual(affected(observer), [1])
    for (const name of ['here','via']) {
        const id = s.bindings.readoutId(host, name)
        assert.deepEqual(new Set(s.readouts.framesOf(id)), new Set(['gate','B','relay'].map(point)))
    }
    move('B', 4, 3)
    assert.deepEqual(value('here'), [4,3,0])
    assert.equal(value('via'), 8)
    point('gate').deps.mathParser.defineFunction('read(p)', 'p.x*3')
    move('A', 2, 0)
    assert.equal(value('via'), 16)
    move('A', 3, 0)
    assert.equal(affected(observer).at(-1), 1)
})

test('a rolling chart samples between knots but a disjoint hand owes only its own reading', t => {
    const { s, host, move, advance, observer, value } = instrument(t, `let A
let B=(2,3,4)
as gate do
  turnSpeed 90
  roll 90
end
let chart=gate.local(B)
let moved=A.x`)
    advance(500)
    const id = s.bindings.readoutId(host, 'chart')
    assert.equal(s.readouts.projectionOf(id).project, null)
    const half = [2,7/Math.SQRT2,1/Math.SQRT2]
    near(s.readScalar('chart').value, half)
    move('A', 1, 0)
    assert.equal(affected(observer).at(-1), 1)
    near(s.readScalar('chart').value, half)
    advance(1000)
    near(value('chart'), [2,4,-3])
})

test('a facing has an extra supplier even when its chart never moves', t => {
    const { host, move, value } = instrument(t, `let X
jmpto 3 4
let A
jmpto 0 0
let gate
fn image(p) (p.x,p.y)
let gate.facing=image(A.position)
let bead=(10,0)
let answer=gate.local(bead)`)
    move('X', 1, 0)
    near(value('answer'), [6,-8,0])
    host.deps.mathParser.defineFunction('image(p)', '(-p.y,p.x)')
    move('X', 2, 0)
    near(value('answer'), [-8,-6,0])
})

test('entering and leaving a receiver observation changes the stored answer without a participant move', t => {
    const { move, point, value, observer } = instrument(t, gate + '\nlet answer=gate.read(alias)')
    move('B', 7, 0)
    move('A', 1, 0)
    assert.equal(value('answer'), 7)
    point('gate').observation = { poses: new Map([[point('B'), { world: at(91) }]]) }
    move('A', 2, 0)
    assert.equal(value('answer'), 91)
    point('gate').observation = null
    move('A', 3, 0)
    assert.equal(value('answer'), 7)
    move('A', 4, 0)
    assert.equal(affected(observer).at(-1), 1)
})
