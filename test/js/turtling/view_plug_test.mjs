import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PerspectiveCamera } from '../../../assets/js/utils/three-entry.js'
import { createViewPlug } from '../../../assets/js/turtling/plugs/view_plug.js'
import { beingView, reflectPoint, reflectView } from '../../../assets/js/turtling/optics.js'
import { viewVectors } from '../../../assets/js/turtling/view.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import { createViewSnapshot, projectedSpan, worldToViewOf } from '../../../assets/js/turtling/view_snapshot.js'
import { createViewFan } from '../../../assets/js/turtling/view_fan.js'
import { buildWorld, fork, drive } from '../laws/harness.mjs'
import { createSlotAudition, walkReference } from '../../../assets/js/hooks/shell/slot-audition.js'
import { createOccurrenceWatch } from '../../../assets/js/hooks/shell/occurrence-watch.js'
import { openSlotAt } from '../../../assets/js/turtling/forms.js'

function view(z, fov = 60, dpr = 1) {
    const camera = new PerspectiveCamera(fov, 4/3, 0.1, 10000)
    camera.position.z = z
    camera.updateMatrixWorld()
    return createViewSnapshot({ status: 'ready', width: 800, height: 600, dpr,
        worldToView: worldToViewOf(camera), projection: camera.projectionMatrix })
}

function scene(source, initial) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const fan = createViewFan()
    let dispose
    createViewPlug()({ mountAmbient: s.ambients.mount, viewSnapshot: () => initial,
        onViewFrame: fan.watch, arena: { add: fn => { dispose = fn } } })
    const host = s.hotSwapChild('host', fork('host', source))
    const settle = () => {
        drive(s, { maxTicks: 120 })
        assert.deepEqual(s.errors, [])
        assert.equal(s.done, true)
    }
    settle()
    return { s, host, dispose, fan, read: name => s.readScalar(name).value,
        update(view) { fan.notify({ view }); settle() } }
}

test('the effective eye follows the reflected nose and up; the picture retains its reversed handedness', () => {
    const original = beingView(SE3.identity(), { width: 800, height: 600 })
    let sample
    const fan = createViewFan()
    createViewPlug()({
        mountAmbient: () => ({ update: value => { sample = value } }),
        viewSnapshot: () => original, onViewFrame: fan.watch, arena: { add() {} },
    })
    const origin = [2,3,4]
    const near = (a,b) => assert.ok(Math.hypot(...a.map((n,i) => n-b[i])) < 1e-10, a+' vs '+b)
    for (const normal of [[1,0,0], [0,1,0], [0,0,1], [1,1,0], [2,-3,5]]) {
        const view = reflectView(original, origin, normal)
        fan.notify({ view })
        const { forward, up } = viewVectors(sample.rotation)
        near(sample.position, reflectPoint([0,0,0],origin,normal))
        near(forward, reflectPoint([1,0,0],[0,0,0],normal))
        near(up, reflectPoint([0,0,1],[0,0,0],normal))
        assert.deepEqual(sample.extra.worldToView, view.worldToView)
        fan.notify({ view: reflectView(view,origin,normal) })
        near(viewVectors(sample.rotation).forward, [1,0,0])
        near(viewVectors(sample.rotation).up, [0,0,1])
    }
})
test('span is an apparent length, even beyond the viewport, not a number of device pixels', () => {
    const a = [-200,0,0], b = [200,0,0]
    const span = z => projectedSpan(view(z), a, b)
    assert.ok(span(100) > 800)
    assert.equal(span(100), projectedSpan(view(100, 60, 2), a, b))
    assert.equal(span(100), 2 * span(200))
    assert.equal(projectedSpan(view(100), a, [0,0,101]), null)
})

test('a trial keeps the measured lens, not the live camera or a host callback', () => {
    const w = scene('fw 1', view(500))
    const ambients = w.s.ambients.snapshot()
    const src = 'let A = (0,0,0)\nlet B = (100,0,0)\nfw view.span(A.position,B.position)'
    const snapshot = createSourceSnapshot(src)
    const { conditions } = captureConditions({ ambients })
    assert.ok(conditions)
    assert.equal(conditions.ambients[0].spawn, false)
    assert.equal(conditions.ambients[0].facets, undefined)
    assert.deepEqual(captureConditions({ ambients: conditions.ambients }).conditions.ambients, conditions.ambients)
    const impostor = { ...ambients[0], facets: { span: () => 0 } }
    const opaque = captureConditions({ ambients: [impostor] })
    assert.ok(opaque.ok)
    assert.equal(runTrial(snapshot, opaque.conditions).reason, 'opaque-facet')
    const expected = projectedSpan(view(500), [0,0,0], [100,0,0])
    const direct = evaluateCandidate(src, { ambients })
    assert.equal(direct.status, 'ready')
    assert.equal(direct.terminalPose.position[0], expected)
    w.update(view(250))
    const trial = runTrial(snapshot, conditions)
    const replay = evaluateCandidate(src, { ambients: conditions.ambients })
    for (const result of [trial, replay]) {
        assert.equal(result.status, 'ready')
        assert.deepEqual(result.terminalPose, direct.terminalPose)
        assert.equal(result.basis.digest, direct.basis.digest)
    }
    const zoom = captureConditions({ ambients: w.s.ambients.snapshot() })
    assert.equal(runTrial(snapshot, zoom.conditions).terminalPose.position[0], projectedSpan(view(250), [0,0,0], [100,0,0]))
    w.dispose()
})
test('scrub, ray and picked stroke share the measured pivot; a new projection retires only the aim', () => {
    let camera = view(500)
    const w = scene('fw 1', camera)
    const ambientsSnapshot = () => w.s.ambients.snapshot().map(row => ({ ...row, name: 'lens' }))
    const turtle = { ambientsSnapshot, viewSnapshot: () => camera, setCue() {} }
    const prefix = 'let A=(0,0,0)\nlet B=(100,0,0)\nfw lens.span(A.position,B.position)\n'
    const docText = prefix + 'rt ', head = docText.length, open = openSlotAt(docText, head)
    const { conditions } = captureConditions({ ambients: ambientsSnapshot() })
    const literal = createSourceSnapshot(docText + '30')
    const scrub = walkReference(literal, conditions, open)
    const aud = createSlotAudition({ turtle })
    const watch = createOccurrenceWatch({ turtle })
    const arm = () => aud.arm({ docText, head, open })
    const original = arm()
    assert.deepEqual(original.entryPose, scrub.pivotPose)
    assert.ok(watch.holdFromWorldPoint({ docText: literal.source, worldPoint: [60,0,0], maxDist: 2 }).ok)
    const length = projectedSpan(camera, [0,0,0], [100,0,0])
    assert.equal(watch.state.current.chordLength, length)
    assert.ok(aud.sampleRay({ origin: [120,-60,100], direction: [0,0,-1] }))
    const offered = { docText, from: head, to: head, replacement: aud.state.lastText, generation: original.generation }
    assert.ok(aud.validateCommit(offered))
    camera = view(500)
    aud.refreshView()
    assert.ok(aud.validateCommit(offered), 'a fresh frame with the same projection keeps the aim')
    camera = view(250)
    w.update(camera)
    assert.equal(aud.validateCommit(offered), false)
    aud.refreshView()
    assert.equal(aud.state.visible, false)
    assert.equal(aud.state.entryPose, null)
    assert.equal(arm().entryPose.position[0], projectedSpan(camera, [0,0,0], [100,0,0]))
    assert.equal(watch.state.current.chordLength, length)
    assert.equal(runTrial(literal, conditions).terminalPose.position[0], length)
    watch.dispose()
    aud.dispose()
    w.dispose()
})
test('zoom refines the same figure without waking on equivalent frames or rebuilding inside a bucket', () => {
    const src = readFileSync(new URL('../../../scripts/play/rungs/nearer.plang', import.meta.url), 'utf8')
    const w = scene(src, view(4000))
    const run = () => w.host.children.get('flake').runIncarnation
    const n = run()
    assert.equal(w.read('depth'), 2)
    w.fan.notify({ view: view(4000) })
    assert.ok(w.s.done)
    w.update(view(3000))
    assert.equal(run(), n)
    w.update(view(500))
    assert.equal(w.read('depth'), 4)
    assert.equal(run(), n + 1)
    w.update(view(500, 20))
    assert.equal(w.read('depth'), 5)
    assert.equal(run(), n + 2)
    w.update(view(4000))
    assert.equal(w.read('depth'), 2)
    w.dispose()
    assert.equal(w.fan.size, 0)
})

test('a first usable view wakes the figure; losing the projection keeps the last answer', () => {
    const src = readFileSync(new URL('../../../scripts/play/rungs/nearer.plang', import.meta.url), 'utf8')
    const w = scene(src, null)
    assert.equal(w.host.children.has('flake'), false)
    w.update(view(500))
    const run = w.host.children.get('flake').runIncarnation
    assert.equal(w.read('depth'), 4)
    for (const v of [view(-100), null, view(500)]) {
        w.update(v)
        assert.equal(w.host.children.get('flake').runIncarnation, run)
    }
})
test('trace view remembers effective camera translations, not a change of lens or a hidden interval', () => {
    const w = scene('let seen = trace view', view(500))
    for (const v of [view(400),view(400,40),null,view(200),view(100)]) w.update(v)
    assert.deepEqual(w.read('seen').runs.map(r => r.map(p => p[2])), [[500,400],[200,100]])
    assert.equal(w.host.children.has('eye'), false)
})
