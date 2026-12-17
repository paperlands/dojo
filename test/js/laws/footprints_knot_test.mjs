import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, drive, at, worldOf } from './harness.mjs'

const tent = readFileSync(new URL('../../../scripts/play/rungs/footprints-knot.plang', import.meta.url), 'utf8')
const near = (p, q) => assert.ok(Math.hypot(...p.map((v, i) => v - q[i])) < 1e-8, `${p} ≠ ${q}`)

function play(source) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const { P, knot, Q } = Object.fromEntries(host.children)
    const pin = () => s.laws.active().find(l => l.feature === 'position' && l.endpoints[0] === knot.id)
    const move = (x, y) => assert.equal(s.requestMotion(P, at(x, y), s.motionRevision, 'world').kind, 'accept')
    let time = 50000
    const tick = () => s.tick(time++)
    const settle = () => {
        for (let i = 0; i < 12; i++) tick()
        assert.ok(s.done)
        assert.deepEqual(s.errors, [])
        assert.equal(host.error, null)
    }
    settle()
    return { s, host, P, knot, Q, pin, move, tick, settle }
}

test('a redundant plane cannot stop a crossing from carrying a bead', () => {
    for (const plane of ['', 'let Q.z = 0', 'let Q.z = 0\nlet Q.x = 0']) {
        const { s, host, knot, Q, pin, move, settle } = play(tent.replace('18 104', '0 110').replace('let Q.z = 0', plane))
        const initial = pin()
        const seen = []
        for (const f of [knot, Q]) f.transform.watch('pair', () => {
            seen.push([worldOf(knot)[1], worldOf(Q)[1], pin().predicate[1], s.motionRevision])
        })
        move(60, 64)
        settle()
        assert.equal(seen.length, 2)
        assert.deepEqual(seen, Array(2).fill([32, 62, 32, seen[0][3]]))
        near(worldOf(host.children.get('thread')), [0,62,0])
        assert.equal(pin().address, initial.address)
        assert.equal(pin().owner, initial.owner)
        move(0, 80)
        settle()
        near(worldOf(knot), [0,80,0])
        near(worldOf(Q), [0,50,0])
        assert.equal(s.laws.active().filter(l => l.address === initial.address).length, 1)
    }
})

test('the hand turns the unadjusted thread once, including after a round trip', () => {
    for (const plane of ['', 'let Q.z = 0']) {
        const { s, knot, Q, move, settle } = play(tent.replace('18 104', '0 110').replace('let Q.z = 0', plane))
        const request = { rotation: Q.transform.deref().rotation, position: [30,110,0] }
        assert.equal(s.requestMotion(Q, request, s.motionRevision).kind, 'accept')
        settle()
        const offset = () => worldOf(Q).map((v, i) => v - worldOf(knot)[i])
        const held = offset()
        assert.ok(held[0] > 1)
        for (const y of [72, 80, 72, 80]) {
            move(0, y)
            settle()
            near(worldOf(knot), [0,y,0])
            near(offset(), held)
        }
    }
})
test('condition each link on its proposed parent, not on a later child or an old pin', () => {
    for (const pair of ['knot,Q', 'Q,knot']) {
        const src = `let P
let knot = (P.x,0,0)
let knot.z = 0
jmpto 18 24
let Q
let Q.z = 0
let Q.y = 24
let distance(${pair}) = 30
jmpto 28 24
let R
let R.z = 0
let distance(Q,R) = 10`
        const { host, knot, Q, move, settle } = play(src)
        move(6, 0)
        settle()
        near(worldOf(knot), [6,0,0])
        near(worldOf(Q), [24,24,0])
        near(worldOf(host.children.get('R')), [34,24,0])
    }
})

test('an empty follower locus retains the whole accepted pair; a distinct next input can land', () => {
    const { knot, Q, pin, move, settle } = play(tent.replace('let Q.z = 0', 'let Q.z = 0\nlet Q.y = 104'))
    const before = pin()
    move(60,64)
    settle()
    assert.equal(pin(), before)
    near(worldOf(knot), [0,80,0])
    near(worldOf(Q), [18,104,0])
    move(0,86)
    settle()
    near(worldOf(knot), [0,86,0])
    near(worldOf(Q), [24,104,0])
})

test('a point on the shrinking circle supplies another thread without becoming its follower', () => {
    const { s, host, knot, Q, move, settle } = play(`let P
let knot = (0,0,P.x)
jmpto 18 24
let Q
let Q.z=0
let distance(knot,Q)=30
let B=(100,Q.y,0)
jmpto 110 24
let R
let R.z=0
let distance(B,R)=10`)
    const B = host.children.get('B'), R = host.children.get('R')
    for (let z = -29; z <= 29; z++) {
        move(z, 0)
        settle()
        const r = Math.sqrt(900 - z*z)
        near(worldOf(knot), [0,0,z])
        near(worldOf(Q), [0.6*r,0.8*r,0])
        near(worldOf(B), [100,0.8*r,0])
        const [x,y,h] = worldOf(R)
        near([Math.hypot(x-100,y-0.8*r),h], [10,0])
    }
    const revision = s.motionRevision
    settle()
    assert.equal(s.motionRevision, revision)
})

test('the rail has one tangent landing regardless of which coordinate comes first', () => {
    for (const rail of ['let R.x = 3\nlet R.z = 0', 'let R.z = 0\nlet R.x = 3']) {
        const { host, knot, Q, move, settle } = play(`let P
let knot = (P.x,0,0)
jmpto 18 24
let Q
let Q.y = 24
let Q.z = 0
let distance(knot,Q) = 30
jmpto 3 32
let R
${rail}
let distance(Q,R) = 17`)
        const R = host.children.get('R')
        move(2 - 1e-7, 0)
        settle()
        const dx = 17 - 1e-7
        near(worldOf(R), [3,24 + Math.sqrt((17 - dx) * (17 + dx)),0])
        move(0, 0)
        settle()
        near(worldOf(R), [3,32,0])
        move(2, 0)
        settle()
        near(worldOf(knot), [2,0,0])
        near(worldOf(Q), [20,24,0])
        near(worldOf(R), [3,24,0])
        move(2.01, 0)
        settle()
        near(worldOf(knot), [2,0,0])
        near(worldOf(Q), [20,24,0])
        near(worldOf(R), [3,24,0])
    }
})
test('an unavailable last link or held bead cannot publish a prefix', () => {
    for (const held of [false, true]) {
        const { host, knot, Q, pin, move, settle } = play(`let P
let knot = (0,P.y,0)
jmpto 0 30
let Q
let Q.z = 0
let distance(knot,Q) = 30
jmpto 0 40
let R
let R.z = 0
${held ? '' : 'let R.y = 40'}
let distance(Q,R) = 10`)
        const R = host.children.get('R')
        if (held) R.heldAttempts = new Set([{}])
        const original = pin()
        move(0,-20)
        settle()
        assert.equal(pin(), original)
        near(worldOf(knot), [0,0,0])
        near(worldOf(Q), [0,30,0])
        near(worldOf(R), [0,40,0])
    }
})
test('a carrier acquiring either point after capture blocks the entire revision', async () => {
    const { createEpochFlow } = await import('../../../assets/js/turtling/flow.js')
    const { RIGID_ROTOR_MODEL, createFreeRotorSystem } = await import('../../../assets/js/turtling/dynamics.js')
    for (const name of ['knot', 'Q']) {
        const { s, host, knot, Q, pin, move, tick } = play(tent)
        const original = pin()
        move(60,64)
        tick()
        assert.ok(s.root._derivedMoves.some(m => m.spec.target === knot))
        const frame = host.children.get(name)
        const bound = s.carriers.bind(frame, {
            model: { ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow },
            system: createFreeRotorSystem({ inertia: [2,2,1] }), Lb: [0.4,0.2,5],
        })
        assert.ok(bound.ok)
        tick()
        assert.ok(s.carriers.has(frame))
        assert.equal(pin(), original)
        near(worldOf(knot), [0,80,0])
        near(worldOf(Q), [18,104,0])
    }
})
test('a queued crossing cannot move a retired bead or its namesake', () => {
    const { s, knot, Q, move, tick, settle } = play(tent)
    move(60,64)
    tick()
    assert.ok(s.root._derivedMoves.some(m => m.spec.target === knot))
    s.removeChild('host')
    const next = s.hotSwapChild('host', fork('host', tent))
    settle()
    assert.notEqual(next.children.get('Q'), Q)
    near(worldOf(next.children.get('knot')), [0,80,0])
    near(worldOf(next.children.get('Q')), [18,104,0])
    assert.equal(s.registry.has(knot.id), false)
})

test('a follower supplying its own moving pin is not a free response', () => {
    for (const source of [`let P
jmpto 0 30
let Q
let Q.z=0
let knot = (0,P.y+Q.y-30,0)
let distance(knot,Q) = 30`, `let P
jmpto 0 30
let Q
let Q.z=0
let tent = path (-60,P.y,0) (60,2Q.y-60,0)
let reed = path((0,-110,0), (0,110,0))
let knot = intersect(tent.path,reed.path)
let distance(knot,Q)=30`, `let P
jmpto 0 30
let Q
let Q.z=0
jmpto 100 30
let R
let R.z=0
let knot = (0,P.y+R.y-30,0)
let B = (100,Q.y-30,0)
let distance(knot,Q)=30
let distance(B,R)=30`]) {
        const { knot, Q, move, settle } = play(source)
        move(0,2)
        settle()
        near(worldOf(knot), [0,0,0])
        near(worldOf(Q), [0,30,0])
    }
})
