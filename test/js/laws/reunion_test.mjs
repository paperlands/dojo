import test from 'node:test'
import assert from 'node:assert/strict'
import { createKnot, createFreeRotorSystem, RIGID_ROTOR_MODEL } from '../../../assets/js/turtling/dynamics.js'
import { createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { transitionLaw } from '../../../assets/js/turtling/laws/transition.js'
import { fork, worldOf } from './harness.mjs'
import { axle, invite } from './reunion.mjs'

function inventory({ s, A, D }) {
    return {
        members: [A, D].map(f => [s.registry.get(f.id) === f, s.carriers.witness(f)?.knot.Lb[2]]),
        motion: s.motionRevision, ghosts: s.ghosts.size,
        claims: s.laws.active().map(l => [l.scope, l.address, l.sourceIds]),
    }
}

test('one successor, two contributors: the wheel keeps its ID but changes its constitution', () => {
    const world = axle(), { A, D } = world
    const before = inventory(world)
    const result = invite(world).decide()
    assert.ok(result.ok)
    const { balance, successor } = result
    assert.deepEqual([balance.retained, balance.born, balance.retired], [[A.id], [], [D.id]])
    assert.equal(successor.id, A.id)
    assert.deepEqual(successor.from, [A.id, D.id])
    assert.deepEqual(successor.system.inertia, [2, 2, 2])
    const future = successor.epoch.sample(0.25)
    assert.deepEqual([future.omega[2], future.Ls[2], future.H], [4, 8, 16])
    assert.notEqual(future.R.z, 0)
    assert.deepEqual(inventory(world), before)
})

test('relative motion has a price even when the final spin is identical', () => {
    for (const [speeds, difference] of [[[6, 2], 4], [[4, -4], 16], [[-2, -6], 4]]) {
        const world = axle({ speeds }), before = inventory(world)
        const sealed = invite(world)
        assert.equal(sealed.reason, 'balance-conflict')
        assert.deepEqual(sealed.balances.map(b => b.residual), [[0, 0, 0], -difference])
        assert.equal(invite(world, difference + 1).reason, 'balance-conflict')
        const accounted = invite(world, difference).decide()
        assert.equal(accounted.successor.phase.H + difference, (speeds[0] ** 2 + speeds[1] ** 2) / 2)
        assert.deepEqual(inventory(world), before)
    }
})

test('identical gauges: the required input to C is not a solve endpoint or a remembered value', () => {
    for (const reader of ['live', 'memory', 'survivor']) {
        const world = axle({ reader }), { s, A, D, eye } = world
        const C = eye.children.get('C'), before = inventory(world)
        assert.deepEqual(worldOf(C), [4, 5, 0])
        assert.equal(s.readScalar('reading', 'eye').value, 4)
        const [law] = s.laws.active()
        assert.deepEqual(law.endpoints, [C.id])
        assert.deepEqual(law.sourceIds, reader === 'live' ? [C.id, D.id] : reader === 'survivor' ? [C.id, A.id] : [C.id])
        const proposal = invite(world)
        assert.ok(proposal.balance.ok)
        if (reader === 'live') {
            assert.equal(proposal.reason, 'required-participant')
            assert.deepEqual(proposal.claims, [{ scope: eye.id, feature: 'position', endpoints: [C.id], role: 'input' }])
        } else {
            const future = proposal.decide()
            assert.ok(future.ok)
            assert.deepEqual(future.continuing, [{
                scope: eye.id, feature: 'position', endpoints: [C.id], sources: law.sourceIds,
            }])
        }
        assert.deepEqual(inventory(world), before)
    }
})

test('memory keeps provenance, not a new claim on the survivor or a namesake', () => {
    const world = axle({ reader: 'memory' }), { s, A, D, eye } = world
    const old = invite(world)
    assert.ok(old.decide().ok)
    assert.equal(s.boundSubject('who', 'eye'), D)
    s.removeChild('D')
    const fresh = s.hotSwapChild('D', fork('D', 'jmpto 99 0'))
    s.tick(0)
    assert.equal(old.decide().reason, 'stale-meeting')
    assert.equal(s.registry.has(D.id), false)
    assert.notEqual(fresh, D)
    assert.notEqual(A, D)
    assert.equal(s.boundSubject('who', 'eye'), D)
    assert.deepEqual(worldOf(fresh), [99, 0, 0])
    assert.equal(s.readScalar('reading', 'eye').value, 4)
    assert.deepEqual(worldOf(eye.children.get('C')), [4, 5, 0])
})

test('the owner can withdraw its own claim, not somebody else’s continuing need', () => {
    const world = axle({ reader: 'live', pin: true }), { s, D, owner, eye } = world
    const before = inventory(world), pinned = invite(world)
    assert.ok(pinned.balance.ok)
    assert.deepEqual(pinned.claims.find(c => c.scope === owner.id), {
        scope: owner.id, feature: 'coordinate', endpoints: [D.id], role: 'endpoint',
    })
    assert.deepEqual(inventory(world), before)
    s.removeChild('owner')
    assert.deepEqual(invite(world).claims.map(c => c.scope), [eye.id])
    s.removeChild('eye')
    assert.ok(invite(world).decide().ok)
    const remembered = axle({ reader: 'memory', pin: true })
    assert.equal(invite(remembered).reason, 'required-participant')
    remembered.s.removeChild('owner')
    assert.ok(invite(remembered).decide().ok)
})

test('a new standing balance is still present when it vetoes the change of membership', () => {
    const world = axle(), { s, A, D } = world
    const prepared = invite(world)
    const keep = ids => {
        const law = transitionLaw({ before: ids, balances: [{ quantity: 'Ls', exchange: [0, 0, 0] }] })
        assert.ok(s.carriers.keep(law).ok)
        return law
    }
    const pair = keep([A.id, D.id]), ring = keep([D.id])
    const before = inventory(world)
    assert.equal(prepared.decide().reason, 'standing-balance')
    assert.deepEqual(inventory(world), before)
    assert.ok(s.carriers.release(pair))
    assert.equal(s.carriers.hasStandingBalance(A), false)
    assert.equal(s.carriers.hasStandingBalance(D), true)
    assert.deepEqual(invite(world).held, [D.id])
    assert.ok(s.carriers.release(ring))
    assert.ok(invite(world).decide().ok)
})
test('absence of discovered edges is not evidence of independence', () => {
    const world = axle()
    world.observe('eye', 'dormant')
    const [row] = world.s.readouts.connections(64).rows
    assert.deepEqual(row.frames, [])
    assert.equal(row.hasValue, false)
    assert.equal(world.s.readScalar('reading', 'eye').value, 4)
    assert.equal(invite(world).reason, 'unknown-support')
    const pending = axle()
    const proposal = invite(pending)
    const late = pending.observe('late', 'live'), before = inventory(pending)
    const decision = proposal.decide()
    assert.equal(decision.reason, 'required-participant')
    assert.equal(decision.claims[0].scope, late.id)
    assert.deepEqual(inventory(pending), before)
})

test('negative control: changing the wheel then cleaning up the ring publishes a third, impossible world', () => {
    const model = { ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow,
        applyIntervention({ knot, intervention }) {
            return { knot: createKnot({ t: knot.t, R: knot.R, Lb: intervention.phase.Lb }), system: intervention.system,
                basisSampleKind: 'knot', exchange: { deltaH: 8, deltaT: 8, deltaV: 0, deltaLb: [0, 0, 4], deltaLs: [0, 0, 4] } }
        } }
    const world = axle({ model }), { s, A, D } = world
    const { successor } = invite(world).decide()
    const total = () => [A, D].reduce((sum, frame) => sum + (s.carriers.witness(frame)?.knot.Lb[2] ?? 0), 0)
    const notices = []
    const off = s.onAcceptedChange(() => notices.push(total()))
    const unwatch = s.ghosts.watch(() => notices.push(total()))
    assert.equal(total(), 8)
    assert.deepEqual(successor.system, createFreeRotorSystem({ inertia: [2, 2, 2] }))
    assert.ok(s.carriers.admitIntervention(A, {
        basis: s.peekReading(A).basis, intervention: successor, ghostHorizonSec: 0.1,
    }).ok)
    off()
    unwatch()
    s.removeChild('D')
    assert.equal(total(), 8)
    assert.deepEqual(notices, [12, 12])
})
