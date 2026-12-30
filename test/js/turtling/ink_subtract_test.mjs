import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createInkCoverage } from '../../../assets/js/turtling/ink_subtract.js'

const seg = (a, b) => [a, b]

describe('ink_subtract — 3D canonical line-class coverage subtraction', () => {
    test('subtracts identical, reversed, partial, and multi-piece collinear segments accurately', () => {
        const cov = createInkCoverage([
            seg([0, 0, 0], [30, 0, 0]),
            seg([100, 0, 0], [70, 0, 0]),
        ])
        assert.deepEqual(cov.subtractSegment([0, 0, 0], [30, 0, 0]), [])
        assert.deepEqual(cov.subtractSegment([30, 0, 0], [0, 0, 0]), [])
        assert.deepEqual(cov.subtractSegment([10, 0, 0], [20, 0, 0]), [])

        const gap = cov.subtractSegment([0, 0, 0], [100, 0, 0])
        assert.equal(gap.length, 1)
        assert.ok(Math.abs(gap[0][0] - 0.3) < 1e-6)
        assert.ok(Math.abs(gap[0][1] - 0.7) < 1e-6)

        const bothSides = createInkCoverage([seg([25, 0, 0], [75, 0, 0])])
            .subtractSegment([0, 0, 0], [100, 0, 0])
        assert.equal(bothSides.length, 2)
        assert.ok(Math.abs(bothSides[0][0] - 0) < 1e-6 && Math.abs(bothSides[0][1] - 0.25) < 1e-6)
        assert.ok(Math.abs(bothSides[1][0] - 0.75) < 1e-6 && Math.abs(bothSides[1][1] - 1) < 1e-6)
    })

    test('handles float32 round-trip precision at large coordinates without masking real edits or off-plane crossings', () => {
        const f32 = (v) => Math.fround(v)
        const a = [10000.123456, -8421.654321, 321.111111]
        const b = [10090.987654, -8310.222222, 412.777777]
        const live = [seg(a.map(f32), b.map(f32))]
        const cov = createInkCoverage(live)

        assert.deepEqual(cov.subtractSegment(a, b), [], 'float32 round-trip of identical stroke is masked')

        const tinyEdit = createInkCoverage([seg([0, 0, 0], [100, 0, 0])])
            .subtractSegment([0, 0.02, 0], [100, 0.02, 0])
        assert.deepEqual(tinyEdit, [[0, 1]], 'parallel 0.02 offset is NOT falsely masked')

        const diffZ = createInkCoverage([seg([0, 0, 0], [100, 0, 0])])
            .subtractSegment([0, 0, 0.5], [100, 0, 0.5])
        assert.deepEqual(diffZ, [[0, 1]], 'z-separated stroke is NOT falsely masked')

        const crossing = createInkCoverage([seg([50, -50, 0], [50, 50, 0])])
            .subtractSegment([0, 0, 0], [100, 0, 0])
        assert.deepEqual(crossing, [[0, 1]], 'perpendicular crossing does not erase collinear stroke')
    })

    test('canonicalizes hemisphere direction-reversal boundaries without missing antiparallel directions', () => {
        const cases = [
            [[0, 0, 0], [100, 1e-6, 0]],
            [[0, 0, 0], [1e-6, 100, 0]],
            [[0, 0, 0], [0, 1e-6, 100]],
            [[0, 0, 0], [70, -70, 1e-6]],
            [[0, 0, 0], [-70, 70, -1e-6]],
        ]
        for (const [a, b] of cases) {
            const cov = createInkCoverage([seg(a, b)])
            assert.deepEqual(cov.subtractSegment(b, a), [], `antiparallel match failed for ${JSON.stringify(b)}`)
            assert.deepEqual(cov.subtractSegment(a, b), [], `exact match failed for ${JSON.stringify(b)}`)
        }
    })

    test('5,000 overlapping retraces on one line merge cleanly and query quickly', () => {
        const live = []
        for (let i = 0; i < 5000; i++) {
            const x0 = (i % 50) * 1.5
            live.push(seg([x0, 0, 0], [x0 + 25, 0, 0]))
        }
        const t0 = performance.now()
        const cov = createInkCoverage(live)
        const rem = cov.subtractSegment([0, 0, 0], [120, 0, 0])
        const elapsed = performance.now() - t0
        assert.equal(rem.length, 1)
        assert.ok(Math.abs(rem[0][0] - (98.5 / 120)) < 1e-4, `expected tail starting at 98.5, got ${rem[0][0] * 120}`)
        assert.ok(Math.abs(rem[0][1] - 1) < 1e-6)
        assert.ok(elapsed < 250, `5,000 retraces should finish quickly, took ${elapsed.toFixed(1)}ms`)
    })

    test('large coordinates preserve real z-offsets and 0.01 extension slivers while matching far-from-origin short float32 strokes', () => {
        // Finding 3: translation in X must not hide a z=0.02 edit or a 0.01 length extension
        const covFar = createInkCoverage([seg([10000, 0, 0], [10100, 0, 0])])
        assert.deepEqual(
            covFar.subtractSegment([10000, 0, 0.02], [10100, 0, 0.02]),
            [[0, 1]],
            'z=0.02 edit at x=10000 is not erased by x-scale tolerance',
        )
        const extended = covFar.subtractSegment([10000, 0, 0], [10100.01, 0, 0])
        assert.equal(extended.length, 1, '0.01 extension tail at x=10100 survives')
        assert.ok(Math.abs(extended[0][0] * 100.01 - 100) < 1e-3)
        assert.ok(Math.abs(extended[0][1] - 1) < 1e-6)

        // Finding 4: short float32-rounded stroke far from origin matches both exact and super-segment
        const a = [10000, 10000, 0]
        const b = [10001, 10000.1, 0]
        const covShort = createInkCoverage([seg(a.map(Math.fround), b.map(Math.fround))])
        assert.deepEqual(covShort.subtractSegment(a, b), [], 'short far-from-origin float32 stroke matches cleanly')
        const superRem = covShort.subtractSegment(a, [10002, 10000.2, 0])
        assert.equal(superRem.length, 1, 'short far-from-origin float32 stroke subtracts prefix from super-segment')
        assert.ok(Math.abs(superRem[0][0] - 0.5) < 1e-2 && Math.abs(superRem[0][1] - 1) < 1e-6)
    })

    test('subdivided float32 diagonals subtract without cross-axis projection failure and 2000 translated parallel partials stay fast', () => {
        const F = (p) => p.map(Math.fround)
        const a = [10000.12345, 1, 0]
        const m = [10005.24645, 6, 0]
        const b = [10010.36945, 11, 0]

        const covHalf = createInkCoverage([seg(F(a), F(m))])
        const remHalf = covHalf.subtractSegment(a, b)
        assert.equal(remHalf.length, 1, 'half-covered float32 diagonal leaves uncovered second half')
        assert.ok(Math.abs(remHalf[0][0] - 0.5) < 1e-3 && Math.abs(remHalf[0][1] - 1) < 1e-6)

        const covBoth = createInkCoverage([seg(F(a), F(m)), seg(F(m), F(b))])
        assert.deepEqual(covBoth.subtractSegment(a, b), [], 'two float32 diagonal halves fully cover the whole diagonal')

        // 2000 translated dense parallel partials must avoid quadratic radial scans
        const live = []
        for (let i = 0; i < 2000; i++) live.push(seg([10000, i, 0], [10001, i, 0]))
        const t0 = performance.now()
        const cov = createInkCoverage(live)
        for (let i = 0; i < 2000; i++) {
            const rem = cov.subtractSegment([10000, i, 0], [10002, i, 0])
            assert.equal(rem.length, 1)
            assert.ok(Math.abs(rem[0][0] - 0.5) < 1e-3 && Math.abs(rem[0][1] - 1) < 1e-6)
        }
        const elapsedMs = performance.now() - t0
        assert.ok(elapsedMs < 250, `2000 translated parallel partials should stay linear and fast, took ${elapsedMs.toFixed(1)}ms`)
    })

    test('z<0 y-sign seam stays continuous across split segments and 2000 cylindrical parallel lines do not collide', () => {
        // Former octahedral fold seam at z<0, y=0
        const covSeam = createInkCoverage([
            seg([0, 1, 0], [5, 1, -5]),
            seg([5, 1, -5], [10, 1, -10]),
        ])
        assert.deepEqual(
            covSeam.subtractSegment([0, 1, 0], [10, 0.99999999, -10]),
            [],
            'split live segments at z<0 y=0 must fully cover perturbed collinear query',
        )
        const covSeamX = createInkCoverage([
            seg([1, 0, 0], [1, 5, -5]),
            seg([1, 5, -5], [1, 10, -10]),
        ])
        assert.deepEqual(
            covSeamX.subtractSegment([1, 0, 0], [0.99999999, 10, -10]),
            [],
            'split live segments at z<0 x=0 must fully cover perturbed collinear query',
        )

        // 2000 parallel lines on a cylinder of radius 100 must not collapse onto one scalar radius
        const cylLive = []
        const cylQuery = []
        for (let i = 0; i < 2000; i++) {
            const theta = (2 * Math.PI * i) / 2000
            const y = 100 * Math.cos(theta)
            const z = 100 * Math.sin(theta)
            cylLive.push(seg([0, y, z], [10, y, z]))
            cylQuery.push([[0, y, z], [20, y, z]])
        }
        const t0 = performance.now()
        const covCyl = createInkCoverage(cylLive)
        for (let i = 0; i < cylQuery.length; i++) {
            const rem = covCyl.subtractSegment(cylQuery[i][0], cylQuery[i][1])
            assert.equal(rem.length, 1)
            assert.ok(Math.abs(rem[0][0] - 0.5) < 1e-3 && Math.abs(rem[0][1] - 1) < 1e-6)
        }
        const elapsedMs = performance.now() - t0
        assert.ok(elapsedMs < 200, `2000 parallel cylindrical lines should stay fast, took ${elapsedMs.toFixed(1)}ms`)
    })
})
