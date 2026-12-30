// The effective view of one rendered frame: frozen data, two pure helpers, and
// the frame fan. Run with: node --test test/js/host/view_snapshot_test.mjs
// (id:host-embedding-slice-1-view)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { PerspectiveCamera, Vector3 } from '../../../assets/js/utils/three-entry.js'
import {
    worldToViewOf, createViewSnapshot, projectPoint, pointProjector, segmentProjector, unprojectRay,
    sameViewProjection, isParallelProjection, applyViewToCamera, renderViewPass, reframeCamera,
} from '../../../assets/js/turtling/view_snapshot.js'
import { createViewFan } from '../../../assets/js/turtling/view_fan.js'
import { Group, Matrix4, Raycaster, Scene, Vector2 } from '../../../assets/js/utils/three-entry.js'
import { SE3, AXIS_X, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { createLinearFlow } from '../../../assets/js/turtling/flow.js'
import { eyeCameraPose } from '../../../assets/js/turtling/view.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import { headlessWorld, projectPoint as publicProjectPoint, unprojectRay as publicUnprojectRay } from './harness.mjs'

const W = 320
const H = 240
const RECT = { left: 40, top: 20, width: W, height: H, right: 40 + W, bottom: 20 + H }

function camera({ position = [0, 0, 500] } = {}) {
    const c = new PerspectiveCamera(60, W / H, 0.1, 10000)
    c.position.set(...position)
    c.lookAt(0, 0, 0)
    c.updateMatrixWorld()
    c.updateProjectionMatrix()
    return c
}

function viewOf(overrides = {}) {
    const c = camera()
    return createViewSnapshot({
        status: 'ready', frame: 7, time: 1234,
        width: W, height: H, dpr: 2, rect: RECT,
        worldToView: worldToViewOf(c, null),
        projection: c.projectionMatrix,
        ...overrides,
    })
}

const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps
const near = (a, b, eps = 1e-6) => Math.abs(a[0] - b[0]) < eps
    && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps

test('a crossing segment clips to the viewport even when neither endpoint projects', () => {
    const view = viewOf(), a = [-1000, 0, 0], b = [1000, 0, 0]
    assert.equal(projectPoint(view, a), null)
    assert.equal(projectPoint(view, b), null)
    const project = segmentProjector(view)
    const [[x, y], [u, v]] = project(a, b)
    assert.ok(close(x, 0) && close(u, W) && close(y, H / 2) && close(v, H / 2))
    assert.equal(project([-1000, 2000, 0], [1000, 2000, 0]), null)
    assert.equal(project([0, 0, 512], [0, 0, 513]), null)
    assert.equal(segmentProjector(null)(a, b), null)
})

test('a prepared point projector reuses its view and preserves point clipping', () => {
    const view = viewOf()
    let reads = 0
    const project = pointProjector({
        ...view,
        get projection() { reads++; return view.projection },
    })
    const readsAfterPrepare = reads
    assert.ok(readsAfterPrepare > 0)
    for (const point of [[0, 0, 0], [7, -9, 2], [1e5, 0, 0], [0, 0, 500], [0, 0, -20000], [NaN, 2, 3], null]) {
        assert.deepEqual(project(point), projectPoint(view, point))
    }
    assert.equal(reads, readsAfterPrepare)
    assert.equal(pointProjector(null)([0, 0, 0]), null)
})

describe('units and composition', () => {
    test('the origin projects to the centre of the content box, in CSS content px', () => {
        const p = projectPoint(viewOf(), [0, 0, 0])
        assert.ok(p)
        assert.ok(close(p.x, W / 2), `x ${p.x}`)
        assert.ok(close(p.y, H / 2), `y ${p.y}`)
    })

    test('the client box offset is not baked into the point', () => {
        const shifted = viewOf({ rect: { ...RECT, left: 401, top: 202, right: 401 + W, bottom: 202 + H } })
        const p = projectPoint(shifted, [0, 0, 0])
        assert.ok(close(p.x, W / 2) && close(p.y, H / 2))
        assert.equal('rect' in shifted, false, 'client placement is not a rendering fact')
    })

    test('worldToView carries the reframe exactly once', () => {
        const c = camera()
        const plain = projectPoint(viewOf(), [10, 0, 0])
        // scene = reframe · world: a −10 shift makes world 20 land where 10 did.
        const moved = createViewSnapshot({
            status: 'ready', width: W, height: H, rect: RECT,
            worldToView: worldToViewOf(c, {
                rotation: { x: 0, y: 0, z: 0, w: 1 }, position: [-10, 0, 0],
            }),
            projection: c.projectionMatrix,
        })
        const shifted = projectPoint(moved, [20, 0, 0])
        assert.ok(plain && shifted)
        assert.ok(close(plain.x, shifted.x) && close(plain.y, shifted.y))
    })

    test('the snapshot is the canonical small shape', () => {
        const v = viewOf()
        assert.deepEqual(Object.keys(v).sort(), [
            'dpr', 'frame', 'height', 'kind', 'projection', 'reason',
            'status', 'time', 'width', 'worldToView',
        ])
    })
})

describe('status is measured', () => {
    for (const status of ['collapsed', 'transformed', 'unavailable']) {
        test(`${status}: every helper refuses`, () => {
            const v = viewOf({ status, width: 0, height: 0 })
            assert.equal(v.status, status)
            assert.equal(projectPoint(v, [0, 0, 0]), null)
            assert.equal(unprojectRay(v, 10, 10), null)
            assert.equal(v.worldToView, null)
            assert.equal(v.projection, null)
        })
    }
    test('a zero box cannot project even when it claims ready', () => {
        const v = viewOf({ width: 0, height: 0 })
        assert.equal(projectPoint(v, [0, 0, 0]), null)
        assert.equal(unprojectRay(v, 0, 0), null)
    })
})

describe('clip and sparse input', () => {
    test('behind the eye is null', () => {
        assert.equal(projectPoint(viewOf(), [0, 0, 600]), null)
    })
    test('past the far plane is null', () => {
        assert.equal(projectPoint(viewOf(), [0, 0, -20000]), null)
    })
    test('at the eye is null', () => {
        assert.equal(projectPoint(viewOf(), [0, 0, 500]), null)
    })
    test('beyond the frame is null', () => {
        assert.equal(projectPoint(viewOf(), [100000, 0, 0]), null)
    })
    test('non-finite and short points are null', () => {
        const v = viewOf()
        assert.equal(projectPoint(v, [NaN, 0, 0]), null)
        assert.equal(projectPoint(v, [0, Infinity, 0]), null)
        assert.equal(projectPoint(v, [0, 0]), null)
        assert.equal(projectPoint(v, null), null)
        assert.equal(projectPoint(v, { x: 0, y: 0, z: 0 }), null)
        assert.equal(unprojectRay(v, NaN, 10), null)
        assert.equal(unprojectRay(v, 10, Infinity), null)
        assert.equal(unprojectRay(v, -1, 10), null)
        assert.equal(unprojectRay(v, W + 1, 10), null)
    })
    test('a missing matrix refuses instead of inventing a projection', () => {
        const v = viewOf({ worldToView: null })
        assert.equal(v.worldToView, null)
        assert.equal(projectPoint(v, [0, 0, 0]), null)
        assert.equal(unprojectRay(v, 1, 1), null)
    })
})

describe('project and unproject agree', () => {
    test('the ray through the centre is the eye looking at the origin', () => {
        const ray = unprojectRay(viewOf(), W / 2, H / 2)
        assert.ok(ray)
        assert.ok(near(ray.origin, [0, 0, 500]))
        assert.ok(near(ray.direction, [0, 0, -1]), `direction ${ray.direction}`)
    })

    test('a point on the ray projects back to the same pixel', () => {
        const v = viewOf()
        for (const [x, y] of [[0, 0], [W, H], [W / 3, H / 4], [W - 1, 3]]) {
            const ray = unprojectRay(v, x, y)
            assert.ok(ray, `ray at ${x},${y}`)
            const point = [
                ray.origin[0] + ray.direction[0] * 400,
                ray.origin[1] + ray.direction[1] * 400,
                ray.origin[2] + ray.direction[2] * 400,
            ]
            const back = projectPoint(v, point)
            assert.ok(back, `project at ${x},${y}`)
            assert.ok(close(back.x, x) && close(back.y, y), `${x},${y} -> ${back.x},${back.y}`)
        }
    })

    test('a reframe unwraps the ray and the eye into the consumer world', () => {
        const c = camera()
        const v = createViewSnapshot({
            status: 'ready', width: W, height: H, rect: RECT,
            worldToView: worldToViewOf(c, {
                rotation: { x: 0, y: 0, z: 0, w: 1 }, position: [10, 0, 0],
            }),
            projection: c.projectionMatrix,
        })
        // scene = reframe · world, so the consumer-world eye sits at R⁻¹·C.
        const ray = unprojectRay(v, W / 2, H / 2)
        assert.ok(near(ray.origin, [-10, 0, 500]))
        const back = projectPoint(v, [-10, 0, 0])
        assert.ok(close(back.x, W / 2) && close(back.y, H / 2))
    })
})

describe('a stored view cannot move', () => {
    test('the view is deeply frozen plain data', () => {
        const v = viewOf()
        assert.ok(Object.isFrozen(v))
        assert.ok(Object.isFrozen(v.projection))
        assert.ok(Object.isFrozen(v.worldToView))
        assert.throws(() => { v.status = 'collapsed' })
        assert.equal(v.kind, 'view')
        assert.equal(v.frame, 7)
        assert.equal(v.time, 1234)
        assert.equal(v.dpr, 2)
    })

    test('later camera and reframe changes do not touch an old view', () => {
        const c = camera()
        const reframe = { rotation: { x: 0, y: 0, z: 0, w: 1 }, position: [0, 0, 0] }
        const v = createViewSnapshot({
            status: 'ready', width: W, height: H, rect: RECT,
            worldToView: worldToViewOf(c, reframe), projection: c.projectionMatrix,
        })
        const before = projectPoint(v, [10, 0, 0])
        c.position.set(200, 0, 500)
        c.lookAt(0, 0, 0)
        c.updateMatrixWorld()
        reframe.position[0] = 900
        assert.deepEqual(projectPoint(v, [10, 0, 0]), before)
    })

    test('a stored view stays usable after its fan is cleared', () => {
        const v = viewOf()
        const fan = createViewFan()
        const stop = fan.watch(() => {})
        stop()
        fan.clear()
        assert.ok(projectPoint(v, [0, 0, 0]))
        assert.ok(unprojectRay(v, W / 2, H / 2))
    })

    test('a JSON round trip keeps the view usable', () => {
        const v = viewOf()
        const restored = JSON.parse(JSON.stringify(v))
        assert.equal(projectPoint(restored, [0, 0, 0]).x, projectPoint(v, [0, 0, 0]).x)
        const ray = unprojectRay(restored, W / 2, H / 2)
        assert.ok(near(ray.direction, [0, 0, -1]))
        const cloned = structuredClone(v)
        assert.equal(cloned.kind, 'view')
        assert.equal(projectPoint(cloned, [10, 0, 0]).x, projectPoint(v, [10, 0, 0]).x)
    })

    test('before a first frame the view is unproven, not painted', () => {
        const v = createViewSnapshot({
            status: 'ready', width: W, height: H, rect: RECT,
            worldToView: worldToViewOf(camera(), null), projection: camera().projectionMatrix,
        })
        assert.equal(v.frame, null)
        assert.equal(v.time, null)
    })
})

describe('the composition order is load-bearing', () => {
    test('the actual compositor supplies M⁻¹·E⁻¹ to the snapshot', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild('host', fork('host', 'as eye do\n  fw 100\n  rt 90\nend'))
        const c = camera(), focus = createFocus(scheduler)
        const offset = SE3.rotateLocal(SE3.identity(), AXIS_Z, 30)
        const compositor = createCompositor(scheduler, {
            scene: new Group(), camera: c, materials: { clear() {} },
            requestRender() {}, viewOffset: () => offset,
        }, { focus, createText: () => ({}) })
        compositor.advance(0)
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        focus.light = { kindled: eye.address, warm: [] }
        compositor.advance(16)
        const eyeInverse = SE3.invert(eyeCameraPose(frameWorldTransform(eye)))
        const world = SE3.apply(SE3.invert(eyeInverse), SE3.apply(offset, [20, 10, 0]))
        const scenePoint = SE3.apply(SE3.invert(offset), SE3.apply(eyeInverse, world))
        const native = new Vector3(...scenePoint).project(c)
        const snapshot = createViewSnapshot({
            status: 'ready', width: W, height: H,
            worldToView: worldToViewOf(c, compositor.viewReframe()), projection: c.projectionMatrix,
        })
        const actual = projectPoint(snapshot, world)
        assert.ok(actual)
        assert.ok(close(actual.x, (native.x * 0.5 + 0.5) * W))
        assert.ok(close(actual.y, (0.5 - native.y * 0.5) * H))
        const wrong = new Vector3(...SE3.apply(eyeInverse, SE3.apply(SE3.invert(offset), world))).project(c)
        assert.ok(!close(native.x, wrong.x) || !close(native.y, wrong.y), 'control sees swapped factors')
        compositor.dispose()
    })

    test('the default snapshot reframe follows an eye at the live playhead', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild('host', fork('host', 'as eye do\n  jmp 10\nend'))
        const focus = createFocus(scheduler)
        const compositor = createCompositor(scheduler, {
            scene: new Group(), camera: camera(), materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => SE3.identity(),
        }, { focus, createText: () => ({}) })
        compositor.advance(0)
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        focus.light = { kindled: eye.address, warm: [] }
        const { position: q0, rotation } = eye.transform.deref()
        scheduler.launchFlow(createLinearFlow({ q0, q1: [q0[0] + 100, q0[1], q0[2]], rotation,
            t0: 0, t1: 1000, target: eye, owner: eye }))
        compositor.scrubTo(500)
        const expected = SE3.invert(eyeCameraPose(frameWorldTransform(eye, 500)))
        const committed = SE3.invert(eyeCameraPose(frameWorldTransform(eye)))
        assert.ok(near(compositor.viewReframe().position, committed.position))
        assert.ok(near(compositor.viewReframe(500).position, expected.position))
        compositor.flush()
        assert.ok(eye.inFlight)
        assert.ok(near(compositor.viewReframe().position, expected.position))
        assert.ok(!near(committed.position, expected.position))
        compositor.dispose()
    })
})

describe('the frame fan', () => {
    test('delivers in installation order and off is immediate and idempotent', () => {
        const fan = createViewFan()
        const seen = []
        const stopA = fan.watch((p) => seen.push(['a', p.n]))
        fan.watch((p) => seen.push(['b', p.n]))
        fan.notify({ n: 1 })
        stopA()
        stopA()
        fan.notify({ n: 2 })
        assert.deepEqual(seen, [['a', 1], ['b', 1], ['b', 2]])
        assert.equal(fan.size, 1)
    })

    test('registration wakes exactly one frame', () => {
        let wakes = 0
        const fan = createViewFan(() => wakes++)
        fan.watch(() => {})
        fan.watch(() => {})
        assert.equal(wakes, 2, 'one wake per registration, not a loop')
    })

    test('a watcher removed during the fan hears no later turn', () => {
        const fan = createViewFan()
        const seen = []
        let stopB = () => {}
        fan.watch(() => { seen.push('a'); stopB() })
        stopB = fan.watch(() => seen.push('b'))
        fan.notify({})
        fan.notify({})
        assert.deepEqual(seen, ['a', 'a'])
    })

    test('a watcher added during the fan waits for the next breath', () => {
        const fan = createViewFan()
        const seen = []
        fan.watch(() => {
            seen.push('a')
            if (seen.length === 1) fan.watch(() => seen.push('late'))
        })
        fan.notify({})
        assert.deepEqual(seen, ['a'])
        fan.notify({})
        assert.deepEqual(seen, ['a', 'a', 'late'])
    })

    test('clearing inside a callback revokes its siblings immediately', () => {
        const fan = createViewFan()
        const seen = []
        fan.watch(() => { seen.push('first'); fan.clear() })
        fan.watch(() => seen.push('second'))
        fan.notify({})
        assert.deepEqual(seen, ['first'])
        assert.equal(fan.size, 0)
    })

    test('one throwing callback never stops its siblings; faults surface together', () => {
        const fan = createViewFan()
        const seen = []
        fan.watch(() => { throw new Error('first') })
        fan.watch(() => seen.push('middle'))
        fan.watch(() => { throw new Error('last') })
        assert.throws(() => fan.notify({}), (error) => {
            assert.ok(error instanceof AggregateError)
            assert.deepEqual(error.errors.map((e) => e.message), ['first', 'last'])
            return true
        })
        assert.deepEqual(seen, ['middle'])
    })

    test('a single fault surfaces as itself, not wrapped', () => {
        const fan = createViewFan()
        fan.watch(() => { throw new Error('only') })
        assert.throws(() => fan.notify({}), /only/)
    })

    test('a non-function observer is refused', () => {
        assert.throws(() => createViewFan().watch(null), TypeError)
    })
})


describe('representation and public composition', () => {
    test('native rays still project at clip edges after nonidentity camera and frame changes', () => {
        for (let i = 0; i < 24; i++) {
            const c = camera({ position: [120 * Math.sin(i), 80 * Math.cos(i), 600] })
            const reframe = SE3.rotateLocal(SE3.rotateLocal(SE3.identity(), AXIS_Z, i * 13), AXIS_X, i * 7)
            reframe.position = [90, i, 50]
            const undo = SE3.invert(reframe)
            const view = viewOf({ worldToView: worldToViewOf(c, reframe), projection: c.projectionMatrix })
            for (const [x, y] of [[0, 0], [W, H], [W * 0.27, H * 0.63]]) {
                const native = new Raycaster()
                native.setFromCamera(new Vector2(x / W * 2 - 1, 1 - y / H * 2), c)
                const origin = SE3.apply(undo, native.ray.origin.toArray())
                const direction = undo.rotation.rotateVec(...native.ray.direction.toArray())
                const ray = unprojectRay(view, x, y)
                assert.ok(near(ray.origin, origin) && near(ray.direction, direction))
                const point = origin.map((v, k) => v + 250 * direction[k])
                const pixel = projectPoint(view, point)
                assert.ok(pixel, `pose ${i}, pixel ${x},${y}`)
                assert.ok(close(pixel.x, x) && close(pixel.y, y))
            }
        }
    })

    test('plain matrices are accepted without retaining their arrays', () => {
        const original = viewOf()
        const matrix = [...original.worldToView], lens = [...original.projection]
        const view = viewOf({ worldToView: matrix, projection: lens })
        matrix[0] = 999
        lens[0] = 999
        assert.deepEqual(projectPoint(view, [10, 0, 0]), projectPoint(original, [10, 0, 0]))
    })

    test('missing, sparse, non-finite and singular matrices cannot produce a ray', () => {
        for (const matrix of [Array(16), Array(15).fill(0), Array(16).fill(NaN), new Matrix4().makeScale(0, 1, 1)]) {
            const view = viewOf({ worldToView: matrix })
            assert.equal(unprojectRay(view, W / 2, H / 2), null)
        }
        assert.equal(projectPoint(viewOf(), Array(3)), null)
        assert.equal(projectPoint(viewOf(), [0, 0, 499.95]), null, 'inside the near plane')
        assert.equal(worldToViewOf(camera(), { position: [0, 0, 0] }), null)
    })

    test('the package-facing door exports helpers and preserves observation lifetime', async () => {
        assert.equal(publicProjectPoint, projectPoint)
        assert.equal(publicUnprojectRay, unprojectRay)
        const { world, turtle } = headlessWorld()
        const view = viewOf(), seen = []
        let wakes = 0
        const fan = createViewFan(() => wakes++)
        turtle.lastView = () => view
        turtle.onViewFrame = fn => fan.watch(fn)
        turtle.requestRender = () => wakes++
        const dispose = turtle.dispose.bind(turtle)
        turtle.dispose = () => { fan.clear(); dispose() }
        const off = world.onFrame(frame => seen.push(frame.view))
        await (await world.play('fw 1')).finished
        fan.notify(Object.freeze({ view }))
        await (await world.play('fw 2')).finished
        fan.notify(Object.freeze({ view }))
        world.requestFrame()
        assert.equal(wakes, 2)
        assert.deepEqual(seen, [view, view], 'world observers survive replacement')
        assert.deepEqual(world.view.project([10, 0, 0]), publicProjectPoint(view, [10, 0, 0]))
        assert.deepEqual(world.view.unproject(160, 120), publicUnprojectRay(view, 160, 120))
        world.dispose()
        fan.notify(Object.freeze({ view }))
        off(); off()
        assert.equal(seen.length, 2)
        assert.equal(world.view.snapshot(), null)
        assert.equal(world.view.project([0, 0, 0]), null)
        assert.equal(world.view.unproject(160, 120), null)
        world.requestFrame()
        assert.equal(wakes, 2)
        assert.ok(publicProjectPoint(structuredClone(view), [10, 0, 0]))
    })
})

test("sameViewProjection compares the solve, not the snapshot identity", () => {
    const a = viewOf(), b = viewOf()
    assert.notEqual(a, b)
    assert.equal(sameViewProjection(a, a), true)
    assert.equal(sameViewProjection(a, b), true)
    assert.equal(sameViewProjection(a, null), false)
    assert.equal(sameViewProjection(a, { ...a, status: 'unavailable' }), false)
    assert.equal(sameViewProjection(a, { ...a, width: a.width + 1 }), false)
    assert.equal(sameViewProjection(a, { ...a, dpr: a.dpr * 2 }), false)
    const world = a.worldToView.slice()
    world[12] += 1
    assert.equal(sameViewProjection(a, { ...a, worldToView: Object.freeze(world) }), false)
    const lens = a.projection.slice()
    lens[0] *= 1.0001
    assert.equal(sameViewProjection(a, { ...a, projection: Object.freeze(lens) }), false)
})

describe('parallel, oblique, and off-axis unprojectRay', () => {
    function assertRayHitsPoint(view, point, label) {
        const px = projectPoint(view, point)
        assert.ok(px, `${label}: point projects`)
        const ray = unprojectRay(view, px.x, px.y)
        assert.ok(ray, `${label}: pixel unprojects`)
        const d = ray.direction
        const diff = [point[0] - ray.origin[0], point[1] - ray.origin[1], point[2] - ray.origin[2]]
        const t = diff[0] * d[0] + diff[1] * d[1] + diff[2] * d[2]
        assert.ok(t > 0, `${label}: expected t > 0, got ${t}`)
        const hit = ray.origin.map((v, i) => v + t * d[i])
        assert.ok(near(hit, point, 1e-4), `${label}: ray passes through world point`)
        const back = projectPoint(view, hit)
        assert.ok(back && close(back.x, px.x, 1e-4) && close(back.y, px.y, 1e-4), `${label}: round-trip`)
        return { px, ray }
    }

    test('orthographic projection (standard, reframed, and negative-near) yields parallel near-plane rays', () => {
        const c = camera({ position: [120, -80, 500] })
        const reframe = SE3.rotateLocal(SE3.identity(), AXIS_Z, 25)
        reframe.position = [40, -20, 15]
        const ortho = new Matrix4().makeOrthographic(-400, 400, 300, -300, 0.1, 10000)
        const view = viewOf({ worldToView: worldToViewOf(c, reframe), projection: ortho })
        assert.equal(isParallelProjection(view), true)

        const { ray: rA } = assertRayHitsPoint(view, [200, 150, 0], 'ortho A')
        const { ray: rB } = assertRayHitsPoint(view, [-140, -90, 60], 'ortho B')
        assert.ok(near(rA.direction, rB.direction), 'orthographic rays are parallel across pixels')
        assert.ok(!near(rA.origin, rB.origin, 1e-2), 'distinct pixels have distinct near-plane origins')

        const symOrtho = new Matrix4().makeOrthographic(-400, 400, 300, -300, -500, 500)
        const symView = viewOf({ worldToView: worldToViewOf(camera({ position: [0, 0, 100] }), null), projection: symOrtho })
        assert.equal(isParallelProjection(symView), true)
        assertRayHitsPoint(symView, [120, -70, 300], 'negative-near ortho behind view origin')
    })

    test('oblique parallel projection preserves shear direction and exact hit', () => {
        const ortho = new Matrix4().makeOrthographic(-400, 400, 300, -300, 0.1, 2000)
        const shear = new Matrix4().set(
            1, 0, 0.5, 0,
            0, 1, -0.25, 0,
            0, 0, 1, 0,
            0, 0, 0, 1,
        )
        const oblique = ortho.clone().multiply(shear)
        const view = viewOf({ worldToView: worldToViewOf(camera({ position: [0, 0, 500] }), null), projection: oblique })
        assert.equal(isParallelProjection(view), true)

        const { ray: r1 } = assertRayHitsPoint(view, [160, 90, 120], 'oblique 1')
        const { ray: r2 } = assertRayHitsPoint(view, [-80, -40, -100], 'oblique 2')
        assert.ok(near(r1.direction, r2.direction), 'oblique rays are parallel')
        assert.ok(Math.abs(r1.direction[0]) > 0.2 && Math.abs(r1.direction[1]) > 0.1, 'oblique direction carries shear')
    })

    test('off-axis Kooima / Alberti perspective keeps the exact finite pinhole origin', () => {
        const c = camera({ position: [90, -40, 420] })
        const frustum = new Matrix4().makePerspective(-0.04, 0.12, 0.09, -0.03, 0.1, 10000)
        const view = viewOf({ worldToView: worldToViewOf(c, null), projection: frustum })
        assert.equal(isParallelProjection(view), false)

        const { ray } = assertRayHitsPoint(view, [130, 50, -30], 'off-axis perspective')
        const expectedEye = new Vector3(0, 0, 0).applyMatrix4(new Matrix4().fromArray(view.worldToView).invert()).toArray()
        assert.ok(near(ray.origin, expectedEye), 'off-axis perspective origin is the exact pinhole')
    })

    test('shifted-pinhole perspective falls back to near plane and still hits exact world points', () => {
        const c = camera({ position: [0, 0, 500] })
        const shifted = c.projectionMatrix.clone().multiply(new Matrix4().makeTranslation(40, -25, 0))
        const view = viewOf({ worldToView: worldToViewOf(c, null), projection: shifted })
        assert.equal(isParallelProjection(view), false)
        assertRayHitsPoint(view, [10, 20, -40], 'shifted-pinhole perspective')
    })
})

describe('per-pass observation seam and world/view isolation', () => {
    function worldScreenFromPass(scene, cam, worldPoint, w, h) {
        const mvp = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
        const clip = new Vector3(...worldPoint).applyMatrix4(mvp)
        return { x: (clip.x * 0.5 + 0.5) * w, y: (0.5 - clip.y * 0.5) * h }
    }

    test('the live workbench applies viewReframe to the camera, never the scene or the ink', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild('host', fork('host', 'jmp 40\nrt 30\nas dancer do\n  fw 120\n  rt 90\n  fw 50\nend\nas eye do\n  fw 100\n  rt 90\nend'))
        const c = camera(), focus = createFocus(scheduler)
        const offset = SE3.rotateLocal(SE3.identity(), AXIS_Z, 30)
        const scene = new Scene()
        const compositor = createCompositor(scheduler, {
            scene, camera: c, materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => offset,
        }, { focus, createText: () => ({}) })

        compositor.advance(0)
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        const dancer = [...scheduler.registry.values()].find(f => f.name === 'dancer')
        focus.light = { kindled: eye.address, warm: [] }
        compositor.advance(16)

        const reframe = compositor.viewReframe()
        assert.ok(reframe, 'active viewReframe exists')
        assert.deepEqual(scene.position.toArray(), [0,0,0])
        assert.deepEqual(scene.quaternion.toArray(), [0,0,0,1])
        const pass = reframeCamera(c, reframe, c.clone(false))
        assert.deepEqual(pass.matrixWorldInverse.elements, worldToViewOf(c, reframe).elements)

        const dancerOrigin = dancer.origin
        const contaminated = SE3.compose(reframe, dancerOrigin)
        assert.equal(compositor.probeLayerFor(dancer.id)?.groupInScene, true, 'layer.group remains a direct child of stage.scene')
        const dancerGroup = scene.children.find(g => near(g.position.toArray(), dancerOrigin.position))
        assert.ok(dancerGroup, 'dancer layer.group holds exact pure world origin directly under stage.scene')
        assert.ok(!near(dancerGroup.position.toArray(), contaminated.position, 1e-2), 'layer.group is NOT reframed by eyeInv')
        assert.ok(close(dancerGroup.quaternion.x, dancerOrigin.rotation.x)
            && close(dancerGroup.quaternion.y, dancerOrigin.rotation.y)
            && close(dancerGroup.quaternion.z, dancerOrigin.rotation.z)
            && close(dancerGroup.quaternion.w, dancerOrigin.rotation.w), 'layer.group rotation stays pure world')

        compositor.dispose()
        assert.ok(near(scene.position.toArray(), [0, 0, 0]), 'dispose resets stage.scene position to identity')
        assert.ok(close(scene.quaternion.w, 1), 'dispose resets stage.scene rotation to identity')
    })

    test('cue wrappers are in the same world as ink even before renderer.render', () => {
        const scheduler = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
        const frame = scheduler.hotSwapChild('host', {
            ...fork('host', 'jmp 25\nas dancer do\n  fw 100\nend\nas eye do\n  fw 120\n  rt 45\nend'),
            source: { docId: 'doc-cue', sourceRev: 1 },
        }, { deferStart: true })
        const c = camera(), focus = createFocus(scheduler)
        const offset = SE3.rotateLocal(SE3.identity(), AXIS_Z, 20)
        const scene = new Scene()
        const compositor = createCompositor(scheduler, {
            scene, camera: c, materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => offset,
        }, { focus, createText: () => ({}) })

        compositor.flush()
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        const dancer = [...scheduler.registry.values()].find(f => f.name === 'dancer')
        focus.light = { kindled: eye.address, warm: [] }
        compositor.advance(16)

        const ad = (frame.batch ?? frame.actorState).sourceAdmission
        const mask = ad.provenance.resolveMask(new Set([1, 2, 3, 4, 5, 6]))
        const cueScene = compositor.prepareCueScene({
            sourceAdmission: ad,
            provenance: ad.provenance,
            activeMask: mask,
            activeIntensity: 1,
            exhaleMask: null,
            exhaleIntensity: 0,
        }, { light: false, sunRgb: [245, 165, 82], moonRgb: [252, 232, 212] })

        assert.ok(cueScene && cueScene.children.length >= 1, 'cue scene populated from real ink trails')
        const dancerGroup = scene.children.find(g => near(g.position.toArray(), dancer.origin.position))
        assert.ok(dancerGroup, 'dancer layer.group found')
        const dancerLine = dancerGroup.children.find(ch => ch.isLine2)
        assert.ok(dancerLine, 'dancer ink Line2 found')
        const wrapper = cueScene.children.find(w => w.geometry === dancerLine.geometry)
        assert.ok(wrapper, 'matching cue wrapper created')
        const expectedScene = new Matrix4().compose(scene.position, scene.quaternion, scene.scale)
        const expectedGroup = new Matrix4().compose(dancerGroup.position, dancerGroup.quaternion, dancerGroup.scale)
        const expectedWorld = new Matrix4().multiplyMatrices(expectedScene, expectedGroup)
        for (let i = 0; i < 16; i++) {
            assert.ok(close(wrapper.matrixWorld.elements[i], expectedWorld.elements[i], 1e-5),
                `cue wrapper matrixWorld[${i}] matches world child`)
        }
        compositor.dispose()
    })

    test('scaleChildHeads uses rotated head world position, handles null head, and measures from world observer', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild('host', fork('host', 'jmp 50\nrt 90\nas dancer do\n  fw 10\nend\nas eye do\n  fw 100\n  rt 90\nend'))
        const c = camera({ position: [0, 0, 500] }), focus = createFocus(scheduler)
        const scene = new Scene()
        let stubHeadPos = { x: 100, y: 0, z: 0 }
        const headDists = new Map()
        const compositor = createCompositor(scheduler, {
            scene, camera: c, materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => SE3.identity(),
        }, {
            focus,
            createText: () => ({}),
            createHead: (group) => ({
                position: () => stubHeadPos,
                scale(d) { headDists.set(group, d) },
                update() {},
                hide() {},
            }),
        })

        compositor.advance(0)
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        const dancer = [...scheduler.registry.values()].find(f => f.name === 'dancer')
        dancer.channel.put({ type: 'vector', name: 'v', from: [0, 0, 0], to: [20, 0, 0], color: '#fff', thickness: 2 })
        focus.light = { kindled: eye.address, warm: [] }
        compositor.advance(16)

        const dancerGroup = scene.children.find(g => near(g.position.toArray(), dancer.origin.position))
        assert.ok(dancerGroup, 'dancer layer.group found')
        const arrowHead = dancerGroup.children.find(ch => ch.isGroup && ch.children.length === 1)
        assert.ok(arrowHead, 'materialized vector arrow head found')

        compositor.scaleChildHeads()
        const effEye = SE3.apply(SE3.invert(compositor.viewReframe()), c.position.toArray())
        const rotatedWorldHead = new Vector3(stubHeadPos.x, stubHeadPos.y, stubHeadPos.z)
            .applyQuaternion(dancerGroup.quaternion)
            .add(dancerGroup.position)
        const expectedDist = new Vector3(...effEye).distanceTo(rotatedWorldHead)
        assert.ok(close(headDists.get(dancerGroup), expectedDist / 250, 1e-5), 'head.scale receives rotated world distance / 250')
        assert.ok(close(arrowHead.scale.x, expectedDist / 250 * 8, 1e-5), 'rotated head + world observer distance')

        compositor.scaleChildHeads([rotatedWorldHead.x, rotatedWorldHead.y, rotatedWorldHead.z + 250])
        assert.ok(close(headDists.get(dancerGroup), 1, 1e-5), 'explicit observerWorld overrides camera for head.scale')
        assert.ok(close(arrowHead.scale.x, 8, 1e-5), 'explicit observerWorld overrides camera')

        compositor.dispose()

        const scheduler2 = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler2.hotSwapChild('host', fork('host', 'jmp 50\nas bare do\n  fw 10\nend'))
        const scene2 = new Scene()
        const compositor2 = createCompositor(scheduler2, {
            scene: scene2, camera: c, materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => SE3.identity(),
        }, { focus: createFocus(scheduler2), createText: () => ({}), createHead: null })
        compositor2.advance(0)
        const bare = [...scheduler2.registry.values()].find(f => f.name === 'bare')
        bare.channel.put({ type: 'vector', name: 'v', from: [0, 0, 0], to: [20, 0, 0], color: '#fff', thickness: 2 })
        compositor2.advance(16)
        const bareGroup = scene2.children.find(g => near(g.position.toArray(), bare.origin.position))
        const bareArrow = bareGroup.children.find(ch => ch.isGroup && ch.children.length === 1)
        compositor2.scaleChildHeads([50, 0, 250])
        assert.ok(close(bareArrow.scale.x, 8, 1e-5), 'null head uses layer.group.position once, never 2 * gp')
        compositor2.dispose()
    })

    test('multi-pass renderViewPass isolates Workbench, Through-Sight Alberti, and Ortho Plan without leakage', () => {
        const scheduler = buildWorld({ capacity: 512, clock: () => 0 })
        scheduler.hotSwapChild('host', fork('host', 'jmp 80\nas dancer do\n  fw 80\nend\nas eye do\n  fw 100\n  rt 90\nend'))
        const stageCam = camera({ position: [0, 0, 500] })
        const focus = createFocus(scheduler)
        const offset = SE3.rotateLocal(SE3.identity(), AXIS_Z, 25)
        const scene = new Scene()
        const compositor = createCompositor(scheduler, {
            scene, camera: stageCam, materials: createMaterialCache(),
            requestRender() {}, viewOffset: () => offset,
        }, { focus, createText: () => ({}) })

        compositor.advance(0)
        const eye = [...scheduler.registry.values()].find(f => f.isLens)
        const dancer = [...scheduler.registry.values()].find(f => f.name === 'dancer')
        focus.light = { kindled: eye.address, warm: [] }
        compositor.advance(16)

        const dancerGroup = scene.children.find(g => near(g.position.toArray(), dancer.origin.position))
        assert.ok(dancerGroup, 'dancer layer.group found')
        const probe = new Group()
        probe.position.set(0, 30, 0)
        dancerGroup.add(probe)
        const worldPt = [80, 30, 0]
        scene.updateMatrixWorld(true)
        const reframedBefore = probe.matrixWorld.elements.slice()

        const passCamera = new PerspectiveCamera()
        const stageCamSnapshot = stageCam.matrixWorldInverse.elements.slice()

        const workbenchView = createViewSnapshot({
            status: 'ready', width: 800, height: 600,
            worldToView: worldToViewOf(stageCam, compositor.viewReframe()),
            projection: stageCam.projectionMatrix,
        })

        const albertiCam = camera({ position: [0, -250, 120] })
        const albertiProj = new Matrix4().makePerspective(-0.04, 0.11, 0.08, -0.05, 0.1, 10000)
        const albertiView = createViewSnapshot({
            status: 'ready', width: 800, height: 600,
            worldToView: worldToViewOf(albertiCam, null),
            projection: albertiProj,
        })

        const planCam = camera({ position: [0, 0, 800] })
        const planProj = new Matrix4().makeOrthographic(-400, 400, 300, -300, 0.1, 2000)
        const planView = createViewSnapshot({
            status: 'ready', width: 400, height: 300,
            worldToView: worldToViewOf(planCam, null),
            projection: planProj,
        })

        const calls = []
        const resLog = []
        let activeTarget = 'screen'
        const renderer = {
            autoClear: true,
            getRenderTarget: () => activeTarget,
            setRenderTarget: (t) => { activeTarget = t },
            render(s, cam) {
                const seenWorld = new Vector3(0, 0, 0).applyMatrix4(probe.matrixWorld).toArray()
                calls.push({
                    scenePos: s.position.toArray(),
                    seenWorld,
                    isOrtho: cam.isOrthographicCamera,
                    isPersp: cam.isPerspectiveCamera,
                    target: activeTarget,
                    autoClear: renderer.autoClear,
                    screen: worldScreenFromPass(s, cam, seenWorld,
                        calls.length === 2 ? 400 : 800, calls.length === 2 ? 300 : 600),
                })
            },
        }
        const materials = { updateResolution(w, h) { resLog.push([w, h]) } }
        const surface = { width: 800, height: 600 }

        assert.equal(renderViewPass(renderer, scene, workbenchView, { camera: passCamera, materials, surface }), true)
        assert.equal(renderViewPass(renderer, scene, albertiView, { camera: passCamera, materials, surface }), true)
        const planTarget = { id: 'plan-fbo' }
        assert.equal(renderViewPass(renderer, scene, planView, {
            camera: passCamera, materials, surface, renderTarget: planTarget, clear: false,
        }), true)

        assert.equal(calls.length, 3)
        for (const call of calls) {
            assert.ok(near(call.scenePos, [0, 0, 0]), 'scene carries no observer')
            assert.ok(near(call.seenWorld, worldPt), 'child matrixWorld inside pass is pure world position')
        }

        const wbPx = projectPoint(workbenchView, worldPt)
        assert.ok(close(calls[0].screen.x, wbPx.x, 1e-4) && close(calls[0].screen.y, wbPx.y, 1e-4),
            'workbench pass does not double-apply viewReframe')
        assert.equal(calls[0].isOrtho, false)
        assert.equal(calls[0].isPersp, true)

        const albPx = projectPoint(albertiView, worldPt)
        assert.ok(close(calls[1].screen.x, albPx.x, 1e-4) && close(calls[1].screen.y, albPx.y, 1e-4),
            'Alberti pass sees zero eyeInv or stageCam leakage')
        assert.equal(calls[1].isOrtho, false)

        const planPx = projectPoint(planView, worldPt)
        assert.ok(close(calls[2].screen.x, planPx.x, 1e-4) && close(calls[2].screen.y, planPx.y, 1e-4),
            'orthographic Plan pass projects accurately')
        assert.equal(calls[2].isOrtho, true)
        assert.equal(calls[2].isPersp, false)
        assert.equal(calls[2].target, planTarget)
        assert.equal(calls[2].autoClear, false)

        assert.deepEqual(resLog, [[400, 300], [800, 600]], 'material resolution resized only for mismatched pass and restored')
        assert.equal(activeTarget, 'screen', 'renderTarget restored after pass')
        assert.equal(renderer.autoClear, true, 'autoClear restored after pass')
        assert.deepEqual(stageCam.matrixWorldInverse.elements, stageCamSnapshot, 'stage.camera untouched')
        assert.deepEqual(scene.position.toArray(), [0,0,0])
        for (let i = 0; i < 16; i++) {
            assert.ok(close(probe.matrixWorld.elements[i], reframedBefore[i], 1e-5), 'child matrixWorld restored')
        }
        compositor.dispose()
    })

    test('renderViewPass restores scene, materials, renderTarget, and autoClear on throw and rejects invalid views', () => {
        const scene = new Group()
        scene.position.set(12, -34, 56)
        scene.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), 0.7)
        scene.updateMatrixWorld(true)
        scene.matrixAutoUpdate = false
        const savedWorld = scene.matrixWorld.elements.slice()

        const passCamera = new PerspectiveCamera()
        const planView = createViewSnapshot({
            status: 'ready', width: 400, height: 300,
            worldToView: worldToViewOf(camera(), null),
            projection: new Matrix4().makeOrthographic(-200, 200, 150, -150, 0.1, 1000),
        })

        let target = 'main'
        const resLog = []
        const renderer = {
            autoClear: false,
            getRenderTarget: () => target,
            setRenderTarget: (t) => { target = t },
            render(s) {
                assert.deepEqual(s.position.toArray(), [12,-34,56])
                assert.deepEqual(s.matrixWorld.elements, savedWorld)
                assert.equal(renderer.autoClear, true, 'clear: true overrides pre-existing autoClear: false')
                throw new Error('pass boom')
            },
        }

        assert.throws(() => renderViewPass(renderer, scene, planView, {
            camera: passCamera,
            materials: { updateResolution(w, h) { resLog.push([w, h]) } },
            surface: { width: 800, height: 600 },
            renderTarget: 'offscreen',
            clear: true,
        }), /pass boom/)

        assert.ok(near(scene.position.toArray(), [12, -34, 56]))
        for (let i = 0; i < 16; i++) {
            assert.ok(close(scene.matrixWorld.elements[i], savedWorld[i], 1e-5))
        }
        assert.equal(target, 'main')
        assert.equal(renderer.autoClear, false)
        assert.deepEqual(resLog, [[400, 300], [800, 600]])

        let renderCalls = 0
        const idleRenderer = { autoClear: true, render() { renderCalls++ } }
        const collapsed = createViewSnapshot({ status: 'collapsed' })
        const singular = viewOf({ projection: new Matrix4().makeScale(0, 1, 1) })
        assert.equal(applyViewToCamera(collapsed, passCamera), null)
        assert.equal(applyViewToCamera(singular, passCamera), null)
        assert.equal(renderViewPass(idleRenderer, scene, collapsed, { camera: passCamera }), false)
        assert.equal(renderViewPass(idleRenderer, scene, singular, { camera: passCamera }), false)
        assert.equal(renderCalls, 0)
    })
})
