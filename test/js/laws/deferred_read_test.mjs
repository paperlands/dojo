import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'
import { settle } from './walk.mjs'
import { axle, invite } from './reunion.mjs'

function seat(s, name, code) {
    const frame = s.hotSwapChild(name, fork(name, code), { fresh: true })
    const result = settle(s, 0)
    assert.ok(result.settled)
    assert.deepEqual(result.errors, [])
    return frame
}

test('a fresh question loses only its retired subject, even with zero numerical sensitivity', () => {
    for (const old of ['A', 'D']) for (const replaced of ['A', 'D']) for (const x of [3, 19]) {
        const s = buildWorld({ clock: () => 0 })
        const meet = (name, at = 3) => seat(s, name, 'jmpto ' + at + ' 0')
        const initial = { A: meet('A'), D: meet('D') }
        const reader = seat(s, 'reader', `let who = ${old}
fn past who.x
let guard = (4+0*who.x,5)
wait 1
let fresh = ${old}
let again = 4+0*who.x
let now = 4+0*fresh.x
let kept = 4+0*past
let saved = past
let direct = fresh.x
let placed = guard.x
jmpto 4+who.x*0 7`)
        const guard = reader.children.get('guard')
        assert.deepEqual(worldOf(guard), [4, 5, 0])
        const successor = meet(replaced, x)
        assert.notEqual(successor, initial[replaced])
        const { errors } = settle(s, 1000)
        assert.equal(s.boundSubject('who', 'reader'), initial[old])
        assert.equal(s.boundSubject('fresh', 'reader'), old === replaced ? successor : initial[old])
        assert.deepEqual(worldOf(guard), [4, 5, 0])
        assert.equal(s.registry.get(guard.id), guard)
        const read = key => s.readScalar(key, 'reader')
        assert.equal(read('saved').value, 3)
        assert.equal(read('direct').value, old === replaced ? x : 3)
        assert.equal(read('placed').value, 4)
        for (const key of ['now', 'kept']) assert.deepEqual(read(key), { kind: 'value', value: 4 })
        if (old === replaced) {
            const message = 'retired subject: ' + old
            assert.deepEqual(read('again'), { kind: 'unsupported', message })
            assert.deepEqual(errors.map(e => e.message), [message])
            assert.deepEqual(worldOf(reader), [0, 0, 0])
        } else {
            assert.deepEqual(read('again'), { kind: 'value', value: 4 })
            assert.deepEqual(errors, [])
            assert.deepEqual(worldOf(reader), [4, 7, 0])
        }
    }
})

test('losing an answer does not require losing the subject', () => {
    for (const expr of ['4', '4+0*past', '4+0*(1/(who.x-4))']) {
        const s = buildWorld({ clock: () => 0 })
        const d = seat(s, 'D', 'jmpto 3 0\nwait 0.5\njmpto 4 0')
        const reader = seat(s, 'reader', `let who = D
fn past 1/(who.x-4)
let made = ${expr}
wait 1
jmpto ${expr} 7`)
        assert.equal(s.readScalar('made', 'reader').value, 4)
        const { errors } = settle(s, 1000)
        assert.equal(s.registry.get(d.id), d)
        assert.equal(s.boundSubject('who', 'reader'), d)
        assert.equal(worldOf(d)[0], 4)
        if (expr.includes('who')) {
            assert.ok(!Number.isFinite(s.readScalar('made', 'reader').value))
            assert.match(errors[0].message, /No measure/)
            assert.deepEqual(worldOf(reader), [0, 0, 0])
        } else {
            assert.deepEqual(errors, [])
            assert.deepEqual(worldOf(reader), [4, 7, 0])
        }
    }
})

function sleeping(guard = '') {
    const world = axle({ reader: 'memory' })
    const { s } = world
    const reader = seat(s, 'listener', `let who = D
let survivor = A
fn past who.x
let lever
let owl = when "bell" mode do
  ${guard && 'let guard = (' + guard + ',5)'}
  wait 1
  when lever.x > 0 do
    jmpto who.x 9
  end
  when lever.x == 0 do
    jmpto past 7
  end
end`)
    seat(s, 'speaker', 'shout "bell" 1')
    const owl = reader.children.get('owl')
    assert.equal(owl.resumeAt, 1000)
    assert.equal(owl.mailbox.length, 0)
    return { world, owl, lever: reader.children.get('lever') }
}

test('a delivered message and a scheduled wake do not decide a future need', () => {
    for (const action of ['memory', 'ask', 'keep', 'cancel']) {
        const { world, owl, lever } = sleeping()
        const { s } = world
        assert.ok(invite(world).decide().ok)
        if (action !== 'keep') {
            s.removeChild('D')
            seat(s, 'D', 'jmpto 4 0')
        }
        assert.ok(settle(s, 500).settled)
        if (action === 'cancel') s.removeChild('listener')
        if (action === 'ask' || action === 'keep')
            assert.equal(s.requestMotion(lever, at(8, 0), s.motionRevision, 'world').kind, 'accept')
        const { errors } = settle(s, 1000)
        assert.deepEqual(errors.map(e => e.message), action === 'ask' ? ['retired subject: D'] : [])
        if (action === 'cancel') assert.equal(s.registry.has(owl.id), false)
        else assert.deepEqual(worldOf(owl), { memory: [4, 7, 0], ask: [0, 0, 0], keep: [4, 9, 0] }[action])
    }
})

test('a standing placement can need an input even when its value never varies', () => {
    for (const input of ['who', 'survivor']) {
        const { world, owl } = sleeping('4+0*' + input + '.x')
        const { s } = world
        const guard = owl.children.get('guard')
        assert.deepEqual(worldOf(guard), [4, 5, 0])
        const proposal = invite(world)
        if (input === 'who') {
            assert.equal(proposal.reason, 'required-participant')
            assert.deepEqual(proposal.claims, [{
                scope: owl.id, feature: 'position', endpoints: [guard.id], role: 'input',
            }])
        } else assert.ok(proposal.decide().ok)
        s.removeChild('listener')
        assert.ok(settle(s, 0).settled)
        assert.ok(invite(world).decide().ok)
    }
})
