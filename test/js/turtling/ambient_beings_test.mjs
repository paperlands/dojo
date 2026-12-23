import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
    createScheduler, metaRoot, resolveBinding, frameWorldTransform,
} from '../../../assets/js/turtling/scheduler.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { buildCompletions } from '../../../assets/js/turtling/vocabulary.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-6) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= eps
const yaw = (deg) => Versor.fromAxisAngle(AXIS_Z, deg)

const makeScheduler = () => createScheduler(metaRoot(), {
    rootName: 'world',
    createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
    clock: () => 0,
    execOpts: { color: '#ffffff', traceGeometry: true },
    onShout: () => {},
})

const drain = (scheduler) => {
    for (const frame of scheduler.registry.values()) frame.channel.drain()
}

const run = (scheduler, source, key = 'host') => {
    const host = scheduler.hotSwapChild(key, {
        name: key,
        code: { ast: parseProgram(source), functions: null },
        style: { color: '#ffffff' },
        env: null,
    }, { fresh: true })
    for (let i = 0; i < 50 && !scheduler.done; i++) {
        scheduler.tick(0)
        drain(scheduler)
    }
    return host
}

const bind = (frame, name) => resolveBinding(frame, name)
const ambientChild = (host, name) => [...host.children.values()].find((frame) => frame.name === name)

describe('generic ambient beings', () => {
    test('mounts multiple independent ambients with custom facets and snapshots', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon', {
            detail: 'fixed light',
            facets: { pressure: ({ extra }) => extra?.pressure ?? 0 },
            facetMeta: [{ label: 'pressure', detail: 'lamp pressure', readout: (entry) => entry.present ? '= 0.7' : '= false', boost: 9 }],
            readout: (entry) => entry.present ? '= beacon' : '= false',
        })
        scheduler.ambients.mount('stylus', { detail: 'writing tip' })
        scheduler.ambients.update('beacon', {
            position: [1, 2, 3], rotation: yaw(15), extra: { pressure: 0.7 },
        })
        scheduler.ambients.update('stylus', { position: [4, 5, 6], rotation: yaw(90) })

        assert.deepEqual(scheduler.ambients.list(), ['beacon', 'stylus'])
        assert.deepEqual(scheduler.ambients.read('beacon'), {
            name: 'beacon',
            present: true,
            position: [1, 2, 3],
            rotation: yaw(15),
            delegate: null,
            extra: { pressure: 0.7 },
        })
        assert.equal(bind(scheduler.root, 'beacon.pressure'), 0.7)
        const snap = scheduler.ambients.snapshot()
        assert.deepEqual(snap.map(entry => entry.name), ['beacon', 'stylus'])
        assert.equal(snap[0].detail, 'fixed light')
        assert.equal(snap[0].facetMeta[0].label, 'pressure')
        assert.equal(typeof snap[0].readout, 'function')
        assert.equal(snap[0].readout(snap[0]), '= beacon')
        assert.equal(typeof snap[0].facets.pressure, 'function')
        assert.throws(() => scheduler.ambients.mount('world'), /invalid ambient name/)
        assert.throws(() => scheduler.ambients.mount('origin'), /invalid ambient name/)
    })

    test('absent ambients short-circuit bare, dotted, when, and as forms', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon', { detail: 'fixed light' })
        assert.equal(bind(scheduler.root, 'beacon'), false)
        assert.equal(bind(scheduler.root, 'beacon.present'), false)
        assert.equal(bind(scheduler.root, 'beacon.x'), false)

        const host = run(scheduler, 'when beacon do\n  fw 20\nend')
        assert.deepEqual(host.transform.deref().position, [0, 0, 0])
        const ambient = run(scheduler, 'as beacon do\n  fw 20\nend', 'ambient')
        assert.equal(ambientChild(ambient, 'beacon'), undefined)
    })

    test('present ambient serves spatial targets and spawns at its own pose', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon', { detail: 'fixed light' })
        scheduler.ambients.update('beacon', { position: [10, 20, 5], rotation: yaw(90) })

        const host = run(scheduler, 'when beacon do\n  fw 20\nend')
        assert.deepEqual(host.transform.deref().position, [20, 0, 0])
        assert.equal(bind(host, 'beacon.present'), true)
        assert.equal(bind(host, 'beacon.x'), 10)
        assert.equal(bind(host, 'beacon.y'), 20)
        assert.equal(bind(host, 'beacon.z'), 5)
        assert.deepEqual(bind(host, 'beacon.position'), [10, 20, 5])
        assert.ok(near(bind(host, 'beacon.heading'), headingOf(yaw(90))))
        assert.ok(near(bind(host, 'beacon.distance'), Math.hypot(10, 20, 5)))
        const dx = 10 - host.transform.deref().position[0]
        const dy = 20 - host.transform.deref().position[1]
        assert.ok(near(bind(host, 'beacon.bearing'), ((Math.atan2(dx, dy) * 180 / Math.PI - 90) + 360) % 360))

        const faced = run(scheduler, 'faceto beacon', 'faced')
        assert.deepEqual(faced.transform.deref().position, [0, 0, 0])
        assert.ok(!near(faced.transform.deref().rotation.w, 1, 1e-3))
        const went = run(scheduler, 'goto beacon', 'went')
        assert.deepEqual(went.transform.deref().position, [10, 20, 5])
        const jumped = run(scheduler, 'jmpto beacon', 'jumped')
        assert.deepEqual(jumped.transform.deref().position, [10, 20, 5])

        const before = scheduler.ambients.read('beacon')
        const ambientHost = run(scheduler, 'as beacon do\n  fw 20\nend', 'ambientHost')
        const child = ambientChild(ambientHost, 'beacon')
        assert.ok(child)
        assert.ok(near3(frameWorldTransform(child).position, [10, 40, 5]))
        assert.deepEqual(scheduler.ambients.read('beacon'), before)
    })

    test('spawned ambient children inherit live recursion and command limits', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon', { detail: 'fixed light' })
        scheduler.ambients.update('beacon', { position: [1, 2, 3], rotation: yaw(0) })
        const host = run(scheduler, 'limitRecurse 700\nlimitCommand 5000\nas beacon do\n  fw 20\nend', 'limitsHost')
        const child = ambientChild(host, 'beacon')
        assert.ok(child)
        const state = child.batch ?? child.actorState
        assert.equal(state.maxRecurseDepth, 701)
        assert.equal(state.maxCommands, 5000)
    })

    test('delegates to a live being, including paths and custom functions, without self-recursion', () => {
        const scheduler = makeScheduler()
        const hand = run(scheduler, 'fw 10', 'A')
        hand.deps.mathParser.defineFunction('twice(x)', 'x * 2')
        hand.deps.mathEvaluator.userFunctions = hand.deps.mathParser.userspace
        scheduler.ambients.mount('stylus', { detail: 'writing tip' })
        scheduler.ambients.update('stylus', {
            position: frameWorldTransform(hand).position,
            rotation: frameWorldTransform(hand).rotation,
            delegate: 'A',
        })
        const host = run(scheduler, 'when stylus do\n  fw stylus.twice(5)\nend', 'host')
        assert.deepEqual(host.transform.deref().position, [10, 0, 0])
        assert.deepEqual(bind(host, 'stylus.position'), frameWorldTransform(hand).position)
        assert.ok(near(bind(host, 'stylus.heading'), headingOf(frameWorldTransform(hand).rotation)))
        assert.equal(bind(host, 'stylus.distance'), 0)
        assert.ok(bind(host, 'stylus.path'))

        const before = scheduler.ambients.read('stylus')
        const ambientHost = run(scheduler, 'as stylus do\n  fw 10\nend', 'ambientHost')
        const child = ambientChild(ambientHost, 'stylus')
        assert.ok(child)
        assert.ok(near3(frameWorldTransform(child).position, [20, 0, 0]))
        assert.deepEqual(scheduler.ambients.read('stylus'), before)
        assert.deepEqual(frameWorldTransform(hand).position, [10, 0, 0])

        scheduler.ambients.update('stylus', {
            position: [2, 0, 0], rotation: frameWorldTransform(hand).rotation, delegate: 'stylus',
        })
        assert.equal(scheduler.ambients.read('stylus').delegate, null)
        assert.deepEqual(bind(scheduler.root, 'stylus.position'), [2, 0, 0])
    })

    test('unobserved ambient updates cost no tree or spatial revision, and unmount retires them', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon')
        const root = scheduler.root
        const spatial = root._spatialRevision
        const tree = root._treeGen ?? 0
        scheduler.ambients.update('beacon', { position: [1, 2, 0], rotation: yaw(0) })
        assert.equal(root._spatialRevision, spatial)
        assert.equal(root._treeGen ?? 0, tree)
        assert.equal(scheduler.ambients.isObserved('beacon'), false)

        bind(root, 'beacon.present')
        assert.equal(scheduler.ambients.isObserved('beacon'), true)
        const observedSpatial = root._spatialRevision
        const observedTree = root._treeGen ?? 0
        scheduler.ambients.update('beacon', { position: [3, 4, 0], rotation: yaw(0) })
        assert.ok(root._spatialRevision > observedSpatial)
        assert.ok((root._treeGen ?? 0) > observedTree)

        assert.equal(scheduler.ambients.unmount('beacon'), true)
        assert.equal(scheduler.ambients.get('beacon'), null)
        assert.deepEqual(scheduler.ambients.list(), [])
    })

    test('closed regions cannot read ambiguous ambient surfaces', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon')
        scheduler.ambients.update('beacon', { position: [1, 2, 0], rotation: yaw(0) })
        const region = run(scheduler, 'wait 0', 'region')
        region.closed = true
        assert.throws(() => bind(region, 'beacon'), /closed region has no world read: beacon/)
        assert.throws(() => bind(region, 'beacon.present'), /closed region has no world read: beacon.present/)
        assert.throws(() => bind(region, 'beacon.x'), /closed region has no world read: beacon.x/)
    })

    test('detached eval mounts generic ambients, hashes their movement, and refuses invalid ones', () => {
        const ambients = {
            beacon: { position: [1, 2, 0], rotation: yaw(0) },
            stylus: { present: false },
        }
        const a = evaluateCandidate('goto beacon', { ambients })
        const b = evaluateCandidate('goto beacon', { ambients: { ...ambients } })
        assert.equal(a.status, 'ready')
        assert.deepEqual(a.terminalPose.position, [1, 2, 0])
        assert.equal(a.basis.digest, b.basis.digest)

        const moved = evaluateCandidate('goto beacon', {
            ambients: { ...ambients, beacon: { position: [3, 2, 0], rotation: yaw(0) } },
        })
        assert.notEqual(moved.basis.digest, a.basis.digest)
        const fixed = evaluateCandidate('goto beacon', {
            ambients: { ...ambients, beacon: { ...ambients.beacon, spawn: false } },
        })
        assert.notEqual(fixed.basis.digest, a.basis.digest)
        const withFacet = evaluateCandidate('goto beacon', {
            ambients: [{
                name: 'beacon',
                position: [1, 2, 0],
                rotation: yaw(0),
                facets: { glow: () => 1 },
            }],
        })
        assert.equal(withFacet.status, 'ready')
        assert.equal(withFacet.basis.ambients[0].facets, undefined)
        assert.deepEqual(withFacet.basis.ambients[0].facetNames, ['glow'])
        assert.notEqual(withFacet.basis.digest, a.basis.digest)
        assert.equal(evaluateCandidate('when beacon do\n  fw 1\nend', {
            ambients: { beacon: { position: [Number.NaN, 0, 0], rotation: yaw(0) } },
        }).reason, 'invalid-ambient')
    })

    test('an explicit one-off measurement can run but its name cannot certify a reusable digest', () => {
        for (const x of [41, 97]) {
            let calls = 0
            const lens = { position: [7,0,0], rotation: yaw(0), facets: { x: () => { calls++; return x } } }
            const res = evaluateCandidate('fw lens.x', { ambients: { lens } })
            assert.equal(res.terminalPose.position[0], x)
            assert.equal(res.basis.digest, null)
            assert.equal(calls, 1)
        }
    })
    test('vocabulary surfaces any mounted ambient and its custom facet metadata', () => {
        const scheduler = makeScheduler()
        scheduler.ambients.mount('beacon', {
            detail: 'fixed light',
            facetMeta: [{ label: 'pressure', detail: 'lamp pressure', readout: (entry) => entry.present ? '= 0.7' : '= false' }],
        })
        scheduler.ambients.update('beacon', { position: [12, 34, 0], rotation: yaw(0) })
        const snapshot = scheduler.ambients.snapshot()

        const expression = buildCompletions('fw ', 3, { ambients: snapshot })
        const beacon = expression.find((item) => item.label === 'beacon')
        assert.equal(beacon.readout, '= [12, 34]')
        assert.equal(beacon.detail, 'fixed light')

        const facet = buildCompletions('beacon.', 7, { ambients: snapshot })
        assert.equal(facet.find((item) => item.label === 'present').readout, '= true')
        assert.equal(facet.find((item) => item.label === 'position').readout, '= [12, 34]')
        assert.equal(facet.find((item) => item.label === 'pressure').readout, '= 0.7')
        assert.equal(facet.find((item) => item.label === 'pressure').detail, 'lamp pressure')

        const absent = buildCompletions('fw ', 3, {
            ambients: [{ name: 'beacon', present: false, detail: 'fixed light' }],
        })
        assert.equal(absent.find((item) => item.label === 'beacon').readout, '= false')
    })
})
