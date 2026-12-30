import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    RIGID_ROTOR_MODEL,
    createFreeRotorSystem,
    createInertiaIntervention,
    createKnot,
    integrateRotorEpoch,
} from '../../../assets/js/turtling/dynamics.js'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })
const INERTIA = [2, 2, 1]
const STIFF_INERTIA = [0.001, 0.002, 0.0025]
const Lb0 = [0.4, 0.2, 5]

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

function bindRotor(scheduler, frame, opts = {}) {
    return scheduler.carriers.bind(frame, {
        model: ROTOR_MODEL,
        system: createFreeRotorSystem({ inertia: INERTIA }),
        Lb: Lb0,
        at: 0,
        chunkSec: 0.25,
        stepSec: 0.005,
        untilMs: 5000,
        ...opts,
    })
}

function driveTo(compositor, from, to, cadence = 16) {
    for (let t = from + cadence; t <= to; t += cadence) compositor.advance(t)
    compositor.advance(to)
}

function lbGap(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

describe('Track 1 falsifiers — Physis carrier atomicity, lifecycle status, and sampling honesty', () => {
    test('#1 admitIntervention refuses variant nonconvergence and control integration failure without tearing live state', t => {
        const w1 = world()
        t.after(() => w1.compositor.dispose())
        const b1 = bindRotor(w1.scheduler, w1.A)
        assert.equal(b1.ok, true)
        driveTo(w1.compositor, 0, 120)
        w1.compositor.setHeld(true)

        const cut1 = w1.scheduler.peekReading(w1.A)
        assert.equal(cut1.ok, true)
        const rev0 = w1.scheduler.motionRevision
        const flow0 = w1.A.inFlight
        const sys0 = w1.scheduler.carriers.witness(w1.A).system

        const res1 = w1.scheduler.carriers.admitIntervention(w1.A, {
            basis: cut1.basis,
            intervention: createInertiaIntervention({ inertia: STIFF_INERTIA }),
        })
        assert.deepEqual(res1, { ok: false, reason: 'integration-failed' })
        assert.equal(w1.scheduler.motionRevision, rev0, 'failed variant integration must not bump motionRevision')
        assert.equal(w1.A.inFlight, flow0, 'failed variant integration must preserve live inFlight')
        assert.equal(w1.scheduler.ghosts.size, 0, 'failed variant integration must leave zero ghosts')
        assert.equal(w1.scheduler.carriers.witness(w1.A).status, 'active')
        assert.deepEqual(w1.scheduler.carriers.witness(w1.A).system, sys0)

        let calls = 0
        const failingControlModel = Object.freeze({
            ...ROTOR_MODEL,
            integrate(args) {
                calls += 1
                if (calls === 2) throw new Error('injected control failure')
                return ROTOR_MODEL.integrate(args)
            },
        })
        const w2 = world()
        t.after(() => w2.compositor.dispose())
        assert.equal(bindRotor(w2.scheduler, w2.A, { model: failingControlModel }).ok, true)
        driveTo(w2.compositor, 0, 120)
        w2.compositor.setHeld(true)

        const cut2 = w2.scheduler.peekReading(w2.A)
        const rev2 = w2.scheduler.motionRevision
        const flow2 = w2.A.inFlight
        const res2 = w2.scheduler.carriers.admitIntervention(w2.A, {
            basis: cut2.basis,
            intervention: createInertiaIntervention({ inertia: [1.5, 2, 1] }),
        })
        assert.deepEqual(res2, { ok: false, reason: 'integration-failed' })
        assert.equal(w2.scheduler.motionRevision, rev2, 'failed control integration must not bump motionRevision')
        assert.equal(w2.A.inFlight, flow2, 'failed control integration must preserve live inFlight')
        assert.equal(w2.scheduler.ghosts.size, 0, 'failed control integration must leave zero ghosts')
        assert.equal(w2.scheduler.carriers.witness(w2.A).status, 'active')
    })

    test('#2 bind refuses failing initial chunk integration cleanly without leaking an already-bound carrier', t => {
        const w = world()
        t.after(() => w.compositor.dispose())
        const bad = bindRotor(w.scheduler, w.A, {
            system: createFreeRotorSystem({ inertia: STIFF_INERTIA }),
        })
        assert.deepEqual(bad, { ok: false, reason: 'integration-failed' })
        assert.equal(w.scheduler.carriers.has(w.A), false, 'failed bind must not leak carrier entry')
        assert.equal(w.scheduler.carriers.witness(w.A), null)
        assert.equal(w.A.inFlight ?? null, null)

        const good = bindRotor(w.scheduler, w.A)
        assert.equal(good.ok, true, 'frame must remain bindable after a refused bind')
        assert.equal(good.carrier.status, 'active')
    })

    test('#3 chunk rollover fault isolates to status faulted without aborting sibling rollover, and untilMs ends finished', t => {
        const w = world()
        t.after(() => w.compositor.dispose())
        let aCalls = 0
        const faultOnRollover = Object.freeze({
            ...ROTOR_MODEL,
            integrate(args) {
                aCalls += 1
                if (aCalls === 2) throw new Error('rollover nonconvergence')
                return ROTOR_MODEL.integrate(args)
            },
        })
        assert.equal(bindRotor(w.scheduler, w.A, { model: faultOnRollover, chunkSec: 0.05 }).ok, true)
        assert.equal(bindRotor(w.scheduler, w.B, { chunkSec: 0.05 }).ok, true)
        assert.equal(bindRotor(w.scheduler, w.C, { chunkSec: 0.05, untilMs: 50 }).ok, true)

        assert.doesNotThrow(() => driveTo(w.compositor, 0, 64))

        const wA = w.scheduler.carriers.witness(w.A)
        assert.equal(wA.status, 'faulted')
        assert.equal(wA.fault, 'integration-failed')
        assert.equal(w.A.inFlight ?? null, null)

        const wB = w.scheduler.carriers.witness(w.B)
        assert.equal(wB.status, 'active', 'sibling rotor must still roll over after A faults')
        assert.equal(wB.chunkIndex, 1)
        assert.notEqual(w.B.inFlight ?? null, null)

        const wC = w.scheduler.carriers.witness(w.C)
        assert.equal(wC.status, 'finished', 'carrier reaching untilMs cleanly must report finished, not faulted')
        assert.equal(wC.fault ?? null, null)
        assert.equal(w.C.inFlight ?? null, null)
    })

    test('#4 coherent swap publishes settled carrier witness before pose & ghost watchers, isolates throwing watchers, and refuses terminal horizon', t => {
        const w = world()
        t.after(() => w.compositor.dispose())
        assert.equal(bindRotor(w.scheduler, w.A).ok, true)
        driveTo(w.compositor, 0, 120)
        w.compositor.setHeld(true)

        const revBefore = w.scheduler.motionRevision
        const flowBefore = w.A.inFlight
        const poseObserved = []
        const ghostObserved = []
        w.A.transform.watch('carrier-pub-test', () => {
            const wit = w.scheduler.carriers.witness(w.A)
            poseObserved.push({
                inertia: [...wit.system.inertia],
                status: wit.status,
                newFlow: w.A.inFlight != null && w.A.inFlight !== flowBefore,
                motionRevision: w.scheduler.motionRevision,
                ghostCount: w.scheduler.ghosts.size,
            })
        })
        const off1 = w.scheduler.ghosts.watch(() => { throw new Error('ghost watcher boom') })
        const off2 = w.scheduler.ghosts.watch(() => {
            const wit = w.scheduler.carriers.witness(w.A)
            ghostObserved.push({
                inertia: [...wit.system.inertia],
                status: wit.status,
                newFlow: w.A.inFlight != null && w.A.inFlight !== flowBefore,
                motionRevision: w.scheduler.motionRevision,
                ghostCount: w.scheduler.ghosts.size,
            })
        })
        try {
            const cut = w.scheduler.peekReading(w.A)
            const edit = w.scheduler.carriers.admitIntervention(w.A, {
                basis: cut.basis,
                intervention: createInertiaIntervention({ inertia: [1.5, 2, 1] }),
            })
            assert.equal(edit.ok, true)
            const expected = {
                inertia: [1.5, 2, 1],
                status: 'active',
                newFlow: true,
                motionRevision: revBefore + 1,
                ghostCount: 1,
            }
            assert.equal(poseObserved.length, 1, 'pose watcher must fire once on coherent swap')
            assert.deepEqual(poseObserved[0], expected)
            assert.equal(ghostObserved.length, 1, 'surviving ghost watcher must still run after earlier watcher throws')
            assert.deepEqual(ghostObserved[0], expected)
        } finally {
            w.A.transform.unwatch('carrier-pub-test')
            off1()
            off2()
        }

        const wEnd = world()
        t.after(() => wEnd.compositor.dispose())
        assert.equal(bindRotor(wEnd.scheduler, wEnd.A, { untilMs: 120 }).ok, true)
        driveTo(wEnd.compositor, 0, 100)
        wEnd.compositor.setHeld(true)
        const cutAtEnd = wEnd.scheduler.peekReading(wEnd.A, 120)
        assert.equal(cutAtEnd.ok, true)
        const revEnd = wEnd.scheduler.motionRevision
        const flowEnd = wEnd.A.inFlight
        const resAtEnd = wEnd.scheduler.carriers.admitIntervention(wEnd.A, {
            basis: cutAtEnd.basis,
            intervention: createInertiaIntervention({ inertia: [1.5, 2, 1] }),
        })
        assert.equal(resAtEnd.ok, false, 'intervention at basis.landedT >= untilMs must refuse cleanly')
        assert.equal(wEnd.scheduler.motionRevision, revEnd)
        assert.equal(wEnd.A.inFlight, flowEnd)
        assert.equal(wEnd.scheduler.ghosts.size, 0)

        wEnd.compositor.setHeld(false)
        wEnd.compositor.advance(100)
        driveTo(wEnd.compositor, 100, 120)
        wEnd.compositor.setHeld(true)
        assert.equal(wEnd.scheduler.carriers.witness(wEnd.A).status, 'finished')
        const resAfter = wEnd.scheduler.carriers.admitIntervention(wEnd.A, {
            basis: cutAtEnd.basis,
            intervention: createInertiaIntervention({ inertia: [1.5, 2, 1] }),
        })
        assert.equal(resAfter.ok, false)
        assert.ok(['horizon-ended', 'flow-changed', 'not-in-flight', 'stale-basis'].includes(resAfter.reason))
        assert.equal(wEnd.scheduler.ghosts.size, 0)
    })

    test('#5 two-sided restrict(t0, t1) clips upper bound cleanly and non-multiple ghostHorizonSec or untilMs matches live reading to < 1e-12', t => {
        const sys = createFreeRotorSystem({ inertia: INERTIA })
        const seed = createKnot({ t: 0, R: SE3.identity().rotation, Lb: Lb0 })
        const ep = integrateRotorEpoch({ knot: seed, system: sys, horizonSec: 0.05, stepSec: 0.005 })
        const clipped = ep.restrict(0.01, 0.0225)
        assert.equal(clipped.t0, 0.01)
        assert.equal(clipped.t1, 0.0225)
        assert.equal(clipped.end.t, 0.0225)
        assert.deepEqual(clipped.witness.interval, [0.01, 0.0225])
        assert.equal(clipped.knots().every(k => k.t >= 0.01 - 1e-12 && k.t <= 0.0225 + 1e-12), true)

        const w = world()
        t.after(() => w.compositor.dispose())
        assert.equal(bindRotor(w.scheduler, w.A, { chunkSec: 0.25, stepSec: 0.005, untilMs: 5000 }).ok, true)
        driveTo(w.compositor, 0, 120)
        w.compositor.setHeld(true)
        const cut = w.scheduler.peekReading(w.A)
        const edit = w.scheduler.carriers.admitIntervention(w.A, {
            basis: cut.basis,
            intervention: createInertiaIntervention({ inertia: INERTIA }),
            ghostHorizonSec: 0.0225,
        })
        assert.equal(edit.ok, true)
        for (const tMs of [141, 142.5]) {
            const live = w.scheduler.peekReading(w.A, tMs)
            const ghost = w.scheduler.ghosts.sample(tMs, edit.ghostId)[0]
            assert.equal(live.ok, true)
            assert.ok(ghost)
            assert.ok(
                lbGap(live.reading.phase.Lb, ghost.reading.Lb) < 1e-12,
                `step-bracket gap at ${tMs} ms must be < 1e-12`,
            )
        }

        const wRev = world()
        t.after(() => wRev.compositor.dispose())
        assert.equal(bindRotor(wRev.scheduler, wRev.A, { chunkSec: 0.25, stepSec: 0.005, untilMs: 142.5 }).ok, true)
        driveTo(wRev.compositor, 0, 120)
        wRev.compositor.setHeld(true)
        const cutRev = wRev.scheduler.peekReading(wRev.A)
        const editRev = wRev.scheduler.carriers.admitIntervention(wRev.A, {
            basis: cutRev.basis,
            intervention: createInertiaIntervention({ inertia: INERTIA }),
            ghostHorizonSec: 0.25,
        })
        assert.equal(editRev.ok, true)
        for (const tMs of [141, 142.5]) {
            const live = wRev.scheduler.peekReading(wRev.A, tMs)
            const ghost = wRev.scheduler.ghosts.sample(tMs, editRev.ghostId)[0]
            assert.equal(live.ok, true)
            assert.ok(ghost)
            assert.ok(
                lbGap(live.reading.phase.Lb, ghost.reading.Lb) < 1e-12,
                `reverse untilMs=142.5 gap at ${tMs} ms must be < 1e-12`,
            )
        }
        wRev.compositor.setHeld(false)
        wRev.compositor.advance(120)
        driveTo(wRev.compositor, 120, 143)
        const witRev = wRev.scheduler.carriers.witness(wRev.A)
        assert.equal(witRev.status, 'finished')
        assert.ok(Math.abs(witRev.knot.t - 0.1425) < 1e-12)
        assert.equal(wRev.A.inFlight ?? null, null)
        assert.equal(wRev.scheduler.ghosts.size, 1)
    })

    test('#6 causal ReadingBasis remains valid while display is scrubbed away, whereas interactive handBasis revokes and rotates across 120 -> 40 -> 120', t => {
        const w = world()
        t.after(() => w.compositor.dispose())
        assert.equal(bindRotor(w.scheduler, w.A).ok, true)
        driveTo(w.compositor, 0, 120)
        const token = { id: 1, witness: () => true }
        assert.equal(w.compositor.hold(token), true)
        const cut = w.scheduler.peekReading(w.A)
        const basisBefore = w.compositor.handBasis
        assert.notEqual(basisBefore, null)

        assert.equal(w.compositor.seekTo(40, { lease: token.id, quiet: true }), true)
        assert.equal(w.compositor.observing, true)
        assert.equal(w.compositor.handBasis, null, 'interactive handBasis must be null while observing scrubbed past')
        assert.equal(w.scheduler.validateReadingBasis(cut.basis).valid, true, 'causal basis stays valid independently of display scrub')

        assert.equal(w.compositor.seekTo(120, { lease: token.id, quiet: true }), true)
        const basisAfter = w.compositor.handBasis
        assert.notEqual(basisAfter, null)
        assert.notEqual(basisAfter, basisBefore, '120 -> 40 -> 120 round-trip must invalidate pre-scrub interactive handBasis token')
    })
})
