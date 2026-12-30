import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const law = 'let m.position-a.position=(2/3)*(b.position-a.position)'
const coupled = 'let C\nlet C.position-A.position=B.position-A.position'

function paper({ source = 'let C', argument = 'B.x', condition = 'q>45', setup = '', body = law, x = 30 } = {}) {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${setup}
  when ${condition} do
    ${body}
  end
end
let A=(0,0)
jmp ${x}
let B
${source}
let D
jmpto ${x / 3} 0
let M
let fig=rig A M B ${argument}
let trail=trace B`))
    drive(s)
    assert.deepEqual(s.errors, [])
    const point = name => h.children.get(name)
    const pos = name => worldOf(point(name))[0]
    const tick = () => { for (let i = 0; i < 5; i++) s.tick(s.lastTickTime + 1) }
    const move = (x, name = 'B', y = 0) =>
        s.requestMotion(point(name), at(x, y), s.motionRevision, 'world', { drag: true }).kind
    const snapshot = () => ({
        positions: ['B', 'C', 'M', 'D'].map(name => worldOf(point(name)).slice()),
        trace: structuredClone(s.readScalar('trail').value.runs),
        laws: s.laws.active().map(row => row.address),
        incarnation: point('fig').runIncarnation,
        errors: s.errors.slice(),
    })
    const decline = (x, name) => {
        const before = snapshot()
        const watches = []
        for (const key of ['B', 'C', 'M']) point(key).transform.watch('guard', () => watches.push(key))
        assert.equal(move(x, name), 'unresolved')
        assert.deepEqual(snapshot(), before)
        tick()
        assert.deepEqual(snapshot(), before)
        assert.deepEqual(watches, [])
    }
    return { move, pos, tick, decline, snapshot }
}

test('an absent row is guarded at its condition, not at the hand', () => {
    for (const argument of ['B.x', 'C.x', 'C.x/3*3']) {
        const w = paper({ source: coupled, argument })
        w.decline(120)
        assert.equal(w.move(120, 'D'), 'accept')
    }
})

test('a driven read cannot activate a row behind the hand or freeze another island', () => {
    for (const source of ['let C=(B.x,0)', 'let F=(B.x,0)\nlet C\nlet C.position-A.position=F.position-A.position']) {
        const w = paper({ source, argument: 'C.x' })
        w.decline(120)
        assert.equal(w.move(120, 'D'), 'accept')
    }
})

test('a guard preserves decisions rather than pinning its inputs, including before drain', () => {
    for (const argument of ['B.x', 'C.x']) {
        const w = paper({ source: coupled, argument })
        assert.equal(w.move(40), 'accept')
        assert.equal(w.move(45), 'accept')
        w.tick()
        assert.equal(w.pos('B'), 45)
        assert.equal(w.pos('C'), 45)
        assert.equal(w.pos('M'), 10)
        w.decline(46)
    }
})

test('an installed row follows within its branch and cannot disappear on a tick', () => {
    const w = paper({ x: 60, body: 'let m.position-a.position=(q/180)*(b.position-a.position)' })
    assert.equal(w.move(90), 'accept')
    assert.equal(w.pos('M'), 45)
    w.tick()
    assert.equal(w.pos('M'), 45)
    w.decline(30)
})

test('an equal decision at two endpoints cannot certify an intervening branch', () => {
    const w = paper({ condition: '(q-45)*(q-75)<0' })
    assert.equal(w.move(90), 'accept')
    assert.deepEqual(w.snapshot().trace.map(run => run.map(p => p[0])), [[30], [90]])
    w.tick()
    w.decline(60)
})

test('a private or sampled condition guards its construction inputs without taking a new sample', () => {
    const original = Math.random
    let samples = 0
    Math.random = () => { samples++; return 0.25 }
    try {
        for (const [condition, setup] of [
            ['q+0*random>45', ''],
            ['r>45', 'let r=q+0*random'],
            ['v.x>45', 'let v=(q,0)'],
        ]) {
            const w = paper({ condition, argument: 'C.x', setup })
            const before = samples
            w.decline(90, 'C')
            assert.equal(w.move(90, 'D'), 'accept')
            assert.equal(samples, before)
        }
    } finally { Math.random = original }
})
