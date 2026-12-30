import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { PerspectiveCamera, Scene } from '../../../assets/js/utils/three-entry.js'
import { AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { createScheduler, metaRoot, frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { projectPoint, unprojectRay, createViewSnapshot, worldToViewOf } from '../../../assets/js/turtling/view_snapshot.js'
import {
    beingView, windowView, parallelView, reflectView, reflectPoint, sightGeometry, createObservation,
} from '../../../assets/js/turtling/optics.js'
import { snapshotViewMapping } from '../../../assets/js/turtling/laws/handle.js'
import { createSightCue } from '../../../assets/js/turtling/sight_cue.js'
import { registerHooks } from 'node:module'

const hook = registerHooks({
    resolve(specifier, context, next) {
        return next(/^\.\/three\.(core|module)\.min$/.test(specifier) ? `${specifier}.js` : specifier, context)
    },
})
const { Turtle } = await import('../../../assets/js/turtling/turtle.js')
hook.deregister()

const makeDeps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })
const close = (a, b, eps = 1e-5) => Math.abs(a - b) < eps
const near3 = (a, b, eps = 1e-5) => close(a[0], b[0], eps) && close(a[1], b[1], eps) && close(a[2], b[2], eps)

function bootScore(source, { ambients = null } = {}) {
    const scheduler = createScheduler(metaRoot(), {
        createDeps: makeDeps,
        execOpts: { color: '#ffffff', strokeMax: 1, breathEvery: 0, traceGeometry: false },
        clock: () => 0,
    })
    if (ambients) {
        for (const [name, pose] of Object.entries(ambients)) {
            const mount = scheduler.ambients.mount(name, { detail: name, spatial: true })
            mount.update(pose)
        }
    }
    const stage = {
        scene: new Scene(),
        camera: new PerspectiveCamera(60, 4 / 3, 1, 4000),
        materials: createMaterialCache(),
        requestRender() {},
        viewOffset: () => SE3.identity(),
    }
    stage.camera.position.set(0, 0, 500)
    stage.camera.lookAt(0, 0, 0)
    stage.camera.updateMatrixWorld()
    stage.camera.updateProjectionMatrix()

    const compositor = createCompositor(scheduler, stage, {
        focus: createFocus(scheduler),
        createText: () => ({ text: '', visible: false, position: { set() {} }, sync() {}, dispose() {} }),
    })
    const ast = parseProgram(source)
    const errors = ast.filter(n => n.type === 'Error')
    assert.equal(errors.length, 0, `parse errors: ${errors.map(e => e.message).join(', ')}`)
    const host = scheduler.hotSwapChild('host', {
        name: 'host',
        origin: SE3.identity(),
        frame: null,
        style: { color: '#ffffff', thickness: 2, down: true, showTurtle: 10 },
        code: { ast, functions: {} },
        env: { userspace: new Map(), loopCounter: 0, scope: {} },
    })
    const seek = (ms) => {
        assert.ok(compositor.seekTo(ms, { budgetMs: 500, publish: false }))
        assert.ok(scheduler.isSettledThrough(ms))
    }
    seek(0)
    return { scheduler, compositor, stage, host, seek, dispose: () => compositor.dispose() }
}

describe('Embodied eye as a true being', () => {
    test('the hand rides a moving camera without writing back to the score', t => {
        const world = bootScore(`let camera
let eye = camera
as camera do
  speed 20
  fw 20
end`)
        t.after(world.dispose)
        const { stage, compositor, scheduler } = world
        stage.controls = { enabled: true }
        stage.viewSnapshot = ({ reframe } = {}) => createViewSnapshot({
            status: 'ready', width: 400, height: 300,
            worldToView: worldToViewOf(stage.camera, reframe),
            projection: stage.camera.projectionMatrix,
        })
        stage.camera.position.set(20, 0, 470)
        stage.camera.updateMatrixWorld()
        stage.viewOffset = () => SE3.rotateLocal(SE3.identity(), AXIS_Z, 90)
        const turtle = Object.assign(Object.create(Turtle.prototype), {
            stage, compositor, scheduler, focus: createFocus(scheduler),
        })
        const centre = view => {
            assert.equal(view.status, 'ready', JSON.stringify(view))
            return unprojectRay(view, 200, 150).origin
        }
        for (const ms of [0, 500, 1000]) {
            world.seek(ms)
            turtle._syncEye()
            assert.equal(stage.controls.enabled, true)
            const x = ms / 50
            assert.ok(near3(centre(turtle.viewSnapshot()), [x+30,0,20]))
            assert.ok(near3(centre(turtle.observeView('camera')), [x,0,0]))
        }
        stage.camera.position.set(0,0,500)
        stage.camera.updateMatrixWorld()
        stage.viewOffset = () => SE3.identity()
        assert.ok(near3(centre(turtle.viewSnapshot()), [20,0,0]))
    })
    test('the eye and anchor share the visible cut; old pins cannot be grabbed through it', t => {
        const world = bootScore('let bird\nlet eye = bird\nas bird do\n speed 20\n fw 20\nend\nwait 2')
        t.after(world.dispose)
        const { scheduler, compositor, host } = world
        const bird = host.children.get('bird')
        const turtle = Object.assign(Object.create(Turtle.prototype), {
            scheduler, compositor, focus: { ...createFocus(scheduler), subject: bird },
            stage: { viewSnapshot: () => ({ status: 'ready', width: 400, height: 300, dpr: 1 }) },
            _handle: { hoveredAt: () => true },
            _pinCandidates: [{ frame: bird, at: { x: 10, y: 10 } }],
        })
        world.seek(800)
        const token = { id: 1, witness: () => true }
        assert.ok(compositor.hold(token))
        assert.ok(turtle._handFocusAt(10, 10))
        const check = x => {
            assert.ok(near3(turtle.activeAnchorPose().position, [x, 0, 0]))
            assert.ok(near3(unprojectRay(turtle.viewSnapshot(), 200, 150).origin, [x, 0, 0]))
            assert.equal(scheduler.lastTickTime, 800)
        }
        check(16)
        assert.ok(compositor.seekTo(300, { lease: token.id, quiet: true }))
        check(6)
        const frontier = createObservation(scheduler, 800, compositor)
        assert.ok(near3(frontier.pose(bird).position, [16, 0, 0]))
        assert.equal(turtle.observeView('eye', { time: 800 }).status, 'ready')
        const view = createObservation(scheduler, 300, compositor)
        assert.ok(near3(view.pose(bird).position, [6, 0, 0]))
        assert.equal(createObservation(scheduler, 300).pose(bird), null)
        assert.equal(createObservation(scheduler, 301, compositor).pose(bird), null)
        const other = bootScore('wait 2')
        t.after(other.dispose)
        other.seek(800)
        assert.equal(createObservation(other.scheduler, 300, compositor).pose(other.host), null)
        assert.equal(turtle._handFocusAt(10, 10), null)
        assert.ok(compositor.seekTo(800, { lease: token.id, quiet: true }))
        check(16)
        assert.ok(near3(frontier.pose(bird).position, [16, 0, 0]))
        assert.equal(view.pose(bird), null, 'a retained eye cannot borrow an expired instant')
        assert.ok(compositor.seekTo(300, { lease: token.id, quiet: true }))
        assert.equal(view.pose(bird), null, 'returning to 300 does not re-authorize the old eye')
        check(6)
        assert.ok(compositor.seekTo(800, { lease: token.id, quiet: true }))
        assert.ok(turtle._handFocusAt(10, 10))
    })

    test('a hand action cannot apply the displayed past to the causal frontier', t => {
        const world = bootScore('let B\nwait 2')
        t.after(world.dispose)
        const { scheduler, compositor } = world
        const turtle = Object.assign(Object.create(Turtle.prototype), { scheduler, compositor, requestRender() {} })
        world.seek(800)
        const token = { id: 10, witness: () => true }
        compositor.hold(token)
        const departure = compositor.handBasis
        assert.ok(departure)
        assert.ok(compositor.seekTo(200, { lease: 10, quiet: true }))
        assert.equal(compositor.handBasis, null)
        const before = scheduler.motionRevision
        assert.equal(turtle.proposePlace(['host', 'B'], [3, 0, 0]).kind, 'busy')
        assert.equal(scheduler.motionRevision, before)
        assert.equal(compositor.observedAt, 200)
        compositor.releaseHold(token)
        assert.equal(compositor.handBasis, null)
        compositor.advance(0)
        for (let t = 40; t <= 600; t += 40) compositor.advance(t)
        assert.notEqual(compositor.handBasis, departure)
        assert.equal(turtle.proposePlace(['host', 'B'], [3, 0, 0]).kind, 'accept')
    })
    test('let eye = bird inhabits the retained being, follows its flight and cuts at the reached declaration', () => {
        const score = `let bird
let pilot = bird
let eye = pilot
let observerX = eye.x
let distanceFlown = pilot.x
as bird do
  speed 20
  fw 20
end
jmpto (0,30,0)
let perch
let perch.facing = bird
wait 1
let eye = perch`
        const world = bootScore(score)
        const { scheduler, host } = world
        const bird = host.children.get('bird'), perch = host.children.get('perch')
        const turtle = Object.assign(Object.create(Turtle.prototype), {
            scheduler, compositor: world.compositor, focus: createFocus(scheduler),
            stage: { ...world.stage, controls: { enabled: true },
                viewSnapshot: () => ({ status: 'ready', width: 400, height: 300, dpr: 1 }) },
            requestRender() {},
        })
        assert.deepEqual(scheduler.errors, [])
        assert.deepEqual([...host.children.keys()], ['bird','perch'])
        assert.equal(turtle.activeEye?.id, bird.id)
        world.seek(500)
        let ray = unprojectRay(turtle.viewSnapshot(), 200, 150)
        assert.ok(near3(ray.origin, [10,0,0]))
        assert.ok(near3(unprojectRay(turtle.observeView('eye'),200,150).origin,ray.origin))
        assert.ok(near3(ray.direction, [1,0,0]))
        assert.equal(scheduler.readScalar('distanceFlown').value, 10)
        turtle.setEye('eye')
        turtle._handle = { grabbed: true }
        world.seek(1000)
        assert.ok(near3(unprojectRay(turtle.viewSnapshot(), 200, 150).origin, [20,0,0]),
            'a grip retains the moving bird, not the pose or the spelling')
        assert.ok(near3(unprojectRay(turtle.observeView('eye'), 200, 150).origin, [0,30,0]))
        turtle._handle.grabbed = false
        turtle.setEye(null)
        assert.equal(turtle.activeEye?.id, perch.id)
        ray = unprojectRay(turtle.viewSnapshot(), 200, 150)
        assert.ok(near3(ray.origin, [0,30,0]))
        assert.ok(near3(ray.direction, [2/Math.sqrt(13),-3/Math.sqrt(13),0]))
        assert.equal(scheduler.readScalar('distanceFlown').value, 20)
        assert.equal(scheduler.readScalar('observerX').value, 0)
        turtle.setEye(bird)
        assert.equal(turtle.activeEye?.id, bird.id)
        turtle.setEye(null)
        assert.equal(turtle.activeEye?.id, perch.id)
        world.dispose()

        const replay = bootScore(score)
        const replayFocus = createFocus(replay.scheduler)
        replay.seek(500)
        assert.equal(replayFocus.boundSubject('eye')?.id, replay.host.children.get('bird').id)
        replay.seek(1000)
        assert.equal(replayFocus.boundSubject('eye')?.id, replay.host.children.get('perch').id)
        replay.dispose()
    })

    test('focus chooses the owner, not the first bird; retirement cannot redirect a cut', () => {
        const world = bootScore('let bird=(10,0)\nlet eye=bird')
        const { scheduler } = world
        const focus = createFocus(scheduler)
        const mount = (key, source) => scheduler.hotSwapChild(key, {
            name: key, origin: SE3.identity(), style: { color: '#ffffff', thickness: 2 },
            code: { ast: parseProgram(source), functions: {} },
            env: { userspace: new Map(), loopCounter: 0, scope: {} },
        })
        const other = mount('other','let bird=(20,0)\nlet eye=bird')
        mount('rider','let eye=other')
        world.seek(0)
        assert.equal(focus.boundSubject('eye'),null)
        const turtle = Object.assign(Object.create(Turtle.prototype), {
            scheduler, focus, requestRender() {},
            stage: { viewSnapshot: () => ({ status: 'ready', width: 400, height: 300, dpr: 1 }) },
        })
        const from = name => unprojectRay(turtle.observeView(name), 200, 150)?.origin[0]
        assert.equal(turtle.observeView('bird').reason, 'unresolved-being', 'ambiguous names do not select by insertion order')
        focus.light = { kindled: 'other/missing' }
        assert.equal(focus.boundSubject('eye'), null)
        focus.light = { kindled: 'host' }
        assert.equal(focus.boundSubject('eye')?.id,world.host.children.get('bird').id)
        focus.light = { kindled: 'other/bird' }
        assert.equal(focus.boundSubject('eye')?.id,other.children.get('bird').id)
        assert.equal(from('bird'), 20)
        assert.equal(from('eye'), 20)
        assert.equal(from('host/bird'), 10)
        turtle.setEye('eye')
        turtle._handle = { grabbed: true }
        focus.light = { kindled: 'host' }
        assert.equal(from('eye'), 10, 'an independent reading uses the new focus')
        assert.equal(unprojectRay(turtle.viewSnapshot(), 200, 150).origin[0], 20)
        turtle._handle.grabbed = false
        assert.equal(unprojectRay(turtle.viewSnapshot(), 200, 150).origin[0], 10)
        focus.light = { kindled: 'rider' }
        assert.equal(focus.boundSubject('eye')?.id,other.id)
        scheduler.removeChild('other')
        mount('other','let bird')
        world.seek(0)
        assert.equal(focus.boundSubject('eye')?.id,other.id)
        assert.equal(createObservation(scheduler,0).being(focus.boundSubject('eye'),{width:400,height:300}).reason,'retired-being')
        scheduler.removeChild('rider')
        assert.equal(focus.boundSubject('eye'),null)
        world.dispose()
    })

    test('let eye participates in sphere laws, jmpto, faceto dancer, faceto pointer, trace, and 3D hand drags while legacy as eye stays intact', () => {
        const pointerPose = { rotation: Versor.raw(1, 0, 0, 0), position: [140, 80, 35] }
        const world = bootScore(`
let dancer
as dancer do
  jmpto (60, 40, 20)
end

let moon
as moon do
  jmpto (-120, -160, 60)
end

let eye
let distance(eye, origin) = 260
let ink = trace eye
as eye do
  jmpto (0, 0, 260)
  speed 120
  fw 120
end

let scout
as scout do
  jmpto moon
  faceto dancer
end

let looker
as looker do
  jmpto (0, -180, 35)
  faceto pointer
end
`, { ambients: { pointer: pointerPose } })

        const eye = world.host.children.get('eye')
        const scout = world.host.children.get('scout')
        const looker = world.host.children.get('looker')
        const dancer = world.host.children.get('dancer')
        const moon = world.host.children.get('moon')

        assert.equal(eye.isPlace, true, 'let eye is an introduced place')
        assert.equal(eye.isLens, false, 'let eye is NOT disabled by legacy isLens')
        assert.equal(eye.error, null)
        assert.equal(eye.unresolved, null)

        world.seek(500)
        const instant500 = createObservation(world.scheduler, 500)
        const eyePose500 = instant500.pose(eye)
        assert.ok(close(Math.hypot(...eyePose500.position), 260, 1e-4),
            `let eye walks on the radius-260 sphere mid-stride, got R=${Math.hypot(...eyePose500.position)}`)
        assert.ok(eyePose500.position[0] > 40, 'let eye actually moved forward along the sphere')

        world.seek(1000)
        const instant1000 = createObservation(world.scheduler, 1000)
        const eyePose1000 = instant1000.pose(eye)
        assert.ok(close(Math.hypot(...eyePose1000.position), 260, 1e-4), 'let eye finishes on the radius-260 sphere')

        const scoutView = instant1000.being(scout, { width: 400, height: 300, fov: 60 })
        assert.equal(scoutView.status, 'ready')
        const dancerPx = projectPoint(scoutView, instant1000.pose(dancer).position)
        assert.ok(dancerPx && close(dancerPx.x, 200, 1e-3) && close(dancerPx.y, 150, 1e-3),
            `scout after jmpto moon + faceto dancer centers dancer at (200,150), got (${dancerPx?.x}, ${dancerPx?.y})`)
        const centerRay = unprojectRay(scoutView, 200, 150)
        assert.ok(near3(centerRay.origin, instant1000.pose(moon).position, 1e-4),
            'scout pinhole stands exactly at moon')

        const lookerView = instant1000.being(looker, { width: 400, height: 300, fov: 60 })
        assert.equal(lookerView.status, 'ready')
        const ptrPx = projectPoint(lookerView, pointerPose.position)
        assert.ok(ptrPx && close(ptrPx.x, 200, 1e-3) && close(ptrPx.y, 150, 1e-3),
            `looker after faceto pointer centers pointer at (200,150), got (${ptrPx?.x}, ${ptrPx?.y})`)

        const traceVal = world.scheduler.readScalar('ink', 'host')
        assert.ok(traceVal.value?.runs?.length >= 1, 'let ink = trace eye records the embodied eye path')

        const drag = world.scheduler.requestMotion(eye,
            { ...eyePose1000, position: [0, 300, 0] }, world.scheduler.motionRevision, 'world', { drag: true })
        assert.equal(drag.kind, 'accept', `3D hand drag on embodied let eye must be accepted, got ${JSON.stringify(drag)}`)
        const dragged = frameWorldTransform(eye, 1000).position
        assert.ok(close(Math.hypot(...dragged), 260, 1e-4), 'dragged let eye stays on its sphere law')
        assert.ok(near3(dragged, [0,260,0], 1e-4), 'the requested point moved, rather than merely staying on the same sphere')

        world.dispose()

        const legacy = bootScore(`as eye do\n  fw 100\nend`)
        const legacyEye = legacy.host.children.get('eye')
        assert.equal(legacyEye.isLens, true, 'legacy as eye without let eye remains a workbench rig')
        assert.equal(legacyEye.isPlace, undefined)
        legacy.dispose()
    })

    test('sliding the mirror origin along its plane leaves the same picture as flipping the point', t => {
        const world = bootScore(`let camera
jmpto 0 0 1000000000000000
as mirror do
  roll 90
end
let image = flip([0,-1,0],(20,1,0),mirror)`)
        t.after(world.dispose)
        const { scheduler, compositor, host } = world
        const turtle = Object.assign(Object.create(Turtle.prototype), { scheduler, compositor })
        const camera = host.children.get('camera')
        const see = mirror => turtle.observeView(camera, { mirror, width: 800, height: 600, dpr: 1, frame: 7 })
        const image = frameWorldTransform(host.children.get('image')).position
        assert.deepEqual(image, [20,-1,0])
        const expected = projectPoint(see(), image)
        assert.ok(expected)
        for (const mirror of [{ origin: [0,0,0], normal: [0,1,0] }, { being: host.children.get('mirror') }]) {
            assert.deepEqual(projectPoint(see(mirror), [20,1,0]), expected)
        }
        const missing = see({ being: null })
        assert.equal(missing.reason, 'invalid-mirror-plane')
        assert.equal(missing.frame, 7)
    })

    test('coincidence leaves a pinhole but no viewing direction or oriented glass', () => {
        const world = bootScore(`let P=(0,0,200)
let P.facing = (0,0,200)
let G
as G do
  faceto P
end`)
        const P = world.host.children.get('P'), G = world.host.children.get('G')
        const opts = { width: 400, height: 300, halfWidth: 100, halfHeight: 75, facePinhole: true }
        const instant = createObservation(world.scheduler, 0)
        assert.equal(instant.pose(P), null)
        assert.equal(instant.being(P, opts).status, 'unavailable')
        assert.equal(instant.parallel(P, opts).status, 'unavailable')
        assert.equal(instant.window(G, P, opts).reason, 'no-direction')
        assert.equal(instant.window(P, G, opts).status, 'ready')
        world.dispose()
    })

    test('a glass uses the nose of a second being, independently of the pinhole heading', () => {
        const world = bootScore(`let P=(0,0,200)
let G
as G do
  faceto P
end
let away
as away do
  faceto (0,0,-200)
end`)
        const P = world.host.children.get('P')
        const G = world.host.children.get('G')
        const away = world.host.children.get('away')
        const opts = { width: 400, height: 300, halfWidth: 100, halfHeight: 75, facePinhole: true }
        const at = createObservation(world.scheduler, 0)
        const view = at.window(P, G, opts)
        assert.equal(view.status, 'ready')
        const ray = unprojectRay(view, 200, 150)
        assert.ok(near3(ray.origin, [0,0,200], 1e-6))
        assert.ok(near3(ray.direction, [0,0,-1], 1e-6))
        assert.equal(at.window(P, away, opts).reason, 'pinhole-not-in-front-of-window')
        assert.equal(at.window(P, G, { ...opts, facePinhole: false }).status, 'unavailable')
        world.dispose()
    })

    test('two readings of a moving being at one instant consume neither the walk nor another instant', () => {
        const world = bootScore(`let scout
let side=(0,-240,80)
as scout do
  speed 80
  fw 80
end`)
        world.seek(500)
        const { scheduler, host } = world
        const scout = host.children.get('scout'), side = host.children.get('side')
        const instant = createObservation(scheduler, 500)
        const opts = { width: 640, height: 360 }
        const revision = scheduler.motionRevision
        const first = instant.being(scout, opts)
        assert.ok(near3(unprojectRay(first, 320, 180).origin, [40,0,0], 1e-6))
        assert.equal(instant.being(side, opts).status, 'ready')
        assert.deepEqual(instant.being(scout, opts), first)
        assert.equal(scheduler.motionRevision, revision)
        world.seek(1000)
        assert.equal(instant.being(scout, opts).reason, 'unmatched-instant')
        assert.ok(near3(unprojectRay(first, 320, 180).origin, [40,0,0], 1e-6))
        world.dispose()
    })
    test('beingView supports plain JSON SE3, architectural tilt-shift, FOV/focal, bijection, and honest refusals', () => {
        const plainPose = { position: [0, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }
        const view = beingView(plainPose, { width: 400, height: 300, fov: 60 })
        assert.equal(view.status, 'ready')
        assert.ok(Object.isFrozen(view))

        const ahead = projectPoint(view, [200, 0, 0])
        assert.ok(close(ahead.x, 200) && close(ahead.y, 150), 'turtle +X projects to viewport center')
        const above = projectPoint(view, [200, 0, 50])
        assert.ok(close(above.x, 200) && above.y < 150, 'turtle +Z projects upward')
        const right = projectPoint(view, [200, -50, 0])
        assert.ok(right.x > 200 && close(right.y, 150), 'turtle -Y projects to screen right')

        const ray = unprojectRay(view, 265, 110)
        assert.ok(near3(ray.origin, [0, 0, 0], 1e-6))
        const sample = [
            ray.origin[0] + ray.direction[0] * 180,
            ray.origin[1] + ray.direction[1] * 180,
            ray.origin[2] + ray.direction[2] * 180,
        ]
        const back = projectPoint(view, sample)
        assert.ok(close(back.x, 265, 1e-5) && close(back.y, 110, 1e-5))

        const shifted = beingView(plainPose, { width: 400, height: 300, focal: 200, halfWidth: 160, halfHeight: 120, shiftY: 50 })
        assert.equal(shifted.status, 'ready')
        const vLow = projectPoint(shifted, [300, -40, 0])
        const vHigh = projectPoint(shifted, [300, -40, 120])
        assert.ok(close(vLow.x, vHigh.x, 1e-5), 'architectural shiftY keeps vertical lines strictly parallel')
        assert.ok(vLow.y > 150, 'positive shiftY shifts horizon downward to reveal higher architecture')

        assert.equal(beingView(null, { width: 400, height: 300 }).reason, 'invalid-being-pose')
        assert.equal(beingView(plainPose, { width: 400, height: 300, fov: 0 }).reason, 'invalid-fov')
        assert.equal(beingView(plainPose, { width: 400, height: 300, fov: 180 }).reason, 'invalid-fov')
        assert.equal(beingView(plainPose, { width: 0, height: 300 }).reason, 'invalid-viewport')
        assert.equal(beingView(plainPose, { width: 400, height: 300, near: -1 }).reason, 'invalid-depth-range')
    })

    test('sightGeometry and createSightCue spatialize embodied, Alberti window, parallel, and mirrored frustums', () => {
        const pose = { position: [10, -20, 30], rotation: Versor.raw(1, 0, 0, 0) }
        const bv = beingView(pose, { width: 320, height: 240, fov: 60 })
        const bg = sightGeometry(bv, { depth: 100 })
        assert.equal(bg.parallel, false)
        assert.ok(near3(bg.pinhole, [10, -20, 30], 1e-6))
        assert.ok(near3(bg.forward, [1, 0, 0], 1e-6))
        assert.ok(near3(bg.center, [110, -20, 30], 1e-5))
        assert.equal(bg.corners.length, 4)
        for (const corner of bg.corners) {
            assert.ok(close(corner[0], 110, 1e-5), 'all 4 frustum corners lie on the window plane x = 110')
        }

        const pv = parallelView(SE3.identity(), { halfWidth: 100, halfHeight: 80, width: 320, height: 240 })
        const pg = sightGeometry(pv, { depth: 90 })
        assert.equal(pg.parallel, true)
        assert.equal(pg.pinhole, null)
        assert.equal(pg.origins.length, 4)
        assert.equal(pg.corners.length, 4)

        let strokes = 0
        let arcs = 0
        let labels = []
        const ctx = {
            save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
            setLineDash() {}, stroke() { strokes++ }, arc() { arcs++ }, fill() {},
            fillText(text) { labels.push(text) },
        }
        const cue = createSightCue(() => bv, { label: 'eye', depth: 100 })
        cue.paint({
            drawCtx: () => ctx,
            project: (a, b) => [[a[0], a[1]], [b[0], b[1]]],
            projectPoint: (p) => [p[0], p[1]],
        })
        assert.equal(strokes, 10, '4 frustum rays + 1 gaze axis + 4 window edges + 1 up tick')
        assert.equal(arcs, 1, 'pinhole dot drawn')
        assert.deepEqual(labels, ['eye'])
    })

    test('snapshotViewMapping supports exact client-space picking across embodied, Alberti, oblique parallel, and mirrored views', () => {
        const stage = { contentRect: () => ({ left: 40, top: 25, width: 320, height: 240 }) }
        const views = [
            beingView({ position: [0, -220, 40], rotation: Versor.fromAxisAngle({ x: 0, y: 0, z: 1 }, 90) },
                { width: 320, height: 240, fov: 55 }),
            windowView([30, -20, 320], SE3.identity(), { halfWidth: 160, halfHeight: 120, width: 320, height: 240 }),
            parallelView(SE3.identity(), { halfWidth: 160, halfHeight: 120, width: 320, height: 240, shearX: 0.35, shearY: 0.2 }),
            reflectView(
                windowView([0, 0, 360], SE3.identity(), { halfWidth: 160, halfHeight: 120, width: 320, height: 240 }),
                [-30, 0, 0], [1, 0, 0]
            ),
        ]
        const target = [-15, 22, 18]
        for (const view of views) {
            assert.equal(view.status, 'ready')
            const map = snapshotViewMapping(view, stage)
            const pt = map.project(target)
            assert.ok(pt, 'target projects in client coordinates')
            const ray = map.rayAt(pt.x, pt.y)
            assert.ok(ray, 'client coordinates unproject to a world ray')
            const toTarget = [
                target[0] - ray.origin[0],
                target[1] - ray.origin[1],
                target[2] - ray.origin[2],
            ]
            const along = toTarget[0] * ray.direction[0] + toTarget[1] * ray.direction[1] + toTarget[2] * ray.direction[2]
            const miss = Math.hypot(
                toTarget[0] - along * ray.direction[0],
                toTarget[1] - along * ray.direction[1],
                toTarget[2] - along * ray.direction[2]
            )
            assert.ok(miss < 1e-4, `ray miss too large: ${miss}`)
        }
    })

    test('Turtle native embodied eye (setEye, observeView, renderEye, showSight) isolates workbench camera and enforces D061 identity', () => {
        const world = bootScore(`
let dancer
as dancer do
  jmpto (90, 30, 15)
end

let eye
as eye do
  jmpto (0, -200, 15)
  faceto dancer
end

let glass
as glass do
  jmpto (0, 0, 0)
end

let P
as P do
  jmpto (20, -10, 340)
end

let mirror
as mirror do
  jmpto (-40, 0, 0)
  dive 90
end
`)
        let renderCalls = 0
        let lastRenderView = null
        const stage = {
            ...world.stage,
            contentRect: () => ({ left: 10, top: 20, width: 400, height: 300 }),
            viewSnapshot: ({ reframe = null, frame = null, time = null } = {}) => createViewSnapshot({
                status: 'ready', frame, time, width: 400, height: 300, dpr: 1,
                worldToView: worldToViewOf(world.stage.camera, reframe),
                projection: world.stage.camera.projectionMatrix,
            }),
            renderView: (view) => {
                renderCalls++
                lastRenderView = view
                return view?.status === 'ready'
            },
        }
        const camBefore = world.stage.camera.matrixWorldInverse.elements.slice()

        const turtle = Object.create(Turtle.prototype)
        turtle.scheduler = world.scheduler
        turtle.compositor = world.compositor
        turtle.stage = stage
        turtle._cues = new Map()
        turtle._activeEye = null
        turtle._renderCount = 0
        turtle.requestRender = () => { turtle._renderCount++ }

        const eyeFrame = world.host.children.get('eye')
        const dancerFrame = world.host.children.get('dancer')
        const pFrame = world.host.children.get('P')
        const glassFrame = world.host.children.get('glass')
        const mirrorFrame = world.host.children.get('mirror')

        const workbenchSnap = turtle.viewSnapshot()
        assert.equal(workbenchSnap.status, 'ready')

        turtle.setEye(eyeFrame)
        assert.equal(turtle.activeEye, eyeFrame)
        const ridingSnap = turtle.viewSnapshot({ frame: 1 })
        assert.equal(ridingSnap.status, 'ready')
        const dancerPx = projectPoint(ridingSnap, frameWorldTransform(dancerFrame, 0).position)
        assert.ok(close(dancerPx.x, 200, 1e-3) && close(dancerPx.y, 150, 1e-3),
            'riding let eye centers dancer in Turtle.viewSnapshot()')

        const clientRay = turtle.rayAtClient(10 + 200, 20 + 150)
        assert.ok(near3(clientRay.origin, [0, -200, 15], 1e-4),
            'Turtle.rayAtClient() uses embodied eye unprojectRay')

        const secondary = turtle.renderEye({ kind: 'window', pinhole: pFrame, paper: glassFrame, halfWidth: 160, halfHeight: 120 })
        assert.equal(secondary.ok, true)
        assert.equal(renderCalls, 1)
        assert.equal(lastRenderView, secondary.view)

        const mirrored = turtle.observeView({ kind: 'window', pinhole: pFrame, paper: glassFrame, halfWidth: 160, halfHeight: 120, mirror: { being: mirrorFrame } })
        assert.equal(mirrored.status, 'ready')
        const q = [10, 15, 20]
        const reflected = reflectPoint(q, [-40, 0, 0], [1, 0, 0])
        assert.ok(close(projectPoint(mirrored, q).x, projectPoint(secondary.view, reflected).x, 1e-4))

        turtle.showSight('eye', eyeFrame, { label: 'eye' })
        assert.ok(turtle._cues.has('sight:eye'))
        turtle.showSight('eye', null)
        assert.equal(turtle._cues.has('sight:eye'), false)

        assert.deepEqual(world.stage.camera.matrixWorldInverse.elements, camBefore,
            'riding and secondary-rendering embodied eyes never mutates stage.camera')

        turtle.setEye(null)
        assert.deepEqual(turtle.viewSnapshot().worldToView, workbenchSnap.worldToView,
            'leaving embodied eye restores exact workbench view')

        world.scheduler.hotSwapChild('host', {
            name: 'host',
            origin: SE3.identity(),
            frame: null,
            style: { color: '#ffffff', thickness: 2, down: true, showTurtle: 10 },
            code: { ast: parseProgram('let eye\nas eye do\n  jmpto (50, 50, 50)\nend'), functions: {} },
            env: { userspace: new Map(), loopCounter: 0, scope: {} },
        })
        world.seek(0)
        const staleRead = turtle.observeView(eyeFrame)
        assert.equal(staleRead.status, 'unavailable')
        assert.equal(staleRead.reason, 'retired-being', 'D061: bound frame rejects hot-swapped namesake')
        turtle.setEye(eyeFrame)
        assert.equal(turtle.viewSnapshot().reason, 'retired-being')
        assert.equal(turtle.rayAtClient(210, 170), null)
        turtle.setEye(null)
        const byNameRead = turtle.observeView('eye')
        assert.equal(byNameRead.status, 'ready', 'name lookup resolves the live embodied eye')

        world.dispose()
    })
})
