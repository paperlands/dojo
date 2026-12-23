import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

function paper(setup, condition = 'v.x>45', tail = '') {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `def rig a m b q unused do
  ${setup}
  when ${condition} do
    let m.position-a.position=(2/3)*(b.position-a.position)
  end
  ${tail}
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig=rig A M B B.x C.x
let trail=trace B`))
    drive(s)
    assert.deepEqual(s.errors, [], setup)
    const point = name => h.children.get(name)
    const fig = point('fig')
    const x = name => worldOf(point(name))[0]
    const events = []
    for (const name of ['B', 'M']) point(name).transform.watch('decision', () => events.push([x('B'), x('M')]))
    const tick = () => { for (let i = 0; i < 5; i++) s.tick(s.lastTickTime + 1) }
    const move = (to, name = 'B') => s.requestMotion(point(name), at(to, 0), s.motionRevision, 'world', { drag: true }).kind
    const cut = () => ({
        b: x('B'), m: x('M'), events: events.slice(), run: fig.runIncarnation,
        rows: s.laws.active().filter(l => l.feature === 'affine').map(l => l.address),
        trace: structuredClone(s.readScalar('trail').value.runs),
    })
    return { s, fig, move, tick, cut }
}

test('introducing a private point does not change a branch decision', () => {
    for (const [setup, condition] of [
        ['', 'q>45'],
        ['let v=(q,0)'],
        ['let v\n  let v.position=(q,0)'],
        ['let v=(b.x,0)'],
        ['let t=(q/3,0)\n  let v=(3*t.x,0)'],
        ['let v=(0,q)', 'v.y>45'],
    ]) {
        const w = paper(setup, condition)
        const run = w.fig.runIncarnation
        assert.equal(w.move(40), 'accept', setup)
        assert.equal(w.move(45), 'accept', setup)
        assert.equal(w.fig.runIncarnation, run, 'no speculative figure execution')
        w.tick()
        assert.deepEqual(w.cut().events, [[40, 10], [45, 10]], setup)
        assert.equal(w.move(99, 'C'), 'accept', setup)
        w.tick()
        const before = w.cut()
        assert.equal(w.move(46), 'unresolved', setup)
        assert.deepEqual(w.cut(), before, setup)
        w.tick()
        assert.deepEqual(w.cut(), before, setup)
        assert.deepEqual(w.s.errors, [])
    }
})

test('two calls may name the same private point without sharing a place or a guard', () => {
    for (const declaration of ['let v=(q,0)', 'let v.position=(q,0)']) {
        const s = buildWorld({ clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig q do
  ${declaration}
  when v.x>45 do
    let k=1
  end
end
jmp 30
let B
jmp 30
let C
let left=rig B.x
let right=rig C.x`))
        drive(s)
        assert.deepEqual(s.errors, [], declaration)
        const point = name => h.children.get(name)
        const privateX = name => worldOf(point(name).children.get('v'))[0]
        const move = (name, x) => s.requestMotion(point(name), at(x, 0), s.motionRevision, 'world').kind
        assert.deepEqual([privateX('left'), privateX('right')], [30, 60])
        assert.equal(move('B', 40), 'accept')
        assert.equal(move('C', 50), 'accept')
        for (let i = 0; i < 4; i++) s.tick(s.lastTickTime + 1)
        assert.deepEqual([privateX('left'), privateX('right')], [40, 50])
        assert.equal(move('B', 50), 'unresolved')
        assert.equal(move('C', 40), 'unresolved')
        assert.deepEqual(s.errors, [])
    }
})
test('a near outside name still needs permission; a supplied being keeps its identity', () => {
    for (const [action, args, result] of [
        ['let v.position=(30,0)', '', 'refused'],
        ['let v\n  let v.position=(30,0)', '', 'local'],
        ['let p.position=(30,0)', 'v', 'supplied'],
    ]) {
        const s = buildWorld({ clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig ${args ? 'p' : ''} do
  ${action}
end
jmp 90
let v
let fig=rig ${args}`))
        drive(s)
        const privatePoint = h.children.get('fig').children.get('v')
        assert.equal(worldOf(h.children.get('v'))[0], result === 'supplied' ? 30 : 90)
        if (result === 'local') assert.equal(worldOf(privatePoint)[0], 30)
        else assert.equal(privatePoint, undefined)
        if (result === 'refused') assert.match(s.errors[0].message, /outside law target/)
        else assert.deepEqual(s.errors, [])
    }
})
test('an independent private point does not manufacture a dependency on a supplied number', () => {
    const w = paper('let v=(30,0)')
    assert.equal(w.move(60), 'accept')
    w.tick()
    assert.deepEqual(w.cut().events, [[60, 10]])
    assert.deepEqual(w.cut().rows, [])
})

test('same initial point, different private construction: the pole and the replaced installation remain closed', () => {
    for (const [setup, condition, tail] of [
        ['let v=(30+(q-30)/(q-40),0)'],
        ['let v=(q,0)', 'v.x>45', 'let v.position=(30,0)'],
        ['jmpto q 0\n  let v'],
        ['let v=(q,0)\n  let v.x<=35'],
    ]) {
        const w = paper(setup, condition, tail)
        const before = w.cut()
        assert.ok(['unresolved', 'stale'].includes(w.move(40)), setup)
        w.tick()
        assert.deepEqual(w.cut(), before, setup)
    }
})
