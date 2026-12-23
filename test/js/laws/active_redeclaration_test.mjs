import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'

const matter = `let m.position-a.position=(2/3)*(b.position-a.position)`

function activeWorld(body, { tail = 'let fig=rig A M B B.x\nwait 1\nlet fig=rig A M B D.x', points = 'jmpto 30 0\nlet B\njmpto 30 0\nlet D' } = {}) {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  ${body}
end
let A=(0,0)
${points}
jmpto 0 0
let E
jmpto 10 0
let M
${tail}`))
    for (let i = 0; i < 5; i++) s.tick(i)
    return { s, h, point: name => h.children.get(name) }
}

test('equal-valued active re-declaration rewires construction before and after the first guard', () => {
    for (const body of [
        `when q > 45 do\n    ${matter}\n  end\n  wait 5`,
        `wait 5\n  when q > 45 do\n    ${matter}\n  end`,
    ]) {
        const w = activeWorld(body)
        const fig = w.point('fig')
        w.s.tick(1000)
        assert.equal(fig.runIncarnation, 2)
        w.s.tick(6000)
        const frames = [...w.s.root._guards.get(fig)].flatMap(g => [...g.frames].map(f => f.name))
        assert.deepEqual(frames, ['D'])
        const res = w.s.requestMotion(w.point('D'), at(60, 0), w.s.motionRevision, 'world', { drag: true })
        assert.equal(res.kind, 'unresolved')
        assert.equal(worldOf(w.point('D'))[0], 30)
    }
})

test('same-support different-expression re-declaration rebinds the construction decision', () => {
    const w = activeWorld(`when q > 45 do\n    ${matter}\n  end\n  wait 5`, {
        tail: `let fig=rig A M B B.x\nwait 1\nlet fig=rig A M B (60-B.x)`,
        points: 'jmpto 30 0\nlet B',
    })
    const fig = w.point('fig')
    w.s.tick(1000)
    assert.equal(fig.runIncarnation, 2)
    const frames = [...w.s.root._guards.get(fig)].flatMap(g => [...g.frames].map(f => f.name))
    assert.deepEqual(frames, ['B'])

    assert.equal(w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world', { drag: true }).kind, 'accept')
    assert.equal(worldOf(w.point('B'))[0], 60)
    assert.equal(w.s.requestMotion(w.point('B'), at(10, 0), w.s.motionRevision, 'world', { drag: true }).kind, 'unresolved')
    assert.equal(worldOf(w.point('B'))[0], 60)
})

test('pure drawing active re-declaration still preserves its run', () => {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `def draw n do
  label n
  wait 6
end
let control
let other
let answer=draw control.x
wait 1
let answer=draw other.x
wait 6`))
    for (let i = 0; i < 5; i++) s.tick(i)
    s.tick(1000)
    assert.equal(h.children.get('answer').runIncarnation, 1)
})
