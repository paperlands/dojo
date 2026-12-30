import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { holdPlay, playOf, releasePlay } from '../../../assets/js/turtling/playback.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    MARKED_WRENCH_PRESET,
    RIGID_ROTOR_MODEL,
    compareIntervention,
    createFreeRotorSystem,
    createInertiaIntervention,
} from '../../../assets/js/turtling/dynamics.js'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v) => {
    const n = Math.hypot(v[0], v[1], v[2])
    return [v[0] / n, v[1] / n, v[2] / n]
}

function makeTurtle(script) {
    const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
    const compositor = createCompositor(scheduler, {
        scene: new Group(),
        camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(),
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => { throw Error('no labels') } })
    scheduler.hotSwapChild('host', fork('host', script), { fresh: true, deferStart: true })
    compositor.advance(0)
    const turtle = { scheduler, compositor }
    return { turtle, scheduler, compositor, host: scheduler.root.children.get('host') }
}

function drive(compositor, from, to, step = 16) {
    for (let t = from + step; t <= to; t += step) compositor.advance(t)
    compositor.advance(to)
}

test('restrict the time window before sampling: earlier runs cannot reappear at the new start', () => {
    const ledger = createGhostLedger()
    const calls = []
    const runs = [0, 2].map(t0 => ({
        t0, t1: t0 + 1, knots: [t0, t0 + 0.5, t0 + 1],
        sample(t) {
            assert.ok(t >= t0 && t <= t0 + 1, 'run asked outside its interval')
            calls.push(t)
            return { position: [t * 1000,0,0] }
        },
    }))
    const epoch = { t0: 0, t1: 3, runs, sample: t => runs[t < 2 ? 0 : 1].sample(t) }
    ledger.add({ mode: 'previous-walk', epoch, t0Ms: 2300, t1Ms: 2800 })
    const [span] = ledger.sampleSpan(0, 5000)
    assert.deepEqual(calls, [2.3,2.5,2.8])
    assert.deepEqual(span.samples.map(s => s.tMs), [2300,2500,2800])
    assert.ok(!span.samples.some(s => s.breakBefore))
})

test('ungrouped descriptions are stable snapshots without geometry or epochs', () => {
    const ledger = createGhostLedger()
    const epoch = { t0: 0, t1: 2, sample() { assert.fail('membership evaluated a passage') } }
    const id = ledger.add({ mode: 'hand-hold', subjectFrameId: 4, epoch })
    ledger.add({ group: 'mine', voice: 'potential', epoch })
    const local = ledger.ungrouped()
    assert.equal(local.length, 1)
    assert.equal(local[0].id, id)
    assert.ok(Object.isFrozen(local) && Object.isFrozen(local[0]))
    for (const key of ['epoch','reading','samples']) assert.equal(key in local[0], false)
    ledger.freeze(id, { mode: 'previous-walk' })
    assert.equal(local[0].subjectFrameId, 4)
    assert.equal(ledger.ungrouped()[0].subjectFrameId, null)
})
describe('Pure ghost ledger and composition-based pause/debug workflow', () => {
    test('createGhostLedger is standalone, frozen, value-only, and validates inputs', () => {
        const ledger = createGhostLedger()
        assert.equal(ledger.size, 0)
        assert.throws(() => ledger.add(null), TypeError)
        assert.throws(() => ledger.add({ epoch: {} }), TypeError)
        assert.throws(() => ledger.add({ epoch: { t0: NaN, t1: 1, sample: () => ({}) } }), RangeError)
        assert.throws(() => ledger.add({
            epoch: { t0: 0, t1: 1, sample: () => ({}) },
            t0Ms: 500,
            t1Ms: 200,
        }), RangeError)

        const epoch = Object.freeze({
            t0: 1,
            t1: 2,
            witness: Object.freeze({ origin: 'preview' }),
            sample: (tSec) => Object.freeze({ x: tSec * 10 }),
        })
        const id = ledger.add({ subjectFrameId: 'f1', systemLabel: 'what-if', epoch })
        assert.equal(ledger.has(id), true)
        assert.equal(ledger.size, 1)

        assert.deepEqual(ledger.sample(999), [])
        assert.deepEqual(ledger.sample(2001), [])
        assert.deepEqual(ledger.sample(NaN), [])

        const hit = ledger.sample(1500)
        assert.equal(hit.length, 1)
        assert.equal(Object.isFrozen(hit), true)
        assert.equal(Object.isFrozen(hit[0]), true)
        assert.equal(hit[0].pickable, false)
        assert.equal(hit[0].subjectFrameId, 'f1')
        assert.equal(hit[0].subjectRetired, false)
        assert.equal(hit[0].t0Ms, 1000)
        assert.equal(hit[0].t1Ms, 2000)
        assert.equal(hit[0].reading.x, 15)
        assert.equal('epoch' in hit[0], false)

        ledger.retireSubjects(['f1'])
        assert.equal(ledger.sample(1500)[0].subjectRetired, true)

        ledger.prune(2000)
        assert.equal(ledger.size, 1)
        ledger.prune(2001)
        assert.equal(ledger.size, 0)
        assert.equal(ledger.has(id), false)

        const id2 = ledger.add({ epoch })
        assert.equal(ledger.dismiss(id2), true)
        assert.equal(ledger.dismiss(id2), false)
        ledger.add({ epoch })
        ledger.clear()
        assert.equal(ledger.size, 0)
    })

    test('debug workflow on pause: detached ghost stages and runs alongside a plain paced script without any carrier', () => {
        const { turtle, scheduler, compositor, host } = makeTurtle('speed 100\nfw 400')
        drive(compositor, 0, 1000, 20)
        assert.equal(playOf(turtle, 'host').phase, 'running')

        const lease = holdPlay(turtle, playOf(turtle, 'host'))
        assert.notEqual(lease, null)
        assert.equal(playOf(turtle, 'host').phase, 'paused')

        const registrySize = scheduler.registry.size
        const revBefore = scheduler.motionRevision
        const peek = scheduler.peekReading(host)
        assert.equal(peek.ok, true)
        assert.equal(peek.basis.landedT, 1000)
        const startPos = peek.reading.position

        const t0Sec = peek.basis.landedT / 1000
        const ghostId = scheduler.ghosts.add({
            subjectFrameId: host.id,
            mode: 'debug-branch',
            systemLabel: 'turn-90-what-if',
            epoch: Object.freeze({
                t0: t0Sec,
                t1: t0Sec + 2,
                witness: Object.freeze({ origin: 'debug-preview' }),
                sample: (tSec) => Object.freeze({
                    position: Object.freeze([startPos[0], startPos[1] + 100 * (tSec - t0Sec), startPos[2]]),
                }),
            }),
        })

        assert.equal(scheduler.registry.size, registrySize)
        assert.equal(scheduler.motionRevision, revBefore)
        assert.equal(scheduler.ghosts.size, 1)

        const atPause = scheduler.ghosts.sample()
        assert.equal(atPause.length, 1)
        assert.deepEqual(atPause[0].reading.position, startPos)

        const scrubbed = scheduler.ghosts.sample(2000)
        assert.deepEqual(scrubbed[0].reading.position, [startPos[0], startPos[1] + 100, startPos[2]])
        assert.equal(scheduler.time.current, 1000)
        assert.equal(scheduler.validateReadingBasis(peek.basis).valid, true)

        assert.equal(releasePlay(turtle, lease), true)
        assert.equal(playOf(turtle, 'host').phase, 'running')
        compositor.advance(1000)
        drive(compositor, 1000, 2500, 20)
        assert.equal(scheduler.time.current, 2500)

        const livePose = scheduler.poseAt(host, 2500)
        const liveGhost = scheduler.ghosts.sample()
        assert.equal(liveGhost.length, 1)
        assert.equal(liveGhost[0].id, ghostId)
        assert.ok(Math.abs(livePose.position[0] - 250) < 1e-6)
        assert.ok(Math.abs(liveGhost[0].reading.position[0] - 100) < 1e-6)
        assert.ok(Math.abs(liveGhost[0].reading.position[1] - 150) < 1e-6)

        drive(compositor, 2500, 3200, 20)
        assert.equal(scheduler.ghosts.sample().length, 0)
        assert.equal(scheduler.ghosts.sample(2000, ghostId).length, 1, 'historical coverage survives visibility')
        drive(compositor, 3200, 4000, 20)
        assert.equal(scheduler.ghosts.size, 0, 'a committed landing retires unreachable coverage')
    })

    test('debug workflow on pause: preview a surprise counterfactual on ghosts, dismiss cleanly, then admit on resume', () => {
        const { turtle, scheduler, compositor, host } = makeTurtle('let A')
        const A = host.children.get('A')
        const baseSystem = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'weights-in' })
        assert.equal(scheduler.carriers.bind(A, {
            model: ROTOR_MODEL,
            system: baseSystem,
            Lb: MARKED_WRENCH_PRESET.Lb0,
            at: 0,
            chunkSec: 0.25,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
            untilMs: 5000,
        }).ok, true)

        drive(compositor, 0, 370, 10)
        assert.equal(playOf(turtle, 'host').phase, 'running')

        const lease = holdPlay(turtle, playOf(turtle, 'host'))
        assert.notEqual(lease, null)
        assert.equal(playOf(turtle, 'host').phase, 'paused')

        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        const worldAxis = unit(peek.reading.phase.Ls)
        const weightsOut = createInertiaIntervention({
            inertia: MARKED_WRENCH_PRESET.inertiaOut,
            label: 'weights-out',
        })
        const compared = compareIntervention({
            basis: peek.reading.phase,
            baseSystem,
            intervention: weightsOut,
            horizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
        })

        const revBefore = scheduler.motionRevision
        const previewId = scheduler.ghosts.add({
            subjectFrameId: A.id,
            mode: 'pause-preview',
            systemLabel: 'weights-out-preview',
            epoch: compared.variant,
        })
        const futurePreview = scheduler.ghosts.sample(3500)
        assert.equal(futurePreview.length, 1)
        assert.ok(dot(futurePreview[0].reading.R.rotateVec(0, 1, 0), worldAxis) > 0.99)
        assert.equal(scheduler.ghosts.dismiss(previewId), true)
        assert.equal(scheduler.motionRevision, revBefore)
        assert.equal(scheduler.validateReadingBasis(peek.basis).valid, true)

        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: weightsOut,
            ghostHorizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
            ghostMode: 'restarted-control',
        })
        assert.equal(admitted.ok, true)
        assert.equal(scheduler.ghosts.size, 1)

        assert.equal(releasePlay(turtle, lease), true)
        compositor.advance(370)
        drive(compositor, 370, 3500, 25)
        assert.equal(scheduler.time.current, 3500)

        const solidAlign = dot(scheduler.poseAt(A, 3500).rotation.rotateVec(0, 1, 0), worldAxis)
        const controlGhost = scheduler.ghosts.sample(3500)
        assert.equal(controlGhost.length, 1)
        const ghostAlign = dot(controlGhost[0].reading.R.rotateVec(0, 1, 0), worldAxis)
        assert.ok(solidAlign > 0.99, `admitted weights-out solid must stay aligned, got ${solidAlign}`)
        assert.ok(ghostAlign < -0.85, `detached weights-in control ghost must flip, got ${ghostAlign}`)
    })

    test('revision counts only real changes and watch is a notify-only subscription', () => {
        const ledger = createGhostLedger()
        const epoch = Object.freeze({ t0: 0, t1: 1, sample: (tSec) => Object.freeze({ tSec }) })
        assert.equal(ledger.revision, 0)
        assert.throws(() => ledger.watch(null), TypeError)
        assert.throws(() => ledger.watch('nope'), TypeError)

        const seen = []
        let second = 0
        const offSecond = ledger.watch(() => { second += 1 })
        ledger.watch((revision) => { seen.push(revision); offSecond() })

        assert.equal(ledger.dismiss(99), false)
        ledger.prune(10)
        ledger.clear()
        ledger.retireSubjects(['nobody'])
        assert.equal(ledger.revision, 0)
        assert.deepEqual(seen, [])

        const first = ledger.add({ epoch })
        assert.equal(ledger.revision, 1)
        assert.deepEqual(seen, [1])
        assert.equal(second, 1)

        assert.equal(ledger.dismiss(first), true)
        assert.equal(ledger.revision, 2)
        assert.equal(second, 1)

        const subject = ledger.add({ subjectFrameId: 'f1', epoch })
        const before = ledger.revision
        ledger.retireSubjects(['f1'])
        assert.equal(ledger.revision, before + 1)
        ledger.retireSubjects(['f1'])
        assert.equal(ledger.revision, before + 1)

        ledger.add({ epoch, t0Ms: 0, t1Ms: 100 })
        const pruned = ledger.revision
        ledger.prune(50)
        assert.equal(ledger.revision, pruned)
        ledger.prune(1000)
        assert.equal(ledger.revision, pruned + 1)

        const cleared = ledger.revision
        ledger.clear()
        assert.equal(ledger.revision, cleared + 1)
        ledger.clear()
        assert.equal(ledger.revision, cleared + 1)
        assert.equal(ledger.has(subject), false)
    })

    test('pivot and anchor are validated, frozen, and preserved on every snapshot', () => {
        const ledger = createGhostLedger()
        const epoch = Object.freeze({ t0: 0, t1: 1, sample: (tSec) => Object.freeze({ tSec }) })

        assert.throws(() => ledger.add({ epoch, pivot: [0, 0] }), TypeError)
        assert.throws(() => ledger.add({ epoch, pivot: [0, 0, Number.NaN] }), TypeError)
        assert.throws(() => ledger.add({ epoch, pivot: 'here' }), TypeError)
        assert.throws(() => ledger.add({ epoch, anchor: 'somewhere' }), RangeError)
        assert.equal(ledger.revision, 0)

        const stamped = ledger.add({ epoch, pivot: [1, 2, 3], anchor: 'from-birth' })
        const plain = ledger.add({ epoch })
        const snapshots = ledger.sample(500)
        const withMeta = snapshots.find((ghost) => ghost.id === stamped)
        const withoutMeta = snapshots.find((ghost) => ghost.id === plain)

        assert.deepEqual([...withMeta.pivot], [1, 2, 3])
        assert.equal(Object.isFrozen(withMeta.pivot), true)
        assert.equal(withMeta.anchor, 'from-birth')
        assert.equal(withoutMeta.pivot, null)
        assert.equal(withoutMeta.anchor, null)

        const span = ledger.sampleSpan(0, 1000, { id: stamped, steps: 2 })
        assert.equal(span.length, 1)
        assert.deepEqual([...span[0].pivot], [1, 2, 3])
        assert.equal(span[0].anchor, 'from-birth')
        assert.equal('epoch' in span[0], false)

        assert.throws(() => { withMeta.pivot[0] = 99 }, TypeError)
        assert.deepEqual([...ledger.sample(500).find((ghost) => ghost.id === stamped).pivot], [1, 2, 3])
    })

    test('sampleSpan clamps to the ghost window and emits frozen time-marked samples', () => {
        const ledger = createGhostLedger()
        const epoch = Object.freeze({ t0: 1, t1: 2, sample: (tSec) => Object.freeze({ tSec }) })
        const id = ledger.add({ epoch, t0Ms: 1000, t1Ms: 2000 })

        assert.deepEqual(ledger.sampleSpan(Number.NaN, 2000), [])
        assert.deepEqual(ledger.sampleSpan(2000, 1000), [])
        assert.deepEqual(ledger.sampleSpan(3000, 4000), [])
        assert.deepEqual(ledger.sampleSpan(1000, 2000, { id: 999 }), [])

        const clamped = ledger.sampleSpan(1500, 5000, { id, steps: 2 })
        assert.equal(clamped.length, 1)
        assert.deepEqual(clamped[0].samples.map((sample) => sample.tMs), [1500, 1750, 2000])
        assert.equal(clamped[0].samples[0].reading.tSec, 1.5)
        assert.equal(clamped[0].samples[2].reading.tSec, 2)
        assert.equal(Object.isFrozen(clamped), true)
        assert.equal(Object.isFrozen(clamped[0]), true)
        assert.equal(Object.isFrozen(clamped[0].samples), true)
        assert.equal(Object.isFrozen(clamped[0].samples[0]), true)
        assert.equal('epoch' in clamped[0], false)

        const point = ledger.sampleSpan(1700, 1700, { id })
        assert.deepEqual(point[0].samples.map((sample) => sample.tMs), [1700])

        assert.equal(ledger.sampleSpan(1000, 2000, { id, steps: 0 })[0].samples.length, 2)
        assert.equal(ledger.sampleSpan(1000, 2000, { id, steps: 1000 })[0].samples.length, 257)
        assert.equal(ledger.sampleSpan(1000, 2000, { id, steps: Number.NaN })[0].samples.length, 25)
    })

    test('an admitted intervention ghost carries the body pivot and the from-here anchor', () => {
        const { scheduler, compositor, host } = makeTurtle('let A')
        const A = host.children.get('A')
        assert.equal(scheduler.carriers.bind(A, {
            model: ROTOR_MODEL,
            system: createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'weights-in' }),
            Lb: MARKED_WRENCH_PRESET.Lb0,
            at: 0,
            chunkSec: 0.25,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
            untilMs: 5000,
        }).ok, true)

        drive(compositor, 0, 370, 10)
        const accepted = [...scheduler.poseAt(A).position]
        compositor.setHeld(true)
        const peek = scheduler.peekReading(A)
        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: createInertiaIntervention({
                inertia: MARKED_WRENCH_PRESET.inertiaOut,
                label: 'weights-out',
            }),
            ghostHorizonSec: 1,
        })
        assert.equal(admitted.ok, true)
        assert.notEqual(admitted.ghostId, null)

        const ghost = scheduler.ghosts.sample(scheduler.time.current)[0]
        assert.equal(ghost.id, admitted.ghostId)
        assert.equal(ghost.anchor, 'from-here')
        assert.equal(Object.isFrozen(ghost.pivot), true)
        assert.deepEqual([...ghost.pivot], accepted)

        const span = scheduler.ghosts.sampleSpan(
            scheduler.time.current,
            scheduler.time.current + 500,
            { id: ghost.id, steps: 3 },
        )
        assert.equal(span.length, 1)
        assert.equal(span[0].anchor, 'from-here')
        assert.deepEqual([...span[0].pivot], accepted)
        assert.equal(span[0].samples.length, 4)
        assert.ok(span[0].samples[3].tMs <= scheduler.time.current + 500)
    })

    test('declarative voices, groups, tints, pick intents, and atomic removeGroup', () => {
        const ledger = createGhostLedger()
        const epoch = Object.freeze({ t0: 0, t1: 1, sample: (tSec) => Object.freeze({ x: tSec * 100 }) })

        assert.throws(() => ledger.add({ epoch, voice: 'bogus' }), RangeError)
        assert.throws(() => ledger.add({ epoch, pick: 'bogus' }), RangeError)
        assert.throws(() => ledger.add({ epoch, group: '' }), TypeError)
        assert.throws(() => ledger.add({ epoch, tint: '' }), TypeError)
        assert.equal(ledger.revision, 0)

        const pastId = ledger.add({ epoch, mode: 'previous-walk', group: 'pause-baseline' })
        const holdId = ledger.add({ epoch, mode: 'hand-hold', group: 'hand' })
        const potId = ledger.add({
            epoch,
            voice: 'potential',
            group: 'unveil',
            tint: '#e8a85c',
            meta: { kind: 'completion', label: 'fw 100' },
        })
        const peerId = ledger.add({
            epoch: Object.freeze({ t0: 0.5, t1: 2.5, sample: (tSec) => Object.freeze({ x: tSec * 50 }) }),
            voice: 'peer',
            group: 'peer:alice',
            tint: '#56c2a8',
            meta: { peerId: 'alice', line: 4 },
        })

        const snaps = ledger.sample(600)
        const byId = new Map(snaps.map((g) => [g.id, g]))
        assert.equal(byId.get(pastId).voice, 'past')
        assert.equal(byId.get(pastId).pick, 'scrub')
        assert.equal(byId.get(holdId).voice, 'hold')
        assert.equal(byId.get(holdId).pick, null)
        assert.equal(byId.get(potId).voice, 'potential')
        assert.equal(byId.get(potId).pick, 'accept')
        assert.equal(byId.get(potId).group, 'unveil')
        assert.equal(byId.get(potId).tint, '#e8a85c')
        assert.equal(Object.isFrozen(byId.get(potId).meta), true)
        assert.deepEqual(byId.get(potId).meta, { kind: 'completion', label: 'fw 100' })
        assert.equal(byId.get(peerId).voice, 'peer')
        assert.equal(byId.get(peerId).pick, null)
        assert.equal(byId.get(peerId).group, 'peer:alice')

        ledger.prune(9000)
        assert.equal(ledger.has(potId), true, 'potential voice resists clock prune')
        assert.equal(ledger.has(peerId), true, 'peer voice resists clock prune')

        const spans = ledger.sampleSpan(8000, 8100, { steps: 2 })
        assert.equal(spans.length, 4, 'still voices sample full span regardless of playhead window')

        assert.deepEqual(ledger.byGroup('unveil'), [potId])
        assert.equal(ledger.hasGroup('unveil'), true)
        assert.equal(ledger.hasGroup('missing'), false)
        assert.deepEqual(ledger.range('peer'), { t0Ms: 500, t1Ms: 2500 })
        assert.deepEqual(ledger.range('peer:alice'), { t0Ms: 500, t1Ms: 2500 })
        assert.deepEqual(ledger.range('previous-walk'), { t0Ms: 0, t1Ms: 1000 })

        assert.equal(ledger.freeze(holdId, { mode: 'previous-walk', group: 'pause-baseline' }), true)
        const frozenHold = ledger.sample(500).find((g) => g.id === holdId)
        assert.equal(frozenHold.voice, 'past')
        assert.equal(frozenHold.pick, 'scrub')
        assert.deepEqual(ledger.byGroup('pause-baseline'), [pastId, holdId])

        const revBefore = ledger.revision
        assert.equal(ledger.removeGroup('missing'), 0)
        assert.equal(ledger.revision, revBefore)
        assert.equal(ledger.removeGroup('unveil'), 1)
        assert.equal(ledger.revision, revBefore + 1)
        assert.equal(ledger.hasGroup('unveil'), false)
        assert.equal(ledger.has(potId), false)
        assert.equal(ledger.has(peerId), true)
        assert.equal(ledger.removeGroup('pause-baseline'), 2)
        assert.equal(ledger.size, 1)
        assert.equal(ledger.ungroupedSize, 0)

        const freeA = ledger.add({ epoch, mode: 'previous-walk' })
        const freeB = ledger.add({ epoch, mode: 'counterfactual' })
        assert.equal(ledger.size, 3)
        assert.equal(ledger.ungroupedSize, 2)
        const revBeforeClear = ledger.revision
        assert.equal(ledger.clearUngrouped(), 2)
        assert.equal(ledger.revision, revBeforeClear + 1)
        assert.equal(ledger.has(freeA), false)
        assert.equal(ledger.has(freeB), false)
        assert.equal(ledger.has(peerId), true, 'clearUngrouped preserves grouped entries')
        assert.equal(ledger.ungroupedSize, 0)
        assert.equal(ledger.size, 1)
        assert.equal(ledger.clearUngrouped(), 0)
        assert.equal(ledger.revision, revBeforeClear + 1, 'no-op clearUngrouped does not bump revision')
    })
})
