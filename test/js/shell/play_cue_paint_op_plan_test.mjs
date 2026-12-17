import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    buildSpiralTurns,
    makeOrbitView,
    measureTurnLayerOpPlan,
    runDefaultSuite,
} from '../profile/cue_op_plan.mjs'

test('op-plan recorder measures turn-layer draw ops, gradients, caps, and projections deterministically', () => {
    const turns = buildSpiralTurns(360, 10)
    const view = makeOrbitView({ z: 3000 })
    const a = measureTurnLayerOpPlan({ turns, view })
    const b = measureTurnLayerOpPlan({ turns, view })

    assert.equal(a.candidates, 360)
    assert.equal(a.layoutHash, b.layoutHash)
    assert.equal(a.totalDrawOps, b.totalDrawOps)
    assert.equal(a.projections, b.projections)
    assert.ok(a.strokes.total > 500, 'spiral dark orbit emits hundreds of stroke ops')
    assert.equal(a.strokes.roundCap, a.strokes.total)
    assert.equal(a.strokes.roundJoin, a.strokes.total)
    assert.ok(a.strokes.gradient > 0 && a.strokes.solid > 0)
    assert.ok(a.uniqueSolidStrokeBuckets < a.strokes.solid / 10, 'solid strokes collapse into a small set of pass styles')
    assert.ok(a.gradients.linear + a.gradients.radial > 200)
    assert.equal(a.strokes.repeatedPathStrokes, 644)
    assert.equal(a.coverage.pathLengthPx, 27577)
    assert.equal(a.coverage.strokeCoveragePx2, 105397)
    assert.equal(a.coverage.fillCoveragePx2, 29137, 'fill is the sector + head body; the per-guide pool is gone (one bloom per arrival instead)')
    assert.equal(a.coverage.overlapPx2, 134534)
    assert.equal(a.coverage.viewportRatio, 0.117)
})

test('default op-plan suite exposes wide parity vs crowded orbit geometry', () => {
    const rows = runDefaultSuite()
    const byName = Object.fromEntries(rows.map(row => [row.fixture, row]))
    assert.ok(byName['spiral-orbit-dark'].strokes > byName['spiral-wide-dark'].strokes)
    assert.ok(byName['spiral-orbit-dark'].strokes > byName['spiral-orbit-light'].strokes)
    assert.ok(byName['spiral-orbit-dark'].repeatedStrokes > byName['spiral-orbit-light'].repeatedStrokes)
    assert.ok(byName['spiral-close-dark'].projections > 0)
})
