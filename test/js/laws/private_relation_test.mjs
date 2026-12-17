import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const half = 'let h\n  midpoint a h b'
const row = 'let m.position-a.position=(1/3)*(b.position-a.position)'

function paper(setup, condition, body = row, x = 30, argument = '30') {
    const s = buildWorld({ clock: () => 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', `def midpoint a m b do
  let m.position-a.position=b.position-m.position
end
def rig a m b q do
  ${setup}
  when ${condition} do
    ${body}
  end
end
let A=(0,0)
jmp ${x}
let B
let D
jmpto ${x / 3} 0
let M
let fig=rig A M B ${argument}
let trail=trace B`))
    drive(s)
    const fig = host.children.get('fig')
    const point = name => host.children.get(name) ?? fig.children.get(name)
    const value = name => worldOf(point(name))[0]
    const move = (x, name = 'B') => s.requestMotion(point(name), at(x, 0), s.motionRevision, 'world', { drag: true })
    const watches = []
    for (const name of ['B','h','M']) point(name).transform.watch('guard', () => watches.push(['B','h','M'].map(value)))
    const cut = () => ({
        pose: ['B','h','M'].map(value), run: fig.runIncarnation, watches: watches.slice(),
        trace: structuredClone(s.readScalar('trail').value.runs),
        laws: s.laws.active().map(l => l.address), errors: s.errors.slice(),
    })
    const tick = () => { for (let i = 0; i < 5; i++) s.tick(s.lastTickTime + 1) }
    const decline = x => {
        const before = cut()
        assert.equal(move(x).kind, 'unresolved', setup)
        assert.deepEqual(cut(), before)
        tick()
        assert.deepEqual(cut(), before)
    }
    assert.deepEqual(s.errors, [])
    assert.equal(fig.unresolved, null)
    return { s, fig, value, cut, move, decline, tick }
}

test('a private midpoint, quarter or derived point observes the proposed configuration', () => {
    for (const [setup, condition] of [
        [half, 'b.x>40'],
        [half, 'h.x>20'],
        ['let h\n  let h.position-a.position=(1/2)*(b.position-a.position)', 'h.x>20'],
        [half + '\n  let t\n  midpoint a t h', 't.x>10'],
        [half + '\n  let v=(2*h.x,0)', 'v.x>40'],
        [half, 'h.x+b.x>60'],
    ]) {
        const p = paper(setup, condition)
        for (const x of [36,40]) {
            const verdict = p.move(x)
            assert.equal(verdict.kind, 'accept', condition)
            assert.ok(verdict.component.some(m => m.frame === p.fig.children.get('h')))
            assert.equal(p.value('h'), x/2)
        }
        assert.equal(p.cut().run, 1)
        assert.deepEqual(p.cut().watches, [[36,18,10],[36,18,10],[40,20,10],[40,20,10]])
        const before = p.cut()
        assert.equal(p.move(42).kind, 'unresolved')
        assert.deepEqual(p.cut(), before)
        assert.equal(p.move(90, 'D').kind, 'accept')
        p.tick()
        assert.deepEqual(p.s.errors, [])
        assert.equal(p.value('h'), 20)
        p.decline(42)
    }
})

test('a present branch moves its witnesses and its public consequence in one cut', () => {
    const p = paper(half, 'h.x>20', row, 60)
    assert.equal(p.move(72).kind, 'accept')
    p.tick()
    const pose = p.cut().pose
    assert.deepEqual(pose.slice(0, 2), [72,36])
    assert.ok(Math.abs(pose[2] - 24) < 1e-10)
    assert.deepEqual(p.cut().watches, Array(3).fill(pose))
    p.decline(30)
})

test('a live coefficient can change its answer twice without changing the decision', () => {
    const p = paper('let h\n  let h.position-a.position=(q/60)*(b.position-a.position)', 'h.x>20', row, 30, 'B.x')
    for (const x of [32,34]) {
        assert.equal(p.move(x).kind, 'accept')
        assert.ok(Math.abs(p.value('h') - x*x/60) < 1e-8)
    }
    p.tick()
    p.decline(35)
})
test('a sampled witness, a second constraint or a retired row cannot lend its old answer', () => {
    for (const [setup, condition] of [
        [half, 'h.x+0*random>20'],
        [half + '\n  let h.x<=30', 'h.x>20'],
        [half + '\n  let h.x<=30', 'h.x>20+0*b.x'],
    ]) {
        const p = paper(setup, condition)
        if (condition.includes('random')) assert.equal(p.move(50, 'M').kind, 'accept')
        p.decline(42)
        assert.equal(p.move(90, 'D').kind, 'accept')
    }
    const p = paper(half, 'h.x>20')
    assert.equal(p.move(32).kind, 'accept')
    p.tick()
    assert.equal(p.s.laws.retractScope(p.fig.id), 'retracted')
    p.decline(42)
})
test('a sampled intermediary keeps its support even though its answer cannot be projected', () => {
    const p = paper(half + '\n  let t=(h.x+0*random,0)', 't.x>20')
    assert.equal(p.move(50, 'M').kind, 'accept')
    p.decline(42)
})

test('a live equality cannot erase the only equation determining a guarded point', () => {
    const p = paper('let h\n  let q*(h.position-a.position)=(q/2)*(b.position-a.position)',
        'h.x>20', row, 30, 'B.x')
    assert.equal(p.move(32).kind, 'accept')
    p.tick()
    p.decline(0)
    assert.equal(p.move(36).kind, 'accept')
    assert.equal(p.value('h'), 18)
})
function arrayOfMidpoints(origin, n) {
    const lines = [`def half a b do
  let h
  let h.position-a.position=b.position-h.position
  when h.x>20 do
    let k=1
  end
end
${origin}
jmp 30
let D`]
    for (let i = 0; i < n; i++) lines.push(`let B${i}`, `let R${i}=half A B${i}`)
    const s = buildWorld({ clock: () => 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', lines.join('\n')))
    drive(s, { maxTicks: 300 })
    assert.deepEqual(s.errors, [])
    return { s, host }
}

for (const origin of ['let A=(0,0)', 'let A\nlet A.x=0\nlet A.y=0\nlet A.z=0']) {
    test('a fixed origin separates fifty private midpoints: ' + origin.replaceAll('\n', '; '), () => {
        const n = 50
        const { s, host } = arrayOfMidpoints(origin, n)
        assert.equal(s.root._guards.size, n)
        let decisions = 0
        for (const group of s.root._guards.values()) for (const guard of group) {
            const read = guard.stableAt
            guard.stableAt = pose => { decisions++; return read(pose) }
        }
        const move = (name, x) => s.requestMotion(host.children.get(name), at(x), s.motionRevision, 'world', { drag: true }).kind
        assert.equal(move('D', 80), 'accept')
        assert.equal(decisions, 0)
        assert.equal(move('B0', 40), 'accept')
        assert.equal(decisions, 1)
        assert.equal(move('B0', 42), 'unresolved')
        assert.equal(decisions, 2)
        drive(s)
        for (let i = 0; i < n; i++) {
            const fig = host.children.get('R' + i)
            assert.equal(fig.unresolved, null)
            assert.equal(worldOf(fig.children.get('h'))[0], i === 0 ? 20 : 15)
        }
    })
}

test('a free axis still couples the component and keeps the solver limit', () => {
    const { s, host } = arrayOfMidpoints('let A\nlet A.x=0\nlet A.y=0', 16)
    assert.equal(s.root._guards.size, 15)
    assert.match(host.children.get('R15').unresolved.reason, /bounded affine placement/)
})
test('an intermediate truth change is not certified as a continuous passage', () => {
    const p = paper(half, '(h.x-20)*(h.x-40)<0')
    assert.equal(p.move(90).kind, 'accept')
    assert.deepEqual(p.cut().trace.map(run => run.map(v => v[0])), [[30],[90]])
    p.tick()
    p.decline(50)
})
