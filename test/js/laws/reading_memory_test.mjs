import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { projected } from '../../../assets/js/turtling/numerics.js'
import { at, buildWorld, drive, fork, settleThrough, worldOf } from './harness.mjs'
import { makeUse } from '../../../assets/js/turtling/laws/use.js'
import { readExpr } from '../../../assets/js/turtling/expressions.js'
import { readingPlan } from '../../../assets/js/turtling/laws/reading_plan.js'
import { readConfiguration } from '../../../assets/js/turtling/passage_reading.js'

function forecast(s, source, target, x) {
    const plan = readingPlan([source], [target], s)
    return readConfiguration(plan, new Map([[source, at(x)]])).poses.get(target)?.position[0]
}

function move(s, point, x) {
    assert.equal(s.requestMotion(point, at(x), s.motionRevision, 'world').kind, 'accept')
}

function seat(s, name, x) {
    const key = name + 'Source'
    return s.hotSwapChild(key, fork(key, `jmpto ${x} 0\nlet ${name}`), { fresh: true })
}

for (const source of ['pin.position', '[pin.x,pin.y,1/3]', 'ray']) {
    test(`a whole and its coordinate choose their tense independently: ${source}`, () => {
        const s = buildWorld({ clock: () => 0 })
        const host = s.hotSwapChild('host', fork('host', `jmpto 3 4
let pin
jmpto 0 0
let ray = [pin.x,pin.y,1/3]
fn seen ${source}
fn live() ${source}
fn saved pin.x
fn current() pin.x
fn xOf(v) dot(v,[1,0,0])
let square = path((xOf(seen),saved),(xOf(seen),current),(xOf(live),current),(xOf(live),saved))
let third = dot(seen,[0,0,1])`))
        drive(s)
        for (const [x, y] of [[3,4], [8,6], [3,4]]) {
            assert.equal(s.requestMotion(host.children.get('pin'), at(x,y), s.motionRevision, 'world').kind, 'accept')
            drive(s)
            assert.deepEqual(s.readScalar('square').value.runs, [[[3,3,0],[3,x,0],[x,x,0],[x,3,0]]])
            assert.equal(String(s.readScalar('third').value), source === 'pin.position' ? '0' : '1/3')
        }
        assert.deepEqual(s.errors, [])
    })
}

test('an old letter can ask a new question of the bird without forgetting which letter it was', () => {
    const answers = new Map()
    const s = buildWorld({ clock: () => 0, capacity: 1,
        onShout(who, topic, value) {
            if (topic !== 'heard') return
            if (!answers.has(who)) answers.set(who, [])
            answers.get(who).push(value)
        },
    })
    const listeners = { every: 'v', positive: 'v', mixed: 'v+bird.x', fixed: 'then', point: 'bird.position' }
    const ears = Object.entries(listeners).map(([name, expression]) => `let ${name} = when "sample" v do
  when ${name === 'positive' ? 'v > 0' : '1'} do
    when heard do
      shout "heard" prior
    end
    ${name === 'fixed' ? 'fn then (v+bird.x)' : ''}
    let prior = ${expression}
    let heard = 1
  end
end`).join('\n')
    const host = s.hotSwapChild('host', fork('host', `jmpto 3 0
let bird
let heard = 0
let prior = 0
${ears}`))
    const settle = () => assert.deepEqual(settleThrough(s, 0), { settled: true, errors: [] })
    const send = (name, values) => {
        s.hotSwapChild(name, fork(name, values.map(v => `shout "sample" ${v}`).join('\n')))
        settle()
    }
    settle()
    send('first', [10])
    assert.equal(answers.size, 0)
    move(s, host.children.get('bird'), 8)
    settle()
    send('second', [20])
    assert.deepEqual(Object.fromEntries(answers), {
        every: [10], positive: [10], fixed: [13], mixed: [18], point: [[8,0,0]],
    })
    answers.clear()
    send('burst', [20,-1,30])
    assert.deepEqual(answers.get('every'), [20,20,-1])
    assert.deepEqual(answers.get('positive'), [20,20])
    assert.deepEqual(answers.get('mixed'), [28,28,7])
})

test('a two-place shift takes its inputs before rebinding them, without freezing the beings they name', () => {
    for (const identity of [false,true]) for (const call of [false,true]) {
        const triples = []
        const s = buildWorld({ clock: () => 0, capacity: 1, breathEvery: 0,
            onShout(_, topic, value) { if (topic === 'memory') triples.push(value) },
        })
        const send = name => `shout "record" ${name}${identity ? '' : '.x'}`
        const host = s.hotSwapChild('host', fork('host', `jmpto 10 0
let A
jmpto 20 0
let B
jmpto 30 0
let C
jmpto 40 0
let D
fn size 0
def shift before after do
  let older = before
  let prior = after
end
let ear = when "record" v do
  when size > 0 do
    when size > 1 do
      shout "memory" ${identity ? '[older.x,prior.x,v.x]' : '[older,prior,v]'}
    end
    ${call ? 'shift prior v' : 'let older = prior\n    let prior = v'}
  end
  when size == 0 do
    let prior = v
  end
  fn size size+1
end
${send('A')}
${send('B')}
wait 1
${send('C')}
${send('D')}`))
        assert.deepEqual(settleThrough(s, 0), { settled: true, errors: [] })
        assert.deepEqual(triples, [])
        move(s, host.children.get('A'), 77)
        assert.deepEqual(settleThrough(s, 1000), { settled: true, errors: [] })
        const expected = identity ? [[77,20,30],[20,30,40]] : [[10,20,30],[20,30,40]]
        assert.deepEqual(triples, !call && !identity ? [[20,20,30],[30,30,40]] : expected)
    }
})

test('a remembered contact and a live abscissa give the exact quadratic gap', () => {
    const score = readFileSync(new URL('../../../scripts/play/rungs/remember-a-tangent.plang', import.meta.url), 'utf8')
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', score))
    drive(s)
    const scalar = name => projected(s.readScalar(name).value)
    for (const [x, gap] of [[30, 0], [90, 30], [-30, 30], [60, 7.5], [30, 0]]) {
        move(s, host.children.get('hand'), x)
        drive(s)
        assert.equal(scalar('remembered'), 30)
        assert.equal(scalar('now'), x)
        assert.equal(scalar('gap'), gap)
        assert.equal(scalar('error'), 0)
        const [[from, to]] = s.readScalar('difference').value.runs
        assert.equal(to[1] - from[1], gap)
    }
    assert.deepEqual(s.errors, [])
})

for (const [definition, expected, draws] of [['t', 40, 0], ['t+0*random', 20, 1], ['t*random', 10, 1]]) {
    test(`a named share and its aliases agree in a forecast and a figure: ${definition}`, () => {
        for (const figure of [false, true]) {
            const s = buildWorld({ clock: () => 0, trace: true })
            const h = s.hotSwapChild('host', fork('host', `def divide a m b k do
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
${figure ? 'let M' : ''}
fn f[t] t
let r=f[B.x/90]
let share=r
${figure ? 'let fig=divide A M B share' : 'let P=(B.x*share,1)'}
fn f[t] ${definition}`))
            let count = 0
            h.deps.mathEvaluator.constants.random = () => { count++; return 0.5 }
            drive(s)
            for (let i = 0; i < 4; i++) s.tick(i)
            const B = h.children.get('B'), target = h.children.get(figure ? 'M' : 'P')
            for (const name of ['r', 'share']) {
                const use = makeUse(name, readExpr(name, {}, h.deps), h.deps)
                assert.ok(use.current())
                assert.equal(use.live, !draws)
                assert.deepEqual(use.readIds(), draws ? [] : [B.id])
            }
            if (!figure) assert.equal(forecast(s, B, target, 60), expected)
            assert.equal(count, draws)
            move(s, B, 60)
            drive(s)
            assert.equal(worldOf(target)[0], expected)
            assert.equal(count, draws)
            assert.deepEqual(s.errors, [])
        }
    })
}

test('a point using a remembered ratio keeps its live multiplier when the former input retires', () => {
    const s = buildWorld({ clock: () => 0 })
    const source = seat(s, 'B', 30)
    drive(s)
    const B = source.children.get('B')
    const h = s.hotSwapChild('host', fork('host', `let kept=B
jmpto 30 0
let X
fn f[t] t
let r=f[kept.x/90]
let share=r
let P=(X.x*share,1)
fn f[t] t+0*random`))
    drive(s)
    const X = h.children.get('X'), P = h.children.get('P')
    const before = s.laws.active()[0]
    assert.deepEqual(before.sourceIds, [P.id, X.id, B.id])
    move(s, X, 45)
    drive(s)
    assert.equal(worldOf(P)[0], 15)
    const next = s.laws.lawAt(before.address)
    assert.deepEqual(next.sourceIds, [P.id, X.id])
    assert.deepEqual(before.sourceIds, [P.id, X.id, B.id])
    seat(s, 'B', 90)
    drive(s)
    assert.equal(forecast(s, X, P, 60), 20)
    move(s, X, 60)
    drive(s)
    assert.equal(worldOf(P)[0], 20)
    assert.deepEqual(s.errors, [])
})

function redirect(x, placement = 'let P=(v,0)') {
    const s = buildWorld({ clock: () => 0 })
    const a = seat(s, 'A', 30), b = seat(s, 'B', x), c = seat(s, 'C', 40)
    drive(s)
    const h = s.hotSwapChild('host', fork('host', `let former=A
let latter=B
let lastOne=C
let v=former.x
${placement}
let P.x<=35
wait 1
let v=latter.x
wait 1
let v=lastOne.x
wait 2`))
    s.tick(0)
    const P = h.children.get('P')
    const first = s.laws.active().find(l => l.feature === 'position' || l.expression.op === '=')
    const current = () => s.laws.lawAt(first.address)
    s.tick(1000)
    s.tick(1000)
    return { s, P, A: a.children.get('A'), B: b.children.get('B'), C: c.children.get('C'), first, current }
}

for (const placement of ['let P=(v,0)', 'let P\nlet P.x=v']) {
    test(`retirement follows the accepted reading, not the declaration or the refused wish: ${placement.split('\n').at(-1)}`, () => {
        for (const retire of ['A', 'B', 'C']) {
            const { s, P, A, B, first, current } = redirect(32, placement)
            const accepted = current()
            assert.deepEqual(first.sourceIds, [P.id, A.id])
            assert.deepEqual(accepted.sourceIds, [P.id, B.id])
            s.tick(2000)
            s.tick(2000)
            assert.equal(worldOf(P)[0], 32)
            assert.equal(current(), accepted)
            assert.equal(s.readScalar('v').value, 40)
            s.removeChild(retire + 'Source')
            assert.equal(current(), retire === 'B' ? null : accepted)
        }
    })
}

test('neither equality nor refusal transfers a receipt; a pending source cannot publish after retirement', () => {
    for (const x of [30, 40]) {
        const { s, B, P, first, current } = redirect(x)
        assert.equal(current(), first)
        move(s, B, 31)
        move(s, B, 32)
        assert.ok(s.root._derivedMoves.length > 0)
        s.removeChild('BSource')
        s.tick(1000)
        assert.equal(current(), first)
        assert.equal(worldOf(P)[0], 30)
        assert.deepEqual(s.errors, [])
    }
})

test('retirement during the last proposal check prevents publication', () => {
    const { s, B, P, first, current } = redirect(30)
    move(s, B, 34)
    const row = AUTHORED.position, { references } = row
    let retired = false
    try {
        row.references = law => {
            if (!retired && law.predicate[0] === 34) {
                retired = true
                s.removeChild('BSource')
            }
            return references(law)
        }
        s.tick(1000)
    } finally { row.references = references }
    assert.ok(retired)
    assert.equal(current(), first)
    assert.equal(worldOf(P)[0], 30)
})

test('a newer answer during publication cannot briefly expose the superseded position', () => {
    const { s, B, P } = redirect(30)
    const images = []
    s.onAcceptedChange(({ subjects }) => {
        if (subjects?.includes(P.id)) images.push([worldOf(B)[0], worldOf(P)[0]])
    })
    move(s, B, 34)
    const row = AUTHORED.position, { references } = row
    let changed = false
    try {
        row.references = law => {
            if (!changed && law.predicate[0] === 34) {
                changed = true
                move(s, B, 33)
            }
            return references(law)
        }
        s.tick(1000)
        s.tick(1000)
    } finally { row.references = references }
    assert.ok(changed)
    assert.deepEqual(images, [[33, 33]])
})

test('a supplied position without source metadata can still acquire its actual sources', () => {
    const { s, B, P, first, current } = redirect(30)
    const { sourceIds, ...row } = first
    s.laws.apply(row)
    move(s, B, 32)
    s.tick(1000)
    assert.equal(worldOf(P)[0], 32)
    assert.deepEqual(current().sourceIds, [P.id, B.id])
})
