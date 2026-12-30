import test from 'node:test'
import assert from 'node:assert/strict'

import { octaveSpacing, projectFrameGrid } from '../../../assets/js/turtling/frame_grid_cue.js'
import { parallelView, reflectView, windowView } from '../../../assets/js/turtling/optics.js'
import { AXIS_X, AXIS_Y, AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { cameraSnapshot, pointProjector, unavailableView } from '../../../assets/js/turtling/view_snapshot.js'

const W = 800
const H = 600

function perspCamera(camPose, { fov = 60, near = 0.1, far = 2000, width = W, height = H } = {}) {
    const halfH = near * Math.tan((fov * Math.PI) / 360)
    const halfW = halfH * (width / height)
    return cameraSnapshot(camPose, { width, height }, [-halfW, halfW, halfH, -halfH, near, far])
}

function lookDownCamera(x, y, z, opts = {}) {
    const pose = { position: [x, y, z], rotation: SE3.identity().rotation }
    return perspCamera(pose, opts)
}

function allStrokes(res) {
    return res.octaves.flatMap(o => o.strokes)
}

function assertFiniteInViewport(strokes, w = W, h = H) {
    for (const [a, b] of strokes) {
        assert.ok(Number.isFinite(a[0]) && Number.isFinite(a[1]), `non-finite start: ${a}`)
        assert.ok(Number.isFinite(b[0]) && Number.isFinite(b[1]), `non-finite end: ${b}`)
        assert.ok(a[0] >= -1e-4 && a[0] <= w + 1e-4, `start x out of viewport: ${a[0]}`)
        assert.ok(a[1] >= -1e-4 && a[1] <= h + 1e-4, `start y out of viewport: ${a[1]}`)
        assert.ok(b[0] >= -1e-4 && b[0] <= w + 1e-4, `end x out of viewport: ${b[0]}`)
        assert.ok(b[1] >= -1e-4 && b[1] <= h + 1e-4, `end y out of viewport: ${b[1]}`)
    }
}

function segDist(s1, s2) {
    const direct = Math.max(
        Math.hypot(s1[0][0] - s2[0][0], s1[0][1] - s2[0][1]),
        Math.hypot(s1[1][0] - s2[1][0], s1[1][1] - s2[1][1]),
    )
    const swapped = Math.max(
        Math.hypot(s1[0][0] - s2[1][0], s1[0][1] - s2[1][1]),
        Math.hypot(s1[1][0] - s2[0][0], s1[1][1] - s2[0][1]),
    )
    return Math.min(direct, swapped)
}

function pointToSegDist(p, [a, b]) {
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const lenSq = dx * dx + dy * dy
    if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq))
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

test('horizon tilt: sky+ground, above-horizon strip, and rolled horizon produce finite strokes without center-index drift', () => {
    const frame = SE3.identity()

    // Looking along +y horizontally from z = 2 (top half is sky, horizon at y = H/2)
    let horiz = SE3.rotateLocal(SE3.identity(), AXIS_X, 90)
    horiz = { ...horiz, position: [0, -5, 2] }
    const vHoriz = perspCamera(horiz, { near: 0.1, far: 1000 })
    const rHoriz = projectFrameGrid(frame, vHoriz)
    assert.equal(rHoriz.status, 'ready')
    assert.ok(rHoriz.anchor[1] > -5, 'anchor lies forward along +y on ground')
    const strokesHoriz = allStrokes(rHoriz)
    assert.ok(strokesHoriz.length >= 16, `expected rich horizon grid, got ${strokesHoriz.length}`)
    assertFiniteInViewport(strokesHoriz)
    const minY = Math.min(...strokesHoriz.flatMap(([a, b]) => [a[1], b[1]]))
    assert.ok(minY < H * 0.56, `grid should reach up toward horizon (H/2=${H / 2}), got minY=${minY}`)

    // Pitched +12° above horizon so both top corners AND viewport center miss the plane
    let above = SE3.rotateLocal(SE3.identity(), AXIS_X, 102)
    above = { ...above, position: [0, -5, 2] }
    const vAbove = perspCamera(above, { near: 0.1, far: 1000 })
    const rAbove = projectFrameGrid(frame, vAbove)
    assert.equal(rAbove.status, 'ready')
    assert.ok(allStrokes(rAbove).length >= 8)
    assertFiniteInViewport(allStrokes(rAbove))

    // Rolled 32° diagonally across the horizon
    let rolled = SE3.rotateLocal(SE3.rotateLocal(SE3.identity(), AXIS_X, 92), AXIS_Z, 32)
    rolled = { ...rolled, position: [2, -6, 2.5] }
    const vRolled = perspCamera(rolled, { near: 0.1, far: 1000 })
    const rRolled = projectFrameGrid(frame, vRolled)
    assert.equal(rRolled.status, 'ready')
    assert.ok(allStrokes(rRolled).length >= 10)
    assertFiniteInViewport(allStrokes(rRolled))
})

test('exact 6-plane frustum clipping catches narrow visible bands between any coarse sample rows', () => {
    // 01a2b68d falsifier: identity camera 800x600 [-4/3,4/3,1,-1,1,10],
    // frame translated [0,0.4,0], planeAxes:[0,2] -> visible band y = 180..288 (108 px)
    const view = cameraSnapshot(SE3.identity(), { width: W, height: H }, [-4 / 3, 4 / 3, 1, -1, 1, 10])
    const frame = { position: [0, 0.4, 0], rotation: SE3.identity().rotation }
    const res = projectFrameGrid(frame, view, { planeAxes: [0, 2] })
    assert.equal(res.status, 'ready')
    assert.ok(res.anchor[1] < -1 && res.anchor[1] > -10, `anchor z=${res.anchor[1]} must lie in (-10, -1)`)
    const strokes = allStrokes(res)
    assert.ok(strokes.length >= 10, `expected strokes inside 108px band, got ${strokes.length}`)
    assertFiniteInViewport(strokes)
    const ys = strokes.flatMap(([a, b]) => [a[1], b[1]])
    assert.ok(Math.min(...ys) >= 180 - 1e-3 && Math.max(...ys) <= 288 + 1e-3, `strokes outside 180..288 band: ${Math.min(...ys)}..${Math.max(...ys)}`)

    // Ultra-thin 12px band (y = 0.045 -> y_px = 286.5..298.65)
    const thinFrame = { position: [0, 0.045, 0], rotation: SE3.identity().rotation }
    const rThin = projectFrameGrid(thinFrame, view, { planeAxes: [0, 2] })
    assert.equal(rThin.status, 'ready')
    assert.ok(allStrokes(rThin).length >= 4)
    assertFiniteInViewport(allStrokes(rThin))
})

test('honest geometry statuses: edge-on, behind-camera, offscreen, and unavailable', () => {
    const frame = SE3.identity()

    // Perspective camera eye sitting directly on z = 0 looking horizontally along +y
    const onPlane = { ...SE3.rotateLocal(SE3.identity(), AXIS_X, 90), position: [0, 0, 0] }
    const rEdgePersp = projectFrameGrid(frame, perspCamera(onPlane))
    assert.equal(rEdgePersp.status, 'edge-on')
    assert.equal(rEdgePersp.octaves.length, 0)

    // Rotated & translated Frame with eye lying in the tilted Frame plane
    const tiltedFrame = SE3.rotateLocal({ position: [3, -2, 5], rotation: SE3.identity().rotation }, AXIS_Y, 37)
    const eyeInTilted = {
        position: SE3.apply(tiltedFrame, [4, -1, 0]),
        rotation: SE3.rotateLocal(tiltedFrame, AXIS_X, 90).rotation,
    }
    assert.equal(projectFrameGrid(tiltedFrame, perspCamera(eyeInTilted)).status, 'edge-on')

    // Parallel/orthographic view parallel to z = 0 plane
    const parEdge = parallelView(onPlane, { width: W, height: H, halfWidth: 10, halfHeight: 7.5 })
    assert.equal(projectFrameGrid(frame, parEdge).status, 'edge-on')

    // Perspective looking away from z = 0 (at z = 10, looking toward +z)
    const away = { ...SE3.rotateLocal(SE3.identity(), AXIS_Y, 180), position: [0, 0, 10] }
    assert.equal(projectFrameGrid(frame, perspCamera(away)).status, 'behind-camera')

    // Parallel looking away from z = 0 (near = 1, far = 100 along +z from z = 10)
    const parAway = parallelView(away, { width: W, height: H, halfWidth: 10, halfHeight: 7.5, near: 1, far: 100 })
    assert.equal(projectFrameGrid(frame, parAway).status, 'behind-camera')

    // Plane strictly beyond far clip plane
    const beyondFar = lookDownCamera(0, 0, 50, { near: 0.1, far: 10 })
    assert.equal(projectFrameGrid(frame, beyondFar).status, 'offscreen')

    // Invalid inputs
    const okView = lookDownCamera(0, 0, 10)
    assert.equal(projectFrameGrid(null, okView).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, unavailableView('no-view', {})).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, okView, { planeAxes: [1, 1] }).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, okView, { base: 1 }).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, okView, { base: 2.5 }).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, okView, { targetCellPx: 0 }).status, 'unavailable')
    assert.equal(projectFrameGrid(frame, okView, { maxLinesPerAxis: 0 }).status, 'unavailable')
})

test('extreme pan works cleanly up to float64 limit and terminates immediately as precision-exhausted at 1e16', () => {
    const frame = SE3.identity()

    for (const [px, py] of [[1e6, -2.5e5], [1e9, 1e9]]) {
        const res = projectFrameGrid(frame, lookDownCamera(px, py, 10))
        assert.equal(res.status, 'ready', `pan (${px}, ${py}) should be ready`)
        assert.ok(Math.abs(res.anchor[0] - px) < 1e-2)
        assert.ok(Math.abs(res.anchor[1] - py) < 1e-2)
        const strokes = allStrokes(res)
        assert.ok(strokes.length >= 6)
        assertFiniteInViewport(strokes)
    }

    // Float64 ULP at 1e16 and 1e17 exceeds viewport / fineStep: must NOT loop or misreport offscreen
    const t0 = performance.now()
    const exhaustedPan = projectFrameGrid(frame, lookDownCamera(1e16, 0, 2))
    const exhaustedHuge = projectFrameGrid(frame, lookDownCamera(1e17, 0, 2))
    const dt = performance.now() - t0
    assert.equal(exhaustedPan.status, 'precision-exhausted')
    assert.equal(exhaustedPan.octaves.length, 0)
    assert.equal(exhaustedHuge.status, 'precision-exhausted')
    assert.equal(exhaustedHuge.octaves.length, 0)
    assert.ok(dt < 100, `precision-exhausted took too long: ${dt} ms`)

    // Frustum-cancellation precision exhaustion (ulp(1e14) ≈ viewport width at z = 0.02)
    const exhaustedFrustum = projectFrameGrid(frame, lookDownCamera(1e14, 0, 0.02, { near: 1e-4, far: 10 }))
    assert.equal(exhaustedFrustum.status, 'precision-exhausted')
    assert.equal(exhaustedFrustum.octaves.length, 0)

    // In-frustum step-ratio exhaustion (anchor resolves at z = 1, but u/fineStep = 2e15 > 2^50)
    const exhaustedStep = projectFrameGrid(frame, lookDownCamera(2e14, 0, 1))
    assert.equal(exhaustedStep.status, 'precision-exhausted')
    assert.ok(Array.isArray(exhaustedStep.anchor))
    assert.equal(exhaustedStep.octaves.length, 0)

    // Huge frame origin also exhausts world-space step resolution even when local uA = 0
    const farOriginFrame = { position: [1e16, 0, 0], rotation: SE3.identity().rotation }
    const exhaustedOrigin = projectFrameGrid(farOriginFrame, lookDownCamera(1e16, 0, 2))
    assert.equal(exhaustedOrigin.status, 'precision-exhausted')
    assert.equal(exhaustedOrigin.octaves.length, 0)
})

test('centre-out emission and separate attempted budgets protect viewport center and both axes under tight caps', () => {
    const frame = SE3.identity()
    const cap = 6

    // Steep 72° tilt: hard cap and centre-out proximity near anchor
    const steepCam = { ...SE3.rotateLocal(SE3.identity(), AXIS_X, 72), position: [0, -10, 4] }
    const steepView = perspCamera(steepCam, { near: 0.1, far: 2000 })
    const steepRes = projectFrameGrid(frame, steepView, { maxLinesPerAxis: cap })
    assert.equal(steepRes.status, 'ready')
    const steepProj = pointProjector(steepView)
    const steepAnchorPx = steepProj([steepRes.anchor[0], steepRes.anchor[1], 0])
    assert.ok(steepAnchorPx)
    assert.ok(steepRes.octaves[0].strokes.length <= 2 * cap)
    assert.ok(steepRes.octaves[1].strokes.length <= 2 * cap)
    assert.ok(Math.min(...steepRes.octaves[1].strokes.map(s => pointToSegDist([steepAnchorPx.x, steepAnchorPx.y], s))) < 120)
    assert.ok(Math.min(...steepRes.octaves[0].strokes.map(s => pointToSegDist([steepAnchorPx.x, steepAnchorPx.y], s))) < 40)

    // Moderate 35° tilt with dense cells: both u (vertical) and v (horizontal) families saturate independently
    const modCam = { ...SE3.rotateLocal(SE3.identity(), AXIS_X, 35), position: [0, -10, 12] }
    const modView = perspCamera(modCam, { near: 0.1, far: 2000 })
    const modRes = projectFrameGrid(frame, modView, { maxLinesPerAxis: cap, targetCellPx: 14 })
    assert.equal(modRes.status, 'ready')
    const modAnchorPx = pointProjector(modView)([modRes.anchor[0], modRes.anchor[1], 0])
    for (const oct of modRes.octaves) {
        assert.ok(oct.strokes.length <= 2 * cap)
        assert.ok(Math.min(...oct.strokes.map(s => pointToSegDist([modAnchorPx.x, modAnchorPx.y], s))) < 80)
        let horiz = 0, vert = 0
        for (const [a, b] of oct.strokes) {
            const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1])
            if (dx > dy) horiz++
            else vert++
        }
        assert.ok(horiz >= 2, `${oct.kind} missing horizontal family (${horiz})`)
        assert.ok(vert >= 2, `${oct.kind} missing vertical family (${vert})`)
    }
})

test('octave seam is C0-continuous in opacity with zero duplicate strokes across fine and coarse', () => {
    // Pure octaveSpacing algebraic seam check for base 10 and base 2
    for (const base of [10, 2]) {
        const below = octaveSpacing(1 - 1e-9, base)
        const above = octaveSpacing(1 + 1e-9, base)
        assert.equal(below.coarseStep, 1)
        assert.equal(above.fineStep, 1)
        assert.ok(below.fineAlpha < 1e-7, `below fine should fade to 0, got ${below.fineAlpha}`)
        assert.ok(Math.abs(above.fineAlpha - below.coarseAlpha) < 1e-7, 'promoted coarse->fine alpha must match')
        assert.equal(below.coarseAlpha, 1)
        assert.equal(above.coarseAlpha, 1)
    }

    // Geometric camera-height sweep across exact idealSpacing = 1 seam
    const frame = SE3.identity()
    const fov = 60
    const targetCellPx = 48
    // At z = H / (2 * tan(fov/2) * targetCellPx), pxPerUnit = targetCellPx so idealSpacing = 1
    const zSeam = H / (2 * Math.tan((fov * Math.PI) / 360) * targetCellPx)

    const below = projectFrameGrid(frame, lookDownCamera(0.3, -0.2, zSeam * (1 - 1e-5), { fov }), { targetCellPx })
    const above = projectFrameGrid(frame, lookDownCamera(0.3, -0.2, zSeam * (1 + 1e-5), { fov }), { targetCellPx })
    assert.equal(below.status, 'ready')
    assert.equal(above.status, 'ready')

    assert.equal(below.fineStep, 0.1)
    assert.equal(below.coarseStep, 1)
    assert.equal(above.fineStep, 1)
    assert.equal(above.coarseStep, 10)

    // 1. Zero duplicate strokes between fine and coarse on BOTH sides of the seam
    for (const res of [below, above]) {
        const [fine, coarse] = res.octaves
        for (const fs of fine.strokes) {
            for (const cs of coarse.strokes) {
                assert.ok(segDist(fs, cs) > 1.0, `duplicate stroke between fine and coarse: d=${segDist(fs, cs)}`)
            }
        }
    }

    // 2. Old fine lines fade to ~0 right before vanishing
    assert.ok(below.octaves[0].alpha < 1e-4, `vanishing fine alpha=${below.octaves[0].alpha}`)

    // 3. Every old coarse line (step=1, alpha=1) survives after the seam in either
    //    new fine (alpha ≈ 1) or new coarse (alpha = 1) at the same pixel position
    const afterAll = [
        ...above.octaves[0].strokes.map(s => ({ s, alpha: above.octaves[0].alpha })),
        ...above.octaves[1].strokes.map(s => ({ s, alpha: above.octaves[1].alpha })),
    ]
    assert.ok(below.octaves[1].strokes.length >= 6)
    for (const oldCoarse of below.octaves[1].strokes) {
        let best = Infinity, bestAlpha = 0
        for (const cand of afterAll) {
            const d = segDist(oldCoarse, cand.s)
            if (d < best) {
                best = d
                bestAlpha = cand.alpha
            }
        }
        assert.ok(best < 0.25, `old coarse stroke vanished across seam: bestDist=${best}`)
        assert.ok(Math.abs(bestAlpha - 1) < 1e-4, `opacity jumped across seam: 1 -> ${bestAlpha}`)
    }
})

test('a capped grid promotes the same visible lines in both directions across a seam', () => {
    const z = 10 * H / (2 * Math.tan(Math.PI / 6) * 48)
    for (const [tilt, cap] of [[0, 3], [80, 64]]) {
        const frame = SE3.rotateLocal(SE3.identity(), AXIS_X, tilt)
        const bright = offset => {
            const view = lookDownCamera(0, 0, z * (1 + offset))
            const grid = projectFrameGrid(frame, view, { maxLinesPerAxis: cap })
            assert.equal(grid.status, 'ready')
            return grid.octaves.filter(o => o.alpha > 0.99).flatMap(o => o.strokes)
        }
        const before = bright(-1e-8), after = bright(1e-8)
        assert.ok(before.length >= cap)
        assert.equal(after.length, before.length)
        for (const line of before) assert.ok(after.some(next => segDist(line, next) < 0.01))
    }
})

test('multi-scale stability across 6 orders of magnitude (z = 1e-2 to 1e4)', () => {
    const frame = SE3.identity()
    const heights = [1e-2, 1e-1, 1, 10, 100, 1000, 1e4]
    const steps = []
    for (const z of heights) {
        const view = lookDownCamera(0, 0, z, { near: z * 1e-2, far: z * 100 })
        const res = projectFrameGrid(frame, view)
        assert.equal(res.status, 'ready', `failed at z=${z}`)
        assert.ok(Math.abs(res.coarseStep / res.fineStep - 10) < 1e-12)
        const count = allStrokes(res).length
        assert.ok(count >= 8 && count <= 256, `unexpected stroke count ${count} at z=${z}`)
        assertFiniteInViewport(allStrokes(res))
        steps.push(res.fineStep)
    }
    for (let i = 1; i < steps.length; i++) {
        assert.ok(steps[i] >= steps[i - 1], `spacing should be non-decreasing with height: ${steps}`)
    }
    assert.ok(steps[steps.length - 1] / steps[0] >= 1e5, `expected >= 5 decades of scale adaptation, got ${steps}`)
})

test('SE(3) invariance, reflectView mirror, windowView, parallelView with oblique shear, and 3D tri-plane', () => {
    const baseFrame = SE3.identity()
    const baseCam = {
        ...SE3.rotateLocal(SE3.rotateLocal(SE3.identity(), AXIS_X, 35), AXIS_Z, 20),
        position: [1.5, -4, 6],
    }

    // 1. SE(3) invariance: rigid transform applied identically to frame and camera
    let T = SE3.rotateLocal(SE3.rotateLocal(SE3.identity(), AXIS_Y, 47), AXIS_X, -29)
    T = { ...T, position: [13.7, -8.2, 24.5] }
    const r0 = projectFrameGrid(baseFrame, perspCamera(baseCam))
    const r1 = projectFrameGrid(SE3.compose(T, baseFrame), perspCamera(SE3.compose(T, baseCam)))
    assert.equal(r0.status, 'ready')
    assert.equal(r1.status, 'ready')
    assert.equal(r0.fineStep, r1.fineStep)
    assert.equal(r0.coarseStep, r1.coarseStep)
    assert.ok(Math.abs(r0.blend - r1.blend) < 1e-12)
    for (let oi = 0; oi < 2; oi++) {
        const s0 = r0.octaves[oi].strokes
        const s1 = r1.octaves[oi].strokes
        assert.equal(s0.length, s1.length)
        let hausdorff = 0
        for (const a of s0) hausdorff = Math.max(hausdorff, Math.min(...s1.map(b => segDist(a, b))))
        for (const b of s1) hausdorff = Math.max(hausdorff, Math.min(...s0.map(a => segDist(a, b))))
        assert.ok(hausdorff < 1e-6, `SE(3) geometric drift too large: ${hausdorff}`)
    }
    const offHalfCam = { ...baseCam, position: [1.37, -4.13, 6] }
    const e0 = projectFrameGrid(baseFrame, perspCamera(offHalfCam))
    const e1 = projectFrameGrid(SE3.compose(T, baseFrame), perspCamera(SE3.compose(T, offHalfCam)))
    for (let oi = 0; oi < 2; oi++) {
        const s0 = e0.octaves[oi].strokes, s1 = e1.octaves[oi].strokes
        assert.equal(s0.length, s1.length)
        for (let i = 0; i < s0.length; i++) assert.ok(segDist(s0[i], s1[i]) < 1e-6)
    }

    // 2. reflectView across mirror plane x = 0 flips u-coordinate strokes symmetrically
    const symCam = lookDownCamera(2, 0, 10)
    const mirrorView = reflectView(symCam, [0, 0, 0], [1, 0, 0])
    const rMirrored = projectFrameGrid(baseFrame, mirrorView)
    assert.equal(rMirrored.status, 'ready')
    assert.ok(Math.abs(rMirrored.anchor[0] - (-2)) < 1e-6, `mirrored anchor x=${rMirrored.anchor[0]}`)
    assertFiniteInViewport(allStrokes(rMirrored))

    // 3. Off-axis windowView
    const paper = SE3.identity()
    const wView = windowView([2, -1, 10], paper, { width: W, height: H, halfWidth: 6, halfHeight: 4.5, near: 0.5, far: 500 })
    const rWin = projectFrameGrid(baseFrame, wView)
    assert.equal(rWin.status, 'ready')
    assert.ok(allStrokes(rWin).length >= 10)
    assertFiniteInViewport(allStrokes(rWin))

    // 4. Parallel / orthographic view with oblique shear
    const pView = parallelView(
        { position: [0, 0, 10], rotation: SE3.identity().rotation },
        { width: W, height: H, halfWidth: 8, halfHeight: 6, near: 0.1, far: 100, shearX: 0.25, shearY: -0.15 },
    )
    const rPar = projectFrameGrid(baseFrame, pView)
    assert.equal(rPar.status, 'ready')
    assert.ok(allStrokes(rPar).length >= 10)
    assertFiniteInViewport(allStrokes(rPar))

    // 5. 3D tri-plane ([0,1], [0,2], [1,2]) from oblique 3/4 view
    let oblique = SE3.rotateLocal(SE3.rotateLocal(SE3.identity(), AXIS_Y, 35), AXIS_X, -28)
    oblique = { ...oblique, position: [7, 5, 8] }
    const v34 = perspCamera(oblique)
    const xy = projectFrameGrid(baseFrame, v34, { planeAxes: [0, 1] })
    const xz = projectFrameGrid(baseFrame, v34, { planeAxes: [0, 2] })
    const yz = projectFrameGrid(baseFrame, v34, { planeAxes: [1, 2] })
    for (const [name, r] of [['xy', xy], ['xz', xz], ['yz', yz]]) {
        assert.equal(r.status, 'ready', `tri-plane ${name} failed: ${r.status}`)
        assert.ok(allStrokes(r).length >= 8, `tri-plane ${name} too sparse`)
        assertFiniteInViewport(allStrokes(r))
    }
})
