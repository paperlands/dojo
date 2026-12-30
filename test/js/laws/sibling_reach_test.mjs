import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { interpretAction } from '../../../assets/js/turtling/laws/action.js'
import { radialContact, sphere } from '../../../assets/js/turtling/laws/meet.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { applyLaw } from '../../../assets/js/turtling/laws/verdict.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'

const original = `let A
let B
let a = 10
let m = A.x
let distance(A,B) = 30
let distance(B,A) = 40
let A.x = 40
let A.y = 20`
const simple = `let A
let B
let distance(A,B)=5`
const near = (a, b) => assert.ok(Math.hypot(...a.map((x, i) => x - b[i])) < 1e-8, `${a} vs ${b}`)
const points = host => ['A', 'B'].map(name => host.children.get(name))

function run(s, text, fresh = false) {
    const host = s.hotSwapChild('host', fork('host', text), { fresh })
    drive(s)
    assert.equal(host.error, null)
    assert.equal(host.unresolved, null)
    for (const law of s.laws.active()) {
        const ctx = { worldOf: id => worldOf(s.registry.get(id)) }
        assert.equal(AUTHORED[law.feature].measure(law, ctx).status, 'valid')
    }
    return host
}

function touch(s, host, ...wishes) {
    const b = points(host)[1]
    for (const position of wishes) {
        const result = s.requestMotion(b, { ...b.transform.deref(), position }, s.motionRevision)
        assert.equal(result.kind, 'accept')
        drive(s)
    }
    const choices = s.handChoices(host)
    assert.equal(choices.length, 1)
    assert.equal(choices[0].action.kind, 'sphere')
    return choices
}

test('the reversed replacement and both cuts replay from the source, not the preceding turn', () => {
    const edited = original.slice(0, -1)
    const clean = new Map([original, edited].map(text => [text, points(run(buildWorld(), text)).map(worldOf)]))
    for (let i = 0; i < 36; i++) {
        const s = buildWorld(), angle = Math.PI * i / 18
        const action = touch(s, run(s, original), [40 + 40 * Math.cos(angle), 20 + 40 * Math.sin(angle), 0])
        for (const text of [edited, original]) {
            const host = run(s, text)
            const [a, b] = points(host), [centre, home] = clean.get(text)
            near(worldOf(a), centre)
            near(s.handHome(b).position, home)
            near(worldOf(b), interpretAction(action[0].action, sphere(centre, 40), home).at)
            assert.deepEqual(s.handChoices(host), action)
            assert.deepEqual(s.laws.active().map(l => l.owner.line).sort(), [6, 7, 8])
        }
    }
})

test('neither the retained turn nor the endpoint alone identifies the accepted pair', () => {
    function drag(text, ...wishes) {
        const s = buildWorld(), host = run(s, text)
        const input = touch(s, host, ...wishes)
        return { input, pair: points(host).map(worldOf) }
    }
    const rod = simple.replace('=5', '=40')
    const first = drag(rod, [24,0,0]), second = drag(rod, [28,0,0])
    assert.deepEqual(first.input, second.input)
    assert.deepEqual(first.pair, [[-16,0,0],[24,0,0]])
    assert.deepEqual(second.pair, [[-12,0,0],[28,0,0]])

    const tip = [40,20,1]
    const direct = drag(original, tip), detour = drag(original, [40,20,40], tip)
    assert.deepEqual(direct.pair[1], detour.pair[1])
    assert.equal(direct.pair[0][2] - detour.pair[0][2], 80)
})

test('an earlier goto reads the accepted turn; the next source line does not accumulate it', () => {
    const text = 'let A\nlet B\nlet distance(A,B)=30\ngoto B\nlet distance(B,A)=40'
    const s = buildWorld()
    const [choice] = touch(s, run(s, text), [20, 20, 0])
    const turned = r => interpretAction(choice.action, sphere([-r / 2, 0, 0], r), [r / 2, 0, 0]).at
    for (let i = 0; i < 2; i++) {
        const host = run(s, text, true)
        const [a, b] = points(host)
        near(worldOf(host), turned(30))
        near(worldOf(a), [-20, 0, 0])
        near(worldOf(b), turned(40))
        near(s.handHome(b).position, [20, 0, 0])
    }
})

test('a dormant turn survives zero radius; reset restores the current source answer', () => {
    const s = buildWorld()
    const choices = touch(s, run(s, original), [0, 20, 0])
    const folded = run(s, original.replace('= 40\nlet A.x', '= 0\nlet A.x'), true)
    const [a, b] = points(folded)
    assert.notEqual(a, b)
    near(worldOf(a), worldOf(b))
    assert.deepEqual(s.handChoices(folded), choices)
    const host = run(s, original, true), peer = points(host)[1]
    assert.equal(s.requestMotion(peer, s.handHome(peer), s.motionRevision, null, { reset: true }).kind, 'accept')
    drive(s)
    assert.deepEqual(s.handChoices(host), [])
    const clean = points(run(buildWorld(), original)).map(worldOf)
    points(host).forEach((p, i) => near(worldOf(p), clean[i]))
})

test('prefer the old partner when possible, otherwise move it just to contact', () => {
    for (const order of ['A,B', 'B,A']) {
        const prefix = simple.replace('A,B', order)
        for (const [cut, ax, bx] of [['=7.5', 7.5, 2.5], ['=100', 100, 95], ['>=100', 100, 95], ['<=-100', -100, -95]]) {
            const host = run(buildWorld(), `${prefix}\nlet A.x${cut}`)
            assert.deepEqual(points(host).map(worldOf), [[ax, 0, 0], [bx, 0, 0]])
        }
        const fixed = run(buildWorld(), `${prefix}\nlet A.x=0\nlet A.y=100\nlet A.z=4`)
        near(worldOf(points(fixed)[0]), [0, 100, 4])
    }
})

test('on a transverse plane the nearest contact is not the nearest target', () => {
    for (const [cut, a, b] of [['y=100', [2.5,100,0], [2.5,95,0]], ['z=-100', [2.5,0,-100], [2.5,0,-95]]]) {
        const host = run(buildWorld(), `${simple}\nlet A.${cut}`)
        assert.deepEqual(points(host).map(worldOf), [a, b])
    }
})

test('a box wholly inside the sphere offers every farthest corner before selection', () => {
    const box = { kind: 'box', min: [-1, -1, -1], max: [1, 1, 1] }
    const contact = radialContact(box, [2.5, 0, 0], 5)
    assert.equal(contact.kind, 'points')
    assert.deepEqual(contact.at, [[-1, -1, -1], [-1, -1, 1], [-1, 1, -1], [-1, 1, 1]])
    const cuts = [...'xyz'].map(axis => `let A.${axis}<=1\nlet A.${axis}>=-1`).join('\n')
    const [a, b] = points(run(buildWorld(), `${simple}\n${cuts}`)).map(worldOf)
    assert.ok(contact.at.some(corner => corner.every((v, i) => a[i] === v)))
    const moved = Math.hypot(b[0] - 2.5, b[1], b[2])
    assert.ok(Math.abs(moved - (5 - Math.hypot(3.5, 1, 1))) < 1e-9)
})

test('a lawful proposal needs the original measurements, not a projection of each arm', () => {
    const s = buildWorld({ breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', `${simple}\nlet A.y=0\nlet A.z=0\nlet B.z=0\nwait 1\nlet A.x>=-5`))
    s.tick(0)
    const [a,b] = points(host)
    const revision = s.motionRevision, built = new Set()
    const set = AUTHORED.coordinate.set
    try {
        AUTHORED.coordinate.set = law => {
            built.add(law.endpoints[0])
            return set(law)
        }
        s.tick(1000)
    } finally { AUTHORED.coordinate.set = set }
    assert.equal(host.error, null)
    assert.equal(s.laws.count(), 5)
    assert.equal(s.motionRevision, revision + 1)
    assert.deepEqual([worldOf(a), worldOf(b)], [[-2.5,0,0], [2.5,0,0]])
    assert.ok(built.has(a.id))
    assert.ok(!built.has(b.id))
})

test('one acceptance publishes both points; a contradiction publishes neither', () => {
    const s = buildWorld({ breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', `${simple}\nwait 1\nlet A.x=100\nwait 1\nlet A.x<=5`))
    s.tick(0)
    const before = s.motionRevision, seen = []
    s.onAcceptedChange(() => seen.push(points(host).map(worldOf)))
    s.tick(1000)
    const expected = [[100, 0, 0], [95, 0, 0]]
    assert.equal(s.motionRevision, before + 1)
    assert.ok(seen.length > 0)
    for (const pair of seen) assert.deepEqual(pair, expected)
    const owners = s.laws.active().map(l => l.owner)
    s.tick(2000)
    assert.equal(host.error?.kind, 'contradiction')
    assert.equal(s.motionRevision, before + 1)
    assert.deepEqual(points(host).map(worldOf), expected)
    assert.deepEqual(s.laws.active().map(l => l.owner), owners)
})

test('a cut on a free partner is a domain to respect, not a hold', () => {
    for (const axis of ['y','z']) {
        const host = run(buildWorld(), `${simple}\nlet B.${axis}=0\nlet A.x=100`)
        assert.deepEqual(points(host).map(worldOf), [[100,0,0], [95,0,0]])
    }
})

test('no movement permission through a pin or a dependent reading', () => {
    for (const source of [`${simple}\nlet A.x=B.y+100`, `${simple}\nlet D\nlet D.x=B.x\nlet A.x=100`]) {
        const s = buildWorld()
        const host = s.hotSwapChild('host', fork('host', source))
        drive(s)
        assert.equal(host.error?.kind, 'obstructed')
        assert.deepEqual(points(host).map(worldOf), [[-2.5, 0, 0], [2.5, 0, 0]])
    }
    const pinned = buildWorld()
    const blocked = pinned.hotSwapChild('host', fork('host', 'let A\nlet B=(0,0)\nlet distance(A,B)=5\nlet A.x=100'))
    drive(pinned)
    assert.equal(blocked.error?.kind, 'contradiction')
    assert.deepEqual(points(blocked).map(worldOf), [[5, 0, 0], [0, 0, 0]])

})

test('a coordinate method never enlarges an explicit hold or moves a carried partner', () => {
    const cut = `${simple}\nlet B.y=0`
    for (const [text, op, policy] of [[simple, '=', 'prefer-partner'], [cut, '=', 'nearest-centre'], [cut, '>=', 'bounded-centre']]) {
        const s = buildWorld(), host = run(s, text)
        const [a, b] = points(host)
        const world = { transform: () => SE3.identity(), read: (f, edits) => edits?.get(f) ?? f.transform.deref() }
        const spec = { feature: 'coordinate', observer: host, target: a, axis: 'x', op, value: 100 }
        const alone = applyLaw({ ...spec, operation: { policy: 'target-only' } }, s, world)
        assert.equal(alone.kind, 'obstructed')
        const together = applyLaw(spec, s, world)
        assert.equal(together.kind, 'commit')
        assert.deepEqual(together.operation.movable, [a.id, b.id])
        assert.deepEqual(together.law.endpoints, [a.id])
        assert.equal(applyLaw(spec, { registry: s.registry, laws: s.laws, carriers: new Set([b]) }, world).kind, 'obstructed')
        assert.deepEqual(points(host).map(worldOf), [[-2.5, 0, 0], [2.5, 0, 0]])
        assert.equal(together.operation.policy, policy)
    }
})
