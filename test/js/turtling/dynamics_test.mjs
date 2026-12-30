import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import {
    MARKED_WRENCH_PRESET,
    applyIntervention,
    bodyOmega,
    compareIntervention,
    compatiblePhase,
    compareInertiaAt,
    createAnisotropyPort,
    createFreeRotorSystem,
    createGravityPort,
    createInertiaIntervention,
    createKnot,
    createPortsIntervention,
    createRigidRotorSystem,
    integrateFreeRotorEpoch,
    integrateRotorEpoch,
    potentialOf,
    rotorEnergy,
    spatialMomentum,
    stepFreeRotor,
    stepRotor,
    torqueOf,
} from '../../../assets/js/turtling/dynamics.js'
import { dot, len, sub, unit } from '../../../assets/js/turtling/laws/vec3.js'

const rotAxis = (axis, rad) => Versor.fromAxisAngle({ x: axis[0], y: axis[1], z: axis[2] }, rad * 180 / Math.PI)
const rotX = (rad) => rotAxis([1, 0, 0], rad)
const tipOf = ({ R }) => R.rotateVec(0, 0, 1)

describe('Physis Cut 3 pure dynamics module', () => {
    test('A4 history fork: identical pose and time with opposite carried Lb diverge cleanly', () => {
        const sys = createFreeRotorSystem({ inertia: [1, 2, 4] })
        const kPos = createKnot({ t: 0, Lb: [0, 0, +2] })
        const kNeg = createKnot({ t: 0, Lb: [0, 0, -2] })
        const ePos = integrateFreeRotorEpoch({ knot: kPos, system: sys, horizonSec: 0.5, stepSec: 0.005 })
        const eNeg = integrateFreeRotorEpoch({ knot: kNeg, system: sys, horizonSec: 0.5, stepSec: 0.005 })
        const xPos = ePos.end.R.rotateVec(1, 0, 0)
        const xNeg = eNeg.end.R.rotateVec(1, 0, 0)
        assert.ok(len(sub(xPos, xNeg)) > 0.45)
        assert.ok(Math.abs(xPos[1] + xNeg[1]) < 1e-13)
    })

    test('B9 marked wrench: weights in flips (-0.908) while weights out stays aligned (+0.998) with motionless room arrow', () => {
        const { inertiaIn, inertiaOut, Lb0, R0, holdAtSec, compareHorizonSec, stepSec, markedAxis } = MARKED_WRENCH_PRESET
        const sysIn = createFreeRotorSystem({ inertia: inertiaIn, label: 'weights-in' })
        const full = integrateFreeRotorEpoch({
            knot: createKnot({ t: 0, R: R0, Lb: Lb0 }),
            system: sysIn,
            horizonSec: holdAtSec + compareHorizonSec,
            stepSec,
        })
        const heldSample = full.sample(holdAtSec)
        assert.equal(Object.isFrozen(heldSample), true)
        assert.equal(Object.isFrozen(heldSample.Lb), true)
        assert.equal(Object.isFrozen(heldSample.R), true)

        const cmp = compareInertiaAt({
            knot: heldSample,
            baseSystem: sysIn,
            variantInertia: inertiaOut,
            horizonSec: compareHorizonSec,
            stepSec,
            variantLabel: 'weights-out',
        })
        const roomArrow = unit(heldSample.Ls)
        const tipIn = cmp.control.end.R.rotateVec(...markedAxis)
        const tipOut = cmp.variant.end.R.rotateVec(...markedAxis)
        const alignIn = dot(tipIn, roomArrow)
        const alignOut = dot(tipOut, roomArrow)
        assert.ok(Math.abs(alignIn - (-0.908)) < 0.005, `expected ~-0.908, got ${alignIn}`)
        assert.ok(Math.abs(alignOut - 0.998) < 0.005, `expected ~+0.998, got ${alignOut}`)
        assert.ok(cmp.control.witness.knot.maxDLs < 1e-12)
        assert.ok(cmp.variant.witness.knot.maxDLs < 1e-12)
        assert.ok(cmp.control.witness.knot.maxDH < 1e-12)
        assert.ok(cmp.control.witness.denseMidpoint.maxDLs < 2.5e-4)
        assert.ok(cmp.control.witness.denseMidpoint.maxDLs > 1e-6)
    })

    test('B8 three-arm contract: retained suffix, repeated restart, and inertia edit stay distinct and honest', () => {
        const sys = createFreeRotorSystem({ inertia: [1.2, 2.0, 2.6] })
        const orig = integrateFreeRotorEpoch({
            knot: createKnot({ t: 0, Lb: [0.56, 8.0, 0.45] }),
            system: sys,
            horizonSec: 0.65,
            stepSec: 0.005,
        })
        const cutT = 0.3733
        const sampleAtCut = orig.sample(cutT)
        assert.equal(sampleAtCut.sampleKind, 'dense')

        const suffix = orig.restrict(cutT)
        assert.deepEqual(suffix.sample(cutT + 0.25).Lb, orig.sample(cutT + 0.25).Lb)
        assert.deepEqual(suffix.sample(cutT + 0.25).Ls, orig.sample(cutT + 0.25).Ls)

        const r1 = integrateFreeRotorEpoch({ knot: sampleAtCut, system: sys, horizonSec: 0.25, stepSec: 0.005 })
        const r2 = integrateFreeRotorEpoch({ knot: sampleAtCut, system: sys, horizonSec: 0.25, stepSec: 0.005 })
        assert.deepEqual(r1.end.Lb, r2.end.Lb)
        assert.equal(r1.end.R.w, r2.end.R.w)

        const suffixGap = len(sub(r1.end.Lb, suffix.sample(cutT + 0.25).Lb))
        assert.ok(suffixGap > 0 && suffixGap < 1e-5, `suffix vs restart gap should be tiny non-zero, got ${suffixGap}`)

        const cmp = compareInertiaAt({
            knot: sampleAtCut,
            baseSystem: sys,
            variantInertia: [2.4, 2.0, 3.8],
            horizonSec: 0.25,
            stepSec: 0.005,
        })
        const editGap = len(sub(cmp.variant.end.Lb, cmp.control.end.Lb))
        assert.ok(editGap > 1e-3, `expected inertia edit divergence > 1e-3, got ${editGap}`)
        assert.deepEqual(cmp.control.end.Lb, r1.end.Lb)
    })

    test('detachment, derived readouts, traceBodyAxis, and validation refusals', () => {
        const inputLb = [0.56, 8.0, 0.45]
        const inputI = [1.2, 2.0, 2.6]
        const knot = createKnot({ t: 0, Lb: inputLb })
        const sys = createFreeRotorSystem({ inertia: inputI })
        inputLb[1] = 999
        inputI[0] = 999
        assert.deepEqual(knot.Lb, [0.56, 8.0, 0.45])
        assert.deepEqual(sys.inertia, [1.2, 2.0, 2.6])
        assert.deepEqual(bodyOmega(knot.Lb, sys.inertia), [0.56 / 1.2, 4.0, 0.45 / 2.6])
        assert.equal(rotorEnergy(knot.Lb, sys.inertia), 0.5 * (0.56 ** 2 / 1.2 + 64 / 2 + 0.45 ** 2 / 2.6))
        assert.deepEqual(spatialMomentum(knot.R, knot.Lb), [0.56, 8.0, 0.45])

        const epoch = integrateFreeRotorEpoch({ knot, system: sys, horizonSec: 0.5, stepSec: 0.01 })
        const trace = epoch.traceBodyAxis([0, 1, 0], 20)
        assert.equal(trace.length, 21)
        assert.equal(Object.isFrozen(trace), true)
        assert.equal(Object.isFrozen(trace[0]), true)
        assert.ok(Math.abs(len(trace[10]) - 1) < 1e-12)

        assert.throws(() => createFreeRotorSystem({ inertia: [1, 0, 2] }))
        assert.throws(() => createFreeRotorSystem({ inertia: [1, -2, 3] }))
        assert.throws(() => createFreeRotorSystem({ inertia: [1, 2, 3], label: { bad: true } }))
        assert.throws(() => createKnot({ t: NaN, Lb: [1, 0, 0] }))
        assert.throws(() => stepFreeRotor(knot, sys, 0))
    })

    test('a caller kind tag never bypasses ownership: mutating raw system or knot leaves samples and witness intact', () => {
        const rawSystem = { kind: 'free-rotor', inertia: [1.2, 2.0, 2.6], label: 'forged' }
        const rawKnot = { t: 0, R: { w: 1, x: 0, y: 0, z: 0 }, Lb: [0.56, 8.0, 0.45] }
        const epoch = integrateFreeRotorEpoch({ knot: rawKnot, system: rawSystem, horizonSec: 0.4, stepSec: 0.005 })
        const sampleBefore = epoch.sample(0.2)
        const witnessBefore = { H0: epoch.witness.H0, Lmag0: epoch.witness.Lmag0, Ls0: [...epoch.witness.Ls0] }

        rawSystem.inertia[0] = 99
        rawSystem.inertia[1] = 0.01
        rawKnot.Lb[1] = -42
        rawKnot.R.w = 0
        rawKnot.R.x = 1

        assert.deepEqual(epoch.system.inertia, [1.2, 2.0, 2.6])
        assert.equal(Object.isFrozen(epoch.system), true)
        assert.equal(Object.isFrozen(epoch.system.inertia), true)
        assert.deepEqual(epoch.sample(0.2), sampleBefore)
        assert.equal(epoch.witness.H0, witnessBefore.H0)
        assert.equal(epoch.witness.Lmag0, witnessBefore.Lmag0)
        assert.deepEqual([...epoch.witness.Ls0], witnessBefore.Ls0)

        const forgedBase = { kind: 'free-rotor', inertia: [1.2, 2.0, 2.6], label: 'base' }
        const cmp = compareInertiaAt({
            knot: sampleBefore,
            baseSystem: forgedBase,
            variantInertia: [2.4, 2.0, 3.8],
            horizonSec: 0.2,
            stepSec: 0.005,
        })
        const ctrlBefore = cmp.control.sample(0.3)
        forgedBase.inertia[2] = 500
        assert.deepEqual(cmp.control.system.inertia, [1.2, 2.0, 2.6])
        assert.deepEqual(cmp.control.sample(0.3), ctrlBefore)
    })

    test('bounded refusal: stepFreeRotor rejects unconverged solves and bad solver bounds', () => {
        const sys = createFreeRotorSystem({ inertia: [1.2, 2.0, 2.6] })
        const knot = createKnot({ t: 0, Lb: [0.56, 8.0, 0.45] })
        assert.throws(() => stepFreeRotor(knot, sys, 0.05, { maxIter: 1, tol: 1e-14 }), /did not converge/)
        assert.throws(() => stepFreeRotor(knot, sys, 2.0, { maxIter: 5, tol: 1e-14 }), /did not converge|collapsed|diverged/)
        assert.throws(() => stepFreeRotor(knot, sys, 0.005, { maxIter: 0 }), /maxIter/)
        assert.throws(() => stepFreeRotor(knot, sys, 0.005, { tol: 0 }), /tol/)
    })

    test('a restricted suffix carries its own witness and refuses times outside its interval', () => {
        const sys = createFreeRotorSystem({ inertia: [1.2, 2.0, 2.6] })
        const epoch = integrateFreeRotorEpoch({
            knot: createKnot({ t: 0, Lb: [0.56, 8.0, 0.45] }),
            system: sys,
            horizonSec: 0.65,
            stepSec: 0.005,
        })
        assert.equal(epoch.witness.origin, 'integrated')
        assert.equal(epoch.witness.basisSampleKind, 'knot')
        assert.deepEqual([...epoch.witness.interval], [0, 0.65])

        const cutT = 0.3733
        const suffix = epoch.restrict(cutT)
        assert.notEqual(suffix.witness, epoch.witness)
        assert.equal(suffix.witness.origin, 'restricted-suffix')
        assert.equal(suffix.witness.basisSampleKind, 'dense')
        assert.deepEqual([...suffix.witness.interval], [cutT, 0.65])
        assert.deepEqual([...suffix.witness.Ls0], [...epoch.sample(cutT).Ls])
        assert.ok(suffix.witness.knot.maxDLs > 1e-7)
        assert.ok(suffix.witness.knot.maxDLs < 1e-4)
        assert.ok(suffix.witness.knot.maxDH > 0)
        assert.ok(suffix.witness.knot.maxDH < 1e-5)
        assert.ok(suffix.witness.denseMidpoint.maxDLs < 1e-4)

        assert.throws(() => epoch.restrict(-0.1), RangeError)
        assert.throws(() => epoch.restrict(0.65), RangeError)
        assert.throws(() => epoch.restrict(Number.NaN), RangeError)
        assert.throws(() => epoch.sample(Number.NaN), RangeError)
        assert.throws(() => suffix.sample(Number.NaN), RangeError)

        const onKnot = epoch.restrict(0.5)
        assert.equal(onKnot.witness.basisSampleKind, 'knot')
        assert.ok(onKnot.witness.knot.maxDH < 1e-13)
    })

    test('B2 symmetry chain: structure proposes, measurement certifies every charge', () => {
        const inertia = [2, 2, 1]
        const knot = { t: 0, R: rotX(0.6), Lb: [0.4, 0.2, 5.0] }
        const free = createRigidRotorSystem({ inertia })
        const gravity = createRigidRotorSystem({ inertia, ports: [createGravityPort({ strength: 3.0 })] })
        const anisotropy = createRigidRotorSystem({
            inertia,
            ports: [createGravityPort({ strength: 3.0 }), createAnisotropyPort({ strength: 1.8 })],
        })
        const freeEpoch = integrateRotorEpoch({ knot, system: free, horizonSec: 4, stepSec: 0.002 })
        const gravityEpoch = integrateRotorEpoch({ knot, system: gravity, horizonSec: 4, stepSec: 0.002 })
        const anisotropyEpoch = integrateRotorEpoch({ knot, system: anisotropy, horizonSec: 4, stepSec: 0.002 })

        const f = freeEpoch.witness.charges
        assert.equal(f.energy.expected, 'exact')
        assert.ok(f.energy.knotMax < 1e-12)
        assert.ok(f.energy.denseMax > 0)
        assert.equal(f.spatialMomentum.expected, 'exact')
        assert.ok(f.spatialMomentum.knotMax < 1e-12)
        assert.equal(f.bodyMomentumNorm.expected, 'exact')
        assert.ok(f.bodyMomentumNorm.knotMax < 1e-12)
        assert.equal(f.spatialAxisMomentum, null)
        assert.equal(f.bodyAxisSpin.axisIndex, 2)
        assert.ok(f.bodyAxisSpin.knotMax < 1e-12)

        const g = gravityEpoch.witness.charges
        assert.equal(g.energy.expected, 'bounded')
        assert.ok(g.energy.knotMax > 0)
        assert.ok(g.energy.knotMax < 1e-4)
        assert.equal(g.spatialMomentum.expected, 'not-conserved')
        assert.ok(g.spatialMomentum.knotMax > 1)
        assert.equal(g.bodyMomentumNorm.expected, 'not-conserved')
        assert.ok(g.bodyMomentumNorm.knotMax > 0.1)
        assert.deepEqual([...g.spatialAxisMomentum.axis], [0, 0, 1])
        assert.equal(g.spatialAxisMomentum.expected, 'exact')
        assert.ok(g.spatialAxisMomentum.knotMax < 1e-11)
        assert.equal(g.bodyAxisSpin.axisIndex, 2)
        assert.ok(g.bodyAxisSpin.knotMax < 1e-11)

        const a = anisotropyEpoch.witness.charges
        assert.equal(a.spatialAxisMomentum, null)
        assert.equal(a.spatialMomentum.expected, 'not-conserved')
        assert.equal(a.energy.expected, 'bounded')
        assert.equal(a.bodyAxisSpin.axisIndex, 2)
        assert.ok(a.bodyAxisSpin.knotMax < 1e-11)

        const near = integrateRotorEpoch({
            knot,
            system: createRigidRotorSystem({ inertia: [2, 2 + 1e-13, 1] }),
            horizonSec: 0.2,
            stepSec: 0.005,
        })
        assert.equal(near.witness.charges.bodyAxisSpin, null)
    })

    test('a tiny tilt is not an exact symmetry: two large gravity terms leave a unit torque', () => {
        const strength = 2 ** 42
        const ports = [
            createGravityPort({ strength, bodyAxis: [0, -1, 0] }),
            createGravityPort({ strength, spaceAxis: [1 / strength, 0, 1], bodyAxis: [0, 1, 0] }),
        ]
        const system = createRigidRotorSystem({ inertia: [2, 3, 4], ports })
        const epoch = integrateRotorEpoch({ knot: { Lb: [0, 0, 0] }, system, horizonSec: 0.125, stepSec: 1 / 1024 })
        assert.deepEqual(torqueOf(system, epoch.start.R), [0, 0, 1])
        assert.ok(Math.abs(epoch.end.Ls[2] - 0.125) < 1e-6)
        assert.equal(epoch.witness.charges.spatialAxisMomentum, null)
        const tiltedBody = createGravityPort({ strength: 1, bodyAxis: [1 / strength, 0, 1] })
        const top = createRigidRotorSystem({ inertia: [2, 2, 1], ports: [tiltedBody] })
        const tilted = integrateRotorEpoch({ knot: epoch.start, system: top, horizonSec: 0.1 })
        assert.equal(tilted.witness.charges.bodyAxisSpin, null)
    })

    test('a common axis survives squared potentials, antipodes, scaling, copies and rebinding', () => {
        const n = [2, 8, 9], inertia = [2, 3, 4]
        const raw = { kind: 'gravity', strength: 1, spaceAxis: n, bodyAxis: [0, 2, 0] }
        const field = createGravityPort(raw)
        const square = createAnisotropyPort({ strength: 1, spaceAxis: n.map(x => -2 * x) })
        const inactive = createGravityPort({ strength: 0, spaceAxis: [1, 0, 0] })
        const extremal = createGravityPort({ strength: 1, spaceAxis: [0, -0, Number.MIN_VALUE] })
        assert.deepEqual(extremal.spaceAxis, [0, -0, 1])
        assert.throws(() => createGravityPort({ strength: 1, spaceAxis: [Number.MIN_VALUE, 0, 1e100] }))
        assert.throws(() => createGravityPort({ ...field, spaceAxis: [1, 0, 0] }), /disagrees/)
        assert.ok(Object.isFrozen(field.sourceAxis))
        for (const ports of [[square], [raw, field, square], [square, field, raw, inactive]]) {
            const system = createRigidRotorSystem({ inertia, ports })
            assert.deepEqual(createRigidRotorSystem(structuredClone(system)), system)
            const epoch = integrateRotorEpoch({ knot: { Lb: [1, 2, 3] }, system, horizonSec: 0.25 })
            assert.deepEqual(epoch.system, system)
            const charge = epoch.witness.charges.spatialAxisMomentum
            assert.ok(Math.abs(Math.abs(dot(charge.axis, unit(n))) - 1) < 1e-12)
            assert.ok(charge.knotMax < 1e-11)
        }
        const another = createGravityPort({ ...raw, spaceAxis: unit(n) })
        const mixed = createRigidRotorSystem({ inertia, ports: [field, another] })
        const epoch = integrateRotorEpoch({ knot: { Lb: [1, 2, 3] }, system: mixed, horizonSec: 0.1 })
        assert.equal(epoch.witness.charges.spatialAxisMomentum, null)
    })

    test('B2d tilted heavy top: the momentum magnitude moves while Lz and L3 stay put', () => {
        const gravity = createRigidRotorSystem({ inertia: [2, 2, 1], ports: [createGravityPort({ strength: 3.0 })] })
        const tilt = { t: 0, R: rotX(Math.PI / 2), Lb: [1, 0, 0] }
        const epoch = integrateRotorEpoch({ knot: tilt, system: gravity, horizonSec: 1, stepSec: 0.002 })
        const c = epoch.witness.charges
        assert.equal(c.energy.expected, 'bounded')
        assert.equal(c.bodyMomentumNorm.expected, 'not-conserved')
        assert.ok(c.bodyMomentumNorm.knotMax > 1)
        assert.equal(c.spatialMomentum.expected, 'not-conserved')
        assert.deepEqual([...c.spatialAxisMomentum.axis], [0, 0, 1])
        assert.ok(c.spatialAxisMomentum.knotMax < 1e-12)
        assert.equal(c.bodyAxisSpin.axisIndex, 2)
        assert.ok(c.bodyAxisSpin.knotMax < 1e-12)
        assert.ok(len(epoch.end.Lb) - len(tilt.Lb) > 1)
        assert.ok(Math.abs(rotorEnergy(tilt.Lb, [2, 2, 1]) - rotorEnergy(epoch.end.Lb, [2, 2, 1])) > 0)
    })

    test('B10 matched-instant gravity switch keeps the suffix a view, not a second solve', () => {
        const inertia = [2, 2, 1]
        const free = createFreeRotorSystem({ inertia })
        const uncut = integrateRotorEpoch({
            knot: { t: 0, R: rotX(0.6), Lb: [0.4, 0.2, 5] },
            system: free,
            horizonSec: 2.5,
            stepSec: 0.005,
        })
        const basis = uncut.sample(0.3733)
        assert.equal(basis.sampleKind, 'dense')
        const compared = compareIntervention({
            basis,
            baseSystem: free,
            intervention: createPortsIntervention({ ports: [createGravityPort({ strength: 9.81 })] }),
            horizonSec: 2,
            stepSec: 0.005,
            before: uncut,
        })

        assert.equal(compared.basisSampleKind, 'dense')
        assert.equal(compared.exchange.deltaT, 0)
        assert.deepEqual([...compared.exchange.deltaLb], [0, 0, 0])
        assert.deepEqual([...compared.exchange.deltaLs], [0, 0, 0])
        assert.ok(Math.abs(compared.exchange.deltaH - 7.8043) < 1e-3)
        assert.equal(compared.before.witness.origin, 'restricted-suffix')
        assert.deepEqual([...compared.before.witness.interval], [0.3733, 2.5])
        assert.equal(compared.control.witness.charges.bodyMomentumNorm.expected, 'exact')
        assert.equal(compared.variant.witness.charges.bodyMomentumNorm.expected, 'not-conserved')

        const separation = [0.5, 1, 2].map((offset) => len(sub(
            tipOf(compared.control.sample(0.3733 + offset)),
            tipOf(compared.variant.sample(0.3733 + offset)),
        )))
        assert.ok(Math.abs(separation[0] - 0.382) < 2e-3)
        assert.ok(Math.abs(separation[1] - 1.394) < 2e-3)
        assert.ok(Math.abs(separation[2] - 1.270) < 2e-3)

        const suffixAtEnd = compared.before.sample(2.3733)
        const tipGap = len(sub(tipOf(suffixAtEnd), tipOf(compared.control.end)))
        const momentumGap = len(sub(suffixAtEnd.Lb, compared.control.end.Lb))
        assert.ok(tipGap > 1e-7)
        assert.ok(tipGap < 1e-4)
        assert.ok(momentumGap < 1e-9)

        const ported = createRigidRotorSystem({ inertia, ports: [createGravityPort({ strength: 3.0 })] })
        const mismatched = integrateRotorEpoch({ knot: basis, system: ported, horizonSec: 2.5, stepSec: 0.005 })
        assert.throws(() => compareIntervention({
            basis,
            baseSystem: free,
            intervention: createPortsIntervention({ ports: [createGravityPort({ strength: 9.81 })] }),
            horizonSec: 2,
            stepSec: 0.005,
            before: mismatched,
        }), /does not share the base system/)
        assert.throws(() => compareIntervention({
            basis,
            baseSystem: free,
            intervention: createPortsIntervention({ ports: [createGravityPort({ strength: 9.81 })] }),
            horizonSec: 3,
            stepSec: 0.005,
            before: uncut,
        }), /does not cover/)
    })

    test('ports: zero strength is torque-free, torque is minus the potential gradient, and shapes are refused', () => {
        const inertia = [2, 2, 1]
        const knot = { t: 0, R: rotX(0.6), Lb: [0.4, 0.2, 5.0] }
        const idle = createRigidRotorSystem({ inertia, ports: [createGravityPort({ strength: 0 })] })
        assert.equal(idle.kind, 'free-rotor')
        const idleEpoch = integrateRotorEpoch({ knot, system: idle, horizonSec: 0.4, stepSec: 0.005 })
        const plainEpoch = integrateRotorEpoch({ knot, system: createFreeRotorSystem({ inertia }), horizonSec: 0.4, stepSec: 0.005 })
        assert.deepEqual(idleEpoch.end, plainEpoch.end)
        assert.equal(idleEpoch.witness.charges.spatialMomentum.expected, 'exact')
        assert.equal(idleEpoch.witness.charges.bodyMomentumNorm.expected, 'exact')

        const ported = createRigidRotorSystem({
            inertia,
            ports: [createGravityPort({ strength: 3.0 }), createAnisotropyPort({ strength: 1.8 })],
        })
        const at = rotX(0.6)
        const delta = 1e-6
        for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
            const numeric = (potentialOf(ported, at.multiply(rotAxis(axis, delta))) -
                potentialOf(ported, at.multiply(rotAxis(axis, -delta)))) / (2 * delta)
            assert.ok(Math.abs(numeric + dot(torqueOf(ported, at), axis)) < 1e-8, `gradient mismatch on ${axis}`)
        }

        assert.throws(() => integrateFreeRotorEpoch({ knot, system: ported, horizonSec: 0.1 }), /refuses a ported system/)
        assert.throws(() => stepFreeRotor(knot, ported, 0.01), /refuses a ported system/)
        assert.throws(() => createGravityPort({ strength: 1, spaceAxis: [0, 0, 0] }))
        assert.throws(() => createGravityPort({ strength: 1, bodyAxis: [0, 0, 0] }))
        assert.throws(() => createGravityPort({ strength: Number.NaN }))
        assert.throws(() => createRigidRotorSystem({ inertia, ports: [{ kind: 'mystery' }] }))

        const edit = applyIntervention({
            knot: { t: 0, Lb: MARKED_WRENCH_PRESET.Lb0 },
            system: createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn }),
            intervention: createInertiaIntervention({ inertia: MARKED_WRENCH_PRESET.inertiaOut, label: 'weights-out' }),
        })
        assert.equal(edit.exchange.deltaH, edit.exchange.deltaT)
        assert.ok(edit.exchange.deltaT < 0)
        assert.deepEqual([...edit.knot.Lb], [...MARKED_WRENCH_PRESET.Lb0])
        assert.deepEqual([...edit.system.inertia], [...MARKED_WRENCH_PRESET.inertiaOut])
    })

    test('a driven body at the turnaround still receives the second half-kick', () => {
        const inertia = [2, 2, 1]
        const system = createRigidRotorSystem({ inertia, ports: [createGravityPort({ strength: 3.0 })] })
        const R = rotX(Math.PI / 2)
        const h = 0.002
        const tau0 = torqueOf(system, R)
        const Lb = [-0.5 * h * tau0[0], -0.5 * h * tau0[1], -0.5 * h * tau0[2]]
        const start = createKnot({ t: 0, R, Lb })
        const next = stepRotor(start, system, h)
        assert.ok(Math.abs(next.Lb[0] - 0.5 * h * tau0[0]) < 1e-15)
        assert.ok(Math.abs(next.Lb[1] - 0.5 * h * tau0[1]) < 1e-15)
        assert.ok(Math.abs(next.Lb[2] - 0.5 * h * tau0[2]) < 1e-15)
        assert.ok(len(next.Lb) > 1e-6)
        assert.equal(next.R.w, start.R.w)
        assert.equal(next.R.x, start.R.x)
    })

    test('before coverage tolerates IEEE sums such as 0.1 + 0.2', () => {
        const inertia = [1, 2, 4]
        const free = createFreeRotorSystem({ inertia })
        const before = integrateRotorEpoch({ knot: { t: 0, Lb: [0.05, 2, 0.05] }, system: free, horizonSec: 0.3, stepSec: 0.005 })
        assert.equal(before.t1, 0.3)
        const basis = before.sample(0.1)
        assert.equal(basis.t, 0.1)
        assert.ok(0.1 + 0.2 > before.t1)
        const compared = compareIntervention({
            basis,
            baseSystem: free,
            intervention: createInertiaIntervention({ inertia: [1, 2, 4.02] }),
            horizonSec: 0.2,
            stepSec: 0.005,
            before,
        })
        assert.deepEqual([...compared.before.witness.interval], [0.1, 0.3])
        assert.throws(() => compareIntervention({
            basis,
            baseSystem: free,
            intervention: createInertiaIntervention({ inertia: [1, 2, 4.02] }),
            horizonSec: 0.2 + 1e-6,
            stepSec: 0.005,
            before,
        }), /does not cover/)
    })
})

describe('Phase compatibility — the math boundary that lets a distinct epoch speak', () => {
    test('a foreign phase is refused, a sign-flipped rotation is the same phase, and two epochs may agree', () => {
        const free = createFreeRotorSystem({ inertia: [1, 2, 3] })
        const basis = { t: 0.5, R: rotX(0.9), Lb: [1, 2, 3] }
        const epochAt = (knot, stepSec = 0.005) => integrateRotorEpoch({ knot, system: free, horizonSec: 1, stepSec })
        const intervention = createInertiaIntervention({ inertia: [1.05, 2, 3] })
        const run = (before) => compareIntervention({ basis, baseSystem: free, intervention, horizonSec: 0.5, before })

        assert.doesNotThrow(() => run(epochAt(basis)))
        assert.doesNotThrow(() => run(epochAt({ ...basis, R: { w: -basis.R.w, x: -basis.R.x, y: -basis.R.y, z: -basis.R.z } })),
            'q and -q are one rotation')
        assert.throws(() => run(epochAt({ ...basis, Lb: [0, 0, 1] })), /phase does not match/)
        assert.throws(() => run(epochAt({ ...basis, R: rotX(0.9 + Math.PI / 2) })), /phase does not match/)
        assert.doesNotThrow(() => run(epochAt(basis, 0.0025)),
            'an independently constructed epoch with the same phase is compatible')

        assert.equal(compatiblePhase(basis, { ...basis, R: { w: -basis.R.w, x: -basis.R.x, y: -basis.R.y, z: -basis.R.z } }), true)
        assert.equal(compatiblePhase(basis, { ...basis, Lb: [1, 2, 3.001] }), false)
    })
})
