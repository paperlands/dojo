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
    MARKED_WRENCH_PRESET,
    RIGID_ROTOR_MODEL,
    compareIntervention,
    createFreeRotorSystem,
    createGravityPort,
    createImpulseIntervention,
    createKnot,
    createRigidRotorSystem,
    integrateRotorEpoch,
    rotorEnergy,
} from '../../../assets/js/turtling/dynamics.js'
import { poinsotPull, poinsotSeparatrix, projectPoinsot } from '../../../assets/js/turtling/physis_lens.js'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (v) => Math.hypot(v[0], v[1], v[2])
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const unit = (v) => {
    const n = len(v)
    return [v[0] / n, v[1] / n, v[2] / n]
}
const deg = (rad) => rad * 180 / Math.PI

describe('Pillar 4 — Poinsot S^2 lens, impulse intervention, and D063 poinsotPull (B11)', () => {
    test('projectPoinsot projects knots-only polhode on S^2 and refuses forced or zero-momentum epochs', () => {
        const freeSystem = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'wrench-in' })
        const pre = integrateRotorEpoch({
            knot: createKnot({ t: 0, R: MARKED_WRENCH_PRESET.R0, Lb: MARKED_WRENCH_PRESET.Lb0 }),
            system: freeSystem,
            horizonSec: MARKED_WRENCH_PRESET.holdAtSec,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
        })
        const main = integrateRotorEpoch({
            knot: pre.end,
            system: freeSystem,
            horizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
        })

        const lens = projectPoinsot(main)
        assert.equal(lens.ok, true)
        assert.equal(lens.kind, 'poinsot-s2')
        assert.equal(lens.source, 'knots')
        assert.equal(Object.isFrozen(lens), true)
        assert.equal(lens.polhode.length, main.knots().length)
        assert.ok(lens.maxSphereError < 1e-13, `knots must stay on S^2, got ${lens.maxSphereError}`)
        assert.equal(lens.separatrix.start.hasSeparatrix, true)
        assert.ok(Math.abs(deg(lens.separatrix.start.nearestDistanceRad) - 2.836287) < 1e-4)
        for (let i = 0; i < 3; i++) {
            const expectedAxis = Math.sqrt(2 * lens.energy * freeSystem.inertia[i])
            assert.ok(Math.abs(lens.ellipsoidRadii[i] - expectedAxis) < 1e-12)
        }
        assert.equal(JSON.stringify(JSON.parse(JSON.stringify(lens))), JSON.stringify(lens))

        const symmetric = integrateRotorEpoch({
            knot: createKnot({ t: 0, Lb: [0.4, 0.2, 5] }),
            system: createFreeRotorSystem({ inertia: [2, 2, 1] }),
            horizonSec: 0.5,
            stepSec: 0.005,
        })
        const symLens = projectPoinsot(symmetric)
        assert.equal(symLens.ok, true)
        assert.equal(symLens.separatrix.start.hasSeparatrix, false)
        assert.equal(symLens.separatrix.start.region, 'symmetric')

        const forced = integrateRotorEpoch({
            knot: createKnot({ t: 0, Lb: [0.4, 0.2, 5] }),
            system: createRigidRotorSystem({ inertia: [2, 2, 1], ports: [createGravityPort({ strength: 9.81 })] }),
            horizonSec: 0.5,
            stepSec: 0.005,
        })
        assert.deepEqual(projectPoinsot(forced), { ok: false, reason: 'non-conserved-body-norm' })

        const still = integrateRotorEpoch({
            knot: createKnot({ t: 0, Lb: [0, 0, 0] }),
            system: freeSystem,
            horizonSec: 0.2,
            stepSec: 0.005,
        })
        assert.deepEqual(projectPoinsot(still), { ok: false, reason: 'zero-momentum' })
        assert.deepEqual(projectPoinsot(null), { ok: false, reason: 'invalid-epoch' })
    })

    test('B11 directional touch: exact thresholds, saddle slowing, and reflection ambiguities', () => {
        const system = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'wrench-in' })
        const pre = integrateRotorEpoch({
            knot: createKnot({ t: 0, R: MARKED_WRENCH_PRESET.R0, Lb: MARKED_WRENCH_PRESET.Lb0 }),
            system,
            horizonSec: MARKED_WRENCH_PRESET.holdAtSec,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
        })
        const phase = pre.end
        const worldAxis = unit(phase.R.rotateVec(...phase.Lb))
        const sep = poinsotSeparatrix(system, phase.Lb)
        assert.equal(sep.hasSeparatrix, true)
        assert.equal(sep.region, 'min-axis')
        assert.ok(Math.abs(deg(sep.nearestDistanceRad) - 2.836287) < 1e-4)

        const dragCandidate = (angleRad) => poinsotPull({
            knot: phase,
            system,
            gesture: { kind: 'great-circle-arc', guideBody: [-1, 0, 0], angleRad },
        })
        const alignmentAt = (candidate) => {
            const compared = compareIntervention({
                basis: phase,
                baseSystem: system,
                intervention: candidate.intervention,
                horizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
                stepSec: MARKED_WRENCH_PRESET.stepSec,
            })
            return dot(compared.variant.end.R.rotateVec(0, 1, 0), worldAxis)
        }
        const firstBracket = (predicate) => {
            const step = Math.PI / 1800
            for (let i = 1; i <= 50; i++) {
                if (!predicate(i * step)) continue
                let lo = (i - 1) * step
                let hi = i * step
                for (let j = 0; j < 18; j++) {
                    const mid = (lo + hi) / 2
                    if (predicate(mid)) hi = mid
                    else lo = mid
                }
                return hi
            }
            throw new Error('no transition found')
        }

        const flipExit = firstBracket((a) => alignmentAt(dragCandidate(a)) >= -0.85)
        const separatrixCross = firstBracket((a) => dragCandidate(a).separatrix.crossesSeparatrix)
        const aligns = firstBracket((a) => alignmentAt(dragCandidate(a)) > 0.98)
        assert.ok(Math.abs(deg(flipExit) - 0.881791) < 2e-4, `flipExit ${deg(flipExit)}`)
        assert.ok(Math.abs(deg(separatrixCross) - 3.291208) < 2e-4, `separatrix ${deg(separatrixCross)}`)
        assert.ok(Math.abs(deg(aligns) - 3.702149) < 2e-4, `aligns ${deg(aligns)}`)

        const alignedCandidate = dragCandidate(aligns)
        assert.equal(alignedCandidate.ok, true)
        assert.equal(alignedCandidate.separatrix.crossesSeparatrix, true)
        assert.equal(alignedCandidate.separatrix.toRegion, 'max-axis')
        assert.ok(Math.abs(alignedCandidate.exchange.deltaH - (-0.04067450)) < 1e-5)
        assert.ok(Math.abs(alignedCandidate.exchange.impulseNorm - 0.5189073) < 1e-5)

        const viaSpherePoint = poinsotPull({
            knot: phase,
            system,
            gesture: { kind: 'sphere-point', pointBody: [...alignedCandidate.targetLb] },
        })
        assert.equal(viaSpherePoint.ok, true)
        assert.deepEqual(viaSpherePoint.targetLb, alignedCandidate.targetLb)
        assert.equal(viaSpherePoint.exchange.deltaH, alignedCandidate.exchange.deltaH)

        const nearestSign = Math.sign(dot(sep.nearestNormal, phase.Lb))
        const towardNearest = [-nearestSign * sep.nearestNormal[0], -nearestSign * sep.nearestNormal[1], -nearestSign * sep.nearestNormal[2]]
        const justAcross = poinsotPull({
            knot: phase,
            system,
            gesture: { kind: 'great-circle-arc', guideBody: towardNearest, angleRad: sep.nearestDistanceRad + Math.PI / 180000 },
        })
        assert.equal(justAcross.ok, true)
        assert.equal(justAcross.separatrix.crossesSeparatrix, true)
        const acrossAlignment = alignmentAt(justAcross)
        assert.ok(Math.abs(acrossAlignment - (-0.739051)) < 1e-4, `saddle slowing ${acrossAlignment}`)

        const L = alignedCandidate.targetLb
        const flipY = [L[0], -L[1], L[2]]
        const flipZ = [L[0], L[1], -L[2]]
        assert.equal(rotorEnergy(flipY, system.inertia), rotorEnergy(L, system.inertia))
        assert.equal(rotorEnergy(flipZ, system.inertia), rotorEnergy(L, system.inertia))
        assert.ok(Math.abs(len(sub(L, flipY)) - 16.063907) < 1e-4)
        assert.ok(Math.abs(len(sub(L, flipZ)) - 0.113941) < 1e-4)
    })

    test('D063 poinsotPull refuses ambiguous scalar/2D gestures, off-sphere points, and forced systems', () => {
        const free = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn })
        const forced = createRigidRotorSystem({
            inertia: MARKED_WRENCH_PRESET.inertiaIn,
            ports: [createGravityPort({ strength: 9.81 })],
        })
        const knot = createKnot({ t: 0, Lb: MARKED_WRENCH_PRESET.Lb0 })

        assert.deepEqual(poinsotPull({ knot, system: free, gesture: { kind: 'scalar-energy', deltaH: -0.04 } }), {
            ok: false, reason: 'ambiguous-scalar-energy',
        })
        assert.deepEqual(poinsotPull({ knot, system: free, gesture: { kind: 'screen-point', x: 0.56, y: 8.0 } }), {
            ok: false, reason: 'ambiguous-2d-projection',
        })
        assert.deepEqual(poinsotPull({ knot, system: free, gesture: { kind: 'sphere-point', pointBody: [0.56, 8.5, 0.45] } }), {
            ok: false, reason: 'off-sphere-point',
        })
        assert.deepEqual(poinsotPull({ knot, system: free, gesture: { kind: 'great-circle-arc', guideBody: [...knot.Lb], angleRad: 0.1 } }), {
            ok: false, reason: 'degenerate-arc',
        })
        assert.deepEqual(poinsotPull({ knot, system: forced, gesture: { kind: 'sphere-point', pointBody: [...knot.Lb] } }), {
            ok: false, reason: 'forced-system',
        })
        assert.deepEqual(poinsotPull({ knot: createKnot({ t: 0, Lb: [0, 0, 0] }), system: free, gesture: { kind: 'sphere-point', pointBody: [0, 0, 0] } }), {
            ok: false, reason: 'zero-momentum',
        })
        assert.deepEqual(poinsotPull({ knot, system: free, gesture: { kind: 'mystery' } }), {
            ok: false, reason: 'unsupported-gesture',
        })

        const offSphereImpulse = createImpulseIntervention({ targetLb: [0.56, 8.5, 0.45], label: 'kick' })
        const compared = compareIntervention({
            basis: knot,
            baseSystem: free,
            intervention: offSphereImpulse,
            horizonSec: 0.2,
            stepSec: 0.005,
        })
        assert.deepEqual(compared.control.start.Lb, knot.Lb)
        assert.deepEqual(compared.variant.start.Lb, offSphereImpulse.targetLb)
        assert.ok(compared.exchange.deltaH > 0)
    })

    test('end-to-end Pillars 1-4: held peek -> poinsotPull candidate -> live admission separates solid from flipping ghost', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        const compositor = createCompositor(scheduler, {
            scene: new Group(),
            camera: { position: new Vector3(0, 0, 1000) },
            materials: createMaterialCache(),
            requestRender() {},
            viewOffset: () => SE3.identity(),
        }, { focus: createFocus(scheduler), createText: () => { throw Error('no labels') } })
        scheduler.hotSwapChild('host', fork('host', 'let A'), { fresh: true, deferStart: true })
        compositor.advance(0)
        const A = scheduler.root.children.get('host').children.get('A')

        const system = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'wrench-in' })
        const bound = scheduler.carriers.bind(A, {
            model: ROTOR_MODEL,
            system,
            Lb: MARKED_WRENCH_PRESET.Lb0,
            at: 0,
            chunkSec: 0.25,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
            untilMs: 5000,
        })
        assert.equal(bound.ok, true)

        for (let t = 10; t <= 370; t += 10) compositor.advance(t)
        compositor.setHeld(true)
        assert.equal(scheduler.root._obsTime, 370)

        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        assert.equal(peek.reading.phase.sampleKind, 'knot')
        const worldAxis = unit(peek.reading.phase.Ls)

        const revBeforePull = scheduler.motionRevision
        const candidate = poinsotPull({
            knot: peek.reading.phase,
            system,
            gesture: { kind: 'great-circle-arc', guideBody: [-1, 0, 0], angleRad: 3.71 * Math.PI / 180 },
        })
        assert.equal(candidate.ok, true)
        assert.equal(candidate.separatrix.crossesSeparatrix, true)
        assert.equal(scheduler.motionRevision, revBeforePull)
        assert.equal(scheduler.ghosts.sample(370).length, 0)

        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: candidate.intervention,
            ghostHorizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
            ghostMode: 'restarted-control',
        })
        assert.equal(admitted.ok, true)
        assert.equal(admitted.exchange.deltaH, candidate.exchange.deltaH)

        compositor.setHeld(false)
        compositor.advance(370)
        for (let dt = 25; dt <= 3130; dt += 25) compositor.advance(370 + dt)
        compositor.advance(3500)
        assert.equal(scheduler.root._obsTime, 3500)

        const solidPose = scheduler.poseAt(A, 3500)
        const solidAlignment = dot(solidPose.rotation.rotateVec(0, 1, 0), worldAxis)
        const ghosts = scheduler.ghosts.sample(3500)
        assert.equal(ghosts.length, 1)
        const ghostAlignment = dot(ghosts[0].reading.R.rotateVec(0, 1, 0), worldAxis)

        assert.ok(solidAlignment > 0.98, `pulled solid body must stay aligned, got ${solidAlignment}`)
        assert.ok(ghostAlignment < -0.85, `pre-touch ghost must still flip, got ${ghostAlignment}`)
        assert.deepEqual(scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: candidate.intervention,
        }), { ok: false, reason: 'flow-changed' })
    })
})
