import test from 'node:test'
import assert from 'node:assert/strict'
import { TraceBuilder } from '../../../assets/js/turtling/trace_builder.js'
import { dyadicUnits } from '../../../assets/js/turtling/mafs/dyadic.js'
import {
    coldScan, liveCursor, pinCard, equalGaps, equalRatios, strictlyIncreasing, EXACT, RELATIVE,
} from '../../../assets/js/challenge/first_three_visits.js'

const scalarMark = at => ({ at, bParam: Number.isFinite(at[0]) ? { num: dyadicUnits(at[0]), den: dyadicUnits(32) } : null })
const closed = xs => ({ status: 'closed', units: 'paper-units', marks: xs.map(x => scalarMark([x, 0, 0])) })
const pair = (status, reason) => (fn, xs, policy) => {
    const found = fn(xs, policy)
    assert.equal(found.status, status)
    assert.equal(found.reason, reason)
    return found
}
const holds = pair('holds', null)
const misses = pair('misses', null)

test('exact misses the shifted spiral and relative holds it without touching the marks', () => {
    const marks = [{ at: [6.267949192431124, 8.881784197001252e-16, 0] }, { at: [10.267949192431121, 8.881784197001252e-16, 0] }, { at: [14.267949192431114, 1.7763568394002505e-15, 0] }].map(m => scalarMark(m.at))
    const extraction = { status: 'closed', units: 'paper-units', marks }
    const before = marks.map((m) => [...m.at])
    const exact = equalGaps(extraction, EXACT)
    const relative = equalGaps(extraction, RELATIVE)
    assert.equal(exact.status, 'misses')
    assert.equal(relative.status, 'holds')
    assert.equal(exact.measurement.residual, relative.measurement.residual)
    assert.ok(Math.abs(exact.measurement.residual) < 1e-12)
    assert.equal(exact.policy, EXACT)
    assert.equal(relative.policy, RELATIVE)
    assert.deepEqual(marks.map((m) => [...m.at]), before)
    assert.equal(Object.isFrozen(exact.measurement.values), true)
    assert.throws(() => { exact.measurement.values.push(0) })
})

test('rounded gaps do not prove exact affine balance', () => {
    const walk = closed([Number.MIN_VALUE, 16, 32])
    const exact = equalGaps(walk, EXACT)
    assert.equal(exact.status, 'misses')
    assert.deepEqual(exact.measurement, { values: [16, 16], residual: Number.MIN_VALUE, scale: 32 })
    assert.equal(equalGaps(walk, RELATIVE).status, 'holds')
    assert.equal(equalGaps(closed([1, 1, 2]), { kind: 'relative', rel: Number.MAX_VALUE, abs: 0 }).reason, 'non-finite')
})

test('equal rounded ratios are not exact equal factors', () => {
    const walk = closed([1, 1 + 2 ** -52, 1 + 2 ** -51])
    const exact = equalRatios(walk, EXACT)
    assert.equal(exact.measurement.values[0], exact.measurement.values[1])
    assert.equal(exact.status, 'misses')
    assert.equal(equalRatios(walk, RELATIVE).status, 'holds')
    assert.equal(equalRatios(closed([Number.MIN_VALUE, 8, 12]), EXACT).reason, 'non-finite')
})

test('a tiny unequal spiral misses and a large noisy one holds only inside its own scale', () => {
    const tiny = equalGaps(closed([1e-10, 2e-10, 4e-10]), RELATIVE)
    assert.equal(tiny.status, 'misses')
    assert.ok(Math.abs(tiny.measurement.residual) > tiny.policy.rel * tiny.measurement.scale)

    const noisy = [1e7, 2e7, 3e7 + 1e-5]
    const residual = (noisy[2] - noisy[1]) - (noisy[1] - noisy[0])
    const large = equalGaps(closed(noisy), RELATIVE)
    const exact = equalGaps(closed(noisy), EXACT)
    assert.equal(large.status, 'holds')
    assert.equal(exact.status, 'misses')
    assert.equal(large.measurement.residual, residual)
    assert.equal(exact.measurement.residual, residual)

    const drift = equalGaps(closed([4, 8, 12.001]), RELATIVE)
    assert.equal(drift.status, 'misses')
    assert.equal(drift.measurement.residual, (12.001 - 8) - (8 - 4))
    assert.ok(Math.abs(drift.measurement.residual - 0.001) < 1e-12)
})

test('a zero radius, a stall and a flat circle answer on each axis separately', () => {
    const fromZero = closed([0, 4, 8])
    assert.equal(equalGaps(fromZero).status, 'holds')
    assert.equal(equalRatios(fromZero).status, 'unavailable')
    assert.equal(equalRatios(fromZero).reason, 'zero-radius')
    assert.equal(equalRatios(fromZero).measurement, null)
    assert.equal(strictlyIncreasing(fromZero).status, 'holds')

    const stall = closed([4, 8, 8])
    const gaps = misses(equalGaps, stall)
    const ratios = misses(equalRatios, stall)
    const steps = misses(strictlyIncreasing, stall)
    assert.equal(gaps.measurement.residual, -4)
    assert.equal(ratios.measurement.residual, -1)
    assert.equal(steps.measurement.residual, 0)
    assert.equal(strictlyIncreasing(stall, { kind: 'relative', rel: 1, abs: 1 }).status, 'misses')

    const circle = closed([4, 4, 4])
    assert.equal(equalGaps(circle).status, 'holds')
    assert.equal(equalRatios(circle).status, 'holds')
    assert.equal(strictlyIncreasing(circle).status, 'misses')
    assert.equal(equalGaps(closed([12, 8, 4])).status, 'holds')
    assert.equal(strictlyIncreasing(closed([12, 8, 4])).status, 'misses')
})

test('an open prefix, a sealed prefix, an overlap and an overflow are four judgments', () => {
    const visit = (x) => {
        const b = new TraceBuilder()
        b.recordSegment([x, 1, 0], [x, -1, 0], true)
        return b
    }
    const two = new TraceBuilder()
    two.recordSegment([4, 1, 0], [4, -1, 0], true)
    two.recordPlace([8, 1, 0])
    two.recordSegment([8, 1, 0], [8, -1, 0], true)
    const open = coldScan({ ...two.seal('open'), frameId: 'coil', runIncarnation: 1, commitSeq: 1 })
    const sealed = coldScan({ ...two.seal('sealed'), frameId: 'coil', runIncarnation: 1, commitSeq: 2 })
    assert.equal(open.status, 'waiting')
    assert.equal(sealed.status, 'insufficient-visits')
    assert.equal(equalGaps(open).status, 'waiting')
    assert.equal(equalGaps(open).reason, 'open-prefix')
    assert.equal(equalGaps(sealed).status, 'unavailable')
    assert.equal(equalGaps(sealed).reason, 'insufficient-visits')
    assert.equal(equalGaps(open).measurement, null)
    assert.equal(equalGaps(sealed).measurement, null)

    const overlapped = new TraceBuilder()
    overlapped.recordSegment([0, 0, 0], [8, 0, 0], true)
    overlapped.recordSegment([4, 1, 0], [4, -1, 0], false)
    const overlap = coldScan({ ...overlapped.seal('sealed'), frameId: 'coil', runIncarnation: 1, commitSeq: 3 })
    assert.equal(overlap.status, 'undetermined')
    assert.equal(overlap.cause, 'overlap')
    assert.equal(equalGaps(overlap).reason, 'overlap')

    const short = new TraceBuilder(2)
    short.recordSegment([4, 1, 0], [4, -1, 0], true)
    short.recordPlace([8, 1, 0])
    short.recordSegment([8, 1, 0], [8, -1, 0], true)
    const overflow = coldScan({ ...short.seal('sealed'), frameId: 'coil', runIncarnation: 1, commitSeq: 4 })
    assert.equal(overflow.status, 'trace-overflow')
    assert.equal(equalRatios(overflow).reason, 'trace-overflow')
    assert.notEqual(equalGaps(open).reason, equalGaps(sealed).reason)
    assert.notEqual(equalGaps(sealed).reason, equalGaps(overlap).reason)
    assert.notEqual(equalGaps(overlap).reason, equalRatios(overflow).reason)
    assert.equal(visit(4).pointCount, 2)
})

test('a bad radius or a bad policy is not a geometric miss', () => {
    const broken = closed([4, NaN, 8])
    assert.equal(equalGaps(broken).reason, 'non-finite')
    assert.equal(equalRatios(closed([4, Infinity, 8])).reason, 'non-finite')
    assert.equal(equalGaps(closed([4, 8, 12]), { kind: 'relative', rel: -1, abs: 0 }).reason, 'policy')
    assert.equal(equalGaps(closed([4, 8, 12]), { kind: 'wish' }).reason, 'policy')
    assert.equal(equalGaps({ status: 'undetermined', cause: 'unresolved', marks: [] }).reason, 'unresolved')
    assert.equal(equalGaps({ status: 'missing-prefix', marks: [] }).reason, 'missing-prefix')
    assert.equal(equalGaps({ status: 'faulted', marks: [] }).reason, 'faulted')
    const extra = closed([4, 8, 12, 100])
    extra.marks.push({ at: [100, 0, 0] })
    assert.equal(equalGaps(extra).status, 'holds')
    assert.equal(equalGaps(extra).measurement.residual, 0)
})

const zigzag = [[0, -1], [1, 2], [0, 2], [1, -1], [1, 2]]
const visitWalk = (place = (x, y) => [x, y, 0]) => {
    const b = new TraceBuilder(), points = zigzag.map(([x, y]) => place(x, y))
    for (let i = 1; i < points.length; i++) b.recordSegment(points[i - 1], points[i], true)
    return b
}
const cut = (b, commitSeq, runIncarnation = 1) => Object.freeze({ ...b.seal(), frameId: 'coil', commitSeq, runIncarnation })

test('exact visits, not rounded places, decide gaps on the paper ruler', () => {
    const reading = coldScan(cut(visitWalk(), 1))
    const { marks } = reading
    assert.deepEqual(marks.map(m => m.at[0]), [1 / 3, 2 / 3, 1])
    assert.notEqual(marks[1].at[0] - marks[0].at[0], marks[2].at[0] - marks[1].at[0])
    assert.equal(reading.units, 'paper-units')
    assert.deepEqual(holds(equalGaps, reading, EXACT).measurement, { values: [1 / 3, 1 / 3], residual: 0, scale: 1 })
    misses(equalRatios, reading, EXACT)
    holds(strictlyIncreasing, reading, EXACT)
    const displayOnly = { ...reading, marks: marks.map(({ at }) => ({ at })) }
    pair('unavailable', 'non-finite')(equalGaps, displayOnly, EXACT)
})

test('strict order survives two distinct visits rounding to the same place', () => {
    const b = new TraceBuilder()
    const points = [[7, 1, 0], [8, -Number.MIN_VALUE, 0], [9, 1, 0], [10, -1, 0]]
    for (let i = 1; i < points.length; i++) b.recordSegment(points[i - 1], points[i], true)
    const reading = coldScan(cut(b, 1))
    assert.deepEqual(reading.marks[0].at, reading.marks[1].at)
    holds(strictlyIncreasing, reading, EXACT)
})

test('a same-side tangency is one visit, not a claim of transverse crossing', () => {
    const b = new TraceBuilder(), touch = [2, 0, 0]
    b.recordSegment([1, 1, 0], touch, true)
    b.recordSegment(touch, [3, 1, 0], true)
    const reading = coldScan(cut(b, 1))
    assert.deepEqual(reading.marks.map(m => m.at), [touch])
    assert.equal(reading.status, 'waiting')
})

test('an owned, oblique 3D ruler reads sign-normalized exact parameters in ray fractions', () => {
    const place = (x, y) => [10 - x, 5 + 2 * x, 3 + y]
    const ray = { from: place(0, 0), to: place(2, 0) }
    const c = liveCursor(ray)
    ray.from[0] = 0
    const reading = c.update(cut(visitWalk(place), 1))
    assert.equal(reading.units, 'ray-fraction')
    assert.deepEqual(reading.provenance.ray, { from: place(0, 0), to: place(2, 0) })
    assert.ok(Object.isFrozen(reading.provenance.ray.from))
    reading.marks.forEach(({ bParam: { num, den } }, i) => {
        assert.ok(den > 0n)
        assert.equal(num * 6n, BigInt(i + 1) * den)
    })
    assert.deepEqual(holds(equalGaps, reading, EXACT).measurement, { values: [1 / 6, 1 / 6], residual: 0, scale: 1 / 2 })
    holds(equalGaps, reading, RELATIVE)
    misses(equalRatios, reading, EXACT)
    holds(strictlyIncreasing, reading, EXACT)
    pair('unavailable', 'physical-gap-units-required')(equalGaps, reading, { ...RELATIVE, abs: 0.1 })
    holds(equalRatios, reading, { ...RELATIVE, abs: 0.5 })
})

test('an invalid ray cannot wait for visits', () => {
    const r = cut(new TraceBuilder(), 1)
    for (const ray of [{ from: [1, 2, 3], to: [1, 2, 3] }, { from: [1, 2, 3], to: [Infinity, 4, 5] }, null]) {
        const c = liveCursor(ray), reading = c.update(r)
        assert.equal(c.extractionSteps, 0)
        assert.equal(reading.status, 'undetermined')
        pair('unavailable', 'invalid-ray')(equalGaps, reading, EXACT)
    }
})

test('a pin owns the exact captured cut, not an old prefix or an equal-looking root', () => {
    const b = visitWalk(), c = liveCursor(), original = cut(b, 1)
    const reading = c.update(original), card = pinCard(original, reading)
    assert.equal(card.extraction, reading)
    assert.equal(pinCard({ ...original }, reading), null)
    assert.equal(pinCard(original, { ...reading }), null)
    const later = cut(b, 2), work = c.extractionSteps
    assert.equal(pinCard(later, reading), null)
    const refreshed = c.update(later)
    assert.equal(c.extractionSteps, work)
    assert.equal(refreshed.marks[0], reading.marks[0])
    assert.equal(pinCard(later, refreshed).pinnedAtSeq, 2)
    const reincarnated = cut(visitWalk(), 3, 2), current = c.update(reincarnated)
    assert.equal(c.update(original), current)
    assert.equal(pinCard(reincarnated, reading), null)
    assert.equal(card.traceRoot, original)
    holds(equalGaps, card.extraction, EXACT)
})
