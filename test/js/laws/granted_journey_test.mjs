import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, fork, settle, settleThrough, worldOf } from './harness.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/frame_tree.js'

const west = { w: 0, x: 0, y: 0, z: 1 }

function settleAt(s, time) {
    assert.deepEqual(settleThrough(s, time), { errors: [], settled: true })
}

function venture(command, pose, { pair = false, delayed = false } = {}) {
    let answer, A, B
    const calls = []
    const s = buildWorld({ clock: () => 0, [delayed ? 'admitAsync' : 'admit']: request => {
        calls.push(request)
        const reply = { accepted: true, transform: pose ?? request.requested, component: pair ? [{ frame: B, transform: at(6) }] : [] }
        if (delayed) return new Promise(resolve => { answer = () => resolve(reply) })
        return reply
    } })
    const host = s.hotSwapChild('host', fork('host', 'let A\nlet B'))
    settleAt(s, 0)
    A = host.children.get('A')
    B = host.children.get('B')
    s.hotSwapChild('driver', fork('driver', `let a = A
as a do
  speed 10
  turnSpeed 90
  ${command}
end`))
    return { s, A, B, calls, answer }
}

for (const pair of [false, true]) {
    const company = pair ? 'with a follower' : 'alone'
    test(`a zero step granted ten units takes one second, ${company}`, () => {
        const { s, A, B, calls } = venture('fw 0', at(10), { pair })
        assert.deepEqual(worldOf(A), [0,0,0], 'no premature arrival')
        assert.deepEqual(worldOf(B), [0,0,0])
        settleAt(s, 0)
        assert.equal(A.inFlight?.t1, 1000)
        assert.deepEqual(frameWorldTransform(A, 500).position, [5,0,0])
        assert.deepEqual(frameWorldTransform(B, 500).position, [pair ? 3 : 0,0,0])
        settleAt(s, 1000)
        assert.deepEqual(worldOf(A), [10,0,0])
        assert.deepEqual(worldOf(B), [pair ? 6 : 0,0,0])
        assert.equal(calls.length, 1)
        assert.equal(calls[0].paced, false, 'the question still describes the proposal')
    })

    test(`a segment collapsed to a heading still reaches its receiver, ${company}`, () => {
        const { s, A, B } = venture('fw 10', { ...at(0), rotation: west }, { pair })
        settleAt(s, 0)
        assert.equal(A.inFlight, null)
        assert.deepEqual(worldOf(A), [0,0,0])
        assert.equal(A.transform.deref().rotation.z, 1)
        assert.deepEqual(worldOf(B), [pair ? 6 : 0,0,0])
    })
}

test('the clock of a replacement segment starts at reply, even when the request had no length', async () => {
    const { s, A, answer } = venture('fw 0', at(10), { delayed: true })
    s.tick(250)
    answer()
    await settle()
    assert.deepEqual(worldOf(A), [0,0,0])
    settleAt(s, 750)
    assert.equal(A.inFlight?.t0, 250)
    assert.deepEqual(frameWorldTransform(A, 750).position, [5,0,0])
    settleAt(s, 1250)
    assert.deepEqual(worldOf(A), [10,0,0])
})

test('a full turn still has a clock even though its endpoints agree', () => {
    const { s, A } = venture('lt 360')
    settleAt(s, 0)
    assert.equal(A.inFlight?.t1, 4000)
    const half = frameWorldTransform(A, 2000)
    assert.equal(Math.abs(half.rotation.z), 1)
    settleAt(s, 4000)
    assert.equal(Math.abs(A.transform.deref().rotation.w), 1)
})

test('a stationary neighbour with a distance law does not erase a full turn', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `let A
jmp 50
let B
let distance(A,B) = 50
as A do
  turnSpeed 90
  lt 360
end`))
    const A = host.children.get('A'), B = host.children.get('B')
    settleAt(s, 0)
    assert.equal(A.inFlight?.t1, 4000)
    assert.equal(Math.abs(frameWorldTransform(A, 2000).rotation.z), 1)
    assert.deepEqual(frameWorldTransform(B, 2000).position, [50,0,0])
    settleAt(s, 4000)
    assert.deepEqual(worldOf(B), [50,0,0])
    assert.equal(Math.abs(A.transform.deref().rotation.w), 1)
})

test('an endpoint-only companion cannot disappear into an unrelated spin', () => {
    const { s, A, B } = venture('lt 90', undefined, { pair: true })
    settleAt(s, 0)
    assert.equal(A.inFlight, null)
    assert.equal(B.inFlight, null)
    assert.deepEqual(worldOf(B), [6,0,0])
    assert.ok(Math.abs(A.transform.deref().rotation.z - Math.SQRT1_2) < 1e-12)
})
