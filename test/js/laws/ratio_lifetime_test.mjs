import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { near } from './walk.mjs'
import { constantUse, makeUse } from '../../../assets/js/turtling/laws/use.js'
import { rational } from '../../../assets/js/turtling/laws/exact.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'

const ratio = 'let m.position-a.position = k*(b.position-a.position)'
const divide = `def divide a m b k do
  ${ratio}
end`

function play(body, factor, start = 30) {
    const code = `${divide}
def rig a m b q do
  ${body}
end
let A=(0,0)
jmp ${start}
let B
let C
jmpto ${start/3} 0
let M
let r=B.x/90
let figure = rig A M B ${factor}`
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', code))
    drive(s)
    assert.deepEqual(s.errors, [])
    const point = name => host.children.get(name)
    const position = name => worldOf(point(name))
    const run = () => point('figure').runIncarnation
    const laws = () => s.laws.active().filter(law => law.feature === 'affine')
    function move(name, x, y = 0) {
        const result = s.requestMotion(point(name), at(x,y), s.motionRevision, 'world')
        for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
        return result.kind
    }
    return { s, position, run, laws, move }
}

for (const [name, body, arg] of [
    ['direct', ratio.replace('k*','q*'), '(B.x/90)'],
    ['named scalar', ratio.replace('k*','q*'), 'r'],
    ['local alias', 'let k=q*2\n  ' + ratio, '(B.x/180)'],
    ['nested call', 'divide a m b (q*1)', '(B.x/90)'],
    ['nested figure', 'let inner = divide a m b q', '(B.x/90)'],
]) test(`${name}: read x once per installation, still free to move in y`, () => {
    const w = play(body, arg)
    assert.equal(w.run(), 1)
    assert.equal(w.move('M',30), 'refuse')
    near(w.position('B'), [30,0,0])
    assert.equal(w.move('B',60), 'accept')
    near(w.position('B'), [60,0,0])
    near(w.position('M'), [40,0,0])
    assert.equal(w.move('M',40,5), 'accept')
    near(w.position('B'), [60,7.5,0])
    assert.equal(w.run(), 2)
    assert.equal(w.laws().length, 1)
    assert.deepEqual(w.s.errors, [])
})

test('an unrelated argument and an identity do not pin a participant', () => {
    for (const arg of ['(B.x/90)', '1/3']) {
        const w = play('let note=q\n  ' + ratio.replace('k*','(1/3)*'), arg)
        assert.equal(w.move('M',30), 'accept')
        near(w.position('B'), [90,0,0])
        near(w.position('M'), [30,0,0])
        assert.equal(w.laws().length, 1)
    }
})

test('an external parameter can revise without making a third participant', () => {
    const w = play('let inner = divide a m b q', '(C.x/90)')
    assert.equal(w.move('C',180), 'accept')
    assert.equal(w.run(), 2)
    assert.equal(w.move('B',60), 'accept')
    near(w.position('M'), [120,0,0])
    assert.equal(w.move('M',30), 'accept')
    near(w.position('B'), [15,0,0])
})

test('a fresh answer keeps the whole hand placement when the other point can answer', () => {
    const w = play('divide a m b q', '(B.x/90)')
    assert.equal(w.move('B',60,10), 'accept')
    near(w.position('B'), [60,10,0])
    near(w.position('M'), [40,20/3,0])
    assert.equal(w.run(), 2)
})

test('equal argument values cannot carry a withdrawn premise into the next call', () => {
    for (const [first, last] of [['B','C'], ['C','B']]) {
        const s = buildWorld()
        const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmp -20
let M
let bar = divide A M B (${first}.x/90)
let bar = divide A M B (${last}.x/90)`))
        drive(s)
        const laws = s.laws.active().filter(law => law.feature === 'affine')
        assert.equal(laws.length, 1)
        assert.deepEqual(laws[0].expression.live.readIds(), [h.children.get(last).id])
        const change = s.requestMotion(h.children.get('M'), at(30), s.motionRevision, 'world')
        assert.equal(change.kind, last === 'B' ? 'refuse' : 'accept')
    }
})

test('A -> B -> A replacement invalidates earlier live support witness', () => {
    const s = buildWorld()
    const run = expr => {
        const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmp -20
let M
let bar = divide A M B (${expr})`))
        drive(s)
        return h
    }
    run('B.x/90')
    const firstLive = s.laws.active().find(l => l.feature === 'affine').expression.live
    assert.equal(firstLive.current(), true)
    run('C.x/90')
    assert.equal(firstLive.current(), false)
    const h = run('B.x/90')
    assert.equal(firstLive.current(), false)
    const thirdLive = s.laws.active().find(l => l.feature === 'affine').expression.live
    assert.equal(thirdLive.current(), true)
    assert.equal(s.requestMotion(h.children.get('M'), at(30), s.motionRevision, 'world').kind, 'refuse')
})

test('a hand drag into an undefined ratio refuses before travel', () => {
    const w = play(ratio.replace('k*','q*'), '((B.x-30)/(B.x-60))', 90)
    assert.equal(w.move('B',60), 'refuse')
    near(w.position('B'), [90,0,0])
    near(w.position('M'), [180,0,0])
    assert.equal(w.laws().length, 1)
    assert.deepEqual(w.s.errors, [])

    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
let B=(90,0)
jmp 90
let C
jmpto 180 0
let M
let figure = divide A M B ((C.x-30)/(C.x-60))`))
    drive(s)
    const r = s.requestMotion(host.children.get('C'), at(60, 0), s.motionRevision, 'world')
    assert.equal(r.kind, 'refuse')
    near(worldOf(host.children.get('C')), [90,0,0])
    near(worldOf(host.children.get('M')), [180,0,0])
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
    assert.deepEqual(s.errors, [])
})

test('an independent non-hand source hitting an undefined ratio withdraws its row and recovers', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const make = d => `${divide}
let A=(0,0)
let B=(90,0)
let M
let d=${d}
let figure = divide A M B ((d-30)/(d-60))`
    let host = s.hotSwapChild('host', fork('host', make(90)))
    drive(s)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
    near(worldOf(host.children.get('M')), [180,0,0])

    host = s.hotSwapChild('host', fork('host', make(60)))
    drive(s)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 0)
    assert.match(s.errors[0].message, /finite|zero/)

    host = s.hotSwapChild('host', fork('host', make(120)))
    drive(s)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
    assert.deepEqual(s.errors, [])
    near(worldOf(host.children.get('M')), [135,0,0])
})

test('coupled live ratio publishes once with no phantom intermediate on watches or traces', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let t = trace B
let figure = divide A M B (B.x/90)`))
    drive(s)
    const B = host.children.get('B'), M = host.children.get('M')
    const seenM = []
    B.transform.watch('cut1', () => seenM.push(worldOf(M)[0]))
    M.transform.watch('cut1', () => seenM.push(worldOf(M)[0]))
    const r = s.requestMotion(B, at(60, 0), s.motionRevision, 'world')
    assert.equal(r.kind, 'accept')
    assert.ok(seenM.length > 0)
    assert.ok(seenM.every(x => Math.abs(x - 40) < 1e-9))
    const countBeforeTick = seenM.length
    for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
    assert.equal(seenM.length, countBeforeTick)
    assert.equal(host.children.get('figure').runIncarnation, 2)
    B.transform.unwatch('cut1')
    M.transform.unwatch('cut1')
})

test('M.x/90 leaves B untouched with empty trace and supports m=0 free branch and recovery', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 90
let B
jmpto 10 0
let M
let t = trace B
let figure = divide A M B (M.x/90)`))
    drive(s)
    const B = host.children.get('B'), M = host.children.get('M')
    let bFires = 0
    B.transform.watch('cut1', () => { bFires++ })
    const r1 = s.requestMotion(M, at(20, 0), s.motionRevision, 'world')
    assert.equal(r1.kind, 'accept')
    near(worldOf(B), [90,0,0])
    near(worldOf(M), [20,0,0])
    assert.equal(bFires, 0)
    assert.equal(s.readScalar('t').value.runs.length, 0)
    for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
    assert.equal(bFires, 0)
    assert.equal(s.readScalar('t').value.runs.length, 0)

    const r2 = s.requestMotion(M, at(0, 0), s.motionRevision, 'world')
    assert.equal(r2.kind, 'accept')
    near(worldOf(B), [90,0,0])
    assert.equal(bFires, 0)
    assert.equal(s.readScalar('t').value.runs.length, 0)
    for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)

    const r3 = s.requestMotion(B, at(150, 0), s.motionRevision, 'world')
    assert.equal(r3.kind, 'accept')
    near(worldOf(B), [150,0,0])
    near(worldOf(M), [0,0,0])
    for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)

    const r4 = s.requestMotion(M, at(10, 0), s.motionRevision, 'world')
    assert.equal(r4.kind, 'accept')
    near(worldOf(M), [10,0,0])
    near(worldOf(B), [90,0,0])
    B.transform.unwatch('cut1')
})

test('constant expressions reading a participant and orthogonal axis reads', () => {
    const c1 = play(ratio.replace('k*','q*'), '((B.x-B.x)+1/3)')
    assert.equal(c1.move('M', 20), 'accept')
    near(c1.position('B'), [60,0,0])

    const c2 = play(ratio.replace('k*','q*'), '(B.x/B.x/3)')
    assert.equal(c2.move('M', 20), 'accept')
    near(c2.position('B'), [60,0,0])
    assert.equal(c2.move('B', 0), 'refuse')
    near(c2.position('B'), [60,0,0])

    const c3 = play(ratio.replace('k*','q*'), '(B.x/B.x/2)')
    assert.equal(c3.move('M', 20), 'accept')
    near(c3.position('B'), [40,0,0])
    assert.equal(c3.move('M', 0), 'refuse')
    near(c3.position('B'), [40,0,0])
    near(c3.position('M'), [20,0,0])

    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmpto 30 9
let B
jmpto 13 3.9
let M
let figure = divide A M B (B.y/90+1/3)`))
    drive(s)
    const B = host.children.get('B'), M = host.children.get('M')
    const r = s.requestMotion(M, at(26, 3.9), s.motionRevision, 'world')
    assert.equal(r.kind, 'accept')
    near(worldOf(B), [60, 9, 0])
    assert.equal(worldOf(B)[1], 9)
})

test('two consecutive hand requests before any tick and ink figure drain cleanly', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `def divideInk a m b k do
  let m.position-a.position = k*(b.position-a.position)
  fd 10
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let figure = divideInk A M B (B.x/90)`))
    drive(s)
    const B = host.children.get('B'), M = host.children.get('M')
    assert.equal(s.requestMotion(B, at(60, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(B), [60,0,0])
    near(worldOf(M), [40,0,0])
    assert.equal(s.requestMotion(B, at(90, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(B), [90,0,0])
    near(worldOf(M), [90,0,0])
    let fires = 0
    B.transform.watch('cut1', () => { fires++ })
    M.transform.watch('cut1', () => { fires++ })
    for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
    assert.equal(fires, 0)
    assert.equal(host.children.get('figure').runIncarnation, 2)
    near(worldOf(B), [90,0,0])
    near(worldOf(M), [90,0,0])
    B.transform.unwatch('cut1')
    M.transform.unwatch('cut1')
})

test('initial unsatisfied live affine installation holds read frame or reports unresolved', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let figure = divide A M B (M.x/90)`))
    drive(s1)
    assert.deepEqual(s1.errors, [])
    near(worldOf(h1.children.get('M')), [10,0,0])
    near(worldOf(h1.children.get('B')), [90,0,0])
    assert.equal(h1.children.get('figure').runIncarnation, 1)

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    s2.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
let B=(30,0)
jmpto 10 0
let M
let figure = divide A M B (M.x/90)`))
    drive(s2)
    assert.equal(s2.laws.active().filter(l => l.feature === 'affine').length, 0)
})

test('a second live affine law reading a moved follower updates coherently or refuses', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let C=(90,0)
jmpto 30 0
let N
let fig1 = divide A M B (1/3)
let fig2 = divide A N C (B.x/90)`))
    drive(s1)
    const r1 = s1.requestMotion(h1.children.get('M'), at(20, 0), s1.motionRevision, 'world')
    assert.equal(r1.kind, 'accept')
    near(worldOf(h1.children.get('B')), [60,0,0])
    near(worldOf(h1.children.get('N')), [60,0,0])

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let C=(90,0)
let N=(30,0)
let fig1 = divide A M B (1/3)
let fig2 = divide A N C (B.x/90)`))
    drive(s2)
    const r2 = s2.requestMotion(h2.children.get('M'), at(20, 0), s2.motionRevision, 'world')
    assert.equal(r2.kind, 'refuse')
    near(worldOf(h2.children.get('B')), [30,0,0])
    near(worldOf(h2.children.get('M')), [10,0,0])
})

test('inline affine law and plain recipe call stay captured', () => {
    for (const stmt of [
        'let M.position-A.position = r*(B.position-A.position)',
        'divide A M B r',
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r=B.x/90
${stmt}`))
        drive(s)
        const r = s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world')
        assert.equal(r.kind, 'accept')
        near(worldOf(h.children.get('M')), [20,0,0])
        for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
        near(worldOf(h.children.get('M')), [20,0,0])
    }
})

test('same-installed-figure non-hand driven source withdraws on pole and recovers', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
let B=(90,0)
let M
jmpto 90 0
let C
let figure = divide A M B ((C.x-30)/(C.x-60))
wait 1
as C do
  jmpto 60 0
end
wait 1
as C do
  jmpto 120 0
end`))
    s.tick(0)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
    assert.equal(h.children.get('figure').runIncarnation, 1)
    near(worldOf(h.children.get('M')), [180,0,0])

    for (let i = 1; i <= 3; i++) s.tick(i * 1500)
    assert.equal(h.children.get('figure').runIncarnation, 2)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 0)
    assert.match(s.errors[0].message, /finite|zero/)

    for (let i = 4; i <= 6; i++) s.tick(i * 1500)
    assert.equal(h.children.get('figure').runIncarnation, 3)
    assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
    assert.deepEqual(s.errors, [])
    near(worldOf(h.children.get('M')), [135,0,0])
})

test('live ratio arithmetic exceptions refuse cleanly without escaping requestMotion', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `def rig a m b q do
  let m.position-a.position = (b.position-a.position)/q
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
jmpto 90 0
let C
let fig = rig A M B (C.x/30)`))
    drive(s1)
    assert.equal(s1.requestMotion(h1.children.get('C'), at(0, 0), s1.motionRevision, 'world').kind, 'refuse')
    near(worldOf(h1.children.get('C')), [90,0,0])

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `def rig a m b q do
  let m.position-a.position = (q*q)*(b.position-a.position)/2700
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
jmpto 30 0
let C
let fig = rig A M B C.x`))
    drive(s2)
    assert.equal(s2.requestMotion(h2.children.get('C'), at(1e185, 0), s2.motionRevision, 'world').kind, 'refuse')
    near(worldOf(h2.children.get('C')), [30,0,0])
})

test('derived body reading supplied facet stays live while outer captured scalar stays sampled', () => {
    for (const def of [
        `def rig a m b do
  let k = b.x/90
  let m.position-a.position = k*(b.position-a.position)
end`,
        `${divide}
def rig a m b do
  divide a m b (b.x/90)
end`,
        `fn f[t] t*B.x/90
def rig a m b do
  let k = f[1]
  let m.position-a.position = k*(b.position-a.position)
end`,
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
${def}
let fig = rig A M B`))
        drive(s)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
        near(worldOf(h.children.get('M')), [40,0,0])
        for (let i = 0; i < 4; i++) s.tick((s.lastTickTime ?? 0) + 1)
        near(worldOf(h.children.get('M')), [40,0,0])
    }

    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r = B.x/90
def rig a m b do
  let m.position-a.position = r*(b.position-a.position)
end
let fig = rig A M B`))
    drive(s)
    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(h.children.get('M')), [20,0,0])
    for (let i = 0; i < 4; i++) s.tick((s.lastTickTime ?? 0) + 1)
    near(worldOf(h.children.get('M')), [20,0,0])
})

test('chained local aliases and captured scalar products remain projectable', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `def rig a m b q do
  let t = q
  let k = t
  let m.position-a.position = k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
jmpto 30 0
let C
let fig = rig A M B (C.x/90)`))
    drive(s1)
    const live1 = s1.laws.active().find(l => l.feature === 'affine').expression.live
    assert.equal(live1.unprojectable, false)
    assert.deepEqual(live1.readIds(), [h1.children.get('C').id])
    assert.equal(s1.requestMotion(h1.children.get('C'), at(60, 0), s1.motionRevision, 'world').kind, 'accept')
    const bx = worldOf(h1.children.get('B'))[0], mx = worldOf(h1.children.get('M'))[0]
    assert.ok(Math.abs(mx - (2 / 3) * bx) < 1e-6)

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
def rig a m b q do
  let r = 2
  let k = q*r
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B (B.x/180)`))
    drive(s2)
    const live2 = s2.laws.active().find(l => l.feature === 'affine').expression.live
    assert.equal(live2.unprojectable, false)
    assert.equal(s2.requestMotion(h2.children.get('B'), at(60, 0), s2.motionRevision, 'world').kind, 'accept')
    near(worldOf(h2.children.get('M')), [40,0,0])
})

test('equal-value support replacement refreshes live support without oscillation', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
jmpto 30 0
let C
let r = B.x/90
let fig = divide A M B r
let r = C.x/90`))
    drive(s1)
    s1.tick(1)
    const law1 = s1.laws.active().find(l => l.feature === 'affine')
    assert.equal(law1.expression.live.current(), true)
    assert.deepEqual(law1.expression.live.readIds(), [h1.children.get('C').id])
    const run1 = h1.children.get('fig').runIncarnation
    for (let i = 0; i < 9; i++) s1.tick((s1.lastTickTime ?? 0) + 1)
    assert.equal(h1.children.get('fig').runIncarnation, run1)

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `fn f[t] t/90
${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = divide A M B f[B.x]
fn f[t] t/90 + 0`))
    drive(s2)
    s2.tick(1)
    const law2 = s2.laws.active().find(l => l.feature === 'affine')
    assert.equal(law2.expression.live.current(), true)
    const run2 = h2.children.get('fig').runIncarnation
    for (let i = 0; i < 9; i++) s2.tick((s2.lastTickTime ?? 0) + 1)
    assert.equal(h2.children.get('fig').runIncarnation, run2)
    assert.equal(s2.requestMotion(h2.children.get('B'), at(60, 0), s2.motionRevision, 'world').kind, 'accept')
    near(worldOf(h2.children.get('M')), [40,0,0])
})

test('reentrant motion or law mutation inside motionValidate fails CAS as stale', () => {
    let reentered = false
    let Bref
    const s1 = buildWorld({
        trace: true,
        clock: () => 0,
        validate() {
            if (!reentered && Bref) {
                reentered = true
                s1.requestMotion(Bref, at(45, 0), s1.motionRevision, 'world')
            }
            return true
        },
    })
    const h1 = s1.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = divide A M B (B.x/90)`))
    drive(s1)
    Bref = h1.children.get('B')
    assert.equal(s1.requestMotion(Bref, at(60, 0), s1.motionRevision, 'world').kind, 'stale')
    near(worldOf(Bref), [45,0,0])
    near(worldOf(h1.children.get('M')), [22.5,0,0])

    let mutated = false
    let ready = false
    const s2 = buildWorld({
        trace: true,
        clock: () => 0,
        validate() {
            if (ready && !mutated) {
                mutated = true
                const existing = s2.laws.active().find(l => l.feature === 'affine')
                if (existing) s2.laws.apply(existing)
            }
            return true
        },
    })
    const h2 = s2.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = divide A M B (B.x/90)`))
    drive(s2)
    ready = true
    assert.equal(s2.requestMotion(h2.children.get('B'), at(60, 0), s2.motionRevision, 'world').kind, 'stale')
    near(worldOf(h2.children.get('B')), [30,0,0])
    near(worldOf(h2.children.get('M')), [10,0,0])
})

test('curved live affine paths record discrete visits instead of an invented straight chord', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmpto 30 30
let B
jmpto 10 10
let M
let trail = trace M
let fig = divide A M B (B.x*B.x/2700)`))
    drive(s)
    assert.equal(s.requestMotion(h.children.get('B'), at(-30, 30), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    const dragRuns = s.readScalar('trail').value.runs
    assert.equal(dragRuns.length, 2)
    assert.deepEqual(dragRuns.map(r => r.length), [1, 1])

    assert.equal(s.requestMotion(h.children.get('B'), at(30, 30), s.motionRevision, 'world').kind, 'accept')
    const allRuns = s.readScalar('trail').value.runs
    assert.ok(allRuns.every(r => r.length === 1))
})

test('deeply forwarded live affine support walks in linear DAG time', () => {
    const lines = [
        'def l0 a m b q do',
        '  let m.position-a.position = q*(b.position-a.position)',
        'end',
    ]
    for (let i = 1; i <= 15; i++) {
        lines.push(`def l${i} a m b q do`, `  l${i - 1} a m b (q*1)`, 'end')
    }
    lines.push('let A=(0,0)', 'jmp 30', 'let B', 'jmpto 10 0', 'let M', 'let fig = l15 A M B (B.x/90)')
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', lines.join('\n')))
    drive(s)
    const t0 = performance.now()
    const law = s.laws.active().find(l => l.feature === 'affine')
    assert.equal(law.expression.live.current(), true)
    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
    assert.ok(performance.now() - t0 < 250)
    near(worldOf(h.children.get('M')), [40,0,0])
})

test('shared fixed frame does not join independent islands across a stale live figure', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
jmpto 30 0
let D
jmpto 10 0
let N
let r = B.x/90
let fig1 = divide A M B r
let r = 1/3
let N.position-A.position = (1/3)*(D.position-A.position)`))
    drive(s)
    const live = s.laws.active().find(l => l.feature === 'affine' && l.expression.live).expression.live
    assert.equal(live.current(), false)
    assert.equal(s.requestMotion(h.children.get('D'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(h.children.get('N')), [20,0,0])
    near(worldOf(h.children.get('M')), [10,0,0])
})

test('private witness live affine does not fire a duplicate watch on tick rebuild', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  let h
  let h.position-a.position = (1/3)*(b.position-a.position)
  let m.position-a.position = q*(h.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 5 0
let M
let fig = rig A M B (B.x/60)`))
    drive(s)
    const M = h.children.get('M'), B = h.children.get('B')
    const seen = []
    M.transform.watch('pw', () => seen.push(worldOf(M)[0]))
    assert.equal(s.requestMotion(B, at(60, 0), s.motionRevision, 'world').kind, 'accept')
    const after60 = seen.length
    for (let i = 0; i < 4; i++) s.tick((s.lastTickTime ?? 0) + 1)
    assert.equal(seen.length, after60)
    assert.equal(s.requestMotion(B, at(120, 0), s.motionRevision, 'world').kind, 'accept')
    const after120 = seen.length
    for (let i = 0; i < 4; i++) s.tick((s.lastTickTime ?? 0) + 1)
    assert.equal(seen.length, after120)
    M.transform.unwatch('pw')
})

test('custom motionAdmission supplying a valid live affine pose is certified and accepted', () => {
    let Bref, Mref
    const s = buildWorld({
        trace: true,
        clock: () => 0,
        admit(req) {
            if (req.frame === Bref) {
                return {
                    accepted: true,
                    transform: at(60, 0),
                    component: [{ frame: Mref, transform: at(40, 0) }],
                }
            }
            return { accepted: true, transform: req.requested }
        },
    })
    const h = s.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = divide A M B (B.x/90)`))
    drive(s)
    Bref = h.children.get('B')
    Mref = h.children.get('M')
    assert.equal(s.requestMotion(Bref, at(60, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(Mref), [40,0,0])
})

test('fn redefinition through a scalar alias refreshes projection and settles in one rebuild', () => {
    for (const [body, expectedM] of [['t/90+0', 40], ['t/90*2', 80]]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `fn f[t] t/90
${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let v = f[B.x]
let fig = divide A M B v
fn f[t] ${body}`))
        drive(s)
        for (let i = 0; i < 12; i++) s.tick((s.lastTickTime ?? 0) + 1)
        const law = s.laws.active().find(l => l.feature === 'affine')
        assert.equal(h.children.get('fig').runIncarnation, 2)
        assert.equal(law.expression.live.current(), true)
        assert.equal(s.readouts.hasPending(), false)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
        near(worldOf(h.children.get('M')), [expectedM, 0, 0])
    }
})

test('unrelated structure changes do not strip nested figure liveness', () => {
    for (const tail of ['let R=(C.x,0)', 'let other=C.x/90\nlet other=1']) {
        for (const expr of ['q', '(q*1)']) {
            const s = buildWorld({ trace: true, clock: () => 0 })
            const h = s.hotSwapChild('host', fork('host', `${divide}
def rig a m b q do
  let inner = divide a m b ${expr}
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig = rig A M B (B.x/90)
${tail}`))
            drive(s)
            s.tick((s.lastTickTime ?? 0) + 1)
            assert.equal(h.children.get('fig').children.get('inner').runIncarnation, 1)
            const law = s.laws.active().find(l => l.feature === 'affine')
            assert.ok(law.expression.live)
            assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
            near(worldOf(h.children.get('M')), [40, 0, 0])
            s.tick((s.lastTickTime ?? 0) + 1)
            near(worldOf(h.children.get('M')), [40, 0, 0])
        }
    }
})

test('pre-drain support redirection refuses moved target without travel while leaving unrelated island free', () => {
    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let r = B.x/90
let fig = divide A M B r
let r = (C.x-30)/(C.x-60)+1/3
let trail = trace C`))
    drive(s1)
    assert.equal(s1.requestMotion(h1.children.get('C'), at(60, 0), s1.motionRevision, 'world').kind, 'stale')
    near(worldOf(h1.children.get('C')), [30, 0, 0])
    assert.deepEqual(s1.readScalar('trail').value.runs, [])
    s1.tick((s1.lastTickTime ?? 0) + 1)
    assert.equal(s1.requestMotion(h1.children.get('C'), at(60, 0), s1.motionRevision, 'world').kind, 'refuse')
    near(worldOf(h1.children.get('C')), [30, 0, 0])

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
jmpto 30 0
let D
jmpto 10 0
let N
let N.position-A.position = (1/3)*(D.position-A.position)
let r = B.x/90
let fig = divide A M B r
let r = C.x/90`))
    drive(s2)
    assert.equal(s2.requestMotion(h2.children.get('C'), at(60, 0), s2.motionRevision, 'world').kind, 'stale')
    assert.equal(s2.requestMotion(h2.children.get('D'), at(60, 0), s2.motionRevision, 'world').kind, 'accept')
    near(worldOf(h2.children.get('N')), [20, 0, 0])
})

test('local alias retargeting inside figure body is detected as unprojectable', () => {
    for (const body of [
        'let t=q\n  let k=t\n  let t=1/3\n  let m.position-a.position=k*(b.position-a.position)',
        'let k=q\n  let q=1\n  let m.position-a.position=k*(b.position-a.position)',
        'let t=q\n  let k=t\n  let t=c.x/90\n  let m.position-a.position=k*(b.position-a.position)',
        'let t=1/3\n  let k=t\n  let t=q\n  let m.position-a.position=k*(b.position-a.position)',
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b c q do
  ${body}
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig = rig A M B C (B.x/90)`))
        drive(s)
        const law = s.laws.active().find(l => l.feature === 'affine')
        assert.equal(law.expression.live.unprojectable, true)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get('B')), [30, 0, 0])
    }
})

test('mixed sampled body dependencies inside a live figure are unprojectable and do not oscillate', () => {
    for (const body of [
        'let k=q+0*random\n  let m.position-a.position=k*(b.position-a.position)',
        'let k=q*random\n  let m.position-a.position=k*(b.position-a.position)',
        'let m.position-a.position=(q+0*random)*(b.position-a.position)',
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${body}
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`))
        drive(s)
        const law = s.laws.active().find(l => l.feature === 'affine')
        assert.equal(law.expression.live.unprojectable, true)
        const b0 = worldOf(h.children.get('B'))
        const m0 = worldOf(h.children.get('M'))
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get('B')), b0)
        near(worldOf(h.children.get('M')), m0)
    }
})

test('support and currency follow shared uses once, without conflating different pairs', () => {
    let comparisons = 0, checks = 0
    const leaf = () => ({
        ...constantUse(1),
        current() { checks++; return true },
        sameSupport(other) { comparisons++; return other.initialReading.value === 1 },
    })
    const join = (left, right) => {
        const children = ['a', 'b'].map(value => ({ type: 'operand', value, children: [] }))
        const tree = { type: 'operator', value: '+', children }
        const sources = [left, right].map(use => ({ kind: 'use', use }))
        const calc = { ...tree, children: children.map((node, i) => ({ ...node, source: sources[i] })) }
        return makeUse('a+b', { reads: { tree, calc, sources }, value: 2 }, {})
    }
    const diamond = () => {
        let a = leaf(), b = leaf()
        for (let i = 0; i < 14; i++) [a, b] = [join(a, b), join(a, b)]
        return a
    }
    const a = diamond(), b = diamond()
    assert.equal(a.current(), true)
    assert.equal(a.sameSupport(b), true)
    assert.ok(comparisons > 0 && comparisons <= 4, String(comparisons))
    assert.ok(checks > 0 && checks <= 4, String(checks))
    assert.equal(join(a, a).sameSupport(join(b, constantUse(2))), false)
})

test('nested sampled arguments inside a live figure preserve parent dependencies while top-level sampled stays held', () => {
    for (const [innerArg, outerArg, target] of [
        ['(q+0*random)', '(B.x/90)', 'B'],
        ['(b.x/90+0*random)', '1', 'B'],
        ['(q+0*random)', '((C.x-30)/(C.x-60)+1/3)', 'C'],
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${divide}
def rig a m b q do
  let inner = divide a m b ${innerArg}
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig = rig A M B ${outerArg}
let trail = trace ${target}`))
        drive(s)
        const law = s.laws.active().find(l => l.feature === 'affine')
        assert.ok(law.expression.live)
        assert.equal(law.expression.live.unprojectable, true)
        assert.equal(s.requestMotion(h.children.get(target), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get(target)), [30, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        s.tick((s.lastTickTime ?? 0) + 1)
        assert.equal(s.errors.length, 0)
    }

    const ctrl = buildWorld({ trace: true, clock: () => 0 })
    const hc = ctrl.hotSwapChild('host', fork('host', `${divide}
def rig a m b q do
  let inner = divide a m b q
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90+0*random)`))
    drive(ctrl)
    assert.equal(ctrl.requestMotion(hc.children.get('B'), at(60, 0), ctrl.motionRevision, 'world').kind, 'accept')
    near(worldOf(hc.children.get('M')), [20, 0, 0])
    ctrl.tick((ctrl.lastTickTime ?? 0) + 1)
    assert.equal(hc.children.get('fig').runIncarnation, 1)
    near(worldOf(hc.children.get('M')), [20, 0, 0])
})

test('local alias retargeting preserves replacement dependency frames', () => {
    for (const [body, qExpr] of [
        ['let t=q\n  let k=t\n  let t=(c.x-30)/(c.x-60)+1/3\n  let m.position-a.position=k*(b.position-a.position)', 'B.x/90'],
        ['let t=1/3\n  let k=t\n  let t=q\n  let m.position-a.position=k*(b.position-a.position)', '(C.x-30)/(C.x-60)+1/3'],
        ['let t=q\n  let k=t\n  let t=c.x/90\n  let m.position-a.position=k*(b.position-a.position)', 'B.x/90'],
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b c q do
  ${body}
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let fig = rig A M B C (${qExpr})
let trail = trace C`))
        drive(s)
        for (let i = 1; i <= 3; i++) s.tick(i)
        const law = s.laws.active().find(l => l.feature === 'affine')
        assert.equal(law.expression.live.unprojectable, true)
        assert.ok(law.expression.live.readIds().includes(h.children.get('C').id))
        assert.equal(s.requestMotion(h.children.get('C'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get('C')), [30, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        s.tick(10)
        assert.equal(s.errors.length, 0)
    }
})

test('sampled-static to live equal-value replacement refreshes support pre-drain and post-drain', () => {
    const ctrl = buildWorld({ trace: true, clock: () => 0 })
    const hc = ctrl.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r = 1/3+0*random
let fig = divide A M B r`))
    drive(ctrl)
    assert.equal(ctrl.requestMotion(hc.children.get('B'), at(60, 0), ctrl.motionRevision, 'world').kind, 'accept')
    near(worldOf(hc.children.get('M')), [20, 0, 0])

    const pole = buildWorld({ trace: true, clock: () => 0 })
    const hp = pole.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let r = 1/3+0*random
let fig = divide A M B r
let r = (C.x-30)/(C.x-60)+1/3
let trail = trace C`))
    drive(pole)
    assert.equal(pole.requestMotion(hp.children.get('C'), at(60, 0), pole.motionRevision, 'world').kind, 'stale')
    near(worldOf(hp.children.get('C')), [30, 0, 0])
    assert.deepEqual(pole.readScalar('trail').value.runs, [])
    for (let i = 1; i <= 5; i++) pole.tick(i)
    assert.equal(hp.children.get('fig').runIncarnation, 2)
    assert.equal(pole.readouts.hasPending(), false)
    assert.equal(pole.requestMotion(hp.children.get('C'), at(60, 0), pole.motionRevision, 'world').kind, 'refuse')
    near(worldOf(hp.children.get('C')), [30, 0, 0])
    assert.deepEqual(pole.readScalar('trail').value.runs, [])

    for (const [body] of [
        ['let r = 1/3+0*random\nlet fig = divide A M B r\nlet r = C.x/90'],
        ['let r = 1/3+0*random\nlet s = r\nlet fig = divide A M B s\nlet r = C.x/90'],
    ]) {
        const live = buildWorld({ trace: true, clock: () => 0 })
        const hl = live.hotSwapChild('host', fork('host', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
${body}`))
        drive(live)
        for (let i = 1; i <= 5; i++) live.tick(i)
        assert.equal(hl.children.get('fig').runIncarnation, 2)
        assert.equal(live.requestMotion(hl.children.get('C'), at(60, 0), live.motionRevision, 'world').kind, 'accept')
        const m1 = worldOf(hl.children.get('M'))
        near(m1, [220 / 13, 0, 0])
        live.tick(10)
        near(worldOf(hl.children.get('M')), m1)
    }
})

test('fn transition from pure to sampled inside a figure preserves parent dependency without drift', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `${divide}
def rig a m b q do
  fn f[t] t
  let inner = divide a m b (f[q])
  fn f[t] t+0*random
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`))
    drive(s)
    for (let i = 1; i <= 5; i++) s.tick(i)
    assert.equal(s.readouts.hasPending(), false)
    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
    near(worldOf(h.children.get('B')), [30, 0, 0])
})

test('a paired diamond reads a shared facet once per interpretation and per configuration', () => {
    const d = 14
    const lines = ['let j0=q', 'let k0=q']
    for (let i = 1; i <= d; i++) {
        lines.push(`let j${i}=(j${i - 1}+k${i - 1})/2`)
        lines.push(`let k${i}=(j${i - 1}+k${i - 1})/2`)
    }
    lines.push(`let m.position-a.position=k${d}*(b.position-a.position)`)
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${lines.join('\n  ')}
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`))
    drive(s)
    const law = s.laws.active().find(l => l.feature === 'affine')
    assert.equal(law.expression.live.unprojectable, false)
    const [factor] = law.expression.live.factors
    assert.deepEqual(factor.readIds(), [h.children.get('B').id])
    for (const x of [30, 60, 30]) {
        let reads = 0
        const poseOf = frame => {
            assert.equal(frame, h.children.get('B'))
            reads++
            return at(x, 0)
        }
        assert.deepEqual(factor.evaluate(poseOf).value, rational(BigInt(x), 90n))
        assert.equal(reads, 1)
        assert.deepEqual(factor.exactAt(poseOf).value, rational(BigInt(x), 90n))
        assert.equal(reads, 2)
    }
    assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
    near(worldOf(h.children.get('M')), [40, 0, 0])
})

test('a closed figure holds captured values, but a replaced binding retires the installation', () => {
    const base = `let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`
    for (const [body, arg, extra, expected, tail = ''] of [
        ['let k=q*r\n  let m.position-a.position=k*(b.position-a.position)', '(B.x/90)', 'let r=B.x/30', 40],
        ['let k=r/3\n  let m.position-a.position=k*(b.position-a.position)', '(B.x/90)', 'let r=B.x/30', 20],
        ['let m.position-a.position=r*(b.position-a.position)', '(B.x/90)', 'let r=B.x/90', 20],
        ['let k=(q-30)/(q-r)+1/3\n  let m.position-a.position=k*(b.position-a.position)', 'B.x', 'let r=0', null, '\nlet r=60'],
        ['let k=q*r\n  let m.position-a.position=k*(b.position-a.position)', '(B.x/90)', 'let r=1', null, '\nlet r=1'],
        ['let k=r/3\n  let m.position-a.position=k*(b.position-a.position)', '(B.x/90)', 'let r=1', null, '\nlet r=2'],
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${base}
def rig a m b q do
  ${body}
end
${extra}
let fig = rig A M B ${arg}${tail}`))
        drive(s)
        for (let i = 1; i <= 4; i++) s.tick(i)
        const watches = []
        h.children.get('M').transform.watch('capture', () => watches.push(worldOf(h.children.get('M'))[0]))
        const res = s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world')
        assert.equal(res.kind, expected == null ? 'stale' : 'accept', body + tail)
        const answer = () => {
            assert.equal(h.children.get('fig').error, null)
            near(worldOf(h.children.get('B')), [expected == null ? 30 : 60, 0, 0])
            near(worldOf(h.children.get('M')), [expected ?? 10, 0, 0])
            assert.equal(watches.length, expected == null ? 0 : 1)
        }
        answer()
        for (let i = 5; i <= 8; i++) { s.tick(i); answer() }
    }

    const sStatic = buildWorld({ trace: true, clock: () => 0 })
    const hStatic = sStatic.hotSwapChild('host', fork('host', `${base}
let r = 2
def rig a m b do
  let k = r/6
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B`))
    drive(sStatic)
    assert.equal(sStatic.requestMotion(hStatic.children.get('B'), at(60, 0), sStatic.motionRevision, 'world').kind, 'accept')
    near(worldOf(hStatic.children.get('M')), [20, 0, 0])
    sStatic.tick(1)
    near(worldOf(hStatic.children.get('M')), [20, 0, 0])

    const sDisjoint = buildWorld({ trace: true, clock: () => 0 })
    const hDisjoint = sDisjoint.hotSwapChild('host', fork('host', `${base}
let r = B.x/30
def rig a m b q do
  let k = r/3
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B (C.x/90)`))
    drive(sDisjoint)
    assert.equal(sDisjoint.requestMotion(hDisjoint.children.get('C'), at(60, 0), sDisjoint.motionRevision, 'world').kind, 'accept')
    sDisjoint.tick(1)
    near(worldOf(hDisjoint.children.get('M')), [10, 0, 0])
    assert.equal(sDisjoint.requestMotion(hDisjoint.children.get('B'), at(60, 0), sDisjoint.motionRevision, 'world').kind, 'accept')
    near(worldOf(hDisjoint.children.get('M')), [20, 0, 0])
    sDisjoint.tick(2)
    near(worldOf(hDisjoint.children.get('M')), [20, 0, 0])
})

test('plain helper writing frame-local let updates the enclosing figure binding authority', () => {
    const base = `let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`

    const s1 = buildWorld({ trace: true, clock: () => 0 })
    const h1 = s1.hotSwapChild('host', fork('host', `${base}
def other d do
  let k = (d.x-30)/(d.x-60)+1/3
end
def rig a m b c q do
  let k = q
  other c
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B C (B.x/90)
let trail = trace C`))
    drive(s1)
    for (let i = 1; i <= 4; i++) s1.tick(i)
    const live1 = s1.laws.active().find(l => l.feature === 'affine').expression.live
    assert.equal(live1.current(), true)
    assert.deepEqual(live1.readIds(), [h1.children.get('C').id])
    assert.equal(s1.requestMotion(h1.children.get('C'), at(60, 0), s1.motionRevision, 'world').kind, 'refuse')
    s1.tick(5)
    assert.equal(h1.children.get('fig').error, null)
    assert.equal(s1.laws.active().some(l => l.feature === 'affine'), true)

    const s2 = buildWorld({ trace: true, clock: () => 0 })
    const h2 = s2.hotSwapChild('host', fork('host', `${base}
def other d do
  let k = 1/3
end
def rig a m b c q do
  let k = q
  other c
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B C (B.x/90)`))
    drive(s2)
    for (let i = 1; i <= 4; i++) s2.tick(i)
    assert.equal(s2.requestMotion(h2.children.get('B'), at(60, 0), s2.motionRevision, 'world').kind, 'accept')
    near(worldOf(h2.children.get('M')), [20, 0, 0])
    s2.tick(5)
    near(worldOf(h2.children.get('M')), [20, 0, 0])

    for (const rhs of ['(d.x-30)/(d.x-60)+1/3', '1/3']) {
        const s3 = buildWorld({ trace: true, clock: () => 0 })
        const h3 = s3.hotSwapChild('host', fork('host', `${base}
def other d do
  let t = ${rhs}
end
def rig a m b c q do
  let t = q
  let k = t
  other c
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B C (B.x/90)`))
        drive(s3)
        for (let i = 1; i <= 4; i++) s3.tick(i)
        const mover = rhs === '1/3' ? 'B' : 'C'
        assert.equal(s3.requestMotion(h3.children.get(mover), at(60, 0), s3.motionRevision, 'world').kind, 'unresolved')
        s3.tick(5)
        assert.equal(h3.children.get('fig').error, null)
    }

    const s4 = buildWorld({ trace: true, clock: () => 0 })
    const h4 = s4.hotSwapChild('host', fork('host', `${base}
def other val do
  let k = val
end
def rig a m b q do
  other q
  let m.position-a.position = k*(b.position-a.position)
end
let fig = rig A M B (B.x/90)`))
    drive(s4)
    assert.equal(s4.requestMotion(h4.children.get('B'), at(60, 0), s4.motionRevision, 'world').kind, 'accept')
    near(worldOf(h4.children.get('M')), [40, 0, 0])
    s4.tick(1)
    near(worldOf(h4.children.get('M')), [40, 0, 0])
})

test('equal-dependency static-to-static captured value changes refresh readout projections and producers', () => {
    const base = `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`

    for (const setup of [
        `let r = 0+0*random\nlet v = (C.x-30)/(C.x-r)+1/3\nlet fig = divide A M B v\nlet r = 60+0*random\nlet trail = trace C`,
        `let r = 0+0*random\nlet fig = divide A M B ((C.x-30)/(C.x-r)+1/3)\nlet r = 60+0*random\nlet trail = trace C`,
        `fn f[t] (t-30)/(t-r)+1/3\nlet r = 0+0*random\nlet fig = divide A M B f[C.x]\nlet r = 60+0*random\nlet trail = trace C`,
        `let r = 0+0*random\nlet v1 = (C.x-30)/(C.x-r)+1/3\nlet v2 = v1\nlet fig = divide A M B v2\nlet r = 60+0*random\nlet trail = trace C`,
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${base}\n${setup}`))
        drive(s)
        for (let i = 1; i <= 4; i++) s.tick(i)
        assert.equal(s.readouts.hasPending(), false)
        const live = s.laws.active().find(l => l.feature === 'affine').expression.live
        assert.equal(live.current(), true)
        assert.equal(s.requestMotion(h.children.get('C'), at(60, 0), s.motionRevision, 'world').kind, 'refuse')
        s.tick(5)
        assert.equal(h.children.get('fig').error, null)
        assert.equal(s.laws.active().some(l => l.feature === 'affine'), true)
    }

    const sCtrl = buildWorld({ trace: true, clock: () => 0 })
    const hCtrl = sCtrl.hotSwapChild('host', fork('host', `${base}
let r = 1+0*random
let v = r*(B.x-30)/90+1/3
let fig = divide A M B v
let r = 2+0*random`))
    drive(sCtrl)
    for (let i = 1; i <= 4; i++) sCtrl.tick(i)
    assert.equal(sCtrl.requestMotion(hCtrl.children.get('B'), at(60, 0), sCtrl.motionRevision, 'world').kind, 'accept')
    near(worldOf(hCtrl.children.get('M')), [60, 0, 0])
    sCtrl.tick(5)
    near(worldOf(hCtrl.children.get('M')), [60, 0, 0])

    const sNoChurn = buildWorld({ trace: true, clock: () => 0 })
    const hNoChurn = sNoChurn.hotSwapChild('host', fork('host', `${base}
let r = 1+0*random
let v = r*(B.x-30)/90+1/3
let fig = divide A M B v
let trail = trace B`))
    drive(sNoChurn)
    const runBefore = hNoChurn.children.get('fig').runIncarnation
    for (let i = 1; i <= 4; i++) sNoChurn.tick(i)
    assert.equal(hNoChurn.children.get('fig').runIncarnation, runBefore)
    assert.equal(sNoChurn.laws.active().find(l => l.feature === 'affine').expression.live.current(), true)
    assert.equal(sNoChurn.requestMotion(hNoChurn.children.get('B'), at(60, 0), sNoChurn.motionRevision, 'world').kind, 'accept')
    near(worldOf(hNoChurn.children.get('M')), [40, 0, 0])
})

test('vector and point parameter component extraction preserves live factor projection', () => {
    const base = `let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`

    for (const arg of [
        'B.position',
        '(B.x, B.y)',
        '[B.x, B.y]',
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  let k = q.x/90
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B ${arg}
let trail = trace B`))
        drive(s)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'accept')
        near(worldOf(h.children.get('B')), [60, 0, 0])
        near(worldOf(h.children.get('M')), [40, 0, 0])
        s.tick(1)
        near(worldOf(h.children.get('B')), [60, 0, 0])
        near(worldOf(h.children.get('M')), [40, 0, 0])
    }

    const sTopVec = buildWorld({ trace: true, clock: () => 0 })
    const hTopVec = sTopVec.hotSwapChild('host', fork('host', `def rig a m b q do
  let k = q.x/90
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let v = [B.x, B.y]
let fig = rig A M B v`))
    drive(sTopVec)
    assert.equal(sTopVec.requestMotion(hTopVec.children.get('B'), at(60, 0), sTopVec.motionRevision, 'world').kind, 'accept')
    near(worldOf(hTopVec.children.get('M')), [40, 0, 0])
    sTopVec.tick(1)
    near(worldOf(hTopVec.children.get('M')), [40, 0, 0])

    const sLocalVec = buildWorld({ trace: true, clock: () => 0 })
    const hLocalVec = sLocalVec.hotSwapChild('host', fork('host', `def inner a m b q do
  let k = q.x/90
  let m.position-a.position = k*(b.position-a.position)
end
def outer a m b do
  let v = [b.x, b.y]
  inner a m b v
end
${base}
let fig = outer A M B`))
    drive(sLocalVec)
    assert.equal(sLocalVec.requestMotion(hLocalVec.children.get('B'), at(60, 0), sLocalVec.motionRevision, 'world').kind, 'accept')
    near(worldOf(hLocalVec.children.get('M')), [40, 0, 0])
    sLocalVec.tick(1)
    near(worldOf(hLocalVec.children.get('M')), [40, 0, 0])

    const sPole = buildWorld({ trace: true, clock: () => 0 })
    const hPole = sPole.hotSwapChild('host', fork('host', `def rig a m b q do
  let k = (q.x-30)/(q.x-60)+1/3
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B C.position
let trail = trace C`))
    drive(sPole)
    assert.equal(sPole.requestMotion(hPole.children.get('C'), at(60, 0), sPole.motionRevision, 'world').kind, 'refuse')
    near(worldOf(hPole.children.get('C')), [30, 0, 0])
    assert.deepEqual(sPole.readScalar('trail').value.runs, [])
    sPole.tick(1)
    assert.equal(hPole.children.get('fig').error, null)
    assert.equal(sPole.laws.active().some(l => l.feature === 'affine'), true)
})

test('driven intermediates decline honestly before travel while reversible affine stays projectable', () => {
    const base = `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M`

    for (const setup of [
        `let C = (B.x, 0)\nlet fig = divide A M B (C.x/90)`,
        `let C\nlet C.x = B.x\nlet fig = divide A M B (C.x/90)`,
        `let C\nlet C.position = (B.x, 0)\nlet fig = divide A M B (C.x/90)`,
        `let C = (B.x, 0)\nlet fig = divide A M B ((C.x-30)/(C.x-60)+1/3)`,
        `let D = (B.x, 0)\nlet C = (D.x, 0)\nlet fig = divide A M B (C.x/90)`,
        `jmpto 30 0\nlet C\nlet fig = divide A M B (C.x/90)\nlet C.x = B.x`,
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${base}\n${setup}\nlet trail = trace B`))
        drive(s)
        for (let i = 1; i <= 3; i++) s.tick(i)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get('B')), [30, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        for (let i = 4; i <= 6; i++) s.tick(i)
        near(worldOf(h.children.get('B')), [30, 0, 0])
        assert.equal(h.children.get('fig').error, null)
        assert.equal(s.laws.active().some(l => l.feature === 'affine'), true)
    }

    const sUnrel = buildWorld({ trace: true, clock: () => 0 })
    const hUnrel = sUnrel.hotSwapChild('host', fork('host', `${base}
jmpto 30 0
let D
let C = (D.x, 0)
let fig = divide A M B (C.x/90)`))
    drive(sUnrel)
    for (let i = 1; i <= 3; i++) sUnrel.tick(i)
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('D'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'unresolved')
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('B'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'accept')
    near(worldOf(hUnrel.children.get('B')), [60, 0, 0])
    near(worldOf(hUnrel.children.get('M')), [20, 0, 0])

    const sRev = buildWorld({ trace: true, clock: () => 0 })
    const hRev = sRev.hotSwapChild('host', fork('host', `${base}
jmpto 30 0
let C
let C.position-A.position = B.position-A.position
let fig = divide A M B (C.x/90)`))
    drive(sRev)
    assert.equal(sRev.requestMotion(hRev.children.get('B'), at(60, 0), sRev.motionRevision, 'world').kind, 'accept')
    near(worldOf(hRev.children.get('C')), [60, 0, 0])
    near(worldOf(hRev.children.get('M')), [40, 0, 0])
    sRev.tick(1)
    near(worldOf(hRev.children.get('C')), [60, 0, 0])
    near(worldOf(hRev.children.get('M')), [40, 0, 0])

    const sRevPole = buildWorld({ trace: true, clock: () => 0 })
    const hRevPole = sRevPole.hotSwapChild('host', fork('host', `${base}
jmpto 30 0
let C
let C.position-A.position = B.position-A.position
let fig = divide A M B ((C.x-30)/(C.x-60)+1/3)`))
    drive(sRevPole)
    assert.equal(sRevPole.requestMotion(hRevPole.children.get('B'), at(60, 0), sRevPole.motionRevision, 'world').kind, 'refuse')
    near(worldOf(hRevPole.children.get('B')), [30, 0, 0])
})

test('conditional and loop bindings inside a figure decline before travel while pure drawing branches stay projectable', () => {
    const base = `let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`

    for (const [body, arg, target] of [
        [`let k = q/90\n  when q > 45 do\n    let k = 1\n  end\n  let m.position-a.position = k*(b.position-a.position)`, 'B.x', 'B'],
        [`let k = 1/3\n  when q > 45 do\n    let k = (q-30)/(q-60)\n  end\n  let m.position-a.position = k*(b.position-a.position)`, 'C.x', 'C'],
        [`let k = 1/3\n  when q.x > 45 do\n    let k = 1\n  end\n  let m.position-a.position = k*(b.position-a.position)`, 'C', 'C'],
        [`let m.position-a.position = (1/3)*(b.position-a.position)\n  when q > 45 do\n    let m.position-a.position = 1*(b.position-a.position)\n  end`, 'C.x', 'C'],
        [`let k = 1/3\n  when q > 45 do\n    fd 30\n  end\n  when 1 do\n    let k = 1/3\n  end\n  let m.position-a.position = k*(b.position-a.position)`, 'C.x', 'C'],
        [`let k = 1/3\n  loop (q/30 - 1) do\n    let k = 1\n  end\n  let m.position-a.position = k*(b.position-a.position)`, 'B.x', 'B'],
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${body}
end
${base}
let fig = rig A M B ${arg}
let trail = trace ${target}`))
        drive(s)
        assert.equal(s.requestMotion(h.children.get(target), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get(target)), [30, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        s.tick(1)
        assert.equal(h.children.get('fig').error, null)
        assert.equal(s.laws.active().some(l => l.feature === 'affine'), true)
    }

    const sUnrel = buildWorld({ trace: true, clock: () => 0 })
    const hUnrel = sUnrel.hotSwapChild('host', fork('host', `def rig a m b q do
  let k = 1/3
  when q > 45 do
    let k = (q-30)/(q-60)
  end
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B C.x`))
    drive(sUnrel)
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('B'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'accept')
    near(worldOf(hUnrel.children.get('B')), [60, 0, 0])
    near(worldOf(hUnrel.children.get('M')), [20, 0, 0])

    const sDraw = buildWorld({ trace: true, clock: () => 0 })
    const hDraw = sDraw.hotSwapChild('host', fork('host', `def rig a m b q do
  let k = q/90
  when q > 45 do
    fd 30
  end
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B B.x`))
    drive(sDraw)
    assert.equal(sDraw.requestMotion(hDraw.children.get('B'), at(60, 0), sDraw.motionRevision, 'world').kind, 'accept')
    near(worldOf(hDraw.children.get('B')), [60, 0, 0])
    near(worldOf(hDraw.children.get('M')), [40, 0, 0])
    sDraw.tick(1)
    near(worldOf(hDraw.children.get('B')), [60, 0, 0])
    near(worldOf(hDraw.children.get('M')), [40, 0, 0])
})

test('private derived places and self-reads inside a figure decline before travel without oscillation', () => {
    const base = `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M`

    for (const [body, arg, target] of [
        [`let t = (q, 0)\n  let k = t.x/90\n  let m.position-a.position = k*(b.position-a.position)`, 'B.x', 'B'],
        [`let t = (q, 0)\n  let k = (t.x-30)/(t.x-60)+1/3\n  let m.position-a.position = k*(b.position-a.position)`, 'C.x', 'C'],
        [`jmpto 30 0\n  let t\n  let t.x = q\n  let k = (t.x-30)/(t.x-60)+1/3\n  let m.position-a.position = k*(b.position-a.position)`, 'C.x', 'C'],
        [`jmpto q 0\n  let t\n  let k = t.x/90\n  let m.position-a.position = k*(b.position-a.position)`, 'B.x', 'B'],
        [`jmpto q 0\n  let k = my.x/90\n  let m.position-a.position = k*(b.position-a.position)`, 'B.x', 'B'],
        [`let t = (q, 0)\n  let inner = divide a m b (t.x/90)`, 'B.x', 'B'],
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${body}
end
${base}
let fig = rig A M B ${arg}
let trail = trace ${target}`))
        drive(s)
        for (let i = 1; i <= 3; i++) s.tick(i)
        assert.equal(s.requestMotion(h.children.get(target), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get(target)), [30, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        for (let i = 4; i <= 6; i++) s.tick(i)
        near(worldOf(h.children.get(target)), [30, 0, 0])
        assert.equal(h.children.get('fig').error, null)
        assert.equal(s.laws.active().some(l => l.feature === 'affine'), true)
    }

    const sUnrel = buildWorld({ trace: true, clock: () => 0 })
    const hUnrel = sUnrel.hotSwapChild('host', fork('host', `def rig a m b q do
  let t = (q, 0)
  let k = (t.x-30)/(t.x-60)+1/3
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B C.x`))
    drive(sUnrel)
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('B'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'accept')
    near(worldOf(hUnrel.children.get('M')), [20, 0, 0])

    const sConst = buildWorld({ trace: true, clock: () => 0 })
    const hConst = sConst.hotSwapChild('host', fork('host', `def rig a m b do
  let t = (30, 0)
  let k = t.x/90
  let m.position-a.position = k*(b.position-a.position)
end
${base}
let fig = rig A M B`))
    drive(sConst)
    assert.equal(sConst.requestMotion(hConst.children.get('B'), at(60, 0), sConst.motionRevision, 'world').kind, 'accept')
    near(worldOf(hConst.children.get('M')), [20, 0, 0])
})

test('interleaved driven and reversible dependency chains decline honestly before travel', () => {
    const base = `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M`

    for (const setup of [
        `let F = (B.x, 0)\njmpto 30 0\nlet C\nlet C.position-A.position = F.position-A.position\nlet fig = divide A M B (C.x/90)`,
        `let F = (B.x, 0)\njmpto 30 0\nlet C\nlet C.position-A.position = F.position-A.position\nlet fig = divide A M B ((C.x-30)/(C.x-60)+1/3)`,
        `jmpto 30 0\nlet F\nlet F.position-A.position = B.position-A.position\nlet C = (F.x, 0)\nlet fig = divide A M B (C.x/90)`,
        `jmpto 30 0\nlet G\nlet G.position-A.position = B.position-A.position\nlet F = (G.x, 0)\njmpto 30 0\nlet C\nlet C.position-A.position = F.position-A.position\nlet fig = divide A M B (C.x/90)`,
        `let F = (B.x, 0)\njmpto 90 0\nlet D\njmpto 30 0\nlet C\nlet fig1 = divide A C D (F.x/90)\nlet fig = divide A M B (C.x/90)`,
    ]) {
        const s = buildWorld({ trace: true, clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `${base}\n${setup}\nlet trail = trace B`))
        drive(s)
        for (let i = 1; i <= 3; i++) s.tick(i)
        assert.equal(s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world').kind, 'unresolved')
        assert.equal(s.requestMotion(h.children.get('M'), at(20, 0), s.motionRevision, 'world').kind, 'unresolved')
        near(worldOf(h.children.get('B')), [30, 0, 0])
        near(worldOf(h.children.get('M')), [10, 0, 0])
        assert.deepEqual(s.readScalar('trail').value.runs, [])
        for (let i = 4; i <= 6; i++) s.tick(i)
        near(worldOf(h.children.get('B')), [30, 0, 0])
        assert.equal(h.children.get('fig').error, null)
        assert.equal(s.laws.active().some(l => l.feature === 'affine'), true)
    }

    const sUnrel = buildWorld({ trace: true, clock: () => 0 })
    const hUnrel = sUnrel.hotSwapChild('host', fork('host', `${base}
jmpto 30 0
let D
let F = (D.x, 0)
jmpto 30 0
let C
let C.position-A.position = F.position-A.position
let fig = divide A M B (C.x/90)`))
    drive(sUnrel)
    for (let i = 1; i <= 3; i++) sUnrel.tick(i)
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('D'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'unresolved')
    assert.equal(sUnrel.requestMotion(hUnrel.children.get('B'), at(60, 0), sUnrel.motionRevision, 'world').kind, 'accept')
    near(worldOf(hUnrel.children.get('B')), [60, 0, 0])
    near(worldOf(hUnrel.children.get('M')), [20, 0, 0])

    const sDown = buildWorld({ trace: true, clock: () => 0 })
    const hDown = sDown.hotSwapChild('host', fork('host', `${base}
let fig = divide A M B (B.x/90)
let E = (B.x, 0)`))
    drive(sDown)
    for (let i = 1; i <= 3; i++) sDown.tick(i)
    assert.equal(sDown.requestMotion(hDown.children.get('B'), at(60, 0), sDown.motionRevision, 'world').kind, 'accept')
    near(worldOf(hDown.children.get('B')), [60, 0, 0])
    near(worldOf(hDown.children.get('M')), [40, 0, 0])
    sDown.tick(4)
    near(worldOf(hDown.children.get('B')), [60, 0, 0])
    near(worldOf(hDown.children.get('M')), [40, 0, 0])
    near(worldOf(hDown.children.get('E')), [60, 0, 0])
})

test('live-affine trials verify untouched background distances once and still refuse pre-existing violations', () => {
    const bgPairs = 20
    const bgLines = Array.from({ length: bgPairs }, (_, i) =>
        `let P${i} = (${100 + i * 10}, 0, 0)\nlet Q${i} = (${100 + i * 10}, 5, 0)\nlet distance(P${i}, Q${i}) = 5`
    ).join('\n')
    const code = `${divide}
let A = (0, 0, 0)
jmp 30
let B
jmpto 10 0
let M
let N
let fig1 = divide A M B (B.x / 90)
let fig2 = divide A N B (M.x / 90)
${bgLines}`
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', code))
    drive(s)
    assert.deepEqual(s.errors, [])

    const B = h.children.get('B')
    const M = h.children.get('M')
    const Q0 = h.children.get('Q0')
    const bgLawIds = new Set(s.laws.active().filter(l => l.feature === 'distance').map(l => l.address))
    assert.equal(bgLawIds.size, bgPairs)

    let bgMeasures = 0
    const origMeasure = AUTHORED.distance.measure
    AUTHORED.distance.measure = function (law, ctx) {
        if (bgLawIds.has(law.address)) bgMeasures++
        return origMeasure.call(this, law, ctx)
    }
    try {
        const res = s.requestMotion(B, at(60, 0), s.motionRevision, 'world')
        assert.equal(res.kind, 'accept')
        near(worldOf(B), [60, 0, 0])
        near(worldOf(M), [40, 0, 0])
        assert.equal(bgMeasures, bgPairs * 3, 'one precheck in continueLaws across both retry passes, plus checkHand and publishAccepted')
    } finally {
        AUTHORED.distance.measure = origMeasure
    }

    Q0.transform.swap(pose => ({ ...pose, position: [100, 99, 0] }))
    const broken = s.requestMotion(B, at(45, 0), s.motionRevision, 'world')
    assert.equal(broken.kind, 'refuse')
    near(worldOf(B), [60, 0, 0])
    near(worldOf(M), [40, 0, 0])
})

