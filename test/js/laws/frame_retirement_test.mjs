import { test } from 'node:test'
import assert from 'node:assert/strict'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'
import { buildWorld, fork } from './harness.mjs'

test('a replacement callback can transfer the seat, but cannot leave a second occupant behind', () => {
    const s = buildWorld()
    s.hotSwapChild('host', fork('host', 'let Old'))
    let inner
    const outer = s.hotSwapChild('host', fork('host', 'let A'), {
        beforeReplace() {
            inner = s.hotSwapChild('host', fork('host', 'let B\nlet B.x=3\nlet v=[80,B.x,0]'))
        },
    })
    s.tick(1)
    assert.ok(s.root.children.get('host') === inner)
    assert.equal(outer, null)
    s.removeChild('host')
    s.tick(2)
    assert.equal(s.registry.size, 1)
    assert.equal(s.laws.count(), 0)
    assert.equal(s.readouts.size, 0)
})

test('neither route to installation retirement can revoke an occupant in another world', () => {
    const s = buildWorld(), other = buildWorld()
    s.hotSwapChild('host', fork('host', 'let A'))
    const src = s.hotSwapChild('src', fork('src', 'def attach receiver do\n as receiver do\n  wait 1\n  jmp 10\n end\nend\nattach A'))
    s.tick(0)
    const [record] = s.installationsOf(src)
    assert.ok(record)
    assert.equal(other.retireInstallation(src, record.site), false)
    assert.equal(other.retireOccupant(record), false)
    assert.ok(s.installationsOf(src)[0] === record)
    s.removeChild('src')
    assert.ok(record.frame.channel.closed)
    assert.equal(s.registry.has(record.frame.id), false)
})
test('retirement crosses settled children and severs an installation from its surviving receiver', () => {
    const scheduler = buildWorld({ clock: () => 0 })
    const base = scheduler.hotSwapChild('base', fork('base', 'let R'))
    scheduler.tick(0)
    const receiver = base.children.get('R')
    const source = scheduler.hotSwapChild('source', fork('source', `def attach receiver do
  as receiver do
    speed 100
    fw 100
  end
end
as Parent do
  as Child do
    attach R
  end
end`), { deferStart: true })
    scheduler.withSlice(10000, () => {
        for (let i = 0; i < 4; i++) scheduler.tick(0)
    })
    assert.deepEqual(scheduler.errors, [])
    const parent = source.children.get('Parent'), child = parent.children.get('Child')
    const [record] = scheduler.installationsOf(child)
    assert.ok(parent.done && child.done)
    assert.equal(record.frame.awaitingFlow, receiver.inFlight)
    assert.equal(receiver.inFlight.t1, 1000)

    scheduler.removeChild('source')
    for (const frame of [source, parent, child, record.frame]) {
        assert.equal(scheduler.registry.has(frame.id), false)
        assert.equal(frame.channel.closed, true, frame.name)
    }
    assert.equal(child._basis, null)
    parent.transform.swap(pose => ({ ...pose }))
    assert.equal(child._basis, null, 'moving a retired parent cannot restore the child’s placement memo')
    assert.equal(scheduler.retireOccupant(record), false)
    assert.equal(scheduler.registry.get(receiver.id), receiver)
    assert.equal(receiver.channel.closed, false)
    assert.equal(receiver.inFlight, null)
    assert.equal(record.frame.awaitingFlow, null)
    assert.deepEqual(receiver.transform.deref().position, [0, 0, 0], 'retirement is not a flow commit')
})

test('a run replacement revokes old marks before the new run draws, without retiring the seat', () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', `let A
let B
let A.x = B.x + 1
as A do
  let rail = path((0,0,0), (6,0,0))
  let v = [1,2,3]
  let P
end
wait 1
as A do
  wait 1
end`))
    scheduler.tick(0)
    const a = host.children.get('A'), p = a.children.get('P')
    const firstRun = a.runIncarnation, channel = a.channel
    const [law] = scheduler.laws.active()
    const marks = takeSync(a).filter(mark => mark.type === 'pathmark' || mark.type === 'vector')
    assert.deepEqual(marks.map(mark => mark.type).sort(), ['pathmark', 'vector'])
    assert.equal(scheduler.readouts.size, 3)
    a.channel.drain()

    scheduler.tick(1000)
    assert.deepEqual(scheduler.errors, [])
    assert.equal(host.children.get('A'), a)
    assert.equal(a.children.get('P'), p)
    assert.equal(a.channel, channel)
    assert.equal(a.channel.closed, false)
    assert.equal(a.runIncarnation, firstRun + 1)
    assert.equal(a.done, false)
    assert.deepEqual(a.channel.drain(), [], 'the new run is waiting and has not cleared its layer')
    assert.deepEqual(takeSync(a).filter(mark => mark.removed).map(mark => mark.type).sort(), ['pathmark', 'vector'])
    assert.equal(scheduler.bindings.has(a, 'rail'), false)
    assert.equal(scheduler.bindings.has(a, 'v'), false)
    assert.equal(scheduler.readouts.size, 1, 'the external driver still produces the same seat')
    assert.equal(scheduler.laws.lawAt(law.address)?.scope, host.id)
})
