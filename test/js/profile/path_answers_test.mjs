import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { walk } from '../laws/walk.mjs'
import { complete } from './inquiry.mjs'

const field = readFileSync(new URL('../../../scripts/play/rungs/whose-field.plang', import.meta.url), 'utf8')

function visit(t, program, record = true) {
    const { s, host, move, advance } = walk('let spectator\n' + program, { trace: true })
    const o = record && startObservatory({ scheduler: s })
    if (o) t.after(() => o.stop())
    const id = name => s.bindings.readoutId(host, name)
    return {
        move, advance, id, path: name => s.readouts.value(id(name)),
        displayed: name => s.readScalar(name).value, events: () => complete(o.read()),
    }
}

test('three rails and three portraits do not evict one another on an unrelated move', t => {
    const names = ['orbit', 'lock', 'twice', 'deck', 'still', 'fast']
    const portraits = record => {
        const w = visit(t, field, record)
        const first = names.map(w.path)
        for (const x of [1, 2, 3]) {
            w.move('spectator', x, 0)
            names.forEach((name, i) => assert.equal(w.path(name), first[i], name))
        }
        if (record) {
            assert.deepEqual(w.events().filter(e => e.stage === 'mark'), [])
            assert.deepEqual(w.events().filter(e => e.stage === 'readout'), [])
        }
        w.advance(1000)
        w.advance(3000)
        const last = names.map(w.displayed)
        assert.notDeepEqual(last[3].runs, first[3].runs)
        return [first, last].map(paths => paths.map(p => p.runs))
    }
    assert.deepEqual(portraits(false), portraits(true))
})

test('a helper, an image and a sweep keep the motion neighbourhood of their inputs', t => {
    const { s, host, move } = walk(`let spectator
let B
fn line(x) path((0,0),(x,0))
fn edge(t) (B.x*t,t)
fn back(t) (-B.x*t,t)
let alias=back
let fixed=line(7)
let direct=path((0,0),(B.x,0))
let wrapped=line(B.x)
let image=flip((B.x,0),line(7))
let reflection=flip((B.x,0),fixed)
let swept=path(edge,steps(0..1,4))`)
    const id = name => s.bindings.readoutId(host, name)
    const tip = name => s.readouts.value(id(name)).runs[0].at(-1)[0]
    const o = startObservatory({ scheduler: s })
    t.after(() => o.stop())
    move('spectator', 1, 0)
    assert.deepEqual(complete(o.read()).filter(e => e.stage === 'readout'), [])
    move('B', 3, 0)
    assert.deepEqual(['fixed','direct','wrapped','image','reflection','swept'].map(tip), [7,3,3,-1,-1,3])
    assert.equal(s.readouts.projectionOf(id('swept')).project, null)
    host.deps.mathParser.defineFunction('line(x)', 'path((0,0),(x+2,0))')
    move('spectator', 2, 0)
    assert.deepEqual(['fixed','direct','wrapped','image','reflection'].map(tip), [9,3,5,-3,-3])
    s.bindings.bindStatic(host, 'edge', s.readScalar('alias').value)
    move('spectator', 3, 0)
    assert.equal(tip('swept'), -3)
})

test('a nested place follows its carrier until an earlier namesake takes the lookup', t => {
    const { s, host, move, advance } = walk(`let spectator
as earlier do
  wait 1
  as B do
    jmp 91
  end
end
let carrier
as carrier do
  as B do
    jmp 5
  end
end
fn line(p) path((0,0),p.position)
let edge=line(B)`)
    const id = s.bindings.readoutId(host, 'edge')
    const tip = () => s.readouts.value(id).runs[0].at(-1)
    const o = startObservatory({ scheduler: s })
    t.after(() => o.stop())
    assert.deepEqual(tip(), [5,0,0])
    move('spectator', 1, 0)
    assert.deepEqual(complete(o.read()).filter(e => e.stage === 'readout'), [])
    move('carrier', 8, 1)
    assert.deepEqual(tip(), [13,1,0])
    advance(1000)
    assert.deepEqual(tip(), [91,0,0])
    move('carrier', 9, 2)
    assert.deepEqual(tip(), [91,0,0])
})

test('moving a pole changes lifts without collapsing repeated visits or waking on a bystander', t => {
    const w = visit(t, `let B
fn note(x) (x,1/(x-B.x))
fn song(f) path(f,stops(-1,-1,0,1,3,1))
let trail=song(note)`)
    const xs = () => w.path('trail').runs.map(run => run.map(p => p[0]))
    assert.deepEqual(xs(), [[-1,-1],[1,3,1]])
    for (const [x,runs] of [[2,[[-1,-1,0,1,3,1]]], [1,[[-1,-1,0],[3]]], [0,[[-1,-1],[1,3,1]]]]) {
        w.move('B', x, 0)
        assert.deepEqual(xs(), runs)
        const start = w.events().length
        w.move('spectator', x + 1, 0)
        assert.deepEqual(w.events().slice(start).filter(e => e.stage === 'readout'), [])
        assert.deepEqual(xs(), runs)
    }
})

test('a remote constructor follows a revised helper even on a spectator move', t => {
    const { s, host, point, move } = walk(`let B
let spectator
as gate do
  fn line(p) path((0,0),p.position)
end
let ink=gate.line(B)`)
    const o = startObservatory({ scheduler: s })
    t.after(() => o.stop())
    const id = s.bindings.readoutId(host, 'ink')
    move('spectator', 1, 0)
    assert.deepEqual(complete(o.read()).filter(e => e.stage === 'readout'), [])
    point('gate').deps.mathParser.defineFunction('line(p)', 'path((5,0),p.position)')
    move('spectator', 2, 0)
    assert.deepEqual(s.readouts.value(id).runs, [[[5,0,0],[0,0,0]]])
})

test('reading a sibling path cannot delay a figure waiting on an equal question', () => {
    for (const [label, queries] of [
        ['', []], ['label line(8)', []], ['', ['other']], ['', ['equal', 'other']], ['', ['other', 'equal']],
    ]) {
        const { s, advance, point } = walk(`fn line(x) path((0,0),(x,0))
let other=line(8)
let equal=line(7)
def draw p do
  loop x in p do
    goto x
  end
  wait 3
  fw 2
end
let a=draw line(7)
wait 1
${label}
let a=draw line(3+4)`)
        for (const key of queries) assert.equal(s.readScalar(key).kind, 'value')
        advance(1000)
        advance(3000)
        assert.equal(point('a').runIncarnation, 1, label || queries.join(','))
        assert.equal(point('a').transform.deref().position[0], 9)
    }
})

test('rebuilding the image of a path does not republish the same ordered visits', t => {
    const w = visit(t, `fn line(x) path((0,0),(x,0))
let image=flip((spectator.x,0),flip((spectator.x,0),line(7)))`)
    const first = w.path('image')
    w.move('spectator', 1, 0)
    assert.deepEqual(w.path('image').runs, first.runs)
    assert.ok(w.events().some(e => e.stage === 'readout' && e.work === 'evaluate' && !e.changed))
    assert.deepEqual(w.events().filter(e => e.stage === 'mark'), [])
})

test('a displayed path cannot rewrite a sibling or a suspended walk', () => {
    const { s, advance, point } = walk(`fn line(x) path((0,0),(x,0))
let first=line(7)
let other=line(7)
def draw p do
  wait 2
  loop x in p do
    goto x
  end
end
let a=draw first`)
    const shown = s.readScalar('first').value
    assert.throws(() => { shown.runs[0].at(-1)[0] = 991 }, TypeError)
    assert.equal(s.readScalar('other').value.runs[0].at(-1)[0], 7)
    advance(2000)
    assert.equal(point('a').transform.deref().position[0], 7)
})

test('an equal path from another expression keeps a waiting figure in its run', () => {
    const { advance, point } = walk(`fn line(x) path((0,0),(x,0))
def draw p do
  wait 3
end
let a=draw line(7)
wait 1
let a=draw line(3+4)
wait 1
let a=draw line(8)`)
    const first = point('a').seed.question[0]
    advance(1000)
    assert.equal(point('a').runIncarnation, 1)
    assert.equal(point('a').seed.question[0], first)
    advance(2000)
    assert.equal(point('a').runIncarnation, 2)
    assert.equal(point('a').seed.question[0].runs[0].at(-1)[0], 8)
})
for (const [line, forward] of [
    ['line', 'fn line(p) edge(p)'],
    ['line', 'let line=edge'],
    ['gate.line', 'as gate do\n fn line(p) path((0,0),p.position)\nend'],
    ['"gate".line', 'as gate do\n fn line(p) path((0,0),p.position)\nend'],
]) {
    test('the call site chooses the previous question, not the answer: ' + line + ' via ' + forward.split('\n')[0], t => {
        const w = visit(t, `let B
let C
fn edge(p) path((0,0),p.position)
${forward}
let left=${line}(B)
let right=${line}(C)`)
        w.move('B', 7, 0)
        w.move('C', 9, 0)
        const left = w.path('left'), right = w.path('right')
        const start = w.events().length
        w.move('spectator', 2, 0)
        assert.deepEqual(w.events().slice(start).filter(e => e.stage === 'readout'), [])
        assert.equal(w.path('left'), left)
        assert.equal(w.path('right'), right)
        w.move('B', 8, 0)
        assert.notEqual(w.path('left'), left)
        assert.equal(w.path('left').runs[0].at(-1)[0], 8)
        assert.equal(w.path('right'), right)
        assert.deepEqual(w.events().slice(start).filter(e => e.stage === 'mark').map(e => e.node), [w.id('left')])
    })
}
