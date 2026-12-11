import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createCurveFlow, createLinearFlow, createScrewFlow } from '../../../assets/js/turtling/flow.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { capturePreviousWalkSpecs, freezeMoonlightForReplay } from '../../../assets/js/turtling/hand_ghost.js'
import { bakeFlowSamples, flowEpoch, flowHistoryEpoch, polylineEpoch, sampledPoseEpoch, staticPointEpoch } from '../../../assets/js/turtling/epoch.js'
import { buildGhostGeometry } from '../../../assets/js/turtling/ghost_cue.js'
import { basisAt } from '../../../assets/js/turtling/scheduler.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { buildWorld, fork } from '../laws/harness.mjs'

const near = (actual, expected, tol = 1e-6) => {
    assert.ok(Math.abs(actual - expected) <= tol, `expected ${actual} ~ ${expected}`)
}

const segment = (t0, t1, q0, q1) => ({
    t0,
    t1,
    flow: createLinearFlow({ t0, t1, q0, q1 }),
    parentWt: identityParent,
})

const identityParent = {
    position: Object.freeze([0, 0, 0]),
    rotation: Versor.raw(1, 0, 0, 0),
}

describe('Flow History — the previous walk keeps the clock it was walked on', () => {
    test('a paced walk is sampled at the instant asked for, not at its arc length', () => {
        const epoch = flowHistoryEpoch([
            segment(0, 1000, [0, 0, 0], [100, 0, 0]),
            segment(1500, 2500, [100, 0, 0], [200, 0, 0]),
        ], { shiftMs: 0 })
        assert.equal(epoch.timed, true)
        near(epoch.sample(0.5).position[0], 50)
        near(epoch.sample(2.0).position[0], 150)
        near(epoch.sample(0).position[0], 0)
        near(epoch.sample(9).position[0], 200)
    })

    test('a wait between flows is a dwell, not a slide', () => {
        const epoch = flowHistoryEpoch([
            segment(0, 1000, [0, 0, 0], [100, 0, 0]),
            segment(1500, 2500, [100, 0, 0], [200, 0, 0]),
        ])
        near(epoch.sample(1.0).position[0], 100)
        near(epoch.sample(1.2).position[0], 100, 1e-9)
        near(epoch.sample(1.5).position[0], 100)
        const knots = epoch.knots
        assert.ok(knots.includes(1.0) && knots.includes(1.5), 'both edges of the wait are knots')
    })

    test('a screw keeps its interior curve, not a chord', () => {
        const flow = createScrewFlow({
            t0: 0,
            t1: 1000,
            q0: [0, 0, 0],
            r0: identityParent.rotation,
            omegaBody: [0, 0, Math.PI],
            vBody: [10, 0, 0],
            segments: 8,
        })
        const epoch = flowHistoryEpoch([{ t0: 0, t1: 1000, flow, parentWt: identityParent }])
        assert.equal(epoch.knots.length, 9, 'endpoints plus the eight interior samples')
        const mid = epoch.sample(0.5).position
        assert.ok(Math.hypot(mid[0] - 5, mid[1]) > 1, 'a half turn lifts off the chord it would otherwise cut')
    })

    test('a shift rebases elapsed time without stretching the walk', () => {
        const entries = [segment(500, 1500, [0, 0, 0], [100, 0, 0])]
        const epoch = flowHistoryEpoch(entries, { shiftMs: 3000 })
        near(epoch.t0, 3.5)
        near(epoch.t1, 4.5)
        near(epoch.sample(4.0).position[0], 50, 1e-6)
        near(epoch.sample(3.0).position[0], 0, 1e-6)
    })
})

describe('Flow History — archive, capture, and freeze', () => {
    test('a committed flow becomes one archived segment on its own frame', () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.id)
        scheduler.launchFlow(createLinearFlow({
            t0: 0, t1: 500, q0: [0, 0, 0], q1: [10, 0, 0],
            target: frame, owner: frame, draw: true,
        }))
        for (let i = 1; i <= 8; i++) scheduler.tick(i * 100)
        assert.equal(frame._flowHistory.length, 1, 'one segment per committed flow')
        assert.equal(frame._flowHistoryTruncated, false, 'a fresh run owns an empty, untruncated history')

        scheduler.launchFlow(createLinearFlow({
            t0: 1000, t1: 1500, q0: [10, 0, 0], q1: [20, 0, 0],
            target: frame, owner: frame, draw: true,
        }))
        for (let i = 11; i <= 18; i++) scheduler.tick(i * 100)
        assert.equal(frame._flowHistory.length, 2)
    })

    test('a truncated archive refuses to claim a birth it cannot show', () => {
        const history = [segment(0, 500, [0, 0, 0], [10, 0, 0])]
        const frame = {
            name: 'A',
            logicalBirth: 0,
            _flowHistory: history,
            _flowHistoryTruncated: true,
            parent: { declared: new Set(['A']) },
        }
        const specs = capturePreviousWalkSpecs({ registry: new Map([['A', frame]]) }, { tMs: 500 })
        assert.equal(specs.length, 1)
        assert.equal(specs[0].anchor, null, 'a lost prefix earns no origin ring')
        assert.equal(specs[0].epoch.timed, true)
    })

    test('capture rebases a walk onto the run it will race', () => {
        const history = [segment(500, 1500, [0, 0, 0], [100, 0, 0])]
        const frame = {
            name: 'A',
            logicalBirth: 500,
            _flowHistory: history,
            parent: { declared: new Set(['A']) },
        }
        const specs = capturePreviousWalkSpecs(
            { registry: new Map([['A', frame]]) },
            { tMs: 1500, targetBirthMs: 4000 },
        )
        assert.equal(specs.length, 1)
        assert.equal(specs[0].anchor, 'from-birth')
        near(specs[0].epoch.t0, 4.0)
        near(specs[0].epoch.t1, 5.0)
    })

    test('freeze keeps a timed walk verbatim and shifts an untimed one to its own clock', () => {
        const ledger = createGhostLedger()
        const timed = flowHistoryEpoch([
            segment(5000, 6000, [0, 0, 0], [60, 0, 0]),
        ])
        const timedId = ledger.add({
            mode: 'hand-hold', origin: 'hand', anchor: 'from-here', subjectFrameId: 42, epoch: timed,
        })
        const untimedEpoch = polylineEpoch([[0, 0, 0], [40, 0, 0]], { t0Sec: 5, durationSec: 2 })
        const untimedId = ledger.add({
            mode: 'counterfactual', origin: 'point', anchor: 'from-here', subjectFrameId: 43,
            t0Ms: 5000, t1Ms: 7000, epoch: untimedEpoch,
        })
        const scheduler = { ghosts: ledger, lastTickTime: 7000 }
        freezeMoonlightForReplay(scheduler, { tMs: 7000 })

        const spans = ledger.sampleSpan(0, 9000, { stillSteps: 1 })
        const timedSpan = spans.find((s) => s.id === timedId)
        const untimedSpan = spans.find((s) => s.id === untimedId)
        assert.equal(timedSpan.mode, 'previous-walk')
        assert.equal(timedSpan.subjectFrameId, null, 'a frozen ghost can never tether again')
        assert.equal(timedSpan.subjectRetired, false)
        assert.equal(timedSpan.t0Ms, 5000)
        assert.equal(timedSpan.t1Ms, 6000)
        near(ledger.sample(5500).find((s) => s.id === timedId).reading.position[0], 30)

        assert.equal(untimedSpan.mode, 'previous-walk')
        assert.equal(untimedSpan.t0Ms, 5000)
        assert.equal(untimedSpan.t1Ms, 7000, 'the duration is kept, never squashed onto zero')
        assert.equal(untimedSpan.timed, false)
        near(untimedSpan.samples[0].reading.position[0], 0)
        near(untimedSpan.samples[untimedSpan.samples.length - 1].reading.position[0], 40)
        near(ledger.sample(6000).find((s) => s.id === untimedId).reading.position[0], 20, 1e-6)
    })
})

describe('Flow History — the lunar shadow races on the same clock', () => {
    const timedWalk = () => flowHistoryEpoch([
        segment(5000, 6000, [0, 0, 0], [60, 0, 0]),
    ])

    const ledgerOf = () => {
        const ledger = createGhostLedger()
        ledger.add({ mode: 'previous-walk', origin: 'hand', anchor: 'from-birth', epoch: timedWalk() })
        return ledger
    }

    test('during live Play the walk wears one racer and no end strobe', () => {
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 5500, held: false })
        assert.equal(geom.liveHeads.length, 1)
        near(geom.liveHeads[0].position[0], 30)
        assert.equal(geom.strobeHeads.length, 0, 'one head, never two')
        assert.ok(geom.segments.length > 0, 'the whole prior walk still stands')
    })

    test('before the walk begins it rests on its start knot', () => {
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 4000, held: false })
        assert.equal(geom.liveHeads.length, 1)
        assert.equal(geom.strobeHeads.length, 0)
        near(geom.liveHeads[0].position[0], 0)
    })

    test('past its end the quiet strobe stands where the walk finished', () => {
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 6500, held: false })
        assert.equal(geom.liveHeads.length, 0)
        assert.equal(geom.strobeHeads.length, 1)
        near(geom.strobeHeads[0].position[0], 60)
    })

    test('on Pause the racer stands at the pause instant', () => {
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 5500, held: true })
        assert.equal(geom.liveHeads.length, 1, 'the lunar head is sampled at nowMs while paused, not at the walk\'s end')
        assert.equal(geom.strobeHeads.length, 0)
    })

    test('an untimed walk never invents a racer', () => {
        const ledger = createGhostLedger()
        ledger.add({
            mode: 'previous-walk', origin: 'trace', anchor: 'from-birth',
            epoch: staticPointEpoch([5, 0, 0], 1),
        })
        const geom = buildGhostGeometry({ ghosts: ledger, nowMs: 1500, held: false })
        assert.equal(geom.liveHeads.length, 0)
    })
})

describe('Flow History — an impure curve is baked before its cohort dies', () => {
    test('sampled poses keep their own clock and blend rotation the short way', () => {
        const quarter = Versor.raw(Math.SQRT1_2, 0, 0, Math.SQRT1_2)
        const epoch = sampledPoseEpoch([
            { tMs: 1000, position: [0, 0, 0], rotation: Versor.raw(1, 0, 0, 0) },
            { tMs: 2000, position: [10, 0, 0], rotation: quarter },
        ])
        assert.equal(epoch.timed, true)
        near(epoch.t0, 1)
        near(epoch.t1, 2)
        near(epoch.sample(1.5).position[0], 5)
        const mid = epoch.sample(1.5).rotation
        near(mid.w, Math.cos(Math.PI / 8), 1e-9)
        near(mid.z, Math.sin(Math.PI / 8), 1e-9)
        near(epoch.sample(0.2).position[0], 0, 1e-9)
        near(epoch.sample(9).position[0], 10, 1e-9)
    })

    test('a hand-hold over an impure curve bakes at the cut, not at retirement', () => {
        const live = { at: [0, 0, 0] }
        const curve = createCurveFlow({
            t0: 0,
            t1: 1000,
            sample: (t) => ({ position: [live.at[0] + (t / 1000) * 10, 0, 0] }),
        })
        const epoch = flowEpoch(curve, 0)
        assert.equal(epoch.timed, true)
        live.at = null
        near(epoch.sample(0.5).position[0], 5, 1e-6)
    })

    test('a captured mid-flight curve survives the cohort that fed it', () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.id)
        const live = new Map([[frame, [0, 0, 0]]])
        const curve = createCurveFlow({
            t0: 0,
            t1: 1000,
            sample: (t) => {
                const at = live.get(frame)
                return { position: [at[0] + (t / 1000) * 10, 0, 0] }
            },
        })
        scheduler.launchFlow({ ...curve, target: frame, owner: frame })
        for (let i = 1; i <= 4; i++) scheduler.tick(i * 100)

        const specs = capturePreviousWalkSpecs(
            { registry: scheduler.registry, lastTickTime: 400 },
            { tMs: 400 },
        )
        assert.equal(specs.length, 1, 'the live prefix is captured before it commits')
        const epoch = specs[0].epoch
        near(epoch.sample(0.2).position[0], 2, 1e-6)
        near(epoch.t1, 0.4)

        live.clear()
        scheduler.removeChild('host')
        near(epoch.sample(0.3).position[0], 3, 1e-6)
        near(epoch.sample(0.39).position[0], 3.9, 1e-6)
    })

    test('a walking frame earns a walk even when it was never declared with let', () => {
        const frame = {
            name: 'H',
            logicalBirth: 0,
            _flowHistory: [segment(0, 500, [0, 0, 0], [10, 0, 0])],
            parent: { declared: new Set() },
        }
        const specs = capturePreviousWalkSpecs({ registry: new Map([['H', frame]]) }, { tMs: 500 })
        assert.equal(specs.length, 1, 'a paced turtle is a walking being')
        assert.equal(specs[0].anchor, 'from-birth')
    })

    test('a walk captured mid-flight includes the segment it is still walking', () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.children.get('A').id)
        frame.inFlight = createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [100, 0, 0], target: frame })
        const specs = capturePreviousWalkSpecs({ registry: scheduler.registry }, { tMs: 400 })
        assert.equal(specs.length, 1)
        near(specs[0].epoch.t1, 0.4, 1e-9)
        near(specs[0].epoch.sample(0.4).position[0], 40, 1e-6)
    })
})

describe('Flow History — a flow composes with its own basis, never the parent generation', () => {
    const seatedAt = (x) => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.children.get('A').id)
        frame.origin = { position: [x, 0, 0], rotation: Versor.raw(1, 0, 0, 0) }
        frame._worldDirty = true
        return { scheduler, frame }
    }

    const flowOn = (frame) => createLinearFlow({
        t0: 0, t1: 1000, q0: [0, 0, 0], q1: [1, 0, 0], target: frame, owner: frame,
    })

    test('flowEpoch reads the target basis, not its parent', () => {
        const { frame } = seatedAt(10)
        const epoch = flowEpoch(flowOn(frame), 0)
        near(epoch.sample(0).position[0], 10, 1e-9)
        near(epoch.sample(1).position[0], 11, 1e-9)
    })

    test('the archive freezes the target basis at the flow start', () => {
        const { scheduler, frame } = seatedAt(10)
        scheduler.launchFlow(flowOn(frame))
        for (let i = 1; i <= 12; i++) scheduler.tick(i * 100)
        assert.equal(frame._flowHistory.length, 1)
        near(frame._flowHistory[0].parentWt.position[0], 10, 1e-9)
        const epoch = flowHistoryEpoch(frame._flowHistory)
        near(epoch.sample(0).position[0], 10, 1e-9)
        near(epoch.sample(1).position[0], 11, 1e-9)
    })

    test('a mid-flight capture composes the same basis as the archive', () => {
        const { scheduler, frame } = seatedAt(10)
        frame.inFlight = flowOn(frame)
        const specs = capturePreviousWalkSpecs({ registry: scheduler.registry }, { tMs: 500 })
        assert.equal(specs.length, 1)
        near(specs[0].epoch.t1, 0.5, 1e-9)
        near(specs[0].epoch.sample(0.25).position[0], 10.25, 1e-6)
        near(specs[0].epoch.sample(0.5).position[0], 10.5, 1e-6)
    })
})

describe('Flow History — moving ancestors and discontinuous runs', () => {
    const flyingChild = () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.children.get('A').id)
        frame.origin = null
        frame._worldDirty = true
        return { scheduler, host, frame }
    }

    test('a flying ancestor is evaluated at each instant, not frozen at the cut', () => {
        const { scheduler, host, frame } = flyingChild()
        host.inFlight = createLinearFlow({
            t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0], target: host, owner: host,
        })
        const child = createLinearFlow({
            t0: 0, t1: 1000, q0: [0, 0, 0], q1: [1, 0, 0], target: frame, owner: frame,
        })
        const epoch = flowEpoch(child, 0)
        near(epoch.sample(1).position[0], 11, 1e-6, 'basis + local at the same instant')

        frame.inFlight = child
        scheduler.cutEpochAt(frame, 1000)
        const archived = flowHistoryEpoch(frame._flowHistory)
        near(archived.sample(1).position[0], 11, 1e-6, 'the archive keeps the same clock')
    })

    test('a drag between flows is a break, never a phantom chord', () => {
        const identityParent = { position: [0, 0, 0], rotation: Versor.raw(1, 0, 0, 0) }
        const first = createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0] })
        const second = createLinearFlow({ t0: 1000, t1: 2000, q0: [100, 0, 0], q1: [110, 0, 0] })
        const epoch = flowHistoryEpoch([
            { t0: 0, t1: 1000, flow: first, parentWt: identityParent },
            { t0: 1000, t1: 2000, flow: second, parentWt: identityParent },
        ])
        assert.equal(epoch.runs.length, 2, 'the jump splits the walk into two runs')
        near(epoch.runs[0].sample(1).position[0], 10, 1e-9, 'the old run keeps its own one-sided limit')
        near(epoch.runs[1].sample(1).position[0], 100, 1e-9, 'and the new run begins where the hand left it')

        const ledger = createGhostLedger()
        ledger.add({ mode: 'previous-walk', origin: 'hand', anchor: 'from-birth', epoch })
        const geom = buildGhostGeometry({ ghosts: ledger, nowMs: 1000, held: true })
        const xs = geom.segments.map((segment) => [segment.from[0], segment.to[0]])
        assert.deepEqual(xs, [[0, 10], [100, 110]], 'two exact segments, no 10 -> 100 chord')
    })

    test('a run boundary survives the ledger as a break flag', () => {
        const identityParent = { position: [0, 0, 0], rotation: Versor.raw(1, 0, 0, 0) }
        const epoch = flowHistoryEpoch([
            { t0: 0, t1: 1000, flow: createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0] }), parentWt: identityParent },
            { t0: 1000, t1: 2000, flow: createLinearFlow({ t0: 1000, t1: 2000, q0: [100, 0, 0], q1: [110, 0, 0] }), parentWt: identityParent },
        ])
        const ledger = createGhostLedger()
        ledger.add({ mode: 'previous-walk', origin: 'hand', anchor: 'from-birth', epoch })
        const samples = ledger.sampleSpan(0, 2000, { stillSteps: 2 })[0].samples
        assert.equal(samples.filter((sample) => sample.breakBefore === true).length, 1,
            'one break, at the start of the second run')
    })
})

describe('Flow History — a new run incarnation starts empty', () => {
    test('rewiring the same figure clears the walk it used to own', () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', `def span a b do
  jmpto a
  speed 20
  goto b
end
let A
jmp 20
let B
let line = span A B
wait 3
let line = span B A
`))
        let run = null
        let walked = false
        let rewired = false
        for (let ms = 100; ms <= 6000 && !rewired; ms += 100) {
            scheduler.tick(ms)
            const line = host.children.get('line')
            if (!line) continue
            if (run !== null && line.run !== run) {
                rewired = true
                assert.equal(line._flowHistory, null, 'the new run owns no old walk')
                assert.equal(line._flowHistoryTruncated, false)
                break
            }
            run = line.run
            if (line._flowHistory?.length) walked = true
        }
        assert.equal(walked, true, 'the first run really walked')
        assert.equal(rewired, true, 'the second declaration rewired the figure')
    })
})

describe('Flow History — one basis contract across hold, capture, and archive', () => {
    const flying = () => {
        const scheduler = buildWorld()
        const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
        const frame = scheduler.registry.get(host.children.get('A').id)
        frame.origin = null
        frame._worldDirty = true
        return { scheduler, host, frame }
    }

    const flyingParent = (host) => createLinearFlow({
        t0: 0, t1: 1000, q0: [0, 0, 0], q1: [10, 0, 0], target: host, owner: host,
    })

    test('an impure child curve under a flying ancestor still composes at the instant', () => {
        const { host, frame } = flying()
        host.inFlight = flyingParent(host)
        const curve = createCurveFlow({ t0: 0, t1: 1000, sample: (tMs) => ({ position: [tMs / 1000, 0, 0] }) })
        const epoch = flowEpoch({ ...curve, target: frame, owner: frame }, 0)
        near(epoch.sample(1).position[0], 11, 1e-6)
    })

    test('a mid-flight capture of a flying child composes at each instant, pure or impure', () => {
        for (const impure of [false, true]) {
            const { scheduler, host, frame } = flying()
            host.inFlight = flyingParent(host)
            frame.inFlight = impure
                ? createCurveFlow({ t0: 0, t1: 1000, sample: (tMs) => ({ position: [tMs / 1000, 0, 0] }) })
                : createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [1, 0, 0] })
            const specs = capturePreviousWalkSpecs({ registry: scheduler.registry }, { tMs: 500 })
            const xs = specs.map((spec) => spec.epoch.sample(0.5).position[0])
            assert.ok(xs.some((x) => Math.abs(x - 5.5) < 1e-6),
                `${impure ? 'impure' : 'pure'} child rides the parent: ${JSON.stringify(xs)}`)
        }
    })

    test('an archived parent feeds the child archive, and a dwell holds its last pose', () => {
        const { scheduler, host, frame } = flying()
        host.inFlight = createCurveFlow({ t0: 0, t1: 1000, sample: (tMs) => ({ position: [tMs / 100, 0, 0] }) })
        scheduler.cutEpochAt(host, 1000)
        assert.ok(host._flowHistory?.length === 1 && host._flowHistory[0].localSamples, 'the impure parent keeps local poses')

        frame.inFlight = createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [1, 0, 0] })
        scheduler.cutEpochAt(frame, 1000)
        const epoch = flowHistoryEpoch(frame._flowHistory)
        near(epoch.sample(0).position[0], 0, 1e-6)
        near(epoch.sample(0.5).position[0], 5.5, 1e-6)
        near(epoch.sample(1).position[0], 11, 1e-6)

        host._flowHistory = [
            { t0: 0, t1: 500, flow: createLinearFlow({ t0: 0, t1: 500, q0: [0, 0, 0], q1: [5, 0, 0] }), parentWt: SE3.identity() },
            { t0: 1000, t1: 1500, flow: createLinearFlow({ t0: 1000, t1: 1500, q0: [10, 0, 0], q1: [15, 0, 0] }), parentWt: SE3.identity() },
        ]
        near(basisAt(frame, 750).position[0], 5, 1e-6, 'a dwell holds the pose it last had')
        near(basisAt(frame, 250).position[0], 2.5, 1e-6)
        near(basisAt(frame, 1250).position[0], 12.5, 1e-6)
        near(basisAt(frame, -100).position[0], 0, 1e-6, 'before the walk begins, its first pose')
    })
})

describe('Flow History — a shift moves the clock, never the junction', () => {
    const contiguous = () => [
        segment(0, 1000, [0, 0, 0], [100, 0, 0]),
        segment(1000, 2000, [100, 0, 0], [200, 0, 0]),
    ]
    const broken = () => [
        segment(0, 1000, [0, 0, 0], [100, 0, 0]),
        segment(1000, 2000, [140, 0, 0], [200, 0, 0]),
    ]

    test('a continuous two-leg walk stays one run when the clock shifts backwards', () => {
        assert.equal(flowHistoryEpoch(contiguous(), { shiftMs: -500 }).runs.length, 1,
            'the junction is compared at each span own end/start, not at its shifted clock')
    })

    test('a continuous two-leg walk stays one run when the clock shifts forwards', () => {
        assert.equal(flowHistoryEpoch(contiguous(), { shiftMs: 500 }).runs.length, 1)
    })

    test('a discontinuous two-leg walk still splits under a shift', () => {
        assert.equal(flowHistoryEpoch(broken(), { shiftMs: -500 }).runs.length, 2)
        assert.equal(flowHistoryEpoch(broken(), { shiftMs: 500 }).runs.length, 2)
    })

    test('no shift is the unchanged case', () => {
        assert.equal(flowHistoryEpoch(contiguous(), { shiftMs: 0 }).runs.length, 1)
        assert.equal(flowHistoryEpoch(broken(), { shiftMs: 0 }).runs.length, 2)
    })
})

describe('Epoch — the shared sampler owns what it hands out, and depends on no runtime', () => {
    const flowOf = () => createLinearFlow({ t0: 0, t1: 1000, q0: [0, 0, 0], q1: [100, 0, 0] })

    test('a local bake copies and freezes positions, so it never aliases the flow', () => {
        const flow = flowOf()
        const samples = bakeFlowSamples(flow, flow.t0, flow.t1)
        assert.ok(Object.isFrozen(samples))
        assert.ok(samples.every(sample => Object.isFrozen(sample) && Object.isFrozen(sample.position)))
        assert.notEqual(samples[0].position, flow.q0, 'a frozen sample must not alias the flow endpoint')
        assert.equal(samples[0].rotation, flow.rotation, 'local bake shares the flow rotation, it does not clone it')
    })

    test('a moving-basis bake composes into world space', () => {
        const flow = flowOf()
        const lift = { position: Object.freeze([0, 0, 50]), rotation: Versor.raw(1, 0, 0, 0) }
        const samples = bakeFlowSamples(flow, flow.t0, flow.t1, () => lift)
        assert.ok(Math.abs(samples[0].position[2] - 50) < 1e-6, 'the basis z is carried into every sample')
        assert.ok(Math.abs(samples[samples.length - 1].position[0] - 100) < 1e-6, 'and the flow travel survives composition')
    })

    test('epoch.js reaches no scheduler, no laws, and no ghost ledger', () => {
        const src = readFileSync(new URL('../../../assets/js/turtling/epoch.js', import.meta.url), 'utf8')
        for (const banned of ['./scheduler.js', './laws/', './ghost_ledger.js', './hand_ghost.js', './cue_ledger.js'])
            assert.equal(src.includes(banned), false, `epoch.js must not import ${banned}`)
    })
})
