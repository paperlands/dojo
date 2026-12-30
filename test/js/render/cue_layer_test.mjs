import { test } from 'node:test'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'
import assert from 'node:assert/strict'
import { Scene, PerspectiveCamera } from '../../../assets/js/utils/three-entry.js'
import { GrowLine } from '../../../assets/js/turtling/render/line/GrowLine.js'
import { createCueMaterial } from '../../../assets/js/turtling/render/line/cue-material.js'
import {
    createGuideLayer,
    canUseGpuGuides,
    GUIDE_MAX_ATTRIBUTES,
    GUIDE_MAX_VARYINGS,
} from '../../../assets/js/turtling/render/line/cue-guide-material.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { syncLiveTip } from '../../../assets/js/turtling/materializer.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import {
    canvas2dSink,
    makeGlideLayer,
    makeHeadLayer,
    makeStrokeLayer,
    makeTurnLayer,
} from '../../../assets/js/turtling/cue_primitives.js'

test('GrowLine records instanceTag per segment, syncs update ranges, and preserves tags across _grow', () => {
    const materials = createMaterialCache()
    const line = new GrowLine(materials.getInk(2))

    line.append([[0, 0, 0], [1, 0, 0], [2, 0, 0]], [1, 1, 1], [3, 7])
    line.sync()
    assert.equal(line.segmentCount, 2)
    assert.equal(line.geometry.attributes.instanceTag.array[0], 3)
    assert.equal(line.geometry.attributes.instanceTag.array[1], 7)

    const beforeGeom = line.geometry
    const many = []
    const manyTags = []
    for (let i = 0; i <= 600; i++) {
        many.push([i, 0, 0])
        if (i > 0) manyTags.push((i % 5) + 1)
    }
    line.append(many, [1, 1, 1], manyTags)
    line.sync()
    assert.notEqual(line.geometry, beforeGeom, 'exceeding initial 512 capacity replaces geometry')
    assert.equal(line.mesh.geometry, line.geometry)
    assert.equal(line.geometry.attributes.instanceTag.array[0], 3)
    assert.equal(line.geometry.attributes.instanceTag.array[1], 7)
    assert.equal(line.geometry.attributes.instanceTag.array[2], 2)
    assert.equal(line.geometry.attributes.instanceTag.array[601], 1)

    line.dispose()
    materials.dispose()
})

test('createCueMaterial packs active/exhale LUT channels, skips unchanged uploads, and updates resolution/style', () => {
    const mat = createCueMaterial({ maskSize: 16 })
    assert.equal(mat._cached, true)

    const active = new Uint8Array([1, 1, 0, 1])
    const exhale = new Uint8Array([1, 0, 1, 1])
    assert.equal(mat.syncMask(active, exhale, 4), true)
    assert.equal(mat._maskData[0], 0, 'tag 0 stays zero in R')
    assert.equal(mat._maskData[1], 0, 'tag 0 stays zero in G')
    assert.equal(mat._maskData[4], 255)
    assert.equal(mat._maskData[5], 0)
    assert.equal(mat._maskData[8], 0)
    assert.equal(mat._maskData[9], 255)
    assert.equal(mat._maskData[12], 255)
    assert.equal(mat._maskData[13], 255)

    assert.equal(mat.syncMask(active, exhale, 4), false, 'identical mask skips redundant upload')
    assert.equal(mat.syncMask(null, null, 0), true, 'shrinking mask clears previous tail cleanly')
    assert.equal(mat._maskData[12], 0)
    assert.equal(mat._maskData[13], 0)

    mat.resolution.set(1280, 720)
    assert.equal(mat.uniforms.resolution.value.x, 1280)
    assert.equal(mat.uniforms.resolution.value.y, 720)

    mat.syncStyle({
        activeIntensity: 0.8,
        exhaleIntensity: 0.3,
        palette: { light: true, sunRgb: [168, 105, 36], moonRgb: [123, 107, 93] },
    })
    assert.equal(mat.uniforms.uActiveIntensity.value, 0.8)
    assert.equal(mat.uniforms.uExhaleIntensity.value, 0.3)
    assert.equal(mat.uniforms.uLightTheme.value, 1.0)
    assert.equal(mat.uniforms.uLineWidth.value, 9.0)

    mat.dispose()
})

test('compositor prepareCueScene isolates by sourceAdmission without adding any cue meshes to stage.scene', () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const materials = createMaterialCache()
    const scene = new Scene()
    const camera = new PerspectiveCamera(50, 1, 0.1, 1000)
    const focus = createFocus()
    focus.bind(scheduler)

    const stage = {
        scene,
        camera,
        requestRender() {},
        viewOffset: () => SE3.identity(),
        materials,
    }
    const compositor = createCompositor(scheduler, stage, {
        focus,
        createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }),
    })

    const frameA = scheduler.hotSwapChild('A', {
        ...fork('A', 'fw 10\nas wing do\n  fw 5\nend'),
        source: { docId: 'docA', sourceRev: 1 },
    }, { deferStart: true })
    scheduler.hotSwapChild('B', {
        ...fork('B', 'fw 20'),
        source: { docId: 'docB', sourceRev: 1 },
    }, { deferStart: true })
    compositor.flush()

    const wing = frameA.children.get('wing')
    assert.ok(wing)

    let stageLineCount = 0
    scene.traverse((obj) => { if (obj.isLine2) stageLineCount++ })
    assert.equal(stageLineCount, 3, 'stage.scene holds only the 3 pure ink Line2 meshes (A, wing, B)')

    const adA = (frameA.batch ?? frameA.actorState).sourceAdmission
    const maskA = adA.provenance.resolveMask(new Set([1, 2, 3, 4]))

    const cueScene = compositor.prepareCueScene({
        sourceAdmission: adA,
        provenance: adA.provenance,
        activeMask: maskA,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] })
    assert.ok(cueScene)
    assert.equal(cueScene.children.length, 2, 'frameA and child wing both appear in cueScene; peer B is isolated')
    assert.equal(cueScene.children.every((m) => m.material === materials.getCue()), true)

    assert.equal(compositor.prepareCueScene(null), null)

    scheduler.removeChild('A')
    scheduler.removeChild('B')
    compositor.flush()
    compositor.dispose()
    materials.dispose()
})

test('createCueMaterial detects in-place mask mutations, skips identical copies, and rejects >65536 capacity', () => {
    assert.throws(() => createCueMaterial({ maskSize: 70000 }), RangeError)
    const mat = createCueMaterial({ maskSize: 16 })
    const mask = new Uint8Array(8)
    mask[2] = 1
    assert.equal(mat.syncMask(mask, null, 8), true)
    assert.equal(mat._maskData[8], 255)

    const copy = new Uint8Array(mask)
    assert.equal(mat.syncMask(copy, null, 8), false, 'fresh buffer with identical bits skips upload')

    mask[2] = 0
    mask[5] = 1
    assert.equal(mat.syncMask(mask, null, 8), true, 'in-place mutation on reused mask triggers upload')
    assert.equal(mat._maskData[8], 0)
    assert.equal(mat._maskData[20], 255)
    mat.dispose()
})

test('prepareCueScene isolates cross-admission deposits by _tagSpace, scales by layer opacity, and clears cleanly', () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const materials = createMaterialCache()
    const scene = new Scene()
    const camera = new PerspectiveCamera(50, 1, 0.1, 1000)
    const focus = createFocus()
    focus.bind(scheduler)

    const stage = {
        scene,
        camera,
        requestRender() {},
        viewOffset: () => SE3.identity(),
        materials,
    }
    const compositor = createCompositor(scheduler, stage, {
        focus,
        createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }),
    })

    const frameA = scheduler.hotSwapChild('A', {
        ...fork('A', 'fw 10'),
        source: { docId: 'docA', sourceRev: 1 },
    }, { deferStart: true })
    const frameB = scheduler.hotSwapChild('B', {
        ...fork('B', 'fw 20'),
        frame: 'A',
        source: { docId: 'docB', sourceRev: 1 },
    }, { deferStart: true })
    compositor.flush()

    const adA = (frameA.batch ?? frameA.actorState).sourceAdmission
    const adB = (frameB.batch ?? frameB.actorState).sourceAdmission
    const maskA = adA.provenance.resolveMask(new Set([1]))
    const maskB = adB.provenance.resolveMask(new Set([1]))
    const palette = { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] }

    const cueA = compositor.prepareCueScene({
        sourceAdmission: adA,
        provenance: adA.provenance,
        activeMask: maskA,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette)
    assert.ok(cueA)
    assert.equal(cueA.children.length, 1, 'docA excludes docB mesh deposited inside A layer')

    const cueB = compositor.prepareCueScene({
        sourceAdmission: adB,
        provenance: adB.provenance,
        activeMask: maskB,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette)
    assert.ok(cueB)
    assert.equal(cueB.children.length, 1, 'docB finds its own deposited mesh inside foreign host layer A')

    compositor.setOpacity(0.4)
    const dimmed = compositor.prepareCueScene({
        sourceAdmission: adA,
        provenance: adA.provenance,
        activeMask: maskA,
        activeIntensity: 0.5,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette)
    assert.ok(dimmed)
    assert.ok(Math.abs(materials.getCue().uniforms.uActiveIntensity.value - 0.2) < 1e-6, 'cue intensity scales with layer opacity')

    compositor.clearCueScene()
    assert.equal(dimmed.children.length, 0, 'clearCueScene drops wrapper references immediately')

    compositor.setOpacity(0)
    assert.equal(compositor.prepareCueScene({
        sourceAdmission: adA,
        provenance: adA.provenance,
        activeMask: maskA,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette), null, 'zero-opacity layer produces no cue scene')

    compositor.dispose()
    materials.dispose()
})

test('erase clears the sheet: all admitted ink leaves it, and no writer ledger is mutated', () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const host = scheduler.hotSwapChild('H', {
        ...fork('H', 'fw 10\nas dep H do\n  fw 15\nend\nwait 0.5\nerase\nfw 5'),
        source: { docId: 'docH', sourceRev: 1 },
    }, { deferStart: true })
    const foreign = scheduler.hotSwapChild('F', {
        ...fork('F', 'fw 30'),
        frame: 'H',
        source: { docId: 'docF', sourceRev: 1 },
    }, { deferStart: true })

    let guard = 0
    while (scheduler.tick(0) && guard++ < 500) {}

    const dep = host.children.get('dep')
    assert.ok(dep)
    const depLedger = (dep.batch ?? dep.actorState).cueLedger
    const hostLedger = (host.batch ?? host.actorState).cueLedger
    const foreignLedger = (foreign.batch ?? foreign.actorState).cueLedger
    const sink = host
    assert.equal(hostLedger.segmentCount, 1, 'a self deposit keeps the sheet own ledger')
    assert.equal(sink.sinkCueLedgers?.get(dep)?.segmentCount, 1,
        'a seated writer foreign deposit lands on the sheet, keyed by its writer')
    assert.equal(depLedger.segmentCount, 0, 'the seated writer keeps no ink of its own')
    assert.equal(foreignLedger.segmentCount, 1, 'a seat placed in H draws on its own sheet, in H chart')

    guard = 0
    while (scheduler.tick(600) && guard++ < 500) {}

    assert.equal(hostLedger.segmentCount, 1,
        'erase cleared the sheet pre-erase stroke: only the post-erase fw 5 remains')
    assert.equal(sink.sinkCueLedgers?.size ?? 0, 0, 'erase clears every foreign ledger on the sheet')
    assert.equal(depLedger.segmentCount, 0, 'and never writes into the seated writer')
    assert.equal(foreignLedger.segmentCount, 1, 'and never writes into a seat that draws on itself')
})

test('paced live tip instanceTag matches post-knot GrowLine instanceTag and both brush in prepareCueScene', () => {
    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const materials = createMaterialCache()
    const scene = new Scene()
    const camera = new PerspectiveCamera(50, 1, 0.1, 1000)
    const focus = createFocus()
    focus.bind(scheduler)

    const stage = {
        scene,
        camera,
        requestRender() {},
        viewOffset: () => SE3.identity(),
        materials,
    }
    const compositor = createCompositor(scheduler, stage, {
        focus,
        createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }),
    })

    const frame = scheduler.hotSwapChild('P', {
        ...fork('P', 'speed 50\nfw 100'),
        source: { docId: 'docP', sourceRev: 1 },
    }, { deferStart: true })
    compositor.flush()
    compositor.scrubTo(500)
    compositor.flush()

    const ad = (frame.batch ?? frame.actorState).sourceAdmission
    const mask = ad.provenance.resolveMask(new Set([2]))
    const palette = { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] }

    const midCue = compositor.prepareCueScene({
        sourceAdmission: ad,
        provenance: ad.provenance,
        activeMask: mask,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette)
    assert.ok(midCue && midCue.children.length === 1, 'mid-flight live tip brushes in cueScene')
    const tipTag = midCue.children[0].geometry.attributes.instanceTag.array[0]
    assert.ok(tipTag > 0, 'live tip carries nonzero provenance tag')
    assert.equal(mask[tipTag], 1, 'live tip tag is selected by line 2 mask')

    compositor.scrubTo(2500)
    compositor.flush()
    const endCue = compositor.prepareCueScene({
        sourceAdmission: ad,
        provenance: ad.provenance,
        activeMask: mask,
        activeIntensity: 1,
        exhaleMask: null,
        exhaleIntensity: 0,
    }, palette)
    assert.ok(endCue && endCue.children.length === 1, 'post-knot GrowLine brushes in cueScene')
    const segTag = endCue.children[0].geometry.attributes.instanceTag.array[0]
    assert.equal(segTag, tipTag, 'live tip and committed GrowLine segment carry the exact same nonzero tag')

    compositor.dispose()
    materials.dispose()
})

test('live tip reuses the grown buffer when the active curve gets shorter', () => {
    const materials = createMaterialCache(), layer = { group: new Scene() }
    const point = i => [i, i * i, 0]
    const tip = n => syncLiveTip(layer, point(0), point(n - 1), '#ffffff', 2, materials, n, null,
        Array.from({ length: n }, (_, i) => point(i)))
    tip(3)
    const mesh = layer.tip.mesh, initial = mesh.geometry
    tip(10)
    assert.strictEqual(layer.tip.mesh, mesh)
    const grown = mesh.geometry, positions = grown.attributes.instanceStart
    assert.notStrictEqual(grown, initial)
    tip(4)
    assert.strictEqual(mesh.geometry, grown)
    assert.strictEqual(grown.attributes.instanceStart, positions)
    assert.equal(grown.instanceCount, 3)
    assert.deepEqual([...grown.attributes.instanceTag.array.slice(0, 3)], [4, 4, 4])
    assert.deepEqual([...positions.data.array.slice(12, 18)], [...point(2), ...point(3)])
    grown.dispose()
    materials.dispose()
})

test('vector and path marks carry the same provenance tags into the GPU brush', () => {
    const scheduler = buildWorld({ clock: () => 0, breathEvery: 0 })
    const materials = createMaterialCache(), focus = createFocus()
    focus.bind(scheduler)
    const compositor = createCompositor(scheduler, {
        scene: new Scene(), camera: new PerspectiveCamera(), requestRender() {},
        viewOffset: SE3.identity, materials,
    }, { focus, createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }) })
    const frame = scheduler.hotSwapChild('A', {
        ...fork('A', 'let v = [10, 5, 0]\nlet rail = path((0, 0), (5, 0), (5, 2))'),
        source: { docId: 'marks', sourceRev: 1 },
    }, { deferStart: true })
    compositor.flush()
    const sourceAdmission = frame.actorState.sourceAdmission, { provenance } = sourceAdmission
    const activeMask = provenance.resolveMask(new Set([1, 2]))
    const cue = compositor.prepareCueScene({ sourceAdmission, provenance, activeMask,
        activeIntensity: 1, exhaleMask: null, exhaleIntensity: 0 },
    { sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] })
    const tags = cue.children.map(mesh => [...mesh.geometry.attributes.instanceTag.array])
    assert.deepEqual(tags.map(list => list.map(tag => provenance.ownLineOf(tag))), [[1], [2, 2]])
    compositor.dispose()
    materials.dispose()
})

test('createGuideLayer enforces WebGL1 8-attribute/8-varying budget and capability gate', () => {
    assert.equal(GUIDE_MAX_ATTRIBUTES, 8)
    assert.equal(GUIDE_MAX_VARYINGS, 8)
    assert.equal(canUseGpuGuides(null), false)
    assert.equal(canUseGpuGuides({ capabilities: { maxAttributes: 7, maxVaryings: 8 } }), false)
    assert.equal(canUseGpuGuides({ capabilities: { maxAttributes: 8, maxVaryings: 7 } }), false)
    assert.equal(canUseGpuGuides({ capabilities: { maxAttributes: 8, maxVaryings: 8 } }), true)

    const layer = createGuideLayer({ initialCapacity: 16 })
    const attrCount = Object.keys(layer.geometry.attributes).length
    assert.ok(attrCount <= GUIDE_MAX_ATTRIBUTES, `expected <= ${GUIDE_MAX_ATTRIBUTES} attributes, got ${attrCount}`)
    layer.dispose()
})

const solid = (rgb, alpha) => ({ kind: 'solid', rgb, alpha })

test('gpuCueSink emits exact Voronoi bisectors for unequal chords, 180-deg reversals, multi-runs, closed contours, and path-major bands', () => {
    const layer = createGuideLayer({ initialCapacity: 16 })
    const sink = layer.createSink()

    sink.strokePolyline(
        [[[0, 0], [100, 0], [100, 10]]],
        [{ width: 8, paint: solid([245, 165, 82], 0.5) }, { width: 2, paint: solid([252, 232, 212], 0.9) }],
    )
    assert.equal(sink.drew, true)
    assert.equal(layer.count, 4, '2 bands × 2 segments')
    const f = layer.floats
    const b = layer.bytes
    const invSqrt2 = Math.SQRT1_2

    assert.equal(f[12], 4, 'band 0 halfWidth = 4')
    assert.equal(f[16 + 12], 4, 'band 0 seg 1 halfWidth = 4')
    assert.equal(f[32 + 12], 1, 'band 1 seg 0 halfWidth = 1')
    assert.equal(f[48 + 12], 1, 'band 1 seg 1 halfWidth = 1')

    assert.equal(b[11] & 32, 0, 'open start cap has no clip0')
    assert.equal(b[11] & 64, 64, 'interior vertex sets clip1 on seg 0')
    assert.ok(Math.abs(f[6] + invSqrt2) < 1e-5 && Math.abs(f[7] + invSqrt2) < 1e-5, 'unequal chords yield exact 45° Voronoi bisector')

    assert.equal(b[12 + 11] & 32, 32, 'interior vertex sets clip0 on seg 1')
    assert.equal(b[12 + 11] & 64, 0, 'open end cap has no clip1')
    assert.ok(Math.abs(f[16 + 4] - invSqrt2) < 1e-5 && Math.abs(f[16 + 5] - invSqrt2) < 1e-5)
    assert.equal(f[16 + 15], 100, 'path arc length offset carries into seg 1')

    layer.reset()
    const revSink = layer.createSink()
    revSink.strokePolyline([[[0, 0], [10, 0], [0, 0]]], [{ width: 4, paint: solid([255, 255, 255], 1) }])
    assert.equal(layer.count, 2)
    assert.equal(layer.bytes[11] & 64, 0, '180-deg reversal skips clip1')
    assert.equal(layer.bytes[12 + 11] & 32, 0, '180-deg reversal skips clip0')

    layer.reset()
    const multiSink = layer.createSink()
    multiSink.strokePolyline([[[0, 0], [10, 0]], [[20, 0], [30, 0]]], [{ width: 2, paint: solid([255, 255, 255], 1) }])
    assert.equal(layer.count, 2)
    assert.equal(layer.bytes[11] & (32 | 64), 0, 'run 0 isolated')
    assert.equal(layer.bytes[12 + 11] & (32 | 64), 0, 'run 1 isolated')

    layer.reset()
    const closedSink = layer.createSink()
    closedSink.strokePolyline(
        [[[0, 0], [10, 0], [10, 10], [0, 10]]],
        [{ width: 3, paint: solid([255, 200, 100], 1) }],
        { closed: true },
    )
    assert.equal(layer.count, 4)
    for (let i = 0; i < 4; i++) {
        assert.equal(layer.bytes[i * 12 + 11] & (32 | 64), 32 | 64, `closed edge ${i} has both Voronoi clips`)
    }
    layer.dispose()
})

test('gpuCueSink fillPoly orders beforeStrokes -> fan fill -> afterStrokes, partitions interior spokes, and delegates fullTurn', () => {
    const layer = createGuideLayer({ initialCapacity: 16 })
    const delegated = []
    const fallback = { fillPoly: (pts, opts) => delegated.push({ pts, opts }) }
    const sink = layer.createSink(fallback)

    sink.fillPoly([[0, 0], [10, 0], [7, 7], [0, 10]], {
        fanOrigin: [0, 0],
        fill: {
            rgb: [245, 165, 82],
            alpha: 1,
            radial: { center: [0, 0], r0: 0, r1: 10, rgb0: [245, 165, 82], rgb1: [245, 165, 82], a0: 0.22, stop1: 0.55, a1: 0.09, a2: 0.28 },
        },
    })
    assert.equal(layer.count, 2)
    assert.equal(layer.bytes[8], 2, 'kind = KIND_TRI')
    assert.equal(layer.bytes[11] & (4 | 8 | 16), 4 | 8, 'first fan tri: AA on edge0 & edge1, hard interior edge2')
    assert.equal(layer.bytes[12 + 11] & (4 | 8 | 16), 8 | 16, 'last fan tri: hard interior edge0, AA on edge1 & edge2')
    assert.equal(layer.bytes[10], Math.round(0.55 * 255), 'radial stop1 = 0.55 preserved')

    layer.reset()
    const contour = [[6, 0], [2, -2], [-1, -4], [-2, -2], [0, 0], [-2, 2], [-1, 4], [2, 2]]
    sink.fillPoly(contour, {
        fanOrigin: contour[4],
        beforeStrokes: [{ width: 6, paint: solid([245, 165, 82], 0.16) }],
        fill: {
            rgb: [245, 165, 82],
            alpha: 1,
            linear: { from: [-2, 0], to: [6, 0], rgb0: [245, 165, 82], rgb1: [252, 232, 212], a0: 0.13, stop1: 0, a1: 0.13, a2: 0.35 },
        },
        afterStrokes: [{ width: 1.5, paint: solid([252, 232, 212], 0.92) }],
    })
    assert.equal(layer.count, 8 + 6 + 8, '8 outer capsules + 6 fan tris + 8 core capsules in exact painter order')
    assert.equal(layer.bytes[0 * 12 + 8], 0, 'beforeStrokes emitted first (capsule)')
    assert.equal(layer.bytes[8 * 12 + 8], 2, 'body fan emitted middle (triangle)')
    assert.equal(layer.bytes[8 * 12 + 0], 245, 'linear rgb0 preserved')
    assert.equal(layer.bytes[8 * 12 + 4], 252, 'linear rgb1 preserved')
    assert.equal(layer.bytes[14 * 12 + 8], 0, 'afterStrokes emitted last (capsule)')

    layer.reset()
    sink.fillPoly([[0, 0], [10, 0], [0, 10]], { fanOrigin: [0, 0], fill: solid([245, 165, 82], 0.2), fullTurn: true })
    assert.equal(layer.count, 0)
    assert.equal(delegated.length, 1)
    assert.equal(sink.fallback, fallback)
    layer.dispose()
})

test('createGuideLayer grows geometry cleanly (fresh VAO) and compositor isolates guide scene from stage.scene (C5)', () => {
    const layer = createGuideLayer({ initialCapacity: 16 })
    const initialGeom = layer.geometry
    const sink = layer.createSink()
    const discPaint = (center, r1) => ({
        rgb: [245, 165, 82],
        alpha: 1,
        radial: { center, r0: 0, r1, rgb0: [245, 165, 82], rgb1: [245, 165, 82], a0: 0.24, stop1: 0.45, a1: 0.095, a2: 0 },
    })
    for (let i = 0; i < 20; i++) {
        sink.fillDisc([i * 10, 0], 12, { paint: discPaint([i * 10, 0], 12) })
    }
    assert.equal(layer.count, 20)
    assert.ok(layer.capacity >= 32)
    assert.notEqual(layer.geometry, initialGeom, 'buffer growth replaces InstancedBufferGeometry for fresh VAO')
    assert.equal(layer.mesh.geometry, layer.geometry)
    assert.equal(layer.floats[0], 0)
    assert.equal(layer.floats[19 * 16], 190)
    layer.dispose()

    const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const materials = createMaterialCache()
    const scene = new Scene()
    const camera = new PerspectiveCamera(50, 1, 0.1, 1000)
    const focus = createFocus()
    focus.bind(scheduler)
    const compositor = createCompositor(scheduler, {
        scene, camera, requestRender() {}, viewOffset: () => SE3.identity(), materials,
    }, { focus, createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }) })

    const guideSink = compositor.beginGuideCue()
    guideSink.fillDisc([500, 200], 15, { paint: discPaint([500, 200], 15) })
    const guideScene = compositor.prepareGuideScene({ width: 800, height: 600, dpr: 2, ox: 420, oy: 12 })
    assert.ok(guideScene)
    assert.equal(compositor.guideInstances, 1)
    assert.equal(scene.children.length, 0, 'stage.scene stays pure without guide meshes (C5)')
    const u = guideScene.children[0].material.uniforms
    assert.deepEqual([u.uOrigin.value.x, u.uOrigin.value.y], [420, 12], 'uOrigin cancels overlay.left/top shift (C6)')
    assert.equal(u.uDpr.value, 2)

    compositor.clearGuideScene()
    assert.equal(compositor.guideInstances, 0)
    assert.equal(guideScene.children[0].geometry.instanceCount, 0)
    assert.equal(guideScene.children[0].visible, false)

    compositor.dispose()
    materials.dispose()
})

test('play_cue_paint layers emit valid GPU instances through gpuCueSink with zero 2D calls except fullTurn', () => {
    const layer = createGuideLayer({ initialCapacity: 64 })
    let drawCtxCalls = 0
    const mockCtx = {
        save() {}, restore() {}, beginPath() {}, closePath() {},
        moveTo() {}, lineTo() {}, arc() {}, stroke() {}, fill() {}, setLineDash() {},
    }
    const drawCtx = () => { drawCtxCalls++; return mockCtx }
    const sink = layer.createSink(canvas2dSink(drawCtx))
    const env = kindleEnvelope(0)
    const projectPoint = ([x, y]) => [400 + x * 4, 300 - y * 4]
    const project = (a, b) => [projectPoint(a), projectPoint(b)]

    const turn = {
        position: [0, 0, 0],
        start: [1, 0, 0],
        tangent: [0, 1, 0],
        end: [0, 1, 0],
        forward: [0, 1, 0],
        up: [0, 0, 1],
        angleRad: Math.PI / 2,
        rollOnly: false,
    }
    const turnLayer = makeTurnLayer({ turns: [turn], envelope: env })
    turnLayer.paint({ projectPoint, drawCtx, now: 300, sink })

    assert.equal(drawCtxCalls, 0, 'normal turn emits zero Canvas2D calls (C7)')
    assert.ok(layer.count > 20, `expected >20 GPU instances for a turn guide, got ${layer.count}`)
    let dashedCapsules = 0
    for (let i = 0; i < layer.count; i++) {
        if (layer.bytes[i * 12 + 8] === 0 && (layer.bytes[i * 12 + 11] & 128) !== 0) dashedCapsules++
    }
    assert.equal(dashedCapsules, 2, 'dark-theme sightline emits dash flag on both glow and core strokes')

    const headLayer = makeHeadLayer({
        heads: [{ position: [0, 0, 0], forward: [1, 0, 0], up: [0, 0, 1] }],
        envelope: env,
    })
    layer.reset()
    drawCtxCalls = 0
    headLayer.paint({ projectPoint, drawCtx, now: 300, sink })
    assert.equal(drawCtxCalls, 0, 'head layer emits zero Canvas2D calls (C7)')
    assert.ok(layer.count > 10, 'head layer emits GPU instances')
    const headTriSigns = []
    for (let i = 0; i < layer.count; i++) {
        if (layer.bytes[i * 12 + 8] === 2 && (layer.bytes[i * 12 + 11] & 1) !== 0) {
            const fo = i * 16
            const ax = layer.floats[fo], ay = layer.floats[fo + 1]
            const bx = layer.floats[fo + 2], by = layer.floats[fo + 3]
            const cx = layer.floats[fo + 4], cy = layer.floats[fo + 5]
            headTriSigns.push(Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)))
        }
    }
    assert.equal(headTriSigns.length, 6, 'concave 8-vertex head contour fans into 6 gradient triangles')
    assert.ok(headTriSigns.every(s => s !== 0 && s === headTriSigns[0]), 'head contour fan has consistent non-inverted winding')

    // Verify glide and stroke layers emit GPU instances with zero 2D calls
    layer.reset()
    drawCtxCalls = 0
    makeGlideLayer({ glides: [{ from: [0, 0, 0], to: [10, 0, 0] }], envelope: env })
        .paint({ project, drawCtx, now: 300, sink })
    makeStrokeLayer({ segments: [{ from: [0, 0, 0], to: [10, 0, 0] }], envelope: env })
        .paint({ project, drawCtx, now: 300, sink })
    assert.equal(drawCtxCalls, 0, 'glide + stroke layers emit zero Canvas2D calls')
    assert.ok(layer.count >= 6, 'glide + stroke bands emitted to GPU')

    // Verify fullTurn delegates cleanly to 2D fallback
    layer.reset()
    drawCtxCalls = 0
    const fullTurn = { ...turn, angleRad: Math.PI * 2 }
    makeTurnLayer({ turns: [fullTurn], envelope: env }).paint({ projectPoint, drawCtx, now: 300, sink })
    assert.equal(layer.count, 0, 'fullTurn delegates completely to 2D fallback')
    assert.ok(drawCtxCalls > 0, 'fullTurn invokes lazy 2D fallback')

    layer.dispose()
})



