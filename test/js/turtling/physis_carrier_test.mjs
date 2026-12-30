import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { createCurveFlow, createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { createCarrierStore } from '../../../assets/js/turtling/carrier.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    RIGID_ROTOR_MODEL,
    compareIntervention,
    createFreeRotorSystem,
    createGravityPort,
    createInertiaIntervention,
    createImpulseIntervention,
    createKnot,
    createPortsIntervention,
    createRigidRotorSystem,
    integrateRotorEpoch,
} from '../../../assets/js/turtling/dynamics.js'
import { createPlayCatch } from '../../../assets/js/turtling/catch.js'
import { transitionLaw } from '../../../assets/js/turtling/laws/transition.js'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })
const INERTIA = [2, 2, 1]
const Lb0 = [0.4, 0.2, 5]
const gravity = () => createPortsIntervention({ ports: [createGravityPort({ strength: 9.81 })] })

function world(script = 'let A\nlet B\nlet C\nwait 2') {
    const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
    const compositor = createCompositor(scheduler, {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(),
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => { throw Error('no labels in this fixture') } })
    scheduler.hotSwapChild('host', fork('host', script), { fresh: true, deferStart: true })
    compositor.advance(0)
    const host = scheduler.root.children.get('host')
    return { scheduler, compositor, host, A: host.children.get('A'), B: host.children.get('B'), C: host.children.get('C') }
}

function bound(opts = {}) {
    const w = world()
    const bound0 = w.scheduler.carriers.bind(w.A, {
        model: ROTOR_MODEL,
        system: createFreeRotorSystem({ inertia: INERTIA }),
        Lb: Lb0,
        at: 0,
        chunkSec: 0.25,
        stepSec: 0.005,
        untilMs: 5000,
        ...opts,
    })
    assert.equal(bound0.ok, true, JSON.stringify(bound0))
    return { ...w, carrier: bound0.carrier }
}

function driveTo(compositor, from, to, cadence = 16) {
    for (let t = from + cadence; t <= to; t += cadence) compositor.advance(t)
    compositor.advance(to)
}

function resumeTo(compositor, anchorNow, deltaMs, cadence = 16) {
    compositor.setHeld(false)
    compositor.advance(anchorNow)
    for (let dt = cadence; dt < deltaMs; dt += cadence) compositor.advance(anchorNow + dt)
    compositor.advance(anchorNow + deltaMs)
}

function poseOf(scheduler, frame) {
    const pose = scheduler.poseAt(frame)
    return [pose.position[0], pose.position[1], pose.position[2], pose.rotation.w, pose.rotation.x, pose.rotation.y, pose.rotation.z]
}

describe('Pillar 2 & 3 — pure carrier mechanism, admitted intervention, and detached ghosts', () => {
    test('a newly bound rotor has no past, even when a settled seek did no work', t => {
        for (const neighbor of ['', 'as C do\n speed 10\n fw 100\nend\n', 'as C do\n wait 0.6\nend\n']) {
            for (const tail of ['wait 2', '']) {
                for (const flush of [false, true]) {
                    const { scheduler: s, compositor: c, B } = world('let B\n' + neighbor + tail)
                    t.after(() => c.dispose())
                    const end = s.end
                    assert.ok(c.seekTo(800))
                    if (flush) c.flush()
                    if (end != null) assert.equal(s.end, end)
                    const times = []
                    const off = s.onAcceptedChange(r => times.push(r.at))
                    assert.equal(s.proposePlace(['host', 'B'], [0, 7, 0], s.motionRevision).kind, 'accept')
                    off()
                    const result = s.carriers.bind(B, {
                        model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }),
                        Lb: Lb0, chunkSec: 0.25, untilMs: 5000,
                    })
                    assert.ok(result.ok, result.reason)
                    assert.deepEqual([times, B.inFlight.t0, B.inFlight.t1], [[800], 800, 1050], JSON.stringify({ neighbor, tail, flush }))
                    c.flush()
                    assert.equal(s.peekReading(B).reading.rotation.w, 1)
                }
            }
        }
    })

    test('drawing a caught play cannot admit an intervention beyond the breakpoint', t => {
        const { scheduler: s, compositor: c, A } = world('let A\nlet B\nwait 0.08\nfw 1\nwait 2')
        t.after(() => c.dispose())
        assert.ok(s.carriers.bind(A, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0,
            at: 0, chunkSec: 0.25, untilMs: 5000,
        }).ok)
        const stop = createPlayCatch({ scheduler: s, compositor: c }, {
            seat: 'host', line: 4, hold: () => { c.setHeld(true); return { id: 1 } }, release: () => c.setHeld(false),
        })
        stop.arm()
        assert.ok(c.hold({ id: 71, witness: () => true }))
        assert.equal(c.seekTo(180, { lease: 71, quiet: true }), false)
        assert.equal(c.playhead, 0)
        c.setHeld(false)
        assert.ok(c.seekTo(40))
        assert.equal(s.peekReading(A).basis.landedT, 40)
        assert.ok(c.seekTo(180))
        assert.equal(stop.read().instant, 80)
        assert.equal(c.playhead, 180)
        assert.equal(c.observedAt, 80)
        c.flush()
        assert.equal(s.time.current, 80)
        const future = s.peekReading(A, 180)
        assert.equal(s.validateReadingBasis(future.basis).valid, false)
        const { basis } = s.peekReading(A)
        assert.equal(basis.landedT, 80)
        assert.ok(s.carriers.admitIntervention(A, { basis, intervention: gravity() }).ok)
        assert.equal(A.inFlight.t0, 80)
        stop.cancel()
    })

    test('an unserviced held horizon never changes which phase is admissible', t => {
        const { scheduler: s, compositor: c, A } = bound({ chunkSec: 0.25 })
        t.after(() => c.dispose())
        c.seekTo(120)
        const { basis } = s.peekReading(A)
        assert.equal(basis.landedT, 120)
        c.hold({ id: 7, witness: () => true })
        c.scrubTo(180)
        c.flush()
        c.advance(300)
        assert.equal(c.playhead, 180)
        assert.equal(s.validateReadingBasis(basis).valid, true)
        assert.ok(c.seekTo(180, { lease: 7, quiet: true }))
        assert.equal(s.peekReading(A).basis.landedT, 180)
        assert.equal(s.validateReadingBasis(basis).valid, false)
    })
    test('fork attribution: change the horizon, then change the inertia', t => {
        const inertia = [1, 2, 3]
        function arm(ghostHorizonSec, variantInertia, chunkSec = 0.010) {
            const { scheduler, compositor, A } = bound({ chunkSec, Lb: [1, 2, 3], system: createFreeRotorSystem({ inertia }) })
            driveTo(compositor, 0, 1)
            compositor.setHeld(true)
            const cut = scheduler.peekReading(A)
            assert.equal(cut.ok, true)
            assert.equal(cut.reading.phase.sampleKind, 'dense')
            const edit = scheduler.carriers.admitIntervention(A, {
                basis: cut.basis, intervention: createInertiaIntervention({ inertia: variantInertia }), ghostHorizonSec,
            })
            assert.equal(edit.ok, true)
            let last = 1
            return [1, 8, 21].map(ms => {
                resumeTo(compositor, last, ms - last)
                compositor.setHeld(true)
                last = ms
                const live = scheduler.peekReading(A)
                assert.equal(live.ok, true)
                assert.equal(live.basis.landedT, ms)
                const ghost = scheduler.ghosts.sample(ms).find(g => g.id === edit.ghostId)
                assert.ok(ghost)
                return [live.reading.phase, ghost.reading]
            })
        }
        function gap(a, b) {
            const u = a.R, v = b.R
            const sign = u.w * v.w + u.x * v.x + u.y * v.y + u.z * v.z < 0 ? -1 : 1
            const chord = Math.hypot(...['w', 'x', 'y', 'z'].map(k => u[k] - sign * v[k]))
            return [Math.hypot(...a.Lb.map((x, i) => x - b.Lb[i])), 4 * Math.asin(Math.min(1, chord / 2))]
        }
        const matched = arm(0.020, inertia), longer = arm(0.024, inertia), changed = arm(0.020, [1.05, 2, 3])
        const offGrid = arm(0.024, inertia, 0.012), offGridChanged = arm(0.024, [1.05, 2, 3], 0.012)
        assert.ok(gap(matched[0][0], matched[2][0]).every(d => d > 0.01), 'solid must move in both phase coordinates')
        for (let i = 0; i < matched.length; i++) {
            assert.ok(gap(...matched[i]).every(d => d < 1e-12), 'matched no-op')
            assert.ok(gap(matched[i][0], longer[i][0]).every(d => d < 1e-12), 'ghost horizon cannot move the solid')
            assert.ok(gap(matched[i][1], changed[i][1]).every(d => d < 1e-12), 'inertia edit cannot move the control')
        }
        assert.ok(gap(...changed[0]).every(d => d < 1e-12), 'inertia edit preserves the cut phase')
        const nuisance = gap(...longer[2]), effect = gap(...changed[2])
        assert.ok(effect.every((d, i) => d > 1e-4 && d > 100 * nuisance[i]), 'resolved edit above schedule difference')

        assert.ok(gap(offGrid[0][0], offGrid[2][0]).every(d => d > 0.01), 'the off-grid stream still moves the solid')
        for (let i = 0; i < offGrid.length; i++) {
            assert.ok(gap(...offGrid[i]).every(d => d < 1e-12), 'off-grid matched no-op agrees with its own control')
            assert.ok(gap(offGrid[i][0], matched[i][0]).every(d => d < 1e-12), 'a 12 ms chunk cannot move the solid')
            assert.ok(gap(offGrid[i][0], longer[i][0]).every(d => d < 1e-12), 'nor can the ghost horizon')
            assert.ok(gap(offGrid[i][1], offGridChanged[i][1]).every(d => d < 1e-12), 'nor an inertia edit move the control')
        }
        assert.ok(gap(...offGridChanged[0]).every(d => d < 1e-12), 'off-grid inertia edit preserves the cut phase')
        const offGridNoise = gap(...offGrid[2]), offGridEffect = gap(...offGridChanged[2])
        assert.ok(offGridEffect.every((d, i) => d > 1e-4 && d > 100 * offGridNoise[i]),
            'off-grid control keeps the schedule nuisance below the edit')
        t.diagnostic(`at +20ms [momentum gap, radians]: longer no-op ${nuisance}; matched edit ${effect}; off-grid no-op ${offGridNoise}; off-grid edit ${offGridEffect}`)
    })
    test('bind seeds at the logical instant and unfolds fixed chunks identically at any cadence', () => {
        const run = (cadence) => {
            const { scheduler, compositor, A } = bound()
            driveTo(compositor, 0, 1088, cadence)
            const witness = scheduler.carriers.witness(A)
            return {
                pose: poseOf(scheduler, A),
                chunkIndex: witness.chunkIndex,
                knot: [...witness.knot.Lb],
                rotation: [witness.knot.R.w, witness.knot.R.x, witness.knot.R.y, witness.knot.R.z],
                frontier: scheduler.time.frontier,
                method: witness.method,
            }
        }
        const fine = run(16)
        assert.deepEqual(run(100), fine)
        assert.deepEqual(run(1000), fine)
        assert.equal(fine.frontier, 1000)
        assert.equal(fine.chunkIndex, 4)
        assert.equal(fine.method, 'cayley-spherical-midpoint')

        const { scheduler, A, host } = bound({ at: 0 })
        assert.deepEqual(scheduler.carriers.bind(A, { model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0 }), {
            ok: false, reason: 'already-bound',
        })
        assert.deepEqual(scheduler.carriers.bind(host, { model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0 }), {
            ok: false, reason: 'not-settled',
        })
        assert.equal(scheduler.carriers.bind(host.children.get('B'), { system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0 }).reason, 'invalid-spec')
        assert.equal(scheduler.carriers.bind(host.children.get('B'), { model: RIGID_ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0 }).reason, 'invalid-spec')
        assert.equal(scheduler.carriers.bind(host.children.get('B'), { model: ROTOR_MODEL, system: { inertia: [1, 0, 2] }, Lb: Lb0 }).reason, 'invalid-spec')
        assert.equal(scheduler.carriers.bind(host.children.get('B'), { model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, chunkSec: 0 }).reason, 'invalid-spec')
        assert.equal(scheduler.carriers.bind(host.children.get('B'), { model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, stepSec: -1 }).reason, 'invalid-spec')
    })

    test('the admitted gravity switch keeps a detached ghost on the same clock and matches the offline arms', () => {
        const { scheduler, compositor, A } = bound()
        driveTo(compositor, 0, 368)
        compositor.setHeld(true)
        const registrySize = scheduler.registry.size
        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        assert.equal(peek.basis.landedT, scheduler.time.current)

        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: gravity(),
            ghostHorizonSec: 3.13,
            ghostMode: 'restarted-control',
        })
        assert.equal(admitted.ok, true, JSON.stringify(admitted))
        assert.equal(admitted.basisSampleKind, 'dense')
        assert.equal(scheduler.registry.size, registrySize)

        const phase = peek.reading.phase
        const offline = compareIntervention({
            basis: { t: phase.t, R: phase.R, Lb: phase.Lb, sampleKind: phase.sampleKind },
            baseSystem: createFreeRotorSystem({ inertia: INERTIA }),
            intervention: gravity(),
            horizonSec: 3.13,
            stepSec: 0.005,
        })
        assert.equal(admitted.exchange.deltaH, offline.exchange.deltaH)
        assert.equal(admitted.exchange.deltaT, 0)
        assert.deepEqual([...admitted.exchange.deltaLb], [0, 0, 0])

        const heldAt = scheduler.time.current
        const first = scheduler.ghosts.sample(heldAt)
        const second = scheduler.ghosts.sample(heldAt)
        assert.deepEqual(first, second)
        assert.equal(first.length, 1)
        assert.equal(first[0].origin, 'integrated')
        assert.equal(first[0].pickable, false)
        assert.equal(first[0].subjectRetired, false)
        const cutSec = heldAt / 1000
        const ghostLb = offline.control.sample(cutSec).Lb
        assert.ok(Math.abs(first[0].reading.Lb[0] - ghostLb[0]) < 1e-12)
        assert.ok(Math.abs(first[0].reading.Lb[1] - ghostLb[1]) < 1e-12)

        resumeTo(compositor, 368, 2000, 16)
        assert.equal(scheduler.time.current, 2368)
        const live = scheduler.ghosts.sample(scheduler.time.current)
        assert.equal(live.length, 1)
        const tSec = scheduler.time.current / 1000
        const controlLb = offline.control.sample(tSec).Lb
        const variantLb = offline.variant.sample(tSec).Lb
        const ghostGap = Math.abs(live[0].reading.Lb[0] - controlLb[0]) + Math.abs(live[0].reading.Lb[1] - controlLb[1])
        assert.ok(ghostGap < 1e-12, `ghost must be the offline control, gap ${ghostGap}`)

        const system = createRigidRotorSystem({ inertia: INERTIA, ports: [createGravityPort({ strength: 9.81 })] })
        let chain = { t: phase.t, R: phase.R, Lb: phase.Lb }
        for (let i = 0; i < 8; i++) {
            chain = integrateRotorEpoch({ knot: createKnot(chain), system, horizonSec: 0.25, stepSec: 0.005 }).end
        }
        const witnessKnot = scheduler.carriers.witness(A).knot
        assert.deepEqual([...witnessKnot.Lb], [...chain.Lb])
        const liveLb = live[0].reading.Lb
        const separation = Math.abs(liveLb[0] - variantLb[0]) + Math.abs(liveLb[1] - variantLb[1])
        assert.ok(separation > 0.1, `ghost and solid must diverge, got ${separation}`)

        const ghostId = first[0].id
        assert.equal(scheduler.ghosts.dismiss(ghostId), true)
        assert.equal(scheduler.ghosts.sample(scheduler.time.current).length, 0)
        assert.equal(scheduler.carriers.has(A), true)
        assert.equal(scheduler.carriers.witness(A).system.inertia[0], INERTIA[0])
        assert.deepEqual(scheduler.carriers.admitIntervention(A, { basis: peek.basis, intervention: gravity() }), {
            ok: false, reason: 'flow-changed',
        })
    })

    test('a retained suffix is only ever the current chunk, and never a silent over-claim', () => {
        const { scheduler, compositor, A } = bound()
        driveTo(compositor, 0, 120)
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        const before = {
            pose: poseOf(scheduler, A),
            knot: [...scheduler.carriers.witness(A).knot.Lb],
            chunkIndex: scheduler.carriers.witness(A).chunkIndex,
            inFlight: A.inFlight !== null,
        }
        const denied = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: gravity(),
            ghostHorizonSec: 1,
            ghostMode: 'retained-suffix',
        })
        assert.deepEqual(denied, { ok: false, reason: 'suffix-horizon-exceeded' })
        assert.deepEqual({
            pose: poseOf(scheduler, A),
            knot: [...scheduler.carriers.witness(A).knot.Lb],
            chunkIndex: scheduler.carriers.witness(A).chunkIndex,
            inFlight: A.inFlight !== null,
        }, before)

        resumeTo(compositor, 120, 143)
        assert.equal(scheduler.time.current, 263)
        const peek2 = scheduler.peekReading(A)
        assert.ok(peek2.basis.landedT >= 250, `second chunk must be live, obs ${peek2.basis.landedT}`)
        const kept = scheduler.carriers.admitIntervention(A, {
            basis: peek2.basis,
            intervention: gravity(),
            ghostHorizonSec: 0.2,
            ghostMode: 'retained-suffix',
        })
        assert.equal(kept.ok, true, JSON.stringify(kept))
        const ghosts = scheduler.ghosts.sample(scheduler.time.current)
        assert.equal(ghosts.length, 1)
        assert.equal(ghosts[0].origin, 'restricted-suffix')
        assert.equal(ghosts[0].mode, 'retained-suffix')
        assert.equal(ghosts[0].witness.basisSampleKind, 'dense')
    })

    test('one cut distinguishes transfer, duplication and loss before publication, independently of exchange receipts', t => {
        const { scheduler: s, compositor, A, B } = world('let A\nlet B\nas B do\n let A.distance = 5\nend\nwait 2')
        t.after(() => compositor.dispose())
        const model = {
            ...ROTOR_MODEL,
            toFlow({ epoch, ...args }) {
                const sample = t => ({ ...epoch.sample(t), Ls: [0, 0, 0], H: 0 })
                return createEpochFlow({ ...args, epoch: { ...epoch, sample } })
            },
            applyIntervention(args) {
                const applied = ROTOR_MODEL.applyIntervention(args)
                return { ...applied, exchange: { deltaH: 0, deltaLs: [0, 0, 0] } }
            },
        }
        for (const frame of [A, B]) assert.ok(s.carriers.bind(frame, {
            model, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: [0, 0, frame === A ? 1 : 0],
        }).ok)
        driveTo(compositor, 0, 120)
        compositor.setHeld(true)
        const law = transitionLaw({ before: [A.id, B.id], balances: [
            { quantity: 'Ls', exchange: [0, 0, 0] }, { quantity: 'H' },
        ] })
        const revision = s.motionRevision, flights = [A.inFlight, B.inFlight]
        const basis = [s.peekReading(A).basis, s.peekReading(B).basis]
        const receipts = []
        t.after(s.onAcceptedChange(receipt => receipts.push(receipt)))
        const propose = (a, b) => s.carriers.admitInterventions([A, B].map((frame, i) => ({
            frame, basis: basis[i], ghostHorizonSec: 0.1,
            intervention: createImpulseIntervention({ targetLb: [0, 0, i ? b : a] }),
        })).reverse(), law)
        const duplicate = propose(1, 1)
        assert.equal(duplicate.reason, 'balance-conflict')
        assert.deepEqual(duplicate.balances.map(b => b.residual), [[0, 0, 1], 0.5])
        const loss = propose(0.5, 0.5)
        assert.equal(loss.reason, 'balance-conflict')
        assert.deepEqual(loss.balances.map(b => b.residual), [[0, 0, 0], -0.25])
        assert.equal(s.motionRevision, revision)
        assert.equal(s.ghosts.size, 0)
        assert.equal(A.inFlight, flights[0])
        assert.equal(B.inFlight, flights[1])
        assert.equal(receipts.length, 0)
        const transfer = propose(0, 1)
        assert.ok(transfer.ok, transfer.reason)
        assert.deepEqual(transfer.transitions[0].retained, [A.id, B.id])
        assert.deepEqual(transfer.transitions[0].balances.map(b => b.residual), [[0, 0, 0], 0])
        assert.equal(s.motionRevision, revision + 1)
        assert.equal(s.ghosts.size, 2)
        assert.equal(receipts.length, 1)
    })

    test('one participant must match the declared boundary and the declared external impulse', t => {
        const { scheduler: s, compositor, A, B } = bound({ Lb: [0, 0, 0] })
        t.after(() => compositor.dispose())
        const spec = { basis: s.peekReading(A).basis, intervention: createImpulseIntervention({ targetLb: [0, 0, 1] }) }
        const open = before => transitionLaw({ before, balances: [
            { quantity: 'Ls', exchange: [0, 0, 1] }, { quantity: 'H', exchange: 0.5 },
        ] })
        assert.equal(s.carriers.admitIntervention(A, spec, open([A.id, B.id])).reason, 'participant-mismatch')
        assert.equal(s.carriers.admitIntervention(A, spec, {}).reason, 'invalid-transition')
        const result = s.carriers.admitIntervention(A, spec, open([A.id]))
        assert.ok(result.ok, result.reason)
        assert.ok(Object.isFrozen(result.transitions[0].balances[0].residual))
    })

    test('standing balances follow the bound cohort across chunks, not the caller or a later namesake', t => {
        const { scheduler: s, compositor, A, B, C } = world()
        t.after(() => compositor.dispose())
        const { carriers } = s
        const bind = frame => carriers.bind(frame, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: [0, 0, frame === A ? 1 : 0],
        })
        for (const frame of [A, B, C]) assert.ok(bind(frame).ok)
        const closed = transitionLaw({ before: [A.id, B.id], balances: [{ quantity: 'Ls', exchange: [0, 0, 0] }] })
        assert.ok(carriers.keep(closed).ok)
        driveTo(compositor, 0, 370)
        compositor.setHeld(true)
        const move = (frame, z) => ({
            frame, basis: s.peekReading(frame).basis, ghostHorizonSec: 0.1,
            intervention: createImpulseIntervention({ targetLb: [0, 0, z] }),
        })
        const duplicate = () => [move(A, 1), move(B, 1)]
        assert.equal(carriers.admitIntervention(A, move(A, 0)).reason, 'participant-mismatch')
        const inject = transitionLaw({ before: closed.before, balances: [{ quantity: 'Ls', exchange: [0, 0, 1] }] })
        assert.equal(carriers.keep(inject).reason, 'open-balance')
        assert.equal(carriers.admitInterventions(duplicate(), inject).reason, 'balance-conflict')
        assert.ok(carriers.admitIntervention(C, move(C, 2)).ok)
        assert.ok(carriers.admitInterventions([move(C, 3), move(B, 1), move(A, 0)]).ok)
        assert.equal(carriers.admitInterventions(duplicate()).reason, 'balance-conflict')
        assert.ok(carriers.release(closed))
        assert.equal(carriers.release(closed), false)
        assert.ok(carriers.admitInterventions(duplicate(), inject).ok)
        assert.ok(carriers.keep(closed).ok)
        assert.ok(carriers.unbind(B))
        assert.equal(carriers.release(closed), false)
        assert.ok(bind(B).ok)
        assert.ok(carriers.admitIntervention(A, move(A, 2)).ok)
        assert.ok(carriers.keep(closed).ok)
        s.hotSwapChild('host', fork('host', 'let A\nlet B\nwait 2'), { fresh: true })
        assert.equal(carriers.release(closed), false)
        assert.equal(carriers.keep(closed).reason, 'participant-mismatch')
    })

    test('a tilted top, gravity and the question turn together; fixing only the question changes admission', t => {
        const tilt = Versor.fromAxisAngle({ x: 1, y: 0, z: 0 }, 27)
        const run = degrees => {
            const room = Versor.fromAxisAngle({ x: 0, y: 1, z: 0 }, degrees)
            const along = room.rotateVec(0, 0, 1)
            const { scheduler: s, compositor, A } = bound({
                model: { ...ROTOR_MODEL, seedKnot: ({ tSec, spec }) => createKnot({ t: tSec, R: room.multiply(tilt), Lb: spec.Lb }) },
                system: createRigidRotorSystem({
                    inertia: [1.2, 2, 2.6], ports: [createGravityPort({ strength: 3, spaceAxis: along })],
                }),
            })
            t.after(() => compositor.dispose())
            driveTo(compositor, 0, 135)
            compositor.setHeld(true)
            const { reading, basis } = s.peekReading(A)
            const delta = reading.rotation.unrotateVec(...room.rotateVec(3, 0, 2))
            const targetLb = reading.phase.Lb.map((x, i) => x + delta[i])
            const spec = { basis, intervention: createImpulseIntervention({ targetLb }), ghostHorizonSec: 0.1 }
            const ask = axis => s.carriers.admitIntervention(A, spec, transitionLaw({
                before: [A.id], balances: [{ quantity: 'Ls', along: axis, exchange: 2, tolerance: 1e-12 }],
            }))
            if (degrees) assert.equal(ask([0, 0, 1]).reason, 'balance-conflict')
            const accepted = ask(along)
            assert.ok(accepted.ok, accepted.reason)
            return { H: reading.phase.H, deltaH: accepted.exchange.deltaH, targetLb }
        }
        const a = run(0), b = run(90)
        assert.ok(Math.abs(a.H - b.H) < 1e-12)
        assert.ok(Math.abs(a.deltaH - b.deltaH) < 1e-12)
        assert.ok(a.targetLb.every((x, i) => Math.abs(x - b.targetLb[i]) < 1e-12))
    })

    test('equal local impulses do not cancel in differently oriented birth frames', t => {
        const { scheduler: s, compositor, A, B } = world('let A\nrt 90\nlet B\nwait 2')
        t.after(() => compositor.dispose())
        for (const frame of [A, B]) assert.ok(s.carriers.bind(frame, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: [0, 0, 0],
        }).ok)
        const closed = transitionLaw({ before: [A.id, B.id], balances: [{ quantity: 'Ls', exchange: [0, 0, 0] }] })
        assert.ok(s.carriers.keep(closed).ok)
        const edit = s.carriers.admitInterventions([A, B].map(frame => ({
            frame, basis: s.peekReading(frame).basis, ghostHorizonSec: 0.1,
            intervention: createImpulseIntervention({ targetLb: [frame === A ? 1 : -1, 0, 0] }),
        })))
        assert.equal(edit.reason, 'balance-conflict')
        assert.ok(Math.abs(Math.hypot(...edit.balances[0].residual) - Math.SQRT2) < 1e-12)
    })

    test('one law-connected change is prepared in full and observed once, never as two swaps', t => {
        const { scheduler: s, compositor, A, B, C } = world('let A\nlet B\nlet C\nas B do\n let A.distance = 5\nend\nwait 2')
        t.after(() => compositor.dispose())
        const { carriers } = s
        for (const frame of [A, B, C]) {
            const bound = carriers.bind(frame, {
                model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, untilMs: 500,
            })
            assert.equal(bound.ok, true)
        }
        driveTo(compositor, 0, 120)
        compositor.setHeld(true)
        const revision = s.motionRevision
        const change = frame => ({ frame, basis: s.peekReading(frame).basis, intervention: gravity(), ghostHorizonSec: 0.1 })
        const a = change(A), b = change(B)
        const flights = [A.inFlight, B.inFlight, C.inFlight]
        const seen = []
        const inspect = () => seen.push([s.motionRevision, A.inFlight.t0, B.inFlight.t0, s.ghosts.size,
            carriers.witness(A).system.ports.length, carriers.witness(B).system.ports.length])
        A.transform.watch('pair', inspect)
        B.transform.watch('pair', inspect)
        const off = s.ghosts.watch(inspect)
        const receipts = []
        const unsubscribe = s.onAcceptedChange(receipt => { receipts.push(receipt); inspect() })
        assert.equal(carriers.admitIntervention(A, a).reason, 'incomplete-cohort')
        assert.equal(carriers.admitInterventions([a, a]).reason, 'duplicate-frame')
        const bad = createInertiaIntervention({ inertia: [0.001, 0.002, 0.0025] })
        assert.equal(carriers.admitInterventions([a, { ...b, intervention: bad }]).reason, 'integration-failed')
        assert.deepEqual(seen, [])
        assert.equal(s.motionRevision, revision)
        assert.equal(s.ghosts.size, 0)
        assert.equal(A.inFlight, flights[0])
        assert.equal(B.inFlight, flights[1])
        const outcome = carriers.admitInterventions([b, a])
        assert.equal(outcome.ok, true, outcome.reason)
        assert.deepEqual(outcome.members.map(m => m.carrier.frameId), [B.id, A.id])
        assert.deepEqual(seen, Array(4).fill([revision + 1, 120, 120, 2, 1, 1]))
        assert.equal(receipts.length, 1)
        assert.deepEqual(receipts[0].subjects, [B.id, A.id])
        assert.ok(Object.isFrozen(receipts[0].subjects))
        assert.equal(C.inFlight, flights[2])
        assert.equal(carriers.admitInterventions([a, b]).ok, false)
        off()
        unsubscribe()
    })
    test('a rotating reference is not a fixed point just because its frame has a fixed pivot', t => {
        for (const source of [
            'as A do\n jmpto 10 0\n let B\n jmpto 0 0\n let distance(B, [5,0,0]) = 5\nend',
            'let B\nas A do\n let B.tilt = 30\nend',
        ]) {
            const { scheduler: s, compositor, A } = world(source + '\nwait 2')
            t.after(() => compositor.dispose())
            assert.equal(s.laws.count(), 1)
            const before = s.motionRevision
            const result = s.carriers.bind(A, {
                model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0,
            })
            assert.equal(result.reason, 'unsupported-cohort')
            assert.equal(s.carriers.has(A), false)
            assert.equal(A.inFlight, null)
            assert.equal(s.motionRevision, before)
        }
    })
    test('a shelf listener cannot unbind the new flight out from under the next listener', t => {
        const { scheduler, compositor, A } = bound()
        t.after(() => compositor.dispose())
        driveTo(compositor, 0, 120)
        compositor.setHeld(true)
        const { basis } = scheduler.peekReading(A)
        const log = []
        const first = scheduler.ghosts.watch(() => log.push(scheduler.carriers.unbind(A)))
        const second = scheduler.ghosts.watch(() => log.push(scheduler.carriers.witness(A)?.status))
        const result = scheduler.carriers.admitIntervention(A, { basis, intervention: gravity() })
        first()
        second()
        assert.equal(result.ok, true)
        assert.deepEqual(log, [false, 'active'])
        assert.equal(scheduler.carriers.unbind(A), true)
    })
    test('D063 refuses a stale basis, a foreign frame, and an invalid intervention without mutating', () => {
        const { scheduler, compositor, A, B, C } = bound()
        driveTo(compositor, 0, 200)
        assert.equal(scheduler.carriers.bind(B, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, at: 200, chunkSec: 0.25, untilMs: 5000,
        }).ok, true)
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        const facts = () => ({
            a: poseOf(scheduler, A),
            b: poseOf(scheduler, B),
            knot: [...scheduler.carriers.witness(A).knot.Lb],
            index: scheduler.carriers.witness(A).chunkIndex,
            ghosts: scheduler.ghosts.sample(scheduler.time.current).length,
            revision: scheduler.motionRevision,
        })
        const before = facts()

        assert.deepEqual(scheduler.carriers.admitIntervention(B, { basis: peek.basis, intervention: gravity() }), {
            ok: false, reason: 'frame-mismatch',
        })
        assert.deepEqual(scheduler.carriers.admitIntervention(A, { basis: peek.basis, intervention: { kind: 'mystery' } }), {
            ok: false, reason: 'invalid-intervention',
        })
        assert.deepEqual(scheduler.carriers.admitIntervention(A, {
            basis: peek.basis, intervention: gravity(), ghostMode: 'somehow',
        }), { ok: false, reason: 'invalid-ghost-mode' })
        assert.deepEqual(scheduler.carriers.admitIntervention(A, {
            basis: peek.basis, intervention: gravity(), ghostHorizonSec: 0,
        }), { ok: false, reason: 'invalid-ghost-horizon' })
        assert.deepEqual(facts(), before)

        const edit = scheduler.requestMotion(C, { ...scheduler.poseAt(C), position: [3, 0, 0] }, scheduler.motionRevision, 'world')
        assert.equal(edit.kind, 'accept')
        assert.equal(scheduler.carriers.admitIntervention(A, { basis: peek.basis, intervention: gravity() }).reason, 'motion-changed')
        assert.deepEqual(scheduler.carriers.admitIntervention(A, { basis: peek.basis, intervention: gravity() }), {
            ok: false, reason: 'motion-changed',
        })
        assert.equal(scheduler.carriers.witness(A).chunkIndex, before.index)
    })

    test('O3 retirement drops the carrier, unbind lands truthfully, ghosts expire cleanly, and erase leaves carrier alone', () => {
        const { scheduler, compositor, A } = bound()
        driveTo(compositor, 0, 200)
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis, intervention: gravity(), ghostHorizonSec: 0.4,
        })
        assert.equal(admitted.ok, true)
        const ghostId = admitted.ghostId
        assert.equal(scheduler.ghosts.sample(scheduler.time.current)[0].subjectRetired, false)

        scheduler.removeChild('host')
        assert.equal(scheduler.carriers.has(A), false)
        assert.equal(scheduler.carriers.witness(A), null)
        const retired = scheduler.ghosts.sample(scheduler.time.current)
        assert.equal(retired.length, 1)
        assert.equal(retired[0].id, ghostId)
        assert.equal(retired[0].subjectRetired, true)
        assert.equal(retired[0].pickable, false)

        resumeTo(compositor, 200, 500)
        assert.equal(scheduler.ghosts.sample(650).length, 0)
        assert.equal(scheduler.ghosts.sample(300).length, 0)
        assert.deepEqual(scheduler.ghosts.sample(NaN), [])

        const standalone = world('let A')
        assert.equal(standalone.scheduler.done, true)
        const boundStandalone = standalone.scheduler.carriers.bind(standalone.A, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, at: 0, chunkSec: 0.25, untilMs: 1000,
        })
        assert.equal(boundStandalone.ok, true)
        assert.equal(standalone.scheduler.done, false)
        driveTo(standalone.compositor, 0, 368)
        const livePose = standalone.scheduler.poseAt(standalone.A, standalone.scheduler.time.current)
        const expectedLanded = [livePose.position[0], livePose.position[1], livePose.position[2], livePose.rotation.w, livePose.rotation.x, livePose.rotation.y, livePose.rotation.z]
        assert.equal(standalone.scheduler.carriers.unbind(standalone.A), true)
        assert.equal(standalone.scheduler.carriers.unbind(standalone.A), false)
        assert.equal(standalone.scheduler.carriers.has(standalone.A), false)
        assert.equal(standalone.A.inFlight, null)
        assert.deepEqual(poseOf(standalone.scheduler, standalone.A), expectedLanded)

        const fresh = bound()
        driveTo(fresh.compositor, 0, 200)
        const oldKnot = [...fresh.scheduler.carriers.witness(fresh.A).knot.Lb]
        fresh.scheduler.hotSwapChild('host', fork('host', 'let A\nwait 2'), { fresh: true })
        const namesake = fresh.scheduler.root.children.get('host').children.get('A')
        assert.notEqual(namesake, fresh.A)
        assert.equal(fresh.scheduler.carriers.has(namesake), false)
        assert.equal(fresh.scheduler.carriers.witness(namesake), null)
        assert.notDeepEqual(oldKnot, [0, 0, 0])

        const erased = world('let A\nwait 0.2\nerase')
        assert.equal(erased.scheduler.carriers.bind(erased.A, {
            model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, at: 0, chunkSec: 0.25, untilMs: 2000,
        }).ok, true)
        driveTo(erased.compositor, 0, 400)
        assert.equal(erased.scheduler.carriers.has(erased.A), true)
        assert.equal(erased.scheduler.carriers.witness(erased.A).chunkIndex, 1)
    })

    test('two writers cannot own one pose: the hand door refuses a carried body', () => {
        const { scheduler, compositor, A } = bound()
        driveTo(compositor, 0, 200)
        const revision = scheduler.motionRevision
        const refused = scheduler.requestMotion(A, { ...scheduler.poseAt(A), position: [9, 0, 0] }, revision, 'world')
        assert.equal(refused.kind, 'refuse')
        assert.equal(refused.reason, 'carried')
        assert.equal(scheduler.motionRevision, revision)
        assert.deepEqual(poseOf(scheduler, A).slice(0, 3), [0, 0, 0])
    })

    test('a standing carrier never suspends its owner: the host finishes while the body keeps unfolding', () => {
        const { scheduler, compositor, host } = world('let A\nwait 0.2\nerase')
        const A = host.children.get('A')
        const bound0 = scheduler.carriers.bind(A, {
            model: ROTOR_MODEL,
            system: createFreeRotorSystem({ inertia: INERTIA }),
            Lb: Lb0,
            owner: host,
            at: 0,
            chunkSec: 0.25,
            stepSec: 0.005,
            untilMs: 2000,
        })
        assert.equal(bound0.ok, true, JSON.stringify(bound0))
        assert.equal(host.done, false)
        driveTo(compositor, 0, 400)
        assert.equal(host.done, true, 'the carrier must not hold the script at a chunk boundary')
        assert.equal(scheduler.carriers.has(A), true)
        const witness = scheduler.carriers.witness(A)
        assert.ok(witness.chunkIndex >= 1)
        assert.ok(witness.knot.t > 0)
        assert.equal(witness.system.inertia[0], INERTIA[0])
    })

    test('carrier witness and ghosts carry values only, never live handles', () => {
        const { scheduler, compositor, A } = bound()
        driveTo(compositor, 0, 200)
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        const admitted = scheduler.carriers.admitIntervention(A, { basis: peek.basis, intervention: gravity() })
        assert.equal(admitted.ok, true)
        assert.equal(Object.isFrozen(admitted), true)
        assert.equal('before' in admitted, false)
        assert.equal('after' in admitted, false)
        const witness = scheduler.carriers.witness(A)
        for (const key of Object.keys(witness)) {
            assert.notEqual(key, 'frame')
            assert.notEqual(key, 'flow')
            assert.notEqual(key, 'epoch')
        }
        assert.equal(Object.isFrozen(witness), true)
        assert.equal(JSON.stringify(JSON.parse(JSON.stringify(witness))), JSON.stringify(witness))

        const ghosts = scheduler.ghosts.sample(scheduler.time.current)
        for (const entry of ghosts) {
            assert.equal(Object.isFrozen(entry), true)
            assert.equal(JSON.stringify(JSON.parse(JSON.stringify(entry))), JSON.stringify(entry))
            assert.equal(entry.pickable, false)
            for (const key of Object.keys(entry)) {
                assert.notEqual(key, 'epoch')
                assert.notEqual(key, 'frame')
                assert.notEqual(key, 'flow')
            }
        }
    })

    test('a non-rotor model plugs into the same carrier, peek, intervention, and ghost pathway', () => {
        const identityRotation = SE3.identity().rotation
        const harmonicModel = Object.freeze({
            method: 'analytic-harmonic',
            createSystem(spec) {
                if (!spec || !Number.isFinite(spec.omega) || !(spec.omega > 0)) {
                    throw new RangeError('positive omega required')
                }
                return Object.freeze({ kind: 'harmonic-1d', label: spec.label ?? 'harmonic', omega: spec.omega })
            },
            seedKnot({ tSec, spec }) {
                if (!Number.isFinite(spec.x0) || !Number.isFinite(spec.v0)) throw new RangeError('x0, v0 required')
                return Object.freeze({ t: tSec, x: spec.x0, v: spec.v0 })
            },
            retimeKnot(knot, tSec) {
                return Object.freeze({ t: tSec, x: knot.x, v: knot.v })
            },
            knotFromReading({ tSec, reading }) {
                return Object.freeze({ t: tSec, x: reading.phase.x, v: reading.phase.v })
            },
            integrate({ knot, system, horizonSec }) {
                const t0 = knot.t
                const t1 = t0 + horizonSec
                const w = system.omega
                const sample = (tSec) => {
                    const dt = tSec - t0
                    const c = Math.cos(w * dt)
                    const s = Math.sin(w * dt)
                    return Object.freeze({
                        t: tSec,
                        x: knot.x * c + (knot.v / w) * s,
                        v: -knot.x * w * s + knot.v * c,
                        sampleKind: (tSec === t0 || tSec === t1) ? 'knot' : 'dense',
                    })
                }
                const end = sample(t1)
                return Object.freeze({
                    t0,
                    t1,
                    start: knot,
                    end: Object.freeze({ t: t1, x: end.x, v: end.v }),
                    witness: Object.freeze({ origin: 'integrated', method: 'analytic-harmonic' }),
                    sample,
                })
            },
            toFlow({ epoch, pivot, t0, t1, target, owner, draw }) {
                const origin = epoch.t0
                const sample = (tMs) => {
                    const r = epoch.sample(origin + (tMs - t0) / 1000)
                    return {
                        position: [pivot[0] + r.x, pivot[1], pivot[2]],
                        rotation: identityRotation,
                        velocity: [r.v, 0, 0],
                        angularVelocity: [0, 0, 0],
                        phase: r,
                    }
                }
                return createCurveFlow({
                    t0,
                    t1,
                    sample,
                    target,
                    owner,
                    draw,
                    pureSampler: true,
                    suspendOwner: false,
                })
            },
            applyIntervention({ knot, system, intervention }) {
                if (!intervention || !Number.isFinite(intervention.omega) || !(intervention.omega > 0)) {
                    throw new RangeError('positive omega required')
                }
                const h0 = 0.5 * (knot.v * knot.v + (system.omega * knot.x) ** 2)
                const h1 = 0.5 * (knot.v * knot.v + (intervention.omega * knot.x) ** 2)
                return Object.freeze({
                    system: Object.freeze({ ...system, omega: intervention.omega }),
                    knot,
                    basisSampleKind: 'dense',
                    exchange: Object.freeze({ deltaH: h1 - h0 }),
                })
            },
        })

        const { scheduler, compositor, A } = world()
        const bound0 = scheduler.carriers.bind(A, {
            model: harmonicModel,
            system: { omega: 2, label: 'spring' },
            x0: 10,
            v0: 0,
            at: 0,
            chunkSec: 0.25,
            untilMs: 2000,
        })
        assert.equal(bound0.ok, true, JSON.stringify(bound0))
        assert.equal(bound0.carrier.method, 'analytic-harmonic')

        driveTo(compositor, 0, 368)
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        const tCut = peek.basis.landedT / 1000
        const xCut = 10 * Math.cos(2 * tCut)
        const vCut = -20 * Math.sin(2 * tCut)
        assert.ok(Math.abs(peek.reading.phase.x - xCut) < 1e-12)
        assert.ok(Math.abs(peek.reading.phase.v - vCut) < 1e-12)

        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: { omega: 4 },
            ghostHorizonSec: 1.0,
        })
        assert.equal(admitted.ok, true, JSON.stringify(admitted))
        assert.ok(Math.abs(admitted.exchange.deltaH - 0.5 * (16 - 4) * xCut * xCut) < 1e-11)
        assert.equal(scheduler.carriers.witness(A).method, 'analytic-harmonic')

        resumeTo(compositor, 368, 500)
        const obsMs = scheduler.time.current
        const dt = obsMs / 1000 - tCut
        const expectedSolidX = xCut * Math.cos(4 * dt) + (vCut / 4) * Math.sin(4 * dt)
        const expectedGhostX = 10 * Math.cos(2 * (obsMs / 1000))
        assert.ok(Math.abs(scheduler.poseAt(A).position[0] - expectedSolidX) < 1e-11)

        const ghosts = scheduler.ghosts.sample(obsMs)
        assert.equal(ghosts.length, 1)
        assert.equal(ghosts[0].systemLabel, 'spring')
        assert.ok(Math.abs(ghosts[0].reading.x - expectedGhostX) < 1e-11)
        assert.ok(Math.abs(expectedSolidX - expectedGhostX) > 1)
    })

    test('createCarrierStore operates standalone without a ghost ledger', () => {
        const fakeFrame = { id: 'solo' }
        let launched = []
        let cutAt = null
        const host = {
            tokenOf: f => (f === fakeFrame ? 'solo:0' : null),
            frameIdOf: f => f?.id ?? null,
            incarnationOf: () => 0,
            bindError: () => null,
            poseOf: () => SE3.identity(),
            now: () => 0,
            launch: flow => launched.push(flow),
            stop: () => {},
            cut: (_f, t) => { cutAt = t },
            peek: (_f, t) => ({
                ok: true,
                reading: {
                    rotation: SE3.identity().rotation,
                    phase: { t: t / 1000, Lb: Lb0, sampleKind: 'dense' },
                },
            }),
            validateBasis: () => ({ valid: true }),
        }
        const store = createCarrierStore({ host, defaultModel: ROTOR_MODEL })
        const b = store.bind(fakeFrame, { system: createFreeRotorSystem({ inertia: INERTIA }), Lb: Lb0, untilMs: 1000 })
        assert.equal(b.ok, true)
        assert.equal(launched.length, 1)
        const res = store.admitIntervention(fakeFrame, {
            basis: { frameId: 'solo', landedT: 120 },
            intervention: gravity(),
        })
        assert.equal(res.ok, true)
        assert.equal(res.ghostId, null)
        assert.equal(cutAt, 120)
        assert.equal(launched.length, 2)
    })
})

describe('Pillar 3 — provenance owns the phase, compatibility owns the math', () => {
    test('another frame and a re-bound incarnation are refused even at the same phase', () => {
        const w = world()
        const bindAt = (frame) => w.scheduler.carriers.bind(frame, {
            model: ROTOR_MODEL,
            system: createFreeRotorSystem({ inertia: INERTIA }),
            Lb: Lb0,
            at: 0,
            chunkSec: 0.25,
            stepSec: 0.005,
            untilMs: 5000,
        })
        assert.equal(bindAt(w.A).ok, true)
        assert.equal(bindAt(w.B).ok, true)
        driveTo(w.compositor, 0, 1000)

        const a = w.scheduler.peekReading(w.A)
        const b = w.scheduler.peekReading(w.B)
        assert.deepEqual([...a.reading.phase.Lb], [...b.reading.phase.Lb], 'the two frames share a phase')

        const cross = w.scheduler.carriers.admitIntervention(w.B, {
            basis: a.basis,
            intervention: createInertiaIntervention({ inertia: [1.05, 2, 3] }),
            ghostHorizonSec: 0.02,
        })
        assert.equal(cross.ok, false)
        assert.equal(cross.reason, 'frame-mismatch')

        assert.equal(w.scheduler.carriers.unbind(w.A, { cancel: true }), true)
        w.A.runIncarnation = (w.A.runIncarnation ?? 0) + 1
        assert.equal(bindAt(w.A).ok, true)
        const reborn = w.scheduler.carriers.admitIntervention(w.A, {
            basis: a.basis,
            intervention: createInertiaIntervention({ inertia: [1.05, 2, 3] }),
            ghostHorizonSec: 0.02,
        })
        assert.equal(reborn.ok, false)
        assert.equal(reborn.reason, 'retired')
    })
})
