import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, fork, settle, settleThrough, worldOf } from './harness.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'

const accept = transform => ({ accepted: true, transform })
const start = (s, source = 'fw 8') =>
    s.hotSwapChild('writer', fork('writer', source), { deferStart: true })

function finish(s) {
    assert.deepEqual(settleThrough(s, 0), { errors: [], settled: true })
}

for (const boundary of ['respond', 'throw', 'promise', 'validate']) {
    test(`retiring a writer inside ${boundary} leaves no delivery or active instant`, async () => {
        let writer, successor
        const replace = () => { successor = start(s, 'jmp 6') }
        const respond = ({ requested }) => {
            if (!successor && boundary !== 'validate') {
                replace()
                if (boundary === 'throw') throw Error('late')
                if (boundary === 'promise') return Promise.resolve(accept(requested))
            }
            return accept(requested)
        }
        const s = buildWorld({
            [boundary === 'promise' ? 'admitAsync' : 'admit']: respond,
            validate() {
                if (boundary === 'validate' && !successor) replace()
                return true
            },
        })
        writer = start(s)
        s.tick(0)
        await settle()
        finish(s)
        assert.equal(writer.done, true)
        assert.equal(writer.suspension?.kind, undefined)
        assert.equal(writer.midInstant, false)
        assert.ok(!writer.error)
        assert.deepEqual(worldOf(writer), [0,0,0])
        assert.deepEqual(worldOf(successor), [6,0,0])
    })
}

test('asking the clock from the responder cannot consume an unanswered step', () => {
    let calls = 0
    const s = buildWorld({ admit({ requested }) {
        calls++
        s.tick(0)
        return accept(requested)
    } })
    const writer = start(s, 'fw 8\nfw 5')
    finish(s)
    assert.equal(calls, 2)
    assert.deepEqual(worldOf(writer), [13,0,0])
})

for (const phase of ['validator', 'accepted', 'deferred', 'delayed']) {
    test(`the pose belongs to the offer, not its author: ${phase}`, async () => {
        let release
        const offered = accept(at(8))
        const reply = () => {
            if (phase === 'deferred') release = s.defer(writer)
            return phase === 'delayed' ? Promise.resolve(offered) : offered
        }
        const s = buildWorld({
            [phase === 'delayed' ? 'admitAsync' : 'admit']: reply,
            validate({ request, entries }) {
                assert.equal(request.frame, writer)
                assert.equal(entries[0].frame, writer)
                if (phase === 'validator') entries[0].pose.position[0] = 43
                return true
            },
        })
        const writer = start(s)
        s.tick(0)
        await settle()
        if (phase !== 'validator') offered.transform.position[0] = 55
        release?.()
        finish(s)
        assert.deepEqual(worldOf(writer), [8,0,0])
    })
}

test('changing the validator’s copy of a hand proposal cannot steer the writer or follower', () => {
    let follower
    const s = buildWorld({
        admit({ requested }) {
            return { ...accept(requested), component: [{ frame: follower, transform: at(4) }] }
        },
        validate({ request, entries }) {
            request.requested.position[0] = 21
            entries[1].pose.position[0] = 31
            return true
        },
    })
    const host = start(s, 'let A\nlet B')
    finish(s)
    const writer = host.children.get('A')
    follower = host.children.get('B')
    const requested = at(8)
    const result = s.requestMotion(writer, requested, s.motionRevision)
    assert.equal(result.kind, 'accept')
    assert.deepEqual(requested.position, [8,0,0])
    assert.deepEqual(worldOf(writer), [8,0,0])
    assert.deepEqual(follower.transform.deref().position, [4,0,0])
})

for (const phase of ['builtin', 'held']) {
    test(`a validator cannot reenter its own unanswered request: ${phase}`, () => {
        let release, calls = 0
        const s = buildWorld({
            admit: phase === 'held' ? ({ requested }) => {
                release = s.defer(writer)
                return accept(requested)
            } : undefined,
            validate() {
                if (++calls === 1) s.tick(0)
                return true
            },
        })
        const writer = start(s, 'let p\nlet d\nlet d.x >= p.x\nfw 8')
        s.tick(0)
        release?.()
        finish(s)
        assert.equal(calls, 1)
        assert.deepEqual(worldOf(writer), [8,0,0])
    })
}

test('an offered component names its participant, never the successor at the same pose', async () => {
    let resolve
    const s = buildWorld({ admitAsync: () => new Promise(done => { resolve = done }) })
    const first = s.hotSwapChild('other', fork('other', ''))
    const writer = start(s)
    s.tick(0)
    const next = s.hotSwapChild('other', fork('other', 'let F'))
    assert.notEqual(next, first)
    assert.deepEqual(worldOf(first), worldOf(next))
    resolve({ ...accept(at(8)), component: [{ frame: first, transform: at(4) }] })
    await settle()
    assert.match(writer.error?.message, /stale/)
    assert.deepEqual(worldOf(writer), [0,0,0])
    assert.deepEqual(worldOf(next), [0,0,0])
})

for (const speed of ['', 'speed 40']) {
    test(`a private candidate must still fit the live bound at use: ${speed || 'instant'}`, () => {
        for (const bound of [10,60]) {
            const s = buildWorld({ clock: () => 0, breathEvery: 0 })
            const B = s.hotSwapChild('B', fork('B', 'jmpto 50 0'))
            finish(s)
            const host = start(s, `let A
let A.x <= B.x
as A do
  ${speed}
  fw 40
end`)
            s.tick(10)
            const A = host.children.get('A')
            assert.equal(A.suspension?.verdict?.kind, 'accept')
            assert.deepEqual(worldOf(A), [0,0,0])
            s.hotSwapChild('mover', fork('mover', `let b = B
as b do
  jmpto ${bound} 0
end`))
            assert.equal(worldOf(B)[0], bound)
            assert.deepEqual(settleThrough(s, 1500), { errors: [], settled: true })
            assert.deepEqual(worldOf(A), [bound < 40 ? 0 : 40,0,0])
            assert.equal(s.root._lastAttempt.gate.status, bound < 40 ? 'violation' : 'valid')
        }
    })
}

test('while paper is owed a hand must fit both the visible and the already walked endpoint', () => {
    for (const [x,y,allowed] of [[100,0,false], [50,50,true], [0,0,true]]) {
        const s = buildWorld({ admit: ({ requested }) => accept(requested), capacity: 1, breathEvery: 0 })
        const host = start(s, `let B
jmp 50
let A
let distance(A,B) = 50
as A do
  goto 50 0
  goto 0 50
end`)
        for (let i=0; i<12 && host.children.get('A')?.suspension?.kind !== 'credit'; i++) s.tick(0)
        const A = host.children.get('A'), B = host.children.get('B')
        assert.equal(A.suspension?.kind, 'credit')
        assert.deepEqual(worldOf(A), [50,0,0])
        const result = s.requestMotion(B, at(x,y), s.motionRevision)
        assert.equal(result.kind === 'accept', allowed)
        assert.deepEqual(worldOf(B), allowed ? [x,y,0] : [0,0,0])
        finish(s)
        assert.deepEqual(worldOf(A), [0,50,0])
        assert.equal(Math.hypot(...worldOf(A).map((n,i) => n-worldOf(B)[i])), 50)
    }
})

test('a driven target answers its first reader after settlement with the outstanding value', () => {
    const s = buildWorld({ clock: () => 0 })
    const B = s.hotSwapChild('B', fork('B', 'jmpto 50 0'))
    finish(s)
    const host = start(s, `let A
let A.x = B.x
as A do
  wait 1
end
let C
as C do
  wait 1
  jmpto A.x 0
end`)
    finish(s)
    const A = host.children.get('A')
    s.hotSwapChild('mover', fork('mover', 'let b = B\nas b do\n jmpto 10 0\nend'))
    finish(s)
    assert.deepEqual(worldOf(B), [10,0,0])
    assert.deepEqual(worldOf(A), [50,0,0])
    assert.deepEqual(settleThrough(s, 1000), { errors: [], settled: true })
    assert.deepEqual(worldOf(A), [10,0,0])
    assert.deepEqual(worldOf(host.children.get('C')), [10,0,0])
})

test('a delayed pace starts when the reply can be used, not during an input hold', async () => {
    for (const held of [true,false]) {
        let answer
        const s = buildWorld({ admitAsync: ({ requested }) => new Promise(resolve => {
            answer = () => resolve(accept(requested))
        }) })
        const runner = start(s, 'speed 100\nfw 100')
        s.tick(0)
        const release = held && s.defer(runner)
        s.tick(500)
        answer()
        await settle()
        if (held) {
            s.tick(750)
            release()
            const releaseAgain = s.defer(runner)
            s.tick(900)
            releaseAgain()
        }
        s.tick(held ? 1500 : 750)
        const startAt = held ? 750 : 500
        assert.equal(runner.inFlight?.t0, startAt)
        assert.equal(runner.inFlight?.t1, startAt+1000)
        assert.deepEqual(settleThrough(s, startAt+1000), { errors: [], settled: true })
        assert.deepEqual(worldOf(runner), [100,0,0])
    }
})

test('an ordinary requested point survives a source edit; the next expression reads anew', async () => {
    let answer
    const requestedPoints = []
    const s = buildWorld({ admitAsync({ frame, requested }) {
        if (frame.name !== 'writer') return accept(requested)
        requestedPoints.push([...requested.position])
        if (!answer) return new Promise(resolve => { answer = () => resolve(accept(requested)) })
        return accept(requested)
    } })
    s.hotSwapChild('P', fork('P', '', at(50)))
    finish(s)
    const A = start(s, 'jmpto P.x 0\nwait 1\njmpto P.x 10')
    s.tick(0)
    s.hotSwapChild('P', fork('P', 'let F', at(10)))
    answer()
    await settle()
    finish(s)
    assert.deepEqual(worldOf(A), [50,0,0])
    assert.deepEqual(settleThrough(s, 1000), { errors: [], settled: true })
    assert.deepEqual(requestedPoints, [[50,0,0],[10,10,0]])
    assert.deepEqual(worldOf(A), [10,10,0])
})

test('severing the only link to a held input dates the answer without waiting for a tick', async () => {
    for (const immediate of [true,false]) {
        let answer
        const s = buildWorld({ clock: () => 0, admitAsync: ({ requested }) => new Promise(resolve => {
            answer = () => resolve(accept(requested))
        }) })
        const point = s.hotSwapChild('P', fork('P', '', at(200)))
        const link = s.hotSwapChild('link', fork('link', ''))
        finish(s)
        const runner = start(s, 'speed 100\nfw 100')
        s.tick(0)
        s.laws.apply(bindLaw({ feature: 'distance', endpoints: [runner.id,point.id],
            scope: link.id, frame: link.id, predicate: 200, owner: { line: 1 } }))
        const release = s.defer(point)
        s.tick(500)
        answer()
        await settle()
        s.tick(750)
        assert.equal(runner.inFlight, null)
        s.removeChild('link')
        if (immediate) s.tick(750)
        s.tick(1350)
        assert.equal(runner.inFlight?.t0, 750)
        assert.equal(runner.inFlight?.t1, 1750)
        release()
    }
})
