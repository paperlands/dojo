import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { Matrix4, PerspectiveCamera, Scene, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { SE3, AXIS_X, AXIS_Y, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import {
    createViewSnapshot,
    isParallelProjection,
    poseMatrix,
    projectPoint,
    renderViewPass,
    sameViewProjection,
    unprojectRay,
} from '../../../assets/js/turtling/view_snapshot.js'
import {
    createObservation,
    mirrorMatrix,
    parallelView,
    reflectPoint,
    reflectView,
    windowView,
} from '../../../assets/js/turtling/optics.js'
import { createScheduler, metaRoot, frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'

const W = 480
const H = 300
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-5) => close(a[0], b[0], eps) && close(a[1], b[1], eps) && close(a[2], b[2], eps)

function rayDistance(ray, point) {
    const dx = point[0] - ray.origin[0]
    const dy = point[1] - ray.origin[1]
    const dz = point[2] - ray.origin[2]
    const t = dx * ray.direction[0] + dy * ray.direction[1] + dz * ray.direction[2]
    const cx = dx - t * ray.direction[0]
    const cy = dy - t * ray.direction[1]
    const cz = dz - t * ray.direction[2]
    return { t, perp: Math.hypot(cx, cy, cz) }
}

function makeDeps() {
    return { mathParser: new Parser(), mathEvaluator: new Evaluator() }
}

function makeStubStage() {
    const scene = new Scene()
    const camera = new PerspectiveCamera(50, W / H, 1, 4000)
    camera.position.set(0, 0, 500)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    camera.updateProjectionMatrix()
    const mat = () => ({ dispose() {}, resolution: { set() {} } })
    const materials = {
        get: mat,
        getInk: mat,
        getLine: mat,
        getMesh: mat,
        release() {},
        clear() {},
        updateResolution() {},
    }
    return {
        scene,
        camera,
        materials,
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }
}

function bootScore(source) {
    const ast = parseProgram(source)
    const err = ast.find(n => n.type === 'Error')
    assert.equal(err, undefined, `parse error: ${err?.message ?? err?.value}`)
    const stage = makeStubStage()
    const scheduler = createScheduler(metaRoot(), {
        createDeps: makeDeps,
        execOpts: { color: '#e2e8f0', strokeMax: 1, breathEvery: 0, traceGeometry: false },
        channelCapacity: 512,
        clock: () => 0,
    })
    const focus = createFocus(scheduler)
    const compositor = createCompositor(scheduler, stage, {
        focus,
        createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }),
    })
    const host = scheduler.hotSwapChild('film', {
        name: 'film',
        origin: SE3.identity(),
        frame: null,
        style: { color: '#e2e8f0', thickness: 2, down: true, showTurtle: 10 },
        code: { ast, functions: {} },
        env: { userspace: new Map(), loopCounter: 0, scope: {} },
    })
    compositor.seekTo(0, { budgetMs: 500, settle: true, publish: false })
    const find = name => host.children.get(name) ?? null
    const seek = (to, step = 100) => {
        for (let cur = scheduler.lastTickTime + step; cur < to; cur += step) {
            compositor.seekTo(cur, { budgetMs: 500, settle: true, publish: false })
        }
        compositor.seekTo(to, { budgetMs: 500, settle: true, publish: false })
        return scheduler.lastTickTime
    }
    return { stage, scheduler, compositor, find, seek }
}

describe('core optical relations (optics.js)', () => {
    test('an ordinary pose survives JSON round-trip; a view retains no live metadata', () => {
        const pose = SE3.rotateLocal(SE3.translateLocal(SE3.identity(), 6, -2, 11), AXIS_Y, 33)
        const plain = JSON.parse(JSON.stringify(pose))
        const pinhole = SE3.apply(pose, [40, -30, 400])
        const options = { width: W, height: H, halfWidth: 120, halfHeight: 75, time: { live:true } }
        const window = windowView(pinhole, plain, options)
        assert.equal(window.status, 'ready')
        assert.equal(window.time, null)
        assert.deepEqual(window, windowView(pinhole, pose, options))
        const parallel = parallelView(plain, options)
        assert.equal(parallel.status, 'ready')
        assert.deepEqual(parallel, parallelView(pose, options))
        assert.equal(windowView(pinhole, plain, { ...options, near:0 }).status, 'unavailable')
    })
    test('windowView locks physical window corners 1:1 across standoff, off-axis shift, and window pose, and refuses honestly', () => {
        const glassPose = SE3.rotateLocal(SE3.translateLocal(SE3.identity(), 18, -12, 24), AXIS_Y, 22)
        const halfWidth = 110
        const halfHeight = 70
        const corners = [
            { local: [-halfWidth, halfHeight, 0], px: [0, 0] },
            { local: [halfWidth, halfHeight, 0], px: [W, 0] },
            { local: [halfWidth, -halfHeight, 0], px: [W, H] },
            { local: [-halfWidth, -halfHeight, 0], px: [0, H] },
        ]
        for (const localEye of [[0, 0, 140], [45, -25, 360], [-80, 30, 1800]]) {
            const pinhole = SE3.apply(glassPose, localEye)
            const view = windowView(pinhole, glassPose, {
                halfWidth, halfHeight, width: W, height: H, near: 1, far: 5000,
                frame: { liveHandle: true },
            })
            assert.equal(view.status, 'ready')
            assert.equal(view.frame, null, 'non-primitive frame handles are never embedded in snapshots')
            assert.equal(isParallelProjection(view), false)
            assert.ok(Object.isFrozen(view))
            for (const { local, px } of corners) {
                const worldCorner = SE3.apply(glassPose, local)
                const got = projectPoint(view, worldCorner)
                assert.ok(got, 'corner must project')
                assert.ok(close(got.x, px[0], 1e-4), `corner x ${got.x} !== ${px[0]}`)
                assert.ok(close(got.y, px[1], 1e-4), `corner y ${got.y} !== ${px[1]}`)
            }
            const sample = SE3.apply(glassPose, [24, -18, -90])
            const projected = projectPoint(view, sample)
            const ray = unprojectRay(view, projected.x, projected.y)
            assert.ok(near3(ray.origin, pinhole, 1e-5))
            const { t, perp } = rayDistance(ray, sample)
            assert.ok(t > 0 && perp < 1e-5)
        }

        const behind = windowView(SE3.apply(glassPose, [0, 0, -10]), glassPose, {
            halfWidth, halfHeight, width: W, height: H, near: 1, far: 4000,
        })
        assert.equal(behind.status, 'unavailable')
        assert.equal(behind.reason, 'pinhole-not-in-front-of-window')
        assert.equal(behind.worldToView, null)

        const badSize = windowView([0, 0, 300], SE3.identity(), {
            halfWidth: 0, halfHeight, width: W, height: H,
        })
        assert.equal(badSize.status, 'unavailable')
        assert.equal(badSize.reason, 'invalid-window-size')
    })

    test('parallelView unifies orthographic and oblique shear centered on paper z = 0 with exact unproject bijection', () => {
        const paper = SE3.rotateLocal(SE3.translateLocal(SE3.identity(), 10, -5, 15), AXIS_Z, 15)
        const ortho = parallelView(paper, {
            halfWidth: 160, halfHeight: 100, near: -400, far: 400, width: W, height: H,
        })
        const oblique = parallelView(paper, {
            halfWidth: 160, halfHeight: 100, near: -400, far: 400, shearX: 0.45, shearY: -0.3, width: W, height: H,
        })
        assert.equal(ortho.status, 'ready')
        assert.equal(oblique.status, 'ready')
        assert.equal(isParallelProjection(ortho), true)
        assert.equal(isParallelProjection(oblique), true)

        const onPaper = SE3.apply(paper, [42, -28, 0])
        const pOrtho = projectPoint(ortho, onPaper)
        const pOblique = projectPoint(oblique, onPaper)
        assert.ok(close(pOrtho.x, pOblique.x, 1e-5) && close(pOrtho.y, pOblique.y, 1e-5),
            'points on the paper plane z = 0 must not shift under oblique shear')

        const offPaper = SE3.apply(paper, [42, -28, 80])
        const qOrtho = projectPoint(ortho, offPaper)
        const qOblique = projectPoint(oblique, offPaper)
        assert.ok(Math.hypot(qOblique.x - qOrtho.x, qOblique.y - qOrtho.y) > 20,
            'points off the paper plane must shear linearly with depth')

        for (const view of [ortho, oblique]) {
            for (const pt of [onPaper, offPaper, SE3.apply(paper, [-60, 40, -120])]) {
                const px = projectPoint(view, pt)
                const ray = unprojectRay(view, px.x, px.y)
                const { perp } = rayDistance(ray, pt)
                assert.ok(perp < 1e-5, `parallel bijection ray miss ${perp}`)
            }
        }
    })

    test('the matrix acts on distant points exactly as the authored quarter turn does', () => {
        for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) {
            const turn = SE3.rotateLocal(SE3.identity(), axis, 90)
            const point = [1e15, -1e15, 1e15]
            const applied = new Vector3(...point).applyMatrix4(poseMatrix(turn))
            assert.deepEqual(applied.toArray(), SE3.apply(turn, point))
        }
    })
    test('reflectView composes an exact Householder involution (det = -1) onto any ready ViewSnapshot', () => {
        const origin = [-40, 20, 0]
        const normal = [Math.sqrt(3) / 2, -0.5, 0]
        const M = mirrorMatrix(origin, normal)
        assert.ok(close(M.determinant(), -1, 1e-9))
        const M2 = M.clone().multiply(M)
        const I = new Matrix4().identity()
        for (let i = 0; i < 16; i++) assert.ok(close(M2.elements[i], I.elements[i], 1e-9))

        const base = windowView([20, -15, 260], SE3.identity(), {
            halfWidth: 160, halfHeight: 100, width: W, height: H, near: 1, far: 4000,
        })
        const mirrored = reflectView(base, origin, normal)
        assert.equal(mirrored.status, 'ready')
        assert.ok(close(new Matrix4().fromArray(mirrored.worldToView).determinant(), -1, 1e-6))

        const twice = reflectView(mirrored, origin, normal)
        const probe = [10, 15, 20]
        const pBase = projectPoint(base, probe)
        const pTwice = projectPoint(twice, probe)
        assert.ok(pBase && pTwice && close(pBase.x, pTwice.x, 1e-5) && close(pBase.y, pTwice.y, 1e-5))

        const pMirror = projectPoint(mirrored, probe)
        const pReflectedWorld = projectPoint(base, reflectPoint(probe, origin, normal))
        assert.ok(pMirror && pReflectedWorld && close(pMirror.x, pReflectedWorld.x, 1e-5) && close(pMirror.y, pReflectedWorld.y, 1e-5))

        assert.equal(reflectView(base, origin, [0, 0, 0]).status, 'unavailable')
        assert.equal(reflectView(createViewSnapshot({ status: 'unavailable', reason: 'dark' }), origin, normal).status, 'unavailable')
    })

    test('D061 identity and settled-instant discipline: namesake replacement, wrong time, and unsettled state all refuse', () => {
        const source = `hide
jmpto (0, 0, 300)
as pinhole do
  hide
  speed 60
  fw 40
end
home
as glass do
  hide
  jmpto (-110, -70, 0)
  goto (110, -70, 0)
end
`
        const { scheduler, compositor, find, seek } = bootScore(source)
        const P = find('pinhole')
        const glass = find('glass')
        assert.ok(P && glass)

        const t0 = seek(300)
        const okView = createObservation(scheduler, t0).window(P, glass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(okView.status, 'ready')
        assert.equal(okView.time, t0)
        assert.equal(scheduler.lastTickTime, t0, 'observation never advances H')

        const wrongPast = createObservation(scheduler, t0 - 100).window(P, glass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(wrongPast.status, 'unavailable')
        assert.equal(wrongPast.reason, 'unmatched-instant')

        const wrongFuture = createObservation(scheduler, t0 + 100).window(P, glass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(wrongFuture.status, 'unavailable')
        assert.equal(wrongFuture.reason, 'unmatched-instant')

        const unsettledScheduler = {
            ...scheduler,
            isSettledThrough: () => false,
        }
        const unsettled = createObservation(unsettledScheduler, t0).window(P, glass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(unsettled.status, 'unavailable')
        assert.equal(unsettled.reason, 'unsettled-instant')

        const replacementAst = parseProgram(`hide
jmpto (15, 0, 320)
as pinhole do
  hide
end
home
as glass do
  hide
end
`)
        const replacedHost = scheduler.hotSwapChild('film', {
            name: 'film',
            origin: SE3.identity(),
            frame: null,
            style: { color: '#e2e8f0', thickness: 2, down: true, showTurtle: 10 },
            code: { ast: replacementAst, functions: {} },
            env: { userspace: new Map(), loopCounter: 0, scope: {} },
        })
        compositor.seekTo(t0, { budgetMs: 500, settle: true, publish: false })
        const namesakeP = replacedHost.children.get('pinhole')
        const namesakeGlass = replacedHost.children.get('glass')
        assert.ok(namesakeP && namesakeP !== P)
        assert.ok(namesakeGlass && namesakeGlass !== glass)

        const hijackedP = createObservation(scheduler, t0).window(P, namesakeGlass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(hijackedP.status, 'unavailable')
        assert.equal(hijackedP.reason, 'retired-being')

        const hijackedW = createObservation(scheduler, t0).window(namesakeP, glass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(hijackedW.status, 'unavailable')
        assert.equal(hijackedW.reason, 'retired-being')

        const freshView = createObservation(scheduler, t0).window(namesakeP, namesakeGlass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(freshView.status, 'ready')

        const freshParallel = createObservation(scheduler, t0).parallel(namesakeGlass, {
            halfWidth: 160, halfHeight: 100, near: -400, far: 400, shearX: 0.25, shearY: -0.15, width: W, height: H,
        })
        assert.equal(freshParallel.status, 'ready')
        assert.equal(isParallelProjection(freshParallel), true)

        namesakeP.error = { message: 'boom' }
        const faulted = createObservation(scheduler, t0).window(namesakeP, namesakeGlass, {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        assert.equal(faulted.status, 'unavailable')
        assert.equal(faulted.reason, 'faulted-being')
        assert.equal(renderViewPass({ render() { throw new Error('must not render') } }, new Scene(), faulted, {
            camera: new PerspectiveCamera(),
        }), false)

        compositor.dispose()
    })

    test('ordinary sphere-riding being drives a window alongside concurrent second rig and legacy eye without interference', () => {
        const score = `hide
let R = 260
jmpto 0 0 R
let riderCam
home
let distance(riderCam, origin) = R

as riderCam do
  hide
  speed 120
  fw 110
end

jmpto (60, -20, 320)
as dollyCam do
  hide
  speed 70
  arc 60 90
end

as glass do
  hide
  jmpto (-110, -70, 0)
  goto (110, -70, 0)
  goto (110, 70, 0)
  goto (-110, 70, 0)
  goto (-110, -70, 0)
end

jmpto (20, 10, 40)
as dancer do
  hide
  speed 60
  arc 30 180
end

as eye do
  speed 50
  fw 80
end
`
        const { stage, scheduler, compositor, find, seek } = bootScore(score)
        const riderCam = find('riderCam')
        const dollyCam = find('dollyCam')
        const glass = find('glass')
        const dancer = find('dancer')
        const legacyEye = find('eye')
        assert.ok(riderCam && dollyCam && glass && dancer && legacyEye)
        assert.equal(riderCam.isLens, false, 'sphere-riding camera is an ordinary being, not isLens')
        assert.equal(legacyEye.isLens, true, 'legacy as eye stays intact')

        const cameraWorldBefore = stage.camera.matrixWorld.toArray()
        const cameraProjBefore = stage.camera.projectionMatrix.toArray()

        const renderedTargets = []
        let activeTarget = null
        const fakeRenderer = {
            autoClear: true,
            getRenderTarget: () => activeTarget,
            setRenderTarget: (rt) => { activeTarget = rt },
            render(scene, cam) {
                renderedTargets.push({ target: activeTarget, scene, det: cam.matrixWorldInverse.determinant() })
            },
        }
        const passCam = new PerspectiveCamera()
        const sinkA = { id: 'pane-rider' }
        const sinkB = { id: 'pane-dolly' }
        const sinkM = { id: 'pane-mirror' }

        const riderSamples = []
        for (const t of [0, 300, 600, 900]) {
            const Hnow = seek(t)
            const obs = createObservation(scheduler, Hnow)
            const pRider = obs.pose(riderCam)
            assert.ok(pRider)
            const radius = Math.hypot(...pRider.position)
            assert.ok(close(radius, 260, 1e-3), `riderCam stayed on sphere R=260, got ${radius}`)
            riderSamples.push(pRider.position)

            const viewA = obs.window(riderCam, glass, { halfWidth: 110, halfHeight: 70, width: W, height: H })
            const viewB = obs.window(dollyCam, glass, { halfWidth: 110, halfHeight: 70, width: W, height: H })
            const viewM = reflectView(viewA, [-135, 35, 35], [Math.sqrt(3) / 2, -0.5, 0])
            assert.equal(viewA.status, 'ready')
            assert.equal(viewB.status, 'ready')
            assert.equal(viewM.status, 'ready')

            const dancerPos = frameWorldTransform(dancer, Hnow).position
            const eyePos = frameWorldTransform(legacyEye, Hnow).position

            assert.equal(renderViewPass(fakeRenderer, stage.scene, viewA, { camera: passCam, renderTarget: sinkA }), true)
            assert.equal(renderViewPass(fakeRenderer, stage.scene, viewB, { camera: passCam, renderTarget: sinkB }), true)
            assert.equal(renderViewPass(fakeRenderer, stage.scene, viewM, { camera: passCam, renderTarget: sinkM }), true)

            assert.deepEqual(frameWorldTransform(dancer, Hnow).position, dancerPos)
            assert.deepEqual(frameWorldTransform(legacyEye, Hnow).position, eyePos)
            assert.equal(scheduler.lastTickTime, Hnow)
            assert.deepEqual(stage.camera.matrixWorld.toArray(), cameraWorldBefore)
            assert.deepEqual(stage.camera.projectionMatrix.toArray(), cameraProjBefore)
            assert.equal(activeTarget, null)
        }

        assert.ok(Math.hypot(
            riderSamples.at(-1)[0] - riderSamples[0][0],
            riderSamples.at(-1)[1] - riderSamples[0][1],
            riderSamples.at(-1)[2] - riderSamples[0][2],
        ) > 50, 'sphere-riding camera genuinely traveled along the sphere')
        assert.equal(renderedTargets.length, 12)
        assert.ok(renderedTargets.filter(r => r.target === sinkM).every(r => r.det < 0))
        compositor.dispose()

        // Fence-post determinism: direct(600), fine-grid(600), and reboot-from-1000-replay(600) agree identically
        const direct = bootScore(score)
        direct.seek(600, 600)
        const vDirect = createObservation(direct.scheduler, 600).window(direct.find('riderCam'), direct.find('glass'), {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        direct.compositor.dispose()

        const fine = bootScore(score)
        fine.seek(600, 50)
        const vFine = createObservation(fine.scheduler, 600).window(fine.find('riderCam'), fine.find('glass'), {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        fine.compositor.dispose()

        const replayed = bootScore(score)
        replayed.seek(1000, 100)
        replayed.compositor.dispose()
        const back = bootScore(score)
        back.seek(600, 100)
        const vBack = createObservation(back.scheduler, 600).window(back.find('riderCam'), back.find('glass'), {
            halfWidth: 110, halfHeight: 70, width: W, height: H,
        })
        back.compositor.dispose()

        assert.equal(sameViewProjection(vDirect, vFine), true)
        assert.equal(sameViewProjection(vDirect, vBack), true)
    })
})
