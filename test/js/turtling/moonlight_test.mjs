import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { createMoonlight } from '../../../assets/js/turtling/moonlight.js'
import { captureHandHoldGhosts, endHandHoldGhosts, findStandingOrigin, freezeMoonlightForReplay } from '../../../assets/js/turtling/hand_ghost.js'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { polylineEpoch } from '../../../assets/js/turtling/epoch.js'

function makeHost({ held = true } = {}) {
    const ghosts = createGhostLedger()
    const registry = new Map()
    const motionCalls = []
    const handInputs = []
    let renders = 0
    let flashCleared = 0
    let hoverMs = null
    let disposed = false
    let grabbing = false
    let grabbed = null

    const scheduler = {
        ghosts,
        registry,
        motionRevision: 1,
        continuationRevision: 1,
        lastTickTime: 500,
        requestMotion(frame, pose, rev) {
            motionCalls.push({ frame, pose, rev })
        },
    }
    const compositor = { held, playhead: 500 }
    const ghostCue = {
        get hoverMs() { return hoverMs },
        setHoverMs(tMs) {
            const next = Number.isFinite(tMs) ? tMs : null
            if (next === hoverMs) return false
            hoverMs = next
            return true
        },
    }

    const moon = createMoonlight({
        scheduler: () => scheduler,
        compositor: () => compositor,
        ghostCue: () => ghostCue,
        handGrabbing: () => grabbing,
        grabbed: () => grabbed,
        isDisposed: () => disposed,
        onHandInput: (slot) => handInputs.push(slot),
        clearHandFlash: () => { flashCleared += 1 },
        requestRender: () => { renders += 1 },
    })

    return {
        moon,
        ghosts,
        registry,
        scheduler,
        compositor,
        motionCalls,
        handInputs,
        get renders() { return renders },
        get flashCleared() { return flashCleared },
        setGrabbing(v, g = null) { grabbing = v; grabbed = g },
        dispose() { disposed = true },
    }
}

describe('Moonlight — pause comparison staging, cut-spec cache, and hold-edge reconciliation', () => {
    test('rememberPauseSpecs resets byFrame on timestamp change so sibling cache never poisons', () => {
        const { moon } = makeHost()
        const a = { id: 1 }
        const b = { id: 2 }
        const specsA = [{ subjectFrameId: 1 }]
        const specsB = [{ subjectFrameId: 2 }]

        moon.rememberPauseSpecs(a, 500, specsA)
        assert.equal(moon.cachedPauseSpecs(a, 500), specsA)
        assert.equal(moon.cachedPauseSpecs(a, 600), null)

        moon.rememberPauseSpecs(b, 600, specsB)
        assert.equal(moon.cachedPauseSpecs(b, 600), specsB)
        assert.equal(moon.cachedPauseSpecs(a, 600), null, 'timestamp change clears stale sibling entry')
    })

    test('recordHandRelease stages comparison, queues handInput, and admits or reverts cleanly', () => {
        const { moon, ghosts, registry, motionCalls, handInputs } = makeHost({ held: true })
        const f1 = { id: 10 }
        const f2 = { id: 11 }
        registry.set(f1.id, f1)
        registry.set(f2.id, f2)
        const epoch = polylineEpoch([[0, 0, 0], [50, 0, 0]], { t0Sec: 0, durationSec: 1 })
        const g1 = ghosts.add({ mode: 'counterfactual', epoch })
        const g2 = ghosts.add({ mode: 'counterfactual', epoch })

        let notices = 0
        const off = moon.onChange(() => { notices += 1 })

        moon.setHandFocus(f1.id)
        moon.recordHandRelease({
            frame: f1,
            prePose: { x: 1 },
            promoted: [g1],
            pendingSeats: new Set(['seatA']),
            docked: false,
            armed: true,
            cancelling: false,
        })
        assert.equal(moon.comparing, true)
        assert.equal(moon.state.comparing, true)
        assert.equal(moon.dismiss(), false, 'dismiss refuses while a pause comparison is staged')

        moon.handInput('seatB')
        assert.deepEqual(handInputs, [], 'handInput queues while staged')

        moon.recordHandRelease({
            frame: f2,
            prePose: { x: 2 },
            promoted: [g2],
            pendingSeats: new Set(),
            docked: false,
            armed: true,
            cancelling: false,
        })

        assert.equal(moon.revertPauseComparison(), true)
        assert.equal(moon.comparing, false)
        assert.deepEqual(motionCalls.map((m) => m.frame), [f2, f1], 'reverts in reverse order')
        assert.equal(ghosts.has(g1), false)
        assert.equal(ghosts.has(g2), false)
        assert.deepEqual(handInputs, [], 'revert discards queued seats')
        assert.ok(notices >= 3)

        moon.recordHandRelease({
            frame: f1,
            prePose: { x: 1 },
            promoted: [],
            pendingSeats: new Set(['seatA']),
            docked: false,
            armed: true,
            cancelling: false,
        })
        moon.handInput('seatC')
        assert.equal(moon.admitPauseComparison(), true)
        assert.deepEqual(handInputs, ['seatA', 'seatC'], 'admit flushes queued seats in order')
        off()
    })

    test('withRevertGuard suppresses handInput and docking unstages the frame', () => {
        const { moon, handInputs } = makeHost({ held: true })
        const f1 = { id: 20 }

        moon.withRevertGuard(() => {
            moon.handInput('suppressed')
        })
        assert.deepEqual(handInputs, [])
        moon.handInput('live')
        assert.deepEqual(handInputs, ['live'])

        moon.recordHandRelease({
            frame: f1,
            prePose: { x: 0 },
            promoted: [],
            pendingSeats: new Set(),
            docked: false,
            armed: true,
            cancelling: false,
        })
        assert.equal(moon.comparing, true)
        moon.recordHandRelease({
            frame: f1,
            prePose: { x: 0 },
            promoted: [],
            pendingSeats: new Set(),
            docked: true,
            armed: false,
            cancelling: false,
        })
        assert.equal(moon.comparing, false, 'docking removes the frame from pauseStage')
    })

    test('reconcileEdge clears cut specs and schedules microtask admission on held true->false edge', async () => {
        const { moon, scheduler, compositor, handInputs } = makeHost({ held: true })
        const f1 = { id: 30 }

        moon.rememberPauseSpecs(f1, 500, [{ subjectFrameId: 30 }])
        moon.setHandFocus(f1.id)
        moon.setHover(400)
        moon.recordHandRelease({
            frame: f1,
            prePose: { x: 0 },
            promoted: [],
            pendingSeats: new Set(['seatX']),
            docked: false,
            armed: true,
            cancelling: false,
        })

        moon.reconcileEdge()
        assert.equal(moon.focusId(scheduler.continuationRevision, { held: true }), f1.id)

        compositor.held = false
        moon.reconcileEdge()
        assert.equal(moon.cachedPauseSpecs(f1, 500), null)
        assert.equal(moon.hoverMs, null)
        assert.equal(moon.focusId(scheduler.continuationRevision, { held: false }), null)

        await Promise.resolve()
        assert.equal(moon.comparing, false, 'microtask admits staged comparison once play resumes')
        assert.deepEqual(handInputs, ['seatX'])
    })

    test('baselineRange reads previous-walk range and dismiss clears ghosts when not comparing', () => {
        const { moon, ghosts } = makeHost({ held: true })
        ghosts.add({
            mode: 'previous-walk',
            epoch: polylineEpoch([[0, 0, 0], [100, 0, 0]], { t0Sec: 0, durationSec: 2 }),
        })
        assert.deepEqual(moon.baselineRange(), { t0Ms: 0, t1Ms: 2000 })
        assert.deepEqual(moon.state.baseline, { t0Ms: 0, t1Ms: 2000 })
        assert.equal(moon.dismiss(), true)
        assert.equal(ghosts.size, 0)
        assert.equal(moon.dismiss(), false)
    })

    test('grouped leased overlays never count as moonlight and survive dismiss, clear, and freeze', () => {
        const { moon, ghosts, scheduler } = makeHost({ held: false })
        const epoch = polylineEpoch([[0, 0, 0], [80, 0, 0]], { t0Sec: 0, durationSec: 1 })
        const peerId = ghosts.add({ voice: 'peer', pick: 'inspect', mode: 'detached', group: 'peer:/keeps/abc', epoch })

        assert.equal(ghosts.size, 1)
        assert.equal(ghosts.ungroupedSize, 0)
        assert.equal(moon.state.count, 0, 'a peer lease must never light up moonlight on the dial')
        assert.equal(moon.dismiss(), false, 'dismiss refuses when only leased overlays exist')
        assert.equal(ghosts.has(peerId), true)

        assert.equal(freezeMoonlightForReplay(scheduler, { tMs: 500 }), 0)
        assert.equal(ghosts.has(peerId), true, 'freeze never dismisses or rewrites a peer lease')
        assert.equal(ghosts.sampleSpan(0, 1000)[0].mode, 'detached')
        assert.equal(ghosts.sampleSpan(0, 1000)[0].group, 'peer:/keeps/abc')

        const moonId = ghosts.add({ mode: 'previous-walk', epoch })
        assert.equal(ghosts.size, 2)
        assert.equal(ghosts.ungroupedSize, 1)
        assert.equal(moon.state.count, 1)

        assert.equal(moon.dismiss(), true)
        assert.equal(ghosts.has(moonId), false, 'dismiss removes ungrouped moonlight')
        assert.equal(ghosts.has(peerId), true, 'dismiss preserves grouped peer lease')
        assert.equal(moon.state.count, 0)

        const moonId2 = ghosts.add({ mode: 'counterfactual', epoch })
        moon.clear()
        assert.equal(ghosts.has(moonId2), false, 'clear removes ungrouped moonlight')
        assert.equal(ghosts.has(peerId), true, 'clear preserves grouped peer lease')
    })
})

test('local replay changes the role of a passage, not its geometry or a leased overlay', () => {
    const { ghosts, moon } = makeHost()
    let reads = 0
    const alien = { t0: 0, t1: 1, sample(t) { reads++; return { position: [t,0,0] } } }
    const peer = ghosts.add({ group: 'peer', mode: 'previous-walk', voice: 'peer', epoch: alien })
    const proposal = ghosts.add({ group: 'previous-walk', voice: 'potential', epoch: alien })
    const bend = polylineEpoch([[0,0,0],[1,0,0],[1,100,0]], { durationSec: 1 })
    const id = ghosts.add({ epoch: bend, mode: 'counterfactual', subjectFrameId: 9 })
    assert.equal(moon.baselineRange(), null)
    assert.equal(moon.freeze(), 1)
    assert.equal(reads, 0)
    assert.deepEqual(ghosts.byGroup('peer'), [peer])
    assert.deepEqual(ghosts.byGroup('previous-walk'), [proposal])
    const [saved] = ghosts.sampleSpan(0, 1000, { id })
    assert.equal(saved.pick, null)
    assert.equal(saved.subjectFrameId, null)
    assert.deepEqual(saved.samples.map(s => s.reading.position), [[0,0,0],[1,0,0],[1,100,0]])
    assert.deepEqual(moon.baselineRange(), { t0Ms: 0, t1Ms: 1000 })
})

test('a hand finds exactly its own departure without walking the future or touching another lease', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('hand', fork('hand', 'let P'))
    drive(s)
    const p = host.children.get('P')
    const calls = []
    const add = (group, t0) => s.ghosts.add({ group, subjectFrameId: p.id, mode: 'counterfactual',
        epoch: { t0, t1: t0 + 1, sample(t) { calls.push([group,t]); return { position: [t,0,0] } } } })
    add('peer', 0)
    const id = add(null, 300)
    assert.deepEqual(findStandingOrigin(s, p.id, 0), [300,0,0])
    assert.deepEqual(calls, [[null,300]])
    calls.length = 0
    const capture = captureHandHoldGhosts(s, p, 0)
    assert.deepEqual(capture.standingIds, [id])
    assert.deepEqual(calls, [])
    endHandHoldGhosts(s, capture, { docked: true })
    assert.equal(s.ghosts.ungroupedSize, 0)
    assert.equal(s.ghosts.hasGroup('peer'), true)
})

test('freeze keeps the whole clock and a detached reading even when the position is not a vector', () => {
    const { ghosts, moon } = makeHost()
    let calls = 0
    const epoch = { t0: 0, t1: 650, sample(t) { calls++; return { x: t, v: 1 } } }
    const id = ghosts.add({ epoch, mode: 'retained-suffix', t0Ms: 95000, t1Ms: 600000 })
    assert.equal(moon.freeze(), 1)
    assert.equal(calls, 0)
    assert.deepEqual(moon.baselineRange(), { t0Ms: 95000, t1Ms: 600000 })
    assert.equal(ghosts.sample(500000)[0].reading.x, 500)
    assert.equal(ghosts.has(id), true)
})

test('release promotes the held identity without a disappearance or resurrection after dismissal', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('hand', fork('hand', 'let P'))
    drive(s)
    const p = host.children.get('P')
    const epoch = polylineEpoch([[1,0,0],[2,0,0]])
    const grab = () => captureHandHoldGhosts(s, p, 0, { fallbackSpecs: [{ subjectFrameId: p.id, epoch }] })
    const capture = grab()
    const seen = []
    const off = s.ghosts.watch(() => seen.push(s.ghosts.ungroupedSize))
    const promoted = endHandHoldGhosts(s, capture, { armed: true })
    off()
    assert.deepEqual(seen, [1])
    assert.deepEqual(promoted, capture.holdIds)
    const [reading] = s.ghosts.sample(500)
    assert.deepEqual([reading.mode, reading.voice, reading.pick], ['counterfactual','past','scrub'])
    s.ghosts.dismiss(promoted[0])
    const gone = grab()
    s.ghosts.dismiss(gone.holdIds[0])
    assert.deepEqual(endHandHoldGhosts(s, gone, { armed: true }), [])
    assert.equal(s.ghosts.size, 0)
})

test('a late dock or revert cannot dismiss a passage that has already changed owners', () => {
    const { scheduler, ghosts, moon } = makeHost()
    const epoch = polylineEpoch([[0,0,0],[2,1,0]])
    const id = ghosts.add({ epoch, mode: 'counterfactual' })
    const other = ghosts.add({ epoch, mode: 'counterfactual' })
    const capture = { preserving: true, standingIds: [id,other], holdIds: [] }
    moon.recordHandRelease({ frame: {id: 12}, prePose: {}, armed: true, promoted: [id,other], pendingSeats: [] })
    ghosts.freeze(other, { group: 'peer', voice: 'peer' })
    freezeMoonlightForReplay(scheduler)
    endHandHoldGhosts(scheduler, capture, { docked: true })
    assert.equal(ghosts.size, 2)
    moon.revertPauseComparison()
    assert.equal(ghosts.size, 2)
    assert.equal(ghosts.ungrouped()[0].mode, 'previous-walk')
    assert.deepEqual(ghosts.byGroup('peer'), [other])
})
