import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RAIL_CENTER, RAIL_LABEL_COUNT, RAIL_WIDTH, railEdgeRate, railLabel, railLayout, railLimitMs, railMsAt, railScale, snapOrigin } from '../../../assets/js/nerve/sill-rail.js'

const tickAt = (layout, ms) => layout.ticks.find(tick => tick.ms === ms)?.x

test('the pause origin stays reachable after clearing the baseline on a shorter walk', () => {
    const r = { phase: 'paused', pinMs: 200, endMs: 500, originMs: 2800.125 }
    assert.equal(railLimitMs(r), r.originMs)
    const layout = railLayout(r, null)
    assert.ok(layout.originX > layout.endX && layout.originX <= RAIL_WIDTH)
    assert.equal(railLayout({ ...r, pinMs: r.originMs }, null).originX, null)
    assert.equal(railLayout({ ...r, phase: 'running' }, null).originX, null)
    assert.equal(snapOrigin(940, 1000, 20), 1000)
    assert.equal(snapOrigin(939, 1000, 20), 939)
    assert.equal(snapOrigin(1, 0, 5), 0)
    assert.equal(snapOrigin(1, null, 5), 1)
})
test('the same time mark slides under the fixed center in equal proportion to elapsed time', () => {
    const scale = railScale({ tMs: 2000 })
    assert.equal(tickAt(railLayout({ tMs: 1750 }, null, scale), 2000), RAIL_CENTER + 11)
    assert.equal(tickAt(railLayout({ tMs: 2000 }, null, scale), 2000), RAIL_CENTER)
    assert.equal(tickAt(railLayout({ tMs: 2250 }, null, scale), 2000), RAIL_CENTER - 11)
    assert.equal(railMsAt(RAIL_CENTER - 11, 2250, scale), 2000)
    assert.equal(railMsAt(RAIL_CENTER + 11, 1750, scale), 2000)
})

test('scale takes its units from the selected time, known end, and reference extent', () => {
    const short = railScale({ tMs: 90, endMs: 300 })
    const minute = railScale({ tMs: 90, baseline: { t0Ms: 0, t1Ms: 60_000 } })
    const hour = railScale({ tMs: 0, pinMs: 3_600_000 })
    assert.deepEqual([short.majorMs, short.minorMs], [200, 50])
    assert.deepEqual([minute.majorMs, minute.minorMs], [30_000, 5000])
    assert.deepEqual([hour.majorMs, hour.minorMs], [1_800_000, 300_000])
    assert.equal(railMsAt(RAIL_CENTER + 44, 0, short), 200)
    assert.equal(railMsAt(RAIL_CENTER + 44, 0, minute), 30_000)
    assert.equal(railMsAt(RAIL_CENTER + 44, 0, hour), 1_800_000)
    assert.deepEqual([0, 200, 2000, 90_000, 3_600_000, 5_400_000].map(railLabel), ['0s', '0.2s', '2s', '1:30', '1h', '1h30'])
})

test('the ruler starts at zero and only generates visible marks even far in the future', () => {
    const scale = railScale({ tMs: 0 })
    const start = railLayout({ tMs: 0 })
    assert.equal(start.trackStart, RAIL_CENTER)
    assert.equal(start.ticks[0].ms, 0)
    assert.equal(railMsAt(0, 0, scale), 0)

    const hour = railLayout({ tMs: 3_600_000 })
    assert.ok(hour.ticks.length <= 25)
    assert.ok(hour.ticks.filter(tick => tick.major).length <= RAIL_LABEL_COUNT)
    assert.equal(tickAt(hour, 3_600_000), RAIL_CENTER)
    assert.ok(hour.ticks.some(tick => tick.ms > 3_600_000))

    const traveled = railLayout({ tMs: 3_600_000 }, null, scale)
    assert.equal(traveled.trackStart, 0)
    assert.equal(tickAt(traveled, 3_600_000), RAIL_CENTER)
    assert.ok(traveled.ticks.length <= 25)
})

test('the end, baseline and hover stay in their own time when the center follows a request past the end', () => {
    const r = { tMs: 900, pinMs: 1800, endMs: 900, baseline: { t0Ms: 0, t1Ms: 2000 } }
    const scale = railScale(r)
    const near = railLayout(r, 1900, scale)
    assert.equal(near.beyondEnd, true)
    assert.equal(near.endX, 48.4)
    assert.equal(near.hoverX, 92.4)
    assert.deepEqual(near.baselineSpan, { x0: 8.8, x1: 96.8 })
    assert.equal(near.trackEnd, 96.8, 'the longer reference is still visible')

    const far = railLayout({ ...r, pinMs: 10_000 }, 2000, scale)
    assert.equal(far.beyondEnd, true)
    assert.equal(far.endX, null)
    assert.equal(far.hoverX, null)
    assert.equal(far.baselineSpan, null)
    assert.equal(far.trackEnd, 0, 'no playable or reference range is in the locked window')
    assert.deepEqual(far.ticks, [])
    assert.deepEqual(railLayout({ tMs: 2500, baseline: { t0Ms: 0, t1Ms: 9000 } }, null, scale).baselineSpan, { x0: 0, x1: RAIL_WIDTH })
})

test('the ruler has no marks or hover beyond a measured finish unless there is a longer reference', () => {
    const end = 100_000 / 24
    const r = { tMs: end, endMs: end }
    const layout = railLayout(r, 5000)
    assert.equal(layout.trackEnd, RAIL_CENTER)
    assert.equal(layout.endX, RAIL_CENTER)
    assert.equal(layout.hoverX, null)
    assert.ok(layout.ticks.every(tick => tick.ms <= end))
    const compared = railLayout({ ...r, baseline: { t0Ms: 0, t1Ms: 5000 } }, 5000)
    assert.ok(compared.trackEnd > RAIL_CENTER)
    assert.equal(compared.hoverX, compared.trackEnd)
    assert.ok(compared.ticks.every(tick => tick.ms <= 5000))
})

test('holding nearer an edge smoothly increases travel rate in the direction of the drag', () => {
    assert.equal(railEdgeRate(RAIL_CENTER), 0)
    assert.ok(railEdgeRate(0) > railEdgeRate(16) && railEdgeRate(16) > 0)
    assert.ok(railEdgeRate(RAIL_WIDTH) < railEdgeRate(RAIL_WIDTH - 16) && railEdgeRate(RAIL_WIDTH - 16) < 0)
})
