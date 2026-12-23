import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, namedLaws, pinDeltas, worldPaths } from './harness.mjs'
import { attachProbe } from '../../../assets/js/turtling/probe.js'
import { headlessWorld } from '../host/harness.mjs'

const ring = `let O=(0,0,0)
jmpto 58 0
let P
let distance(P,O)=58`

test('named laws follow bound endpoint order, not symmetric address order or a namesake', () => {
    const s = buildWorld()
    const seats = ['one', 'two'].map(key => s.hotSwapChild(key, fork('host', ring)))
    drive(s)
    const rows = namedLaws(s).filter(law => law.feature === 'distance')
    assert.equal(rows.length, 2)
    for (const host of seats) {
        const row = rows.find(law => law.scope === host.id)
        assert.deepEqual(row.participants, ['P', 'O'].map(name => ({
            id: host.children.get(name).id, name, address: `${host.address}/${name}`,
        })))
        assert.deepEqual(row.endpoints, row.participants.map(p => p.id))
        assert.equal(s.laws.lawAt(row.address).address, row.address)
        assert.ok(Object.isFrozen(row.participants[0]))
    }
    s.removeChild('one')
    assert.equal(namedLaws(s).filter(law => law.feature === 'distance').length, 1)
    assert.equal(rows[0].participants[0].name, 'P')
})

test('live affine readers stay private; probe and headless observations share the same cut', () => {
    const s = buildWorld()
    s.hotSwapChild('host', fork('host', `def divide a m b k do
  let m.position-a.position = k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let figure = divide A M B (B.x/90)`))
    drive(s)
    const facts = namedLaws(s)
    const row = facts.find(law => law.feature === 'affine')
    assert.ok(s.laws.lawAt(row.address).expression.live)
    assert.ok(!('live' in row.expression))
    assert.deepEqual(row.participants.map(p => p.name), ['M', 'A', 'B'])
    const prior = globalThis.window
    try {
        globalThis.window = {}
        attachProbe({ scheduler: s }, {})
        const read = window.__probe.read({ named: true })
        assert.deepEqual(read.laws, facts)
        assert.doesNotThrow(() => JSON.stringify(read.laws))
        const b = read.ambients.find(a => a.id === row.participants[2].id)
        assert.deepEqual(b.world.pos, [30, 0, 0])
        assert.deepEqual(b.transform.pos, [0, 0, 0])
    } finally {
        if (prior === undefined) delete globalThis.window
        else globalThis.window = prior
    }
})

test('a public proposal distinguishes a restatement, blocked pull and projected pull', async () => {
    const { world } = headlessWorld()
    try {
        await world.play(ring)
        const pull = (x, y) => world.interaction.propose(['host', 'P'], [x, y, 0])
        assert.equal(pull(58, 0).motion.classification, 'admitted')
        const blocked = pull(80, 0)
        assert.equal(blocked.kind, 'accept')
        assert.equal(blocked.motion.classification, 'law_refused')
        assert.deepEqual(blocked.motion.refusal, [22, 0, 0])
        assert.deepEqual(blocked.motion.delta, [0, 0, 0])
        assert.ok(Object.isFrozen(blocked.motion.landed))
        assert.deepEqual(Object.keys(blocked).sort(), ['kind', 'motion'])
        const { motion } = pull(0, 80)
        assert.equal(motion.classification, 'law_projected')
        assert.deepEqual(motion.refusal, [0, 22, 0])
        assert.deepEqual(motion.delta, [-58, 58, 0])
        assert.deepEqual(motion.landed, world.interaction.read(['host', 'P'], 'position').value)
        assert.equal(world.interaction.propose(['host', 'P'], [0]).motion, undefined)
    } finally { world.dispose() }
})

test('a custom responder cannot attribute its own clamp to a law', () => {
    const s = buildWorld({ admit: () => ({ accepted: true, transform: at(1) }) })
    const host = s.hotSwapChild('host', fork('host', 'let P'))
    drive(s)
    const p = host.children.get('P')
    const result = s.requestMotion(p, at(3), s.motionRevision)
    assert.equal(result.motion.classification, null)
    assert.deepEqual(result.motion.refusal, [2, 0, 0])
    assert.equal(s.requestMotion(p, at(3), -1).kind, 'stale')
})

test('settled pin differences include later derived changes, never a pending or replacement run', () => {
    const s = buildWorld()
    const program = 'let W\nlet P=(W.x+3,W.y,W.z)\nlet F'
    const host = s.hotSwapChild('host', fork('host', program))
    drive(s)
    const cut = () => s.readAcceptedPoseCut(['host'])
    const before = cut()
    assert.deepEqual(pinDeltas(before, cut()), [])
    const reply = s.requestMotion(host.children.get('W'), at(0, 4), s.motionRevision, 'world')
    assert.deepEqual(reply.motion.followed, [])
    assert.equal(pinDeltas(before, cut()), null)
    drive(s)
    const changes = pinDeltas(before, cut())
    assert.deepEqual(changes.map(p => [p.name, p.delta]), [['P', [0, 4, 0]], ['W', [0, 4, 0]]])
    assert.ok(Object.isFrozen(changes[0].delta))
    s.hotSwapChild('host', fork('host', program))
    drive(s)
    assert.equal(pinDeltas(before, cut()), null)
})

test('world ink applies the sheet placement once to points and fills, never the moving head', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', 'jmpto 10 20\nlt 90\nas A do\n fw 5\n fill\nend'))
    const events = drive(s).get('A')
    const path = events.find(e => e.type === 'path')
    const [placed, face] = worldPaths(host.children.get('A'), events)
    assert.deepEqual(placed.points, [[10, 20, 0], [10, 25, 0]])
    assert.equal(face.type, 'face')
    assert.deepEqual(face.points, placed.points)
    assert.equal(placed.sourceId, host.children.get('A').id)
    assert.deepEqual(path.points, [[0, 0, 0], [5, 0, 0]])
})

test('a redirected stroke keeps writer identity but uses the receiving sheet coordinates', () => {
    const s = buildWorld()
    s.hotSwapChild('sheet', fork('sheet', '', at(100, 10)))
    const writer = s.hotSwapChild('pen', fork('pen', 'fw 3', at(10, 20)), { deferStart: true })
    writer.targetFrame = 'sheet'
    const trace = drive(s, { collect: worldPaths })
    const [stroke] = trace.get('sheet')
    assert.deepEqual(trace.get('pen'), [])
    assert.equal(stroke.sourceId, writer.id)
    assert.deepEqual(stroke.points, [[10, 20, 0], [13, 20, 0]])
})
