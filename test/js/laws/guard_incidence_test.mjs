import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

test('a retired captured binding takes precedence over an unresolved branch guard regardless of source order', () => {
    for (const first of ['stale', 'guarded']) {
        const defs = `let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let r=0
def stale a m b q do
  let k=q*r
  let m.position-a.position=k*(b.position-a.position)
end
def guarded a m b q do
  when q > 45 do
    let m.position-a.position=(2/3)*(b.position-a.position)
  end
end`
        const spawn = {
            stale: `let figStale=stale A M B (B.x/90)\nlet r=60`,
            guarded: `let figGuard=guarded A M B B.x`,
        }
        const bodies = first === 'stale' ? [spawn.stale, spawn.guarded] : [spawn.guarded, spawn.stale]
        const s = buildWorld({ clock: () => 0, trace: true })
        const h = s.hotSwapChild('host', fork('host', `${defs}\n${bodies.join('\n')}`))
        drive(s)
        const answer = s.requestMotion(h.children.get('B'), at(60, 0), s.motionRevision, 'world')
        assert.equal(answer.kind, 'stale', first)
        assert.equal(worldOf(h.children.get('B'))[0], 30)
    }
})

test('a counted loop keeps the same finite count decision and declines a changed count', () => {
    const run = (count, target) => {
        const s = buildWorld({ clock: () => 0, trace: true })
        const h = s.hotSwapChild('host', fork('host', `def rig a m b q do
  let k=1/2
  loop (${count}) do
    let k=1/3
  end
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig=rig A M B B.x`))
        drive(s)
        const before = [worldOf(h.children.get('B'))[0], worldOf(h.children.get('M'))[0]]
        const answer = s.requestMotion(h.children.get('B'), at(target, 0), s.motionRevision, 'world', { drag: true })
        return {
            answer,
            before,
            after: [worldOf(h.children.get('B'))[0], worldOf(h.children.get('M'))[0]],
        }
    }

    const same = run('1+0*q', 60)
    assert.equal(same.answer.kind, 'accept')
    assert.deepEqual(same.after, [60, 20])

    const changed = run('q/30', 60)
    assert.equal(changed.answer.kind, 'unresolved')
    assert.deepEqual(changed.before, [30, 10])
    assert.deepEqual(changed.after, [30, 10])
})
