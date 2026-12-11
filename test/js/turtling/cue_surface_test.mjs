import { test } from 'node:test'
import assert from 'node:assert/strict'
import { admitPoints, admitStrokes, createSolve } from '../../../assets/js/turtling/cue_surface.js'

const view = (dx = 0) => ({
    status: 'ready', width: 320, height: 240, dpr: 1,
    worldToView: [1, 0, 0, dx, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    projection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
})

test('admitStrokes drops what the eye cannot resolve and keeps the rest in order', () => {
    const short = [[10, 10], [10.4, 10]]
    const long = [[10, 10], [40, 10]]
    const taller = [[10, 10], [10.2, 10.3]]
    assert.deepEqual(admitStrokes([short, null, long, taller]), [long])
    assert.deepEqual(admitStrokes([]), [])
})

test('admitPoints keeps one artifact per crowded cell and the newest wins it', () => {
    const crowded = [0, 1, 2, 3].map((i) => ({ id: i, x: 100 + i, y: 100 }))
    const kept = admitPoints(crowded, { at: (p) => [p.x, p.y], gapPx: 30 })
    assert.deepEqual(kept.map((p) => p.id), [3], 'the latest travel owns the cell')

    const spread = [0, 60, 120].map((x) => ({ x, y: 0 }))
    const across = admitPoints(spread, { at: (p) => [p.x, p.y], gapPx: 30 })
    assert.deepEqual(across.map((p) => p.x), [0, 60, 120], 'separated artifacts survive in paint order')

    assert.deepEqual(admitPoints([], { at: (p) => p, gapPx: 30 }), [])
})

test('admitPoints is a neighbour cell test, not a grid quantisation', () => {
    const straddling = [{ x: 29, y: 0 }, { x: 31, y: 0 }]
    assert.equal(admitPoints(straddling, { at: (p) => [p.x, p.y], gapPx: 30 }).length, 1)
    const clear = [{ x: 29, y: 0 }, { x: 60, y: 0 }]
    assert.equal(admitPoints(clear, { at: (p) => [p.x, p.y], gapPx: 30 }).length, 2)
})

test('createSolve reuses one view, re-solves a moved camera, and honours instability', () => {
    const solve = createSolve()
    let builds = 0
    const build = () => { builds++; return [builds] }
    const env = (v, overlay = null, headScaleOf = null) => ({ view: v, overlay, headScaleOf })

    const first = solve(env(view(0)), {}, build)
    assert.deepEqual(solve(env(view(0))), first, 'an equal snapshot reuses the solve')
    assert.equal(builds, 1)

    solve(env(view(1)), {}, build)
    assert.equal(builds, 2, 'a moved camera re-solves')

    solve(env(view(1), { left: 4 }), {}, build)
    assert.equal(builds, 3, 'an overlay move re-solves')

    solve(env(view(1), { left: 4 }), { unstable: () => true }, build)
    assert.equal(builds, 4, 'an unstable solve never reuses')
    solve(env(view(1), { left: 4 }), { unstable: () => true }, build)
    assert.equal(builds, 5)

    solve(env(null), {}, build)
    const before = builds
    solve(env(null), {}, build)
    assert.equal(builds, before + 1, 'no view means no cache')
})
