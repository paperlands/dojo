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
import { buildGhostGeometry, makeGhostCue, pickRibbonTime, projectGhostPose } from '../../../assets/js/turtling/ghost_cue.js'
import { endHandHoldGhosts, findStandingOrigin, freezeMoonlightForReplay } from '../../../assets/js/turtling/hand_ghost.js'
import { polylineEpoch, sampledPoseEpoch, staticPointEpoch, turnEpoch } from '../../../assets/js/turtling/epoch.js'
import { createClearance } from '../../../assets/js/turtling/clearance.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    MARKED_WRENCH_PRESET,
    RIGID_ROTOR_MODEL,
    compareIntervention,
    createFreeRotorSystem,
} from '../../../assets/js/turtling/dynamics.js'
import { poinsotPull } from '../../../assets/js/turtling/physis_lens.js'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })

const ortho = {
    projectPoint: ([x, y]) => [200 + x, 200 - y],
    project: (a, b) => [[200 + a[0], 200 - a[1]], [200 + b[0], 200 - b[1]]],
}

function spySink() {
    const ops = { polylines: [], polys: [], discs: [] }
    return {
        ops,
        sink: {
            strokePolyline(runs, bands, opts) { ops.polylines.push({ runs, bands, opts }) },
            fillPoly(pts, opts) { ops.polys.push({ pts, opts }) },
            fillDisc(center, radius, opts) { ops.discs.push({ center, radius, opts }) },
        },
    }
}

describe('Ghost Cue — play-cues composition for Pause ribbons, time-beads, and Play wakes', () => {
    test('projectGhostPose handles translating, quaternion, 1D harmonic, and pivoting rotor readings', () => {
        const plain = projectGhostPose({ position: [10, 20, 0] })
        assert.deepEqual(plain.position, [10, 20, 0])
        assert.equal(plain.forward, null)

        const harm = projectGhostPose({ x: 5, v: -3 }, { pivot: [10, 0, 0] })
        assert.deepEqual(harm.position, [15, 0, 0])
        assert.deepEqual(harm.forward, [-1, 0, 0])

        const rotor = projectGhostPose({ R: { w: 1, x: 0, y: 0, z: 0 } }, { pivot: [1, 2, 3] }, { tipRadius: 20 })
        assert.deepEqual(rotor.position, [1, 22, 3])
        assert.deepEqual(rotor.forward, [0, 1, 0])
        assert.deepEqual(rotor.up, [0, 0, 1])

        const custom = projectGhostPose({ custom: 7 }, null, {
            projectPose: (r) => ({ position: [r.custom, 0, 0], forward: [0, 1, 0], up: [0, 0, 1] }),
        })
        assert.deepEqual(custom.position, [7, 0, 0])
    })

    test('paused cue draws future ribbon, strobes, honest anchor, and pure time-bead; play cue shifts to wake + live silhouette and exhales on clear', () => {
        const ledger = createGhostLedger()
        const ghostId = ledger.add({
            anchor: 'from-birth',
            epoch: {
                t0: 0,
                t1: 2,
                sample: (tSec) => Object.freeze({ position: Object.freeze([tSec * 100, 0, 0]) }),
            },
        })

        let clock = { nowMs: 500, held: true }
        const cue = makeGhostCue({
            ghosts: ledger,
            readClock: () => clock,
            ribbonSteps: 10,
            strobeCount: 3,
        })

        assert.equal(cue.active(0), true)
        assert.equal(cue.animating(0), true)
        assert.equal(cue.animating(300), false, 'settles to zero RAF after kindle')

        const geomPaused = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            ribbonSteps: 10,
            strobeCount: 3,
        })
        assert.equal(geomPaused.segments.length, 10)
        assert.equal(geomPaused.strobeHeads.length, 3)
        assert.equal(geomPaused.liveHeads.length, 0)
        assert.equal(geomPaused.anchors.length, 1)
        assert.equal(geomPaused.anchors[0].kind, 'from-birth')
        assert.deepEqual(geomPaused.anchors[0].position, [0, 0, 0], 'from-birth anchor stays at t0 even when H > t0')

        const pausedSpy = spySink()
        cue.paint({ ...ortho, sink: pausedSpy.sink, now: 300 })
        assert.ok(pausedSpy.ops.polylines.length >= 1)
        assert.ok(pausedSpy.ops.polys.length > 0)
        assert.equal(pausedSpy.ops.discs.length, 0, 'paused strobes without bead carry no bloom')

        const picked = cue.pickTime([200 + 125, 200], 12)
        assert.ok(picked)
        assert.equal(picked.ghostId, ghostId)
        assert.ok(Math.abs(picked.tMs - 1250) < 1e-6)
        assert.equal(cue.pickTime([200 + 125, 260], 12), null)

        assert.equal(cue.setHoverMs(picked.tMs), true)
        assert.equal(cue.setHoverMs(picked.tMs), false)
        const beadSpy = spySink()
        cue.paint({ ...ortho, sink: beadSpy.sink, now: 300 })
        assert.ok(beadSpy.ops.discs.length >= 3, 'time bead lights both bead pearl and bead head pool')

        clock = { nowMs: 1200, held: false }
        const geomLive = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 1200,
            held: false,
            wakeMs: 400,
            wakeSteps: 8,
        })
        assert.equal(geomLive.strobeHeads.length, 0)
        assert.equal(geomLive.beadHeads.length, 0)
        assert.equal(geomLive.anchors.length, 0)
        assert.equal(geomLive.liveHeads.length, 1)
        assert.deepEqual(geomLive.liveHeads[0].position, [120, 0, 0])
        assert.equal(geomLive.segments.length, 8)
        assert.deepEqual(geomLive.segments[0].from, [80, 0, 0])

        const liveSpy = spySink()
        cue.paint({ ...ortho, sink: liveSpy.sink, now: 320 })
        assert.equal(liveSpy.ops.discs.length, 0, 'running live silhouette never blooms')
        assert.equal(cue.hoverMs, null, 'leaving Pause clears stale hoverMs bead')

        ledger.clear()
        assert.equal(cue.active(400), true, 'exhales gently on dismiss/expiry')
        assert.equal(cue.animating(400), true)
        const exhaleSpy = spySink()
        cue.paint({ ...ortho, sink: exhaleSpy.sink, now: 450 })
        assert.ok(exhaleSpy.ops.polys.length > 0)
        assert.equal(cue.active(700), false)
        assert.equal(cue.animating(700), false)
    })

    test('pickRibbonTime handles single-point tracks and chooses closest ribbon across multiple ghosts', () => {
        const hit = pickRibbonTime([100, 102], [
            { ghostId: 1, points: [{ tMs: 500, pt: [100, 110] }] },
            { ghostId: 2, points: [{ tMs: 1000, pt: [50, 100] }, { tMs: 2000, pt: [150, 100] }] },
        ], 15)
        assert.equal(hit.ghostId, 2)
        assert.ok(Math.abs(hit.tMs - 1500) < 1e-6)
        assert.ok(Math.abs(hit.distancePx - 2) < 1e-6)
    })

    test('Mimsy tactile loop on real scheduler.ghosts: Pause separatrix preview, bead scrub, commit, and Play peeling away', () => {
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
        const turtle = { scheduler, compositor }
        const A = scheduler.root.children.get('host').children.get('A')

        const system = createFreeRotorSystem({ inertia: MARKED_WRENCH_PRESET.inertiaIn, label: 'wrench-in' })
        assert.equal(scheduler.carriers.bind(A, {
            model: ROTOR_MODEL,
            system,
            Lb: MARKED_WRENCH_PRESET.Lb0,
            at: 0,
            chunkSec: 0.25,
            stepSec: MARKED_WRENCH_PRESET.stepSec,
            untilMs: 5000,
        }).ok, true)

        const revisions = []
        const unwatch = scheduler.ghosts.watch((rev) => revisions.push(rev))
        const cue = makeGhostCue({
            ghosts: scheduler.ghosts,
            readClock: () => ({ nowMs: compositor.playhead, held: compositor.held }),
            ribbonSteps: 40,
            tipRadius: 24,
        })

        for (let t = 10; t <= 370; t += 10) compositor.advance(t)
        const lease = holdPlay(turtle, playOf(turtle, 'host'))
        assert.notEqual(lease, null)
        assert.equal(scheduler.root._obsTime, 370)
        assert.equal(compositor.held, true)

        const peek = scheduler.peekReading(A)
        assert.equal(peek.ok, true)
        const revBefore = scheduler.motionRevision

        const previewAngle = (deg) => {
            const candidate = poinsotPull({
                knot: peek.reading.phase,
                system,
                gesture: { kind: 'great-circle-arc', guideBody: [-1, 0, 0], angleRad: deg * Math.PI / 180 },
            })
            assert.equal(candidate.ok, true)
            const compared = compareIntervention({
                basis: peek.reading.phase,
                baseSystem: system,
                intervention: candidate.intervention,
                horizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
                stepSec: MARKED_WRENCH_PRESET.stepSec,
            })
            const id = scheduler.ghosts.add({
                subjectFrameId: A.id,
                mode: 'preview',
                origin: 'detached',
                t0Ms: 370,
                t1Ms: 3500,
                pivot: [0, 0, 0],
                anchor: 'from-here',
                epoch: compared.variant,
            })
            const geom = buildGhostGeometry({
                ghosts: scheduler.ghosts,
                nowMs: compositor.playhead,
                held: compositor.held,
                ribbonSteps: 40,
                tipRadius: 24,
            })
            const spy = spySink()
            cue.paint({ ...ortho, sink: spy.sink, now: 300 })
            const endTip = geom.segments[geom.segments.length - 1].to
            return { id, candidate, endTip, geom, spy }
        }

        const gentle = previewAngle(0.5)
        assert.equal(gentle.candidate.separatrix.crossesSeparatrix, false)
        assert.ok(gentle.endTip[1] < -15, `below threshold ribbon flips upside down, got y=${gentle.endTip[1]}`)
        assert.equal(scheduler.ghosts.dismiss(gentle.id), true)

        const snapped = previewAngle(3.71)
        assert.equal(snapped.candidate.separatrix.crossesSeparatrix, true)
        assert.ok(snapped.endTip[1] > 20, `across separatrix ribbon snaps upright, got y=${snapped.endTip[1]}`)
        assert.equal(snapped.geom.anchors[0].kind, 'from-here')

        const midSample = snapped.geom.tracks[0].samples[20]
        const hit = cue.pickTime(ortho.projectPoint(midSample.position), 8)
        assert.ok(hit, 'picking along the paused future ribbon resolves a pure time bead')
        assert.equal(hit.ghostId, snapped.id)
        assert.ok(Math.abs(hit.tMs - midSample.tMs) < 1e-6)
        assert.equal(cue.setHoverMs(hit.tMs), true)
        const beadSpy = spySink()
        cue.paint({ ...ortho, sink: beadSpy.sink, now: 310 })
        assert.ok(beadSpy.ops.discs.length >= 3, 'scrubbed bead lights without mutating H')

        assert.equal(scheduler.motionRevision, revBefore, 'preview + bead scrub never mutates the world')
        assert.equal(scheduler.validateReadingBasis(peek.basis).valid, true)
        assert.equal(scheduler.ghosts.dismiss(snapped.id), true)
        assert.equal(scheduler.ghosts.size, 0)

        const admitted = scheduler.carriers.admitIntervention(A, {
            basis: peek.basis,
            intervention: snapped.candidate.intervention,
            horizonSec: MARKED_WRENCH_PRESET.compareHorizonSec,
            keepGhost: true,
        })
        assert.equal(admitted.ok, true)
        assert.equal(scheduler.ghosts.size, 1)

        const controlPaused = scheduler.ghosts.sampleSpan(370, 3500, { steps: 10 })
        assert.equal(controlPaused.length, 1)
        assert.equal(controlPaused[0].anchor, 'from-here')
        assert.deepEqual(controlPaused[0].pivot, [0, 0, 0])

        assert.equal(releasePlay(turtle, lease), true)
        assert.equal(compositor.held, false)
        for (let t = 380; t <= 1500; t += 10) compositor.advance(t)

        const liveSpy = spySink()
        cue.paint({ ...ortho, sink: liveSpy.sink, now: 1500 })
        assert.equal(cue.hoverMs, null, 'releasing play clears paused time-bead hover')
        assert.ok(liveSpy.ops.polylines.length >= 1, 'live play paints fading wake behind control ghost')
        assert.ok(liveSpy.ops.polys.length > 0, 'live play paints moving translucent ghost silhouette')
        assert.equal(liveSpy.ops.discs.length, 0, 'live ghost silhouette never blooms')

        const liveGeom = buildGhostGeometry({
            ghosts: scheduler.ghosts,
            nowMs: compositor.playhead,
            held: compositor.held,
            tipRadius: 24,
        })
        assert.equal(liveGeom.liveHeads.length, 1)
        assert.equal(liveGeom.strobeHeads.length, 0)
        assert.ok(revisions.length >= 5, 'ghost ledger watcher tracked previews, dismissals, and admission')
        unwatch()
    })

    test('hand-hold and previous-walk still ghosts render full spans during live Play, preserve polygon knots, and resist clock prune', () => {
        const ledger = createGhostLedger()
        const cornerPoly = polylineEpoch([
            [0, 0, 0],
            [100, 0, 0],
            [100, 100, 0],
        ], { t0Sec: 0, durationSec: 2 })
        assert.ok(cornerPoly)
        assert.equal(cornerPoly.knots.length, 3)

        const prevId = ledger.add({
            mode: 'previous-walk',
            origin: 'trace',
            anchor: 'from-birth',
            epoch: cornerPoly,
        })
        const holdId = ledger.add({
            mode: 'hand-hold',
            origin: 'point',
            anchor: 'from-here',
            epoch: staticPointEpoch([40, 20, 0], 0.5),
        })

        ledger.prune(9000)
        assert.equal(ledger.has(prevId), true, 'previous-walk resists clock prune')
        assert.equal(ledger.has(holdId), true, 'hand-hold resists clock prune')

        const geomPlay = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 9000,
            held: false,
        })
        assert.equal(geomPlay.segments.length, 2, 'exact polygon knots preserved without corner rounding')
        assert.deepEqual(geomPlay.segments[0].to, [100, 0, 0])
        assert.deepEqual(geomPlay.segments[1].to, [100, 100, 0])
        assert.equal(geomPlay.strobeHeads.length, 0, 'trace and point origins never invent heading chevrons')
        assert.equal(geomPlay.liveHeads.length, 0)
        assert.equal(geomPlay.anchors.length, 2)
        assert.equal(geomPlay.anchors[0].kind, 'from-birth')
        assert.equal(geomPlay.anchors[1].kind, 'from-here')
        assert.deepEqual(geomPlay.anchors[1].position, [40, 20, 0])
    })

    test('from-here anchor emits continuation tether, switches to magnet-docked, and freezes into previous-walk across replay', () => {
        const ledger = createGhostLedger()
        const path = polylineEpoch([
            [10, 20, 0],
            [60, 20, 0],
            [90, 50, 0],
        ], { t0Sec: 0.5, durationSec: 1.5 })
        const cfId = ledger.add({
            mode: 'counterfactual',
            origin: 'point',
            anchor: 'from-here',
            subjectFrameId: 42,
            epoch: path,
        })

        const schedStub = { ghosts: ledger, lastTickTime: 500 }
        assert.deepEqual(findStandingOrigin(schedStub, 42, 500), [10, 20, 0])
        assert.equal(findStandingOrigin(schedStub, 99, 500), null)

        const movedGeom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            readSubject: (id) => (id === 42 ? [35, 65, 0] : null),
            dockedFrameId: null,
        })
        assert.equal(movedGeom.anchors.length, 1)
        assert.equal(movedGeom.anchors[0].kind, 'from-here')
        assert.equal(movedGeom.tetherSegments.length, 1)
        assert.deepEqual(movedGeom.tetherSegments[0].from, [10, 20, 0])
        assert.deepEqual(movedGeom.tetherSegments[0].to, [35, 65, 0])

        const dockedGeom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            readSubject: (id) => (id === 42 ? [10, 20, 0] : null),
            dockedFrameId: 42,
        })
        assert.equal(dockedGeom.anchors[0].kind, 'magnet-docked')
        assert.equal(dockedGeom.tetherSegments.length, 0)

        const kept = freezeMoonlightForReplay(schedStub, { tMs: 500 })
        assert.equal(kept, 1)
        assert.equal(ledger.has(cfId), true, 'the standing moon is frozen in place, never replaced')
        const frozen = ledger.sampleSpan(0, 10_000, { steps: 2 })
        assert.equal(frozen.length, 1)
        assert.equal(frozen[0].id, cfId)
        assert.equal(frozen[0].mode, 'previous-walk')
        assert.equal(frozen[0].anchor, 'from-here')
        assert.equal(frozen[0].subjectFrameId, null, 'a frozen moon can never tether across a run')
    })
})

describe('Ghost Cue — whispered breaths and pin clearance', () => {
    const handHold = (ledger, spec) => ledger.add({
        mode: 'hand-hold',
        origin: 'point',
        ...spec,
    })

    test('a carried neighbour breathes a soft tether without claiming an anchor', () => {
        const ledger = createGhostLedger()
        handHold(ledger, { anchor: null, subjectFrameId: 7, epoch: staticPointEpoch([10, 20, 0], 0.5) })
        const geom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            heldFrameId: 3,
            readSubject: (id) => (id === 7 ? [40, 60, 0] : null),
        })
        assert.equal(geom.tetherSegments.length, 0, 'the grabbed point keeps the full whisper')
        assert.equal(geom.neighborTetherSegments.length, 1, 'the carried member echoes it')
        assert.deepEqual(geom.neighborTetherSegments[0], { from: [10, 20, 0], to: [40, 60, 0] })
        assert.equal(geom.anchors.length, 0, 'a neighbour is a breath, not a second cut ring')
    })

    test('the grabbed point keeps the bright whisper beside its own anchor', () => {
        const ledger = createGhostLedger()
        handHold(ledger, { anchor: 'from-here', subjectFrameId: 3, epoch: staticPointEpoch([10, 20, 0], 0.5) })
        const geom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            heldFrameId: 3,
            readSubject: () => [50, 60, 0],
        })
        assert.equal(geom.tetherSegments.length, 1)
        assert.equal(geom.neighborTetherSegments.length, 0)
        assert.equal(geom.anchors[0].kind, 'from-here')
    })

    test('a previous walk never tethers to a frame id it can no longer mean', () => {
        const ledger = createGhostLedger()
        ledger.add({
            mode: 'previous-walk',
            origin: 'trace',
            anchor: 'from-birth',
            subjectFrameId: 7,
            epoch: polylineEpoch([[0, 0, 0], [10, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        const geom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            heldFrameId: 3,
            readSubject: () => [80, 80, 0],
        })
        assert.equal(geom.tetherSegments.length, 0)
        assert.equal(geom.neighborTetherSegments.length, 0, 'the guard is structural, not incidental')
    })

    test('a retired subject earns no whisper, and a counterfactual birth is not a pre-grab pose', () => {
        const retired = createGhostLedger()
        handHold(retired, {
            anchor: null, subjectFrameId: 7, subjectRetired: true,
            epoch: staticPointEpoch([10, 20, 0], 0.5),
        })
        const gone = buildGhostGeometry({
            ghosts: retired, nowMs: 500, held: true, heldFrameId: 3,
            readSubject: () => [40, 60, 0],
        })
        assert.equal(gone.tetherSegments.length, 0)
        assert.equal(gone.neighborTetherSegments.length, 0)

        const born = createGhostLedger()
        born.add({
            mode: 'counterfactual',
            origin: 'point',
            anchor: 'from-birth',
            subjectFrameId: 7,
            epoch: polylineEpoch([[0, 0, 0], [10, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        const birth = buildGhostGeometry({
            ghosts: born, nowMs: 500, held: true, heldFrameId: 3,
            readSubject: () => [40, 60, 0],
        })
        assert.equal(birth.anchors[0].kind, 'from-birth')
        assert.equal(birth.tetherSegments.length, 0)
        assert.equal(birth.neighborTetherSegments.length, 0, 'a birth anchor asserts no displacement')
    })

    test('a ghost ring yields to a live pin; open space still speaks', () => {
        const ledger = createGhostLedger()
        handHold(ledger, { anchor: 'from-here', subjectFrameId: 3, epoch: staticPointEpoch([10, 20, 0], 0.5) })
        handHold(ledger, { anchor: 'from-here', subjectFrameId: 4, epoch: staticPointEpoch([-50, 40, 0], 0.5) })
        const cue = makeGhostCue({
            ghosts: ledger,
            readClock: () => ({ nowMs: 500, held: true, heldFrameId: 3 }),
            tipRadius: 24,
        })
        const clearance = createClearance()
        clearance.reserveCircle({ x: 210, y: 180, r: 18, kind: 'pin' })
        const { ops, sink } = spySink()
        cue.paint({
            now: 500,
            sink,
            clearance,
            overlay: { left: 0, top: 0 },
            project: (a, b) => [ortho.project(a), ortho.project(b)],
            projectPoint: ortho.projectPoint,
        })

        const touches = (x, y) => {
            const near = ([px, py]) => Math.abs(px - x) <= 1 && Math.abs(py - y) <= 1
            for (const run of ops.polylines) for (const pts of run.runs) for (const p of pts) if (near(p)) return true
            for (const poly of ops.polys) for (const p of poly.pts) if (near(p)) return true
            for (const disc of ops.discs) if (near(disc.center)) return true
            return false
        }
        assert.equal(touches(210, 180), false, 'a ring under the live pin is a collision, so the moon yields')
        assert.equal(touches(150, 160), true, 'a ring in open space still speaks')
    })
})

describe('Ghost Cue — gesture fences and one visible truth', () => {
    test('cancelling a preserving re-grab leaves the standing moon alone', () => {
        const dismissed = []
        const stub = { ghosts: { dismiss: (id) => { dismissed.push(id); return true }, size: 2 } }
        const capture = { preserving: true, standingIds: [7, 8], holdIds: [] }
        assert.deepEqual(endHandHoldGhosts(stub, capture, { cancelled: true, docked: true, armed: false }), [])
        assert.deepEqual(dismissed, [], 'Esc restores the magnet, it does not exhale the moon')
        assert.deepEqual(endHandHoldGhosts(stub, capture, { cancelled: false, docked: true, armed: true }), [])
        assert.deepEqual(dismissed, [7, 8], 'a real dock still retires the standing ghosts')
    })

    test('a clipped knot splits the track so picking cannot buy a hidden chord', () => {
        const ledgerOf = () => {
            const ledger = createGhostLedger()
            ledger.add({
                mode: 'previous-walk', origin: 'trace', anchor: 'from-birth',
                epoch: polylineEpoch([[0, 0, 0], [50, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 1 }),
            })
            return ledger
        }
        const sink = { strokePolyline() {}, fillPoly() {}, fillDisc() {} }
        const envOf = (clipped) => ({
            now: 1000,
            sink,
            overlay: { left: 0, top: 0 },
            project: (a, b) => [[a[0], a[1]], [b[0], b[1]]],
            projectPoint: ([x, y]) => (clipped && x === 50 ? null : [200 + x, 200 - y]),
        })

        const visible = makeGhostCue({ ghosts: ledgerOf(), readClock: () => ({ nowMs: 1000, held: true }) })
        visible.paint(envOf(false))
        assert.ok(visible.pickTime([250, 200], 10), 'the middle bead is pickable when it is visible')

        const clipped = makeGhostCue({ ghosts: ledgerOf(), readClock: () => ({ nowMs: 1000, held: true }) })
        clipped.paint(envOf(true))
        assert.equal(clipped.pickTime([250, 200], 10), null,
            'the two isolated ends are not a chord the hand can pick')
    })

    test('while paused, a timed previous-walk places its lunar head at nowMs instead of t1Ms', () => {
        const ledger = createGhostLedger()
        ledger.add({
            mode: 'previous-walk',
            origin: 'hand',
            anchor: 'from-birth',
            epoch: sampledPoseEpoch([{ tMs: 0, position: [0, 0, 0] }, { tMs: 1000, position: [100, 0, 0] }]),
        })
        assert.deepEqual(ledger.range('previous-walk'), { t0Ms: 0, t1Ms: 1000 })
        const mid = buildGhostGeometry({ ghosts: ledger, nowMs: 400, held: true })
        assert.equal(mid.liveHeads.length, 1, 'paused previous-walk samples its racer at nowMs')
        assert.ok(Math.abs(mid.liveHeads[0].position[0] - 40) < 1e-6, 'lunar head lands at the 400ms position')
        assert.equal(mid.strobeHeads.length, 0)

        const past = buildGhostGeometry({ ghosts: ledger, nowMs: 1500, held: true })
        assert.equal(past.liveHeads.length, 0)
        assert.equal(past.strobeHeads.length, 1, 'past baseline end rests at the terminal pose')
        assert.ok(Math.abs(past.strobeHeads[0].position[0] - 100) < 1e-6)
    })
})

describe('Ghost Cue — declarative voices, voice-filtered picking, and per-group exhale', () => {
    test('potential and peer voices paint in distinct registers, carry pick metadata, and support filtered picking', () => {
        const ledger = createGhostLedger()
        const pastId = ledger.add({
            mode: 'previous-walk',
            group: 'pause-baseline',
            epoch: polylineEpoch([[0, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        const potId = ledger.add({
            voice: 'potential',
            group: 'unveil',
            tint: '#f2b866',
            meta: { kind: 'completion', text: 'fw 80' },
            epoch: polylineEpoch([[0, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        const peerId = ledger.add({
            voice: 'peer',
            group: 'peer:alice',
            tint: '#56c2a8',
            meta: { peerId: 'alice', line: 3 },
            epoch: polylineEpoch([[0, 20, 0], [100, 20, 0]], { t0Sec: 0, durationSec: 1 }),
        })

        const cue = makeGhostCue({
            ghosts: ledger,
            readClock: () => ({ nowMs: 200, held: false }),
        })

        const spy = spySink()
        cue.paint({ ...ortho, sink: spy.sink, now: 300 })
        assert.ok(spy.ops.polylines.length >= 3, 'all three voices paint strokes even during live play')
        assert.ok(spy.ops.polys.length >= 3, 'each voice paints its terminal head')

        const potHit = cue.pickTime([250, 200], 12, { voice: 'potential' })
        assert.ok(potHit)
        assert.equal(potHit.ghostId, potId)
        assert.equal(potHit.voice, 'potential')
        assert.equal(potHit.pick, 'accept')
        assert.equal(potHit.group, 'unveil')
        assert.deepEqual(potHit.meta, { kind: 'completion', text: 'fw 80' })

        const pastHit = cue.pickTime([250, 200], 12, { voice: 'past' })
        assert.ok(pastHit)
        assert.equal(pastHit.ghostId, pastId)
        assert.equal(pastHit.voice, 'past')
        assert.equal(pastHit.pick, 'scrub')

        const peerHit = cue.pickTime([250, 180], 12, { voice: 'peer' })
        assert.ok(peerHit)
        assert.equal(peerHit.ghostId, peerId)
        assert.equal(peerHit.voice, 'peer')
        assert.equal(peerHit.pick, 'inspect')
        assert.equal(peerHit.group, 'peer:alice')
        assert.deepEqual(peerHit.meta, { peerId: 'alice', line: 3 })
    })

    test('removing one group exhales only that group while sibling standing groups remain calm', () => {
        const ledger = createGhostLedger()
        ledger.add({
            mode: 'previous-walk',
            group: 'pause-baseline',
            epoch: polylineEpoch([[0, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        ledger.add({
            voice: 'potential',
            group: 'unveil',
            tint: '#f2b866',
            epoch: polylineEpoch([[0, 40, 0], [100, 40, 0]], { t0Sec: 0, durationSec: 1 }),
        })

        const cue = makeGhostCue({
            ghosts: ledger,
            readClock: () => ({ nowMs: 500, held: true }),
        })

        cue.paint({ ...ortho, sink: spySink().sink, now: 0 })
        assert.equal(cue.animating(0), true, 'both groups kindle initially')
        assert.equal(cue.animating(300), false, 'both groups settle after kindle')

        assert.equal(ledger.removeGroup('unveil'), 1)
        assert.equal(cue.active(400), true)
        assert.equal(cue.animating(400), true, 'departing group enters exhale animation even while sibling remains')

        const duringExhale = spySink()
        cue.paint({ ...ortho, sink: duringExhale.sink, now: 450 })
        assert.ok(duringExhale.ops.polylines.length >= 3, 'both calm sibling and exhaling group paint during exhale')

        assert.equal(cue.animating(700), false, 'exhale settles cleanly back to zero RAF')
        assert.equal(cue.active(700), true, 'standing sibling remains active')
    })

    test('hover scrub bead illuminates only scrubbable past ghosts, never potential or peer counterfactuals', () => {
        const ledger = createGhostLedger()
        ledger.add({
            voice: 'potential',
            group: 'unveil',
            epoch: polylineEpoch([[0, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 1 }),
        })
        ledger.add({
            voice: 'peer',
            group: 'peer:bob',
            epoch: polylineEpoch([[0, 30, 0], [100, 30, 0]], { t0Sec: 0, durationSec: 1 }),
        })

        const geom = buildGhostGeometry({
            ghosts: ledger,
            nowMs: 500,
            held: true,
            hoverMs: 500,
        })
        assert.equal(geom.beadHeads.length, 0)
        assert.equal(geom.beadAnchors.length, 0)
    })

    test('turnEpoch potential ghosts paint a directional beam toward target facing including 0-degree aim', () => {
        const ledger = createGhostLedger()
        ledger.add({
            voice: 'potential',
            group: 'proposal',
            epoch: turnEpoch({
                position: [0, 0, 0],
                start: [1, 0, 0],
                tangent: [0, 1, 0],
                end: [0, -1, 0],
                forward: [0, -1, 0],
                up: [0, 0, 1],
                angleRad: -Math.PI / 2,
                rollOnly: false,
            }),
        })
        const geom = buildGhostGeometry({ ghosts: ledger, nowMs: 200, held: false })
        assert.equal(geom.turns.length, 1)
        assert.equal(geom.segments.length, 0)
        assert.equal(geom.strobeHeads.length, 0)

        const cue = makeGhostCue({ ghosts: ledger, readClock: () => ({ nowMs: 200, held: false }) })
        const spy = spySink()
        cue.paint({ ...ortho, sink: spy.sink, now: 300 })
        const hasDownwardBeam = spy.ops.polylines.some((op) =>
            op.runs.some((run) => run.length === 2 && run[1][1] > 240 && Math.abs(run[1][0] - 200) < 2),
        )
        assert.equal(hasDownwardBeam, true, 'rt 90 beam must shoot straight along [0, -1, 0] (+Y screen)')

        const zeroLedger = createGhostLedger()
        zeroLedger.add({
            voice: 'potential',
            group: 'proposal',
            epoch: turnEpoch({
                position: [0, 0, 0],
                start: [1, 0, 0],
                tangent: [0, 1, 0],
                end: [1, 0, 0],
                forward: [1, 0, 0],
                up: [0, 0, 1],
                angleRad: 0,
                rollOnly: false,
            }),
        })
        const zeroCue = makeGhostCue({ ghosts: zeroLedger, readClock: () => ({ nowMs: 200, held: false }) })
        const zeroSpy = spySink()
        zeroCue.paint({ ...ortho, sink: zeroSpy.sink, now: 300 })
        const hasForwardBeam = zeroSpy.ops.polylines.some((op) =>
            op.runs.some((run) => run.length === 2 && run[1][0] > 240 && Math.abs(run[1][1] - 200) < 2),
        )
        assert.equal(hasForwardBeam, true, '0-degree aim still projects a forward directional beam')
    })
})
