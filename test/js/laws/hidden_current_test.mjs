import test from 'node:test'
import assert from 'node:assert/strict'
import { createHermiteFlow } from '../../../assets/js/turtling/hermite.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { transitionLaw, judgeTransition } from '../../../assets/js/turtling/laws/transition.js'
import { walk } from './walk.mjs'

const line = x => Object.freeze([x, 0, 0])

function state(t, x, v, q, current) {
    return Object.freeze({ t, position: line(x), velocity: line(v), q, current })
}

const model = Object.freeze({
    method: 'constant-current',
    createSystem: () => Object.freeze({ field: 0 }),
    seedKnot: ({ tSec, pose, spec }) => state(tSec, pose.position[0], 2, 0, spec.current),
    retimeKnot: (knot, t) => Object.freeze({ ...knot, t }),
    integrate({ knot, system, horizonSec }) {
        const { t: t0, position: [x], velocity: [v], q, current } = knot
        const t1 = t0 + horizonSec
        const sample = t => {
            const u = t - t0, e = system.field
            return state(t, x + u*v + e*u*u*(q/2 + current*u/6),
                v + e*u*(q + current*u/2), q + current*u, current)
        }
        return Object.freeze({ t0, t1, start: knot, end: sample(t1), sample,
            witness: Object.freeze({ origin: 'integrated' }) })
    },
    toFlow({ epoch: { start, end }, ...spec }) {
        return createHermiteFlow({ ...spec, suspendOwner: false,
            positions: [start.position, end.position], velocities: [start.velocity, end.velocity] })
    },
    knotFromReading({ epoch, tSec, reading }) {
        assert.equal(reading.phase, null)
        return epoch.sample(tSec)
    },
    applyIntervention({ knot, intervention }) {
        return { knot, system: Object.freeze({ field: intervention }) }
    },
})

function balances(pair) {
    return transitionLaw({ before: pair.map(f => f.id), balances: [
        { quantity: 'momentum', exchange: line(0) }, { quantity: 'kinetic' },
    ] })
}

function measurements(pair, histories, time, side) {
    return histories.map((history, i) => {
        const { velocity } = history.observe(time, side)
        return { id: pair[i].id, phase: { momentum: velocity, kinetic: velocity[0] ** 2 / 2 } }
    })
}
function experiment(chunkSec) {
    const { s, point, advance } = walk('let north\nlet south\nwait 2')
    const pair = [point('north'), point('south')]
    for (const [i, frame] of pair.entries()) {
        const bound = s.carriers.bind(frame, { model, current: i ? -1 : 1, chunkSec, stepSec: 1/16 })
        assert.ok(bound.ok, bound.reason)
    }
    advance(375)
    const [a,b] = pair.map(frame => s.peekReading(frame))
    assert.deepEqual(a.reading, b.reading)
    assert.equal(a.reading.phase, null)
    const requests = pair.map((frame, i) => ({
        frame, basis: [a,b][i].basis, intervention: 6, ghostHorizonSec: 0.5,
    }))
    const revision = s.motionRevision
    const flights = pair.map(f => f.inFlight)
    for (const check of [
        () => s.carriers.keep(balances(pair)),
        () => s.carriers.admitInterventions(requests, balances(pair)),
    ]) {
        assert.equal(check().reason, 'unsupported-cohort')
        assert.equal(s.motionRevision, revision)
        assert.equal(s.ghosts.size, 0)
        pair.forEach((f,i) => assert.equal(f.inFlight, flights[i]))
    }
    const change = s.carriers.admitInterventions(requests)
    assert.ok(change.ok, change.reason)
    assert.deepEqual(pair.map(f => s.carriers.witness(f).knot.q), [0.375,-0.375])
    advance(875)
    const past = createObservation(s,875).histories(pair)
    for (const t of [0.125,0.25,0.375]) assert.deepEqual(past[0].observe(t),past[1].observe(t))
    for (const h of past) assert.deepEqual(h.observe(0.375).velocity,line(2))
    const actual = past.map(h => h.observe(0.875,'left').position[0])
    const controls = s.ghosts.sample(875).map(g => g.reading)
    assert.deepEqual(controls.map(k => k.position[0]), [1.75,1.75])
    assert.deepEqual(controls.map(k => k.q), [0.875,-0.875])
    assert.deepEqual(actual,[1.75+0.40625,1.75-0.40625])
    const law = balances(pair)
    const before = measurements(pair, past, 0.375, 'left')
    const after = measurements(pair, past, 0.375, 'right')
    assert.ok(judgeTransition(law, before, after).ok)
    const later = measurements(pair, past, 0.875, 'left')
    const interval = judgeTransition(law, after, later)
    assert.equal(interval.reason, 'balance-conflict')
    assert.deepEqual(interval.balances.map(b => b.residual), [line(0), 3.515625])
    return actual
}

test('two identical passages answer the same field switch oppositely, inside a chunk or after rollover', () => {
    assert.deepEqual(experiment(1),experiment(0.25))
})
