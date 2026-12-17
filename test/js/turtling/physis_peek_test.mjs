import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createCurveFlow, createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    MARKED_WRENCH_PRESET,
    compareInertiaAt,
    createFreeRotorSystem,
    createKnot,
    integrateFreeRotorEpoch,
} from '../../../assets/js/turtling/dynamics.js'
import { dot, unit } from '../../../assets/js/turtling/laws/vec3.js'

const P = MARKED_WRENCH_PRESET
const HELD_MS = 370
const END_MS = 5370

function world(script = 'let A\nlet B\nwait 4') {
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
    return { scheduler, compositor, host }
}

function epochOf(horizonSec = 3.5) {
    return integrateFreeRotorEpoch({
        knot: createKnot({ t: 0, R: P.R0, Lb: P.Lb0 }),
        system: { inertia: P.inertiaIn },
        horizonSec,
        stepSec: P.stepSec,
    })
}

function rig() {
    const { scheduler, compositor, host } = world()
    const A = host.children.get('A')
    const B = host.children.get('B')
    const epoch = epochOf()
    const flow = createEpochFlow({ epoch, target: A, owner: A })
    scheduler.launchFlow(flow)
    for (let t = 16; t <= HELD_MS; t += 16) compositor.advance(t)
    compositor.setHeld(true)
    return { scheduler, compositor, A, B, epoch, flow }
}

function facts(scheduler, frame) {
    const pose = scheduler.poseAt(frame)
    return {
        pos: [...pose.position],
        rotation: { w: pose.rotation.w, x: pose.rotation.x, y: pose.rotation.y, z: pose.rotation.z },
        obs: scheduler.root._obsTime,
        frontier: scheduler.root._frontier,
        obsEpoch: scheduler.root._obsEpoch,
        revision: scheduler.motionRevision,
        laws: scheduler.laws.version,
        inFlight: frame.inFlight !== null,
    }
}

describe('Pillar 2 — pure phase peek, certified basis, and ghost-free preview', () => {
    test('createEpochFlow binds milliseconds to the epoch seconds and refuses a mismatched interval', () => {
        const epoch = integrateFreeRotorEpoch({
            knot: createKnot({ t: 0.25, Lb: P.Lb0 }),
            system: { inertia: P.inertiaIn },
            horizonSec: 0.5,
            stepSec: P.stepSec,
        })
        const flow = createEpochFlow({ epoch })
        assert.equal(flow.t0, 250)
        assert.equal(flow.t1, 750)
        assert.equal(flow.pureSampler, true)
        assert.equal(flow.suspendOwner, false)
        for (const ms of [0, 123, 250, 500]) {
            const r = epoch.sample(0.25 + ms / 1000)
            const s = flow.sample(250 + ms)
            assert.deepEqual([...s.position], [0, 0, 0])
            assert.equal(s.rotation.w, r.R.w)
            assert.equal(s.rotation.x, r.R.x)
            assert.deepEqual([...s.phase.Lb], [...r.Lb])
        }
        const plainCurve = createCurveFlow({ t0: 0, t1: 10, sample: () => ({ position: [0, 0, 0] }) })
        assert.equal(plainCurve.pureSampler, false)
        assert.equal(plainCurve.suspendOwner, true)
        assert.throws(() => createEpochFlow({ epoch, t1: 400 }), RangeError)
        assert.throws(() => createEpochFlow({ epoch, t1: 750.5 }), RangeError)
        assert.throws(() => createEpochFlow({ epoch, t0: 250, t1: 250 }), RangeError)
        assert.throws(() => createEpochFlow({ epoch, pivot: [0, 0] }), TypeError)
        assert.throws(() => createEpochFlow({ epoch: {} }), TypeError)
    })

    test('a dynamics reading is a legal phase: kinematics keep the versor and the knot enum', () => {
        const { scheduler, A } = rig()
        const reading = scheduler.kinematicsOf(A, HELD_MS)
        assert.ok(reading)
        assert.equal(reading.t, HELD_MS)
        assert.equal(Object.isFrozen(reading), true)
        assert.equal(Object.isFrozen(reading.phase), true)
        assert.equal(Object.isFrozen(reading.phase.R), true)
        assert.equal(typeof reading.phase.R.rotateVec, 'function')
        assert.equal(Object.isFrozen(reading.phase.Lb), true)
        assert.equal(reading.phase.sampleKind === 'knot' || reading.phase.sampleKind === 'dense', true)
        assert.equal(reading.phase.H, reading.phase.H)
        assert.equal(scheduler.kinematicsOf(A, 9000).t, 3500)
    })

    test('the held B9 preview comes from one detached reading and leaves the play untouched', () => {
        const { scheduler, A } = rig()
        const before = facts(scheduler, A)
        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        assert.equal(peek.basis.held, true)
        assert.equal(peek.basis.pureSampler, true)
        assert.equal(peek.basis.landedT, before.obs)
        assert.equal(peek.basis.requestedT, before.obs)

        const phase = peek.reading.phase
        const cmp = compareInertiaAt({
            knot: { t: phase.t, R: phase.R, Lb: phase.Lb },
            baseSystem: createFreeRotorSystem({ inertia: P.inertiaIn }),
            variantInertia: P.inertiaOut,
            horizonSec: P.compareHorizonSec,
            stepSec: P.stepSec,
        })
        const roomArrow = unit(phase.Ls)
        const alignIn = dot(cmp.control.end.R.rotateVec(...P.markedAxis), roomArrow)
        const alignOut = dot(cmp.variant.end.R.rotateVec(...P.markedAxis), roomArrow)
        assert.ok(alignIn < -0.85, `weights-in should flip, got ${alignIn}`)
        assert.ok(alignOut > 0.98, `weights-out should align, got ${alignOut}`)
        assert.ok(alignOut - alignIn > 1.8)

        assert.deepEqual(facts(scheduler, A), before)

        assert.equal(Object.isFrozen(peek.basis), true)
        assert.deepEqual(Object.keys(peek.basis).sort(), [
            'frameId', 'held', 'landedT', 'lawsVersion', 'motionRevision',
            'pureSampler', 'requestedT', 'runIncarnation',
        ])
        for (const value of Object.values(peek.basis)) {
            assert.ok(value === null || typeof value !== 'object')
        }
        assert.deepEqual(JSON.parse(JSON.stringify(peek.basis)), peek.basis)
        assert.deepEqual(scheduler.validateReadingBasis(peek.basis), {
            valid: true, sameInterval: true, atCurrentInstant: true, reason: null,
        })
        assert.deepEqual(scheduler.validateReadingBasis({ ...peek.basis }), {
            valid: false, sameInterval: false, atCurrentInstant: false, reason: 'unknown-basis',
        })
    })

    test('Play resumes the same continuation across 16/100/1000 ms cadences after a peek', () => {
        const play = (cadence) => {
            const { scheduler, compositor, A } = rig()
            const peek = scheduler.peekReading(A)
            assert.equal(peek.ok, true)
            compositor.setHeld(false)
            for (let t = HELD_MS + cadence; t <= END_MS; t += cadence) compositor.advance(t)
            compositor.advance(END_MS)
            const pose = scheduler.poseAt(A)
            const outcome = A._flowOutcome
            return {
                landed: scheduler.root._frontier,
                inFlight: A.inFlight !== null,
                w: pose.rotation.w, x: pose.rotation.x, y: pose.rotation.y, z: pose.rotation.z,
                pos: [...pose.position],
                phaseT: outcome?.phase?.t ?? null,
                Lb: [...(outcome?.phase?.Lb ?? [])],
                durationMs: outcome?.durationMs ?? null,
            }
        }
        const sixteen = play(16)
        const hundred = play(100)
        const thousand = play(1000)
        assert.equal(sixteen.inFlight, false)
        assert.ok(sixteen.landed >= 3500)
        assert.deepEqual(sixteen, hundred)
        assert.deepEqual(sixteen, thousand)
    })

    test('validateReadingBasis names every invalidation and never certifies a moved playhead', () => {
        const cases = []
        {
            const { scheduler, B } = rig()
            const peek = scheduler.peekReading(scheduler.root.children.get('host').children.get('A'))
            const verdict = scheduler.requestMotion(B, { ...scheduler.poseAt(B), position: [7, 0, 0] }, scheduler.motionRevision, 'world')
            assert.equal(verdict.kind, 'accept')
            cases.push(['same-clock Hand edit', scheduler.validateReadingBasis(peek.basis), 'motion-changed'])
        }
        {
            const { scheduler, A, B } = rig()
            const peek = scheduler.peekReading(A)
            scheduler.laws.apply({ feature: 'coincidence', scope: A.id, endpoints: [B.id], owner: A.id, sourceIds: [A.id] })
            cases.push(['same-clock law', scheduler.validateReadingBasis(peek.basis), 'laws-changed'])
        }
        {
            const { scheduler, A } = rig()
            const peek = scheduler.peekReading(A)
            assert.ok(scheduler.cutEpochAt(A, HELD_MS, { continue: false }))
            cases.push(['same-clock cut', scheduler.validateReadingBasis(peek.basis), 'flow-changed'])
        }
        {
            const { scheduler, A, compositor } = rig()
            const peek = scheduler.peekReading(A)
            compositor.setHeld(false)
            compositor.advance(HELD_MS + 16)
            compositor.advance(HELD_MS + 32)
            cases.push(['play advanced inside the same flow', scheduler.validateReadingBasis(peek.basis), 'playhead-moved'])
        }
        {
            const { scheduler, A } = rig()
            const peek = scheduler.peekReading(A)
            assert.ok(scheduler.hotSwapChild('host', fork('host', 'let A\nwait 4'), { fresh: true }))
            cases.push(['owner replaced, same name', scheduler.validateReadingBasis(peek.basis), 'retired'])
        }
        for (const [name, verdict, reason] of cases) {
            assert.equal(verdict.valid, false, name)
            assert.equal(verdict.reason, reason, name)
            if (reason === 'playhead-moved') {
                assert.equal(verdict.sameInterval, true, name)
                assert.equal(verdict.atCurrentInstant, false, name)
            } else {
                assert.equal(verdict.sameInterval, false, name)
            }
        }

        const { scheduler, B } = rig()
        assert.deepEqual(scheduler.peekReading(B), { ok: false, reason: 'not-in-flight' })
        const A = scheduler.root.children.get('host').children.get('A')
        assert.deepEqual(scheduler.peekReading(A, Number.NaN), { ok: false, reason: 'invalid-time' })
        scheduler.removeChild('host')
        assert.deepEqual(scheduler.peekReading(A), { ok: false, reason: 'not-live' })
        assert.deepEqual(scheduler.validateReadingBasis(null), {
            valid: false, sameInterval: false, atCurrentInstant: false, reason: 'unknown-basis',
        })
    })

    test('an evaluator that writes the world is refused rather than certified', () => {
        const { scheduler, host } = world()
        const A = host.children.get('A')
        const B = host.children.get('B')
        const epoch = epochOf()
        const evil = createCurveFlow({
            t0: 0,
            t1: 2000,
            target: A,
            owner: A,
            draw: false,
            sample: (tMs) => {
                scheduler.laws.apply({ feature: 'coincidence', scope: A.id, endpoints: [B.id], owner: A.id, sourceIds: [A.id] })
                const r = epoch.sample(tMs / 1000)
                return { position: [0, 0, 0], rotation: r.R, velocity: [0, 0, 0], angularVelocity: r.omega, phase: { Lb: r.Lb } }
            },
        })
        scheduler.launchFlow(evil)
        const peek = scheduler.peekReading(A, 100)
        assert.deepEqual(peek, { ok: false, reason: 'impure-evaluator' })
    })

    test('an undeclared phase shape is refused with a reason instead of a bare null', () => {
        const { scheduler, host } = world()
        const A = host.children.get('A')
        const flow = createCurveFlow({
            t0: 0,
            t1: 2000,
            target: A,
            owner: A,
            draw: false,
            sample: (tMs) => ({ position: [0, 0, 0], velocity: [0, 0, 0], phase: { sampleKind: 'dense-ish' } }),
        })
        scheduler.launchFlow(flow)
        assert.equal(scheduler.kinematicsOf(A, 100), null)
        assert.deepEqual(scheduler.peekReading(A, 100), { ok: false, reason: 'invalid-phase' })
    })
})
