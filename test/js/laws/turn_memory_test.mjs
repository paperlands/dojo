import assert from 'node:assert/strict'
import test from 'node:test'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { theatre } from '../profile/occasion.mjs'

async function gap({ pauseEye, pauseB, eye, fine, ...settings }) {
    const { s, seat, through } = theatre(settings)
    const host = seat('host', `let A
let eye
let B
let D
let D.x>=A.x-B.x
let P=(A.x-B.x,0)
let ground=trace D world
let wish=trace P world
as A do
  wait 1
  fw 40
end
as eye do
  wait 1
  ${pauseEye ? 'wait 0' : ''}
  ${eye}
end
as B do
  wait 1
  ${pauseB ? 'wait 0' : ''}
  fw 40
end
wait 2`)
    for (const t of fine ? [0,999,1000,1001,2000] : [0,2000]) await through(t)
    const visits = name => s.readScalar(name).value.runs.map(run => run.map(([x]) => x))
    const point = name => worldOf(host.children.get(name))
    return { eye: point('eye'), stop: point('D')[0], gap: point('P')[0],
        ground: visits('ground'), wish: visits('wish') }
}

for (const pauseB of [false,true]) for (const pauseEye of [false,true]) {
    test(`a machine stop cannot impersonate wait 0 (eye yields: ${pauseEye}, B yields: ${pauseB})`, async () => {
        const stop = pauseB ? 40 : 0
        for (const eye of ['jmpto D.x P.x', 'fw 1']) {
            const seen = pauseEye ? [stop,stop,0] : [0,40,0]
            const expected = {
                eye: eye === 'fw 1' ? [1,0,0] : seen, stop, gap: 0,
                ground: pauseB ? [[0],[40]] : [], wish: pauseB ? [[0],[40],[0]] : [],
            }
            for (const capacity of [1,64]) for (const slice of [null,0.01]) {
                for (const fine of [true,false]) {
                    const trial = { pauseEye, pauseB, eye, capacity, slice, fine }
                    assert.deepEqual(await gap(trial), expected, JSON.stringify(trial))
                }
            }
        }
    })
}

test('a child gets one opportunity before its interrupted caller returns', async () => {
    for (const capacity of [1,2]) for (const deferred of [true,false]) {
        for (const [question, expected] of [
            ['wait 0\n  jmpto parent.x 42', [30,42,0]],
            ['jmpto A.x parent.x', [10,30,0]],
            ['jmpto parent.x A.x', [0,10,0]],
        ]) {
            const { seat, through } = theatre({ capacity, deferred, breathEvery: 0 })
            const host = seat('room', `as ear do
  ${question}
end
as A do
  jmp 10
end
fw 30`)
            await through(0)
            assert.deepEqual(worldOf(host.children.get('ear')), expected, question)
        }
    }
})

function printers(capacity, strokeMax) {
    const { s, seat, letters } = theatre({ capacity, strokeMax, deferred: true, breathEvery: 0 })
    const tick = () => {
        s.tick(0)
        for (const frame of s.registry.values()) frame.channel.drain()
    }
    return { s, seat, letters, tick }
}
test('an output debt belongs to one printer, not to everyone who has yielded', () => {
    for (const strokeMax of [1,8]) for (const change of ['hold B','hold D','remove','replace']) {
        const { s, seat, tick } = printers(2, strokeMax)
        const A = seat('A', 'wait 0\njmp 30', true)
        const B = seat('B', 'fw 2\nfw 3', true)
        const D = seat('D', 'loop 9 do\n  fw 1\nend', true)
        const C = seat('C', 'jmpto A.x 42', true)
        tick()
        assert.equal((strokeMax === 1 ? B : D).suspension?.kind, 'credit')
        assert.equal(C.done, false)
        let release
        if (change === 'remove') s.removeChild('B')
        else if (change === 'replace') seat('B', 'jmpto 5 0', true)
        else release = s.defer(change === 'hold B' ? B : D)
        for (let i = 0; i < 16 && (!A.done || !C.done); i++) tick()
        assert.deepEqual(worldOf(C), [0,42,0], change)
        assert.deepEqual(worldOf(A), [30,0,0], change)
        release?.()
        for (let i = 0; i < 16 && !s.isSettledThrough(0); i++) tick()
        assert.ok(s.isSettledThrough(0))
        assert.deepEqual(s.errors, [])
    }
})

test('a held caller keeps its audience, but neither its successor nor the next turn inherits it', () => {
    const listen = `let ear = when "go" v do
  jmpto v 42
  shout "heard" v
end`
    for (const change of ['continue','hold','replace','yield']) {
        const { s, seat, tick, letters } = printers(1, 1)
        const A = seat('A', 'wait 0\njmp 30', true)
        const B = seat('B', `shout "go" 7
fw 1
fw 2
${change === 'yield' ? 'wait 0' : ''}
${listen}`, true)
        const C = seat('C', 'jmpto A.x 42', true)
        tick()
        assert.equal(B.suspension?.kind, 'credit')
        assert.ok(!B.children.has('ear'))
        if (change !== 'continue') {
            const release = s.defer(B)
            for (let i = 0; i < 4; i++) tick()
            assert.deepEqual(worldOf(C), [0,42,0])
            assert.deepEqual(worldOf(A), [30,0,0])
            if (change === 'replace') seat('B', listen, true)
            release()
        }
        for (let i = 0; i < 24 && !s.isSettledThrough(0); i++) tick()
        assert.ok(s.isSettledThrough(0))
        assert.deepEqual(s.errors, [])
        const heard = letters.filter(([, topic]) => topic === 'heard').map(([, , v]) => v)
        assert.deepEqual(heard, change === 'continue' || change === 'hold' ? [7] : [], change)
    }
})

test('a sleeping listener passed before a shout does not cut in when the sender runs out of paper', async () => {
    const ear = 'let ear = when "go" v do\n  jmpto v 42\nend'
    const sender = 'as A do\n  wait 1\n  shout "go" 7\n  fw 1\n  fw 2\nend'
    const voice = 'as A do\n  wait 1\n  shout "go" 7\nend'
    const printer = 'as printer do\n  wait 1\n  fw 1\nend'
    const witness = 'as witness do\n  wait 1\n  jmpto ear.x 42\nend'
    for (const [order, seen] of [
        [[ear, sender, witness], 0],
        [[ear, voice, printer, witness], 0],
        [[voice, printer, ear, witness], 7],
        [[sender, ear, witness], 7],
        [[witness, sender, ear], 0],
    ]) {
        for (const capacity of [1,64]) {
            const { seat, through } = theatre({ capacity, strokeMax: 1, deferred: true, breathEvery: 0 })
            const host = seat('host', order.join('\n'))
            await through(0)
            await through(1000)
            assert.deepEqual(worldOf(host.children.get('witness')), [seen,42,0])
            assert.deepEqual(worldOf(host.children.get('ear')), [7,42,0])
        }
    }
})

test('waiting for motion approval does not close the enclosing audience', async () => {
    const admit = ({ requested }) => ({ accepted: true, transform: requested })
    for (const policy of [{}, { admit }, { admitAsync: async request => admit(request) }]) {
        for (const [inner, outer, expected] of [
            ['', '', [75,75]],
            ['wait 0', '', [7,75]],
            ['wait 0', 'wait 0', [0,0]],
        ]) {
            for (const expiry of [0,2,3,4]) {
                let polls = 0, clock = 0, pauses = 0
                const s = buildWorld({ ...policy, capacity: 64, breathEvery: 1, clock: () => {
                    if (++polls === expiry) clock += 5
                    return clock
                } })
                const room = s.hotSwapChild('room', fork('room', `as crier do
  shout "go" 7
  fw 1
  ${inner}
  shout "go" 5
end
${outer}
let ear = when "go" v do
  jmpto (x*10+v) 0
end
jmpto ear.x 42`), { deferStart: true })
                for (let i = 0; i < 64; i++) {
                    s.sliceFor(4)
                    s.tick(0)
                    if (s.timeYield) pauses++
                    for (const frame of s.registry.values()) frame.channel.drain()
                    await Promise.resolve()
                    if (s.isSettledThrough(0)) break
                }
                assert.deepEqual(s.errors, [])
                assert.ok(s.isSettledThrough(0))
                assert.equal(pauses, expiry ? 1 : 0)
                assert.deepEqual([worldOf(room)[0], worldOf(room.children.get('ear'))[0]], expected,
                    JSON.stringify([Object.keys(policy), inner, outer, expiry]))
            }
        }
    }
})
