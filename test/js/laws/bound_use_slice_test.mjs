import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { near } from './walk.mjs'

const divide = `def divide a m b k do
  let m.position-a.position = k*(b.position-a.position)
end`

function mounted(source, opts = {}) {
    const s = buildWorld({ trace: true, clock: () => 0, ...opts })
    const h = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const point = name => h.children.get(name)
    const x = name => { const f = point(name); return f ? worldOf(f)[0] : null }
    const snap = label => ({ label, B: x('B'), C: x('C'), M: x('M'), F: x('F'),
        runs: s.readScalar('trail')?.kind === 'value' ? s.readScalar('trail').value.runs : [],
        rows: s.laws.active().filter(l => l.feature === 'affine').length,
        run: point('fig')?.runIncarnation ?? null,
        error: point('fig')?.error?.message ?? null })
    const tick = n => { for (let i = 0; i < n; i++) s.tick((s.lastTickTime ?? 0) + 1) }
    return { s, h, point, x, snap, tick }
}

test('decisive slice: inline q*b.x/30 publishes M80 once without recipe reconstruction', () => {
    const w = mounted(`${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
def rig a m b q do
  let k=q*b.x/30
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B (B.x/90)
let trail = trace B`)
    assert.deepEqual(w.s.errors, [])
    const cuts = []
    w.point('B').transform.watch('slice', () => cuts.push(w.snap('watchB')))
    w.point('M').transform.watch('slice', () => cuts.push(w.snap('watchM')))
    const answer = w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world', { drag: true })
    assert.equal(answer.kind, 'accept')
    assert.equal(w.x('B'), 60)
    assert.equal(w.x('M'), 80)
    assert.equal(w.point('fig').runIncarnation, 1, 'the candidate reads the resolved use; it does not execute the recipe')
    assert.ok(cuts.length > 0 && cuts.every(c => c.M === 80), 'every watch sees the final accepted pair')
    const count = cuts.length
    w.tick(6)
    assert.equal(cuts.length, count, 'ticks do not publish a second movement')
    assert.equal(w.x('M'), 80)
    assert.deepEqual(w.snap('trace').runs.map(run => run.map(p => p[0])), [[30], [60]])
    w.point('B').transform.unwatch('slice')
    w.point('M').transform.unwatch('slice')
})

test('an explicit argument and a free occurrence keep distinct meanings even with the same spelling', () => {
    for (const arg of ['r', '(r)', '(r*1)', '(B.x/30)']) {
        const w = mounted(`def rig a m b q do
  let k=q*r/3
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r=B.x/30
let fig=rig A M B ${arg}
let trail=trace M`)
        const cuts = []
        w.point('M').transform.watch('capture', () => cuts.push([w.x('B'), w.x('M')]))
        for (const x of [60, 90, 30]) {
            const answer = w.s.requestMotion(w.point('B'), at(x, 0), w.s.motionRevision, 'world')
            assert.equal(answer.kind, 'accept', arg)
            near(worldOf(w.point('M')), [x * x / 90, 0, 0], arg)
            const atReturn = structuredClone(w.snap('return').runs)
            w.tick(5)
            assert.equal(w.point('fig').seed.question.at(-1), x / 30, arg)
            assert.equal(w.point('fig').capture.get('r'), 1, arg)
            assert.deepEqual(w.snap('drain').runs, atReturn, arg)
        }
        assert.equal(cuts.length, 3, arg)
        ;[60, 90, 30].forEach((x, i) => near(cuts[i], [x, x * x / 90], arg))
        assert.deepEqual(w.s.errors, [])
    }
})
test('chosen capture semantics: a live argument times a captured outer scalar stays one answer', () => {
    const w = mounted(`let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r=B.x/30
def rig a m b q do
  let k=q*r
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B (B.x/90)
let trail = trace B`)
    assert.deepEqual(w.s.errors, [])
    const seen = []
    w.point('M').transform.watch('slice', () => seen.push(w.x('M')))
    assert.equal(w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world').kind, 'accept')
    assert.equal(w.x('B'), 60)
    assert.equal(w.x('M'), 40, 'live q (2/3) times captured r (1)')
    assert.ok(seen.length > 0 && seen.every(v => v === 40), 'no intermediate or later M80')
    const count = seen.length
    w.tick(6)
    assert.equal(seen.length, count)
    assert.equal(w.x('M'), 40, 'maintenance does not recapture the outer binding')
    w.point('M').transform.unwatch('slice')
})

test('configuration substitution: proposal neither reruns the recipe nor samples again', () => {
    let samples = 0
    const original = Math.random
    Math.random = () => { samples++; return 0.25 }
    try {
        const w = mounted(`def rig a m b q do
  let m.position-a.position = q*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90 + 0*random)
let trail = trace B`)
        assert.deepEqual(w.s.errors, [])
        const before = samples
        const run = w.point('fig').runIncarnation
        assert.equal(w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world', { drag: true }).kind, 'accept')
        assert.equal(samples, before, 'no fresh sample during candidate evaluation')
        assert.equal(w.point('fig').runIncarnation, run, 'no recipe execution during candidate evaluation')
        assert.equal(w.x('M'), 20, 'the held sampled argument gives k=1/3')
        w.tick(4)
        assert.equal(samples, before)
        assert.equal(w.x('M'), 20)
    } finally { Math.random = original }
})

test('binding conservation: vector extraction and helper forwarding keep the live question', () => {
    const w = mounted(`def inner a m b q do
  let k=q.x/90
  let m.position-a.position=k*(b.position-a.position)
end
def outer a m b do
  let v=[b.x,b.y]
  inner a m b v
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = outer A M B
let trail = trace B`)
    assert.deepEqual(w.s.errors, [])
    const seen = []
    w.point('M').transform.watch('slice', () => seen.push(w.x('M')))
    assert.equal(w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world').kind, 'accept')
    assert.equal(w.x('M'), 40)
    assert.ok(seen.length > 0 && seen.every(v => v === 40))
    const count = seen.length
    w.tick(5)
    assert.equal(seen.length, count)
    assert.equal(w.x('M'), 40)
    w.point('M').transform.unwatch('slice')
})

test('support conservation: a replaced equal-valued binding retargets support, not name match', () => {
    const w = mounted(`${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let r = B.x/90
let fig = divide A M B r
let r = C.x/90
let trail = trace C`)
    assert.deepEqual(w.s.errors, [])
    w.tick(5)
    const law = w.s.laws.active().find(l => l.feature === 'affine')
    assert.ok(law?.expression?.live)
    assert.deepEqual(law.expression.live.readIds(), [w.point('C').id], 'the old B support is retired despite equal value')
    assert.ok(!law.expression.live.readIds().includes(w.point('B').id))
    assert.equal(w.s.requestMotion(w.point('C'), at(60, 0), w.s.motionRevision, 'world').kind, 'accept')
    assert.ok(w.x('C') === 60)
})

test('construction isolation: a failed late-r construction never activates from a hand move or idle ticks', () => {
    const failing = mounted(`let A=(0,0)
jmp 30
let B
jmpto 7 0
let M
def rig a m b q do
  let k=q*r
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B (B.x/90)
let r=B.x/30
let trail = trace B`)
    assert.ok(failing.point('fig').error, 'construction is unavailable')
    assert.equal(failing.snap('initial').rows, 0)
    assert.equal(failing.x('M'), 7)
    const seen = []
    failing.point('M').transform.watch('slice', () => seen.push(failing.x('M')))
    assert.equal(failing.s.requestMotion(failing.point('B'), at(60, 0), failing.s.motionRevision, 'world').kind, 'accept')
    assert.equal(failing.x('B'), 60)
    assert.equal(failing.x('M'), 7)
    failing.tick(6)
    assert.equal(failing.x('M'), 7, 'ticks do not install a new relationship')
    assert.equal(failing.snap('after').rows, 0)
    assert.equal(failing.point('fig').runIncarnation, 1, 'the failed figure is not re-run by a hand intervention')
    assert.deepEqual(seen, [], 'no later maintenance publishes a follower movement')
    failing.point('M').transform.unwatch('slice')

    const rebuilt = mounted(`${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let r=B.x/30
def rig a m b q do
  let k=q*r
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B (B.x/90)`)
    assert.equal(rebuilt.s.errors.length, 0)
    assert.ok(rebuilt.s.laws.active().some(l => l.feature === 'affine'))
    assert.equal(rebuilt.s.requestMotion(rebuilt.point('B'), at(60, 0), rebuilt.s.motionRevision, 'world').kind, 'accept')
    assert.equal(rebuilt.x('M'), 40, 'live q (2/3) times newly captured r (1)')
})

test('boundaries: private point, driven reversible intermediate and branch introduction decline before travel', () => {
    for (const [name, source, writer, target] of [
        ['private point', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
def rig a m b q do
  let v=(q.x,q.y)
  let k=v.x/90
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B B.position
let trail = trace B`, 'B', 'M'],
        ['driven intermediate', `${divide}
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let F=(B.x,0)
let C
let C.position-A.position=F.position-A.position
let fig = divide A M B (C.x/90)
let trail = trace B`, 'B', 'M'],
        ['branch introduction', `${divide}
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
def rig a m b q do
  let k=1/3
  when q > 45 do
    let k=(q-30)/(q-60)
  end
  let m.position-a.position=k*(b.position-a.position)
end
let fig = rig A M B C.x
let trail = trace C`, 'C', 'M'],
    ]) {
        const w = mounted(source)
        const writerFrame = w.point(writer)
        const atBefore = worldOf(writerFrame)
        const mBefore = w.x(target)
        const answer = w.s.requestMotion(writerFrame, at(60, 0), w.s.motionRevision, 'world')
        assert.equal(answer.kind, 'unresolved', name)
        assert.deepEqual(worldOf(writerFrame), atBefore, `${name}: no travel`)
        assert.equal(w.x(target), mBefore, `${name}: no follower movement`)
        assert.deepEqual(w.snap('trace').runs, [], `${name}: no trace travel`)
        w.tick(4)
        assert.deepEqual(worldOf(writerFrame), atBefore, `${name}: stable ticks`)
        assert.equal(w.x(target), mBefore)
    }
})

test('static recipe drag keeps its certified hand segment with no empty live shell', () => {
    const w = mounted(`def rig a m b do
  let m.position-a.position=(1/3)*(b.position-a.position)
end
let A=(0,0)
jmpto 30 30
let B
jmpto 10 10
let M
let fig=rig A M B
let trail=trace M`)
    assert.ok(!w.s.laws.active().find(l => l.feature === 'affine').expression.live, 'no live shell is created')
    const answer = w.s.requestMotion(w.point('B'), at(-30, 30), w.s.motionRevision, 'world', { drag: true })
    assert.equal(answer.kind, 'accept')
    near(worldOf(w.point('M')), [-10, 10, 0])
    const runs = w.s.readScalar('trail').value.runs
    assert.equal(runs.length, 1)
    assert.ok(runs[0].length > 1, 'the certified drag segment remains in the trace')
    w.tick(4)
    assert.deepEqual(w.s.readScalar('trail').value.runs, runs)
})
