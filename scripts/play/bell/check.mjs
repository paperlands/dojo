import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rational as r } from '../../../assets/js/turtling/mafs/rational.js'
import { buildWorld, fork, worldPaths } from '../../../test/js/laws/harness.mjs'
import { STOPS, createBellWorld, strikesBetween } from './model.mjs'

const rungSource = readFileSync(new URL('../rungs/two-beats.plang', import.meta.url), 'utf8')
const world = createBellWorld(rungSource)

test('two-beats.plang runs cleanly and reaches the exact turnaround (65, -65)', () => {
    const scheduler = buildWorld({ clock: () => 0, capacity: 512, breathEvery: 128, strokeMax: 64 })
    const host = scheduler.hotSwapChild('host', fork('host', rungSource))
    let now = 0, strokes = 0, reachedTurnaround = false
    for (let i = 0; i < 400; i++) {
        scheduler.tick(now += 100)
        for (const frame of scheduler.registry.values()) {
            for (const stroke of worldPaths(frame, frame.channel.drain(), scheduler.lastTickTime)) {
                strokes++
                if (stroke.points.some(([x, y]) => Math.abs(x - 65) < 1e-6 && Math.abs(y + 65) < 1e-6)) {
                    reachedTurnaround = true
                }
            }
        }
        assert.deepEqual(scheduler.errors, [])
        if (scheduler.done) break
    }
    assert.equal(scheduler.done, true)
    assert.ok(strokes > 0)
    assert.equal(reachedTurnaround, true)
    assert.ok(host.children.has('bell'))
})

test('every stop k=2..8 gives exact reciprocal visits via pullback and coalesces at turnaround', () => {
    for (const k of STOPS) {
        const obs = world.observe({ k })
        const expected = k === 8 ? [r(1n)] : [r(BigInt(k), 8n), r(8n, BigInt(k))]
        assert.deepEqual(obs.visits.map(v => v.input), expected)
        for (const visit of obs.visits) assert.deepEqual(visit.place, obs.bellPlace)
    }
})

test('clock-space crossings avoid ULP drift, work in both directions, and never fire at rest', () => {
    for (const k of STOPS) {
        const fwd = world.walkStrikes({ k })
        const rev = world.walkStrikes({ k }, { reverse: true })
        assert.deepEqual(fwd.strikes.map(s => s.input), fwd.state.visits.map(v => v.input))
        assert.deepEqual(rev.strikes.map(s => s.input), [...fwd.state.visits.map(v => v.input)].reverse())
        assert.deepEqual(strikesBetween(0, 0, fwd.state.visits), [])
        assert.deepEqual(strikesBetween(1, 1, fwd.state.visits), [])
        for (const visit of fwd.state.visits) {
            if (visit.u > 0) {
                assert.deepEqual(strikesBetween(0, visit.u, fwd.state.visits).at(-1)?.input, visit.input)
                assert.deepEqual(strikesBetween(visit.u, 1, fwd.state.visits).some(v => v.label === visit.label), false)
            }
            if (visit.u < 1) {
                assert.deepEqual(strikesBetween(1, visit.u, fwd.state.visits).at(-1)?.input, visit.input)
                assert.deepEqual(strikesBetween(visit.u, 0, fwd.state.visits).some(v => v.label === visit.label), false)
            }
        }
    }
})

test('placeAt follows the authored rung rule rather than a hardcoded JS formula', () => {
    const doubled = rungSource.replace('fn w(t) (t/(1+t^2))', 'fn w(t) (2*t/(1+t^2))')
    const alt = createBellWorld(doubled)
    const obs = alt.observe({ k: 4 })
    assert.deepEqual(alt.placeAt(0.5).map(x => Number(x.toFixed(9))), obs.bellPoint.map(x => Number(x.toFixed(9))))
    assert.deepEqual(obs.bellPoint, [0.8, -0.6])
})

test('muting one visit leaves the bell in place, rings the other, and keeps the hollow cut on its input', () => {
    const muted = world.walkStrikes({ k: 4, cuts: [r(2n)] })
    assert.deepEqual(muted.state.bellPlace, world.stopPlace(4))
    assert.deepEqual(muted.strikes.map(s => s.label), ['1/2'])
    assert.equal(muted.state.excluded.length, 1)
    assert.equal(muted.state.excluded[0].label, '2')
    assert.equal(muted.state.excluded[0].silencesBell, true)

    const moved = world.walkStrikes({ k: 5, cuts: [r(2n)] })
    assert.deepEqual(moved.strikes.map(s => s.label), ['5/8', '8/5'])
    assert.equal(moved.state.excluded[0].label, '2')
    assert.equal(moved.state.excluded[0].silencesBell, false)

    const silentTurn = world.walkStrikes({ k: 8, cuts: [r(1n)] })
    assert.deepEqual(silentTurn.state.bellPlace, world.stopPlace(8))
    assert.deepEqual(silentTurn.strikes, [])
    assert.equal(silentTurn.state.excluded[0].silencesBell, true)

    const bothMuted = world.walkStrikes({ k: 4, cuts: [r(1n, 2n), r(2n)] })
    assert.deepEqual(bothMuted.state.bellPlace, world.stopPlace(4))
    assert.deepEqual(bothMuted.strikes, [])
    assert.deepEqual(bothMuted.state.excluded.map(e => e.label), ['1/2', '2'])
})
