import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { createLinearFlow, createScrewFlow } from '../../../assets/js/turtling/flow.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { readCuePalette, resolveColorRgb } from '../../../assets/js/turtling/palette.js'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { collectFlowContinuations } from '../../../assets/js/turtling/hand_ghost.js'
import { makeGhostCue } from '../../../assets/js/turtling/ghost_cue.js'
import { buildWorld, fork } from '../laws/harness.mjs'

const near = (actual, expected, tol = 1e-6) => {
    assert.ok(Math.abs(actual - expected) <= tol, `expected ${actual} ~ ${expected}`)
}

const identity = () => Versor.raw(1, 0, 0, 0)
const turn = () => Versor.raw(Math.SQRT1_2, 0, 0, Math.SQRT1_2)

const seated = () => {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', 'let A\njmp 0'))
    const frame = scheduler.registry.get(host.id)
    return { scheduler, frame }
}

const poseAt = (frame, position, rotation = identity()) => {
    frame.transform.swap(() => ({ position: [...position], rotation }))
}

const outcome = (frame, remainder) => {
    frame._flowOutcome = { split: true, remainder }
}

const linearRemainder = (overrides = {}) => ({
    kind: 'linear',
    from: [0, 0, 0],
    to: [100, 0, 0],
    originFrom: [0, 0, 0],
    cutRotation: identity(),
    rotation: identity(),
    draw: true,
    color: 'gold',
    t1: 1000,
    durationMs: 1000,
    targetId: null,
    coupled: false,
    ...overrides,
})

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

describe('Continuation — the remainder the program will walk when Space is pressed', () => {
    test('a cut records the remainder executor.js will walk, in the body frame', () => {
        const { scheduler, frame } = seated()
        scheduler.launchFlow(createLinearFlow({
            t0: 0, t1: 1000, q0: [0, 0, 0], q1: [100, 0, 0],
            target: frame, owner: frame, color: 'gold', draw: true,
        }))
        scheduler.cutEpochAt(frame, 400)
        const remainder = frame._flowOutcome.remainder
        assert.equal(remainder.kind, 'linear')
        assert.equal(remainder.targetId, frame.id)
        assert.equal(remainder.color, 'gold')
        assert.equal(remainder.coupled, false)
        near(remainder.from[0], 40, 1e-6)
        near(remainder.to[0], 100, 1e-6)
        near(remainder.originFrom[0], 0, 1e-6)
        near(remainder.durationMs, 600, 1e-6)
        assert.ok(remainder.cutRotation)
    })

    test('a bend along the heading keeps the remaining distance, never stretches it', () => {
        const { scheduler, frame } = seated()
        poseAt(frame, [50, 0, 0])
        outcome(frame, linearRemainder({ from: [40, 0, 0], originFrom: [0, 0, 0] }))
        const [continuation] = collectFlowContinuations(scheduler, 500)
        assert.ok(continuation)
        near(continuation.segments[0].from[0], 50, 1e-9)
        near(continuation.segments[0].to[0], 110, 1e-6)
        assert.equal(continuation.color, 'gold')
        near(continuation.endHead.forward[0], 1, 1e-9)
    })

    test('a bend across the heading falls back to the declared destination', () => {
        const { scheduler, frame } = seated()
        poseAt(frame, [50, 0, 0], turn())
        outcome(frame, linearRemainder({ from: [40, 0, 0], originFrom: [0, 0, 0] }))
        const [continuation] = collectFlowContinuations(scheduler, 500)
        near(continuation.segments[0].to[0], 100, 1e-6)
    })

    test('a screw remainder is sampled from the cut pose to its own horizon', () => {
        const { scheduler, frame } = seated()
        poseAt(frame, [10, 0, 0])
        const omega = [0, 0, Math.PI]
        const velocity = [10, 0, 0]
        outcome(frame, {
            kind: 'screw', from: [0, 0, 0], to: [0, 0, 0], originFrom: [0, 0, 0],
            cutRotation: identity(), rotation: identity(), draw: true, color: 'coral',
            t1: 1000, durationMs: 1000, targetId: null, coupled: false,
            omegaBody: omega, vBody: velocity, segments: 12,
        })
        const [continuation] = collectFlowContinuations(scheduler, 500)
        assert.equal(continuation.segments.length, 12)
        assert.equal(continuation.color, 'coral')
        near(continuation.segments[0].from[0], 10, 1e-9)
        const end = continuation.segments[11].to
        assert.ok(Math.hypot(end[0] - 10, end[1]) > 1, 'the screw bends away from a chord')
    })

    test('an untouched cut shows nothing; a pure turn still shows its line', () => {
        const { scheduler, frame } = seated()
        poseAt(frame, [40, 0, 0])
        outcome(frame, linearRemainder({ from: [40, 0, 0], originFrom: [0, 0, 0] }))
        assert.equal(collectFlowContinuations(scheduler, 500).length, 0)

        poseAt(frame, [40, 0, 0], turn())
        assert.equal(collectFlowContinuations(scheduler, 500).length, 1)
    })

    test('a follower bend that never moved the body shows nothing', () => {
        const { scheduler, frame } = seated()
        const follower = scheduler.hotSwapChild('joint', fork('joint', 'let B\njmp 0'))
        poseAt(follower, [30, 30, 0])
        poseAt(frame, [40, 0, 0])
        outcome(frame, linearRemainder({ from: [40, 0, 0], originFrom: [0, 0, 0], targetId: frame.id, coupled: true }))
        assert.equal(collectFlowContinuations(scheduler, 500).length, 0, 'the body decides, not the declarer')
    })

    test('consuming the outcome ends the continuation', () => {
        const { scheduler, frame } = seated()
        poseAt(frame, [50, 0, 0])
        outcome(frame, linearRemainder({ from: [40, 0, 0], originFrom: [0, 0, 0] }))
        assert.equal(collectFlowContinuations(scheduler, 500).length, 1)
        frame._flowOutcome = null
        assert.equal(collectFlowContinuations(scheduler, 500).length, 0)
    })

    test('a dismissed moon never dismisses the pending future', () => {
        const ghosts = createGhostLedger()
        const continuation = {
            frameId: 7,
            color: 'gold',
            segments: [{ from: [0, 0, 0], to: [30, 0, 0] }],
            endHead: { position: [30, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] },
        }
        const cue = makeGhostCue({
            ghosts,
            readContinuations: () => [continuation],
            readClock: () => ({ nowMs: 1000, held: true, continuationRevision: 1 }),
        })
        assert.equal(ghosts.size, 0)
        assert.equal(cue.active(1000), true, 'the warm future needs no ghosts to stand')
        const { ops, sink } = spySink()
        cue.paint({ now: 1000, sink, project: ortho.project, projectPoint: ortho.projectPoint, overlay: { left: 0, top: 0 } })
        const dashed = ops.polylines.filter((p) => p.opts?.dash?.[0] === 6)
        assert.ok(dashed.length >= 1, 'the continuation ribbon is the [6, 4.5] warm dash')
        assert.ok(ops.polys.length >= 1, 'and it arrives with a hollow head')
    })
})

describe('Continuation — ink resolves honestly without a canvas', () => {
    const fallback = [1, 2, 3]
    test('hex and rgb strings resolve, named colours fall back in Node', () => {
        assert.deepEqual(resolveColorRgb('#102030', fallback), [16, 32, 48])
        assert.deepEqual(resolveColorRgb('rgb(10, 20, 30)', fallback), [10, 20, 30])
        assert.deepEqual(resolveColorRgb('rgba(10, 20, 30, 0.5)', fallback), [10, 20, 30])
        assert.deepEqual(resolveColorRgb('gold', fallback), fallback)
        assert.deepEqual(resolveColorRgb('', fallback), fallback)
    })
})

describe('Continuation — the palette is a living reading of the variables', () => {
    test('a CSS variable edit and a second root both defeat the cache', () => {
        const priorDocument = globalThis.document
        const priorStyles = globalThis.getComputedStyle
        const vars = {
            '--helios-sun': '#aa0000',
            '--helios-moon': '#00bb00',
            '--ack-ink': '#0000cc',
            '--helios-ink': '#111111',
        }
        const rootA = { getAttribute: () => 'light' }
        const rootB = { getAttribute: () => 'light' }
        globalThis.document = { documentElement: rootA, createElement: () => ({ getContext: () => null }) }
        globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => vars[name] ?? '' })
        try {
            assert.deepEqual(readCuePalette(rootA).sunRgb, [170, 0, 0])
            vars['--helios-sun'] = '#0000aa'
            assert.deepEqual(readCuePalette(rootA).sunRgb, [0, 0, 170], 'a variable edit is never stale')
            assert.deepEqual(readCuePalette(rootB).sunRgb, [0, 0, 170])
            vars['--helios-sun'] = '#00aa00'
            assert.deepEqual(readCuePalette(rootB).sunRgb, [0, 170, 0], 'each root reads its own time')
            vars['--helios-sun'] = '#aa0000'
            assert.deepEqual(readCuePalette(rootA).sunRgb, [170, 0, 0], 'switching roots never returns the other cache')
        } finally {
            if (priorDocument === undefined) delete globalThis.document
            else globalThis.document = priorDocument
            if (priorStyles === undefined) delete globalThis.getComputedStyle
            else globalThis.getComputedStyle = priorStyles
        }
    })
})

describe('Continuation — the focus is part of the cache key', () => {
    test('changing only the focus frame reaches the continuation reader', () => {
        const ghosts = createGhostLedger()
        const calls = []
        let focus = 6
        const cue = makeGhostCue({
            ghosts,
            readContinuations: (frameId) => { calls.push(frameId); return [] },
            readClock: () => ({
                nowMs: 1000,
                held: true,
                motionRevision: 1,
                continuationRevision: 1,
                focusFrameId: focus,
            }),
        })
        cue.active(1000)
        cue.active(1000)
        focus = 3
        cue.active(1000)
        assert.deepEqual(calls, [6, 3], 'an unchanged frame is cached; a new focus is read')
    })
})
