import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { createPointerPlug } from '../../../assets/js/turtling/plugs/pointer_plug.js'
import { formatAmbientSnapshot } from '../../../assets/js/turtling/ambient_beings.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { AXIS_Z } from '../../../assets/js/turtling/se3.js'

const yaw = (deg) => Versor.fromAxisAngle(AXIS_Z, deg)
const identity = () => ({ position: [0, 0, 0], rotation: yaw(0) })

const makeHarness = ({ observed = false, watchers = false } = {}) => {
    const handlers = new Map()
    const cleanups = []
    const canvas = {
        addEventListener(type, fn) {
            if (!handlers.has(type)) handlers.set(type, new Set())
            handlers.get(type).add(fn)
        },
        removeEventListener(type, fn) {
            handlers.get(type)?.delete(fn)
        },
        fire(type, event = {}) {
            for (const fn of handlers.get(type) ?? []) fn(event)
        },
    }
    let viewCalls = 0
    let handFocus = null
    let handFocusRadius = null
    let beings = []
    let ray = { origin: [10, 20, 100], direction: [0, 0, -1] }
    let mounted = null
    const updates = []
    const host = {
        canvas,
        arena: {
            on(el, type, fn, opts) { el.addEventListener(type, fn, opts) },
            add(fn) { cleanups.push(fn) },
        },
        view: () => {
            viewCalls++
            return {
                rayAt: () => ray,
                facing: () => [0, 0, 1],
                project: (p) => ({ x: p[0], y: p[1] }),
            }
        },
        activePose: () => identity(),
        beings: () => beings,
        handFocus: (_x, _y, radius) => {
            handFocusRadius = radius
            return handFocus
        },
        hasAmbientWatchers: () => watchers,
        mountAmbient(name, descriptor) {
            let state = false
            mounted = {
                name,
                descriptor,
                isObserved: () => observed,
                read: () => formatAmbientSnapshot(name, descriptor, state ? {
                    present: true,
                    position: state.position,
                    rotation: state.rotation,
                    delegate: typeof state.delegate === 'string' ? state.delegate : state.delegate?.name ?? null,
                } : null),
                update(next) {
                    state = next
                    updates.push(next)
                    return true
                },
                unmount() { state = false },
            }
            return mounted
        },
    }
    const pointer = createPointerPlug()(host)
    return {
        pointer,
        canvas,
        updates,
        mounted: () => mounted,
        viewCalls: () => viewCalls,
        handFocusRadius: () => handFocusRadius,
        setObserved(v) { observed = v },
        setWatchers(v) { watchers = v },
        setRay(next) { ray = next },
        setHandFocus(next) { handFocus = next },
        setBeings(next) { beings = next },
    }
}

describe('pointer plug', () => {
    test('mounts through host.mountAmbient with spatial metadata, custom facet, and dynamic readouts', () => {
        const h = makeHarness()
        const mounted = h.mounted()
        assert.equal(mounted.name, 'pointer')
        assert.equal(mounted.descriptor.spatial, true)
        assert.equal(mounted.descriptor.detail, 'ambient pointer')
        assert.equal(typeof mounted.descriptor.facets.engaged, 'function')
        const snap = mounted.read()
        assert.equal(snap.present, false)
        assert.equal(snap.readout(snap), '= false')
        assert.equal(snap.facetMeta[0].readout(snap), '= false')
    })

    test('idle pointermove does zero view/projection work until observed, watched, or lazily synced', () => {
        const h = makeHarness({ observed: false, watchers: false })
        h.canvas.fire('pointermove', { clientX: 10, clientY: 20 })
        assert.equal(h.viewCalls(), 0)
        assert.equal(h.updates.length, 0)

        h.mounted().descriptor.sync()
        assert.equal(h.viewCalls(), 1)
        assert.deepEqual(h.updates.at(-1).position, [10, 20, 0])
        assert.equal(h.pointer.state.present, true)

        h.canvas.fire('pointerleave')
        assert.equal(h.pointer.state.phase, 'latched')
        assert.equal(h.pointer.state.present, false)
        assert.deepEqual(h.pointer.state.lastPose.position, [10, 20, 0])
        assert.equal(h.updates.at(-1), false)
    })

    test('active watchers resolve pointermove immediately, engage hovered hands, and pass configured hitRadiusPx', () => {
        const h = makeHarness({ observed: true })
        h.setHandFocus({ name: 'A', frame: { name: 'A' }, pose: { position: [10, 20, 0], rotation: yaw(30) } })
        h.canvas.fire('pointermove', { clientX: 10, clientY: 20, target: h.canvas })
        assert.equal(h.pointer.state.pose.engaged.name, 'A')
        assert.equal(h.updates.at(-1).delegate.name, 'A')
        assert.equal(h.handFocusRadius(), 18)

        const snap = h.mounted().read()
        assert.equal(snap.readout(snap), '= A (engaged)')
        assert.equal(snap.facetMeta[0].readout(snap), '= A (engaged)')

        h.setHandFocus(null)
        h.setBeings([{ name: 'B', frame: { name: 'B' }, pose: { position: [10, 20, 0], rotation: yaw(0) } }])
        h.canvas.fire('pointermove', { clientX: 10, clientY: 20, target: h.canvas })
        assert.equal(h.pointer.state.pose.engaged.name, 'B')
        assert.equal(h.pointer.state.phase, 'live')
        assert.equal(h.pointer.state.zone, 'canvas')
        assert.equal(h.pointer.state.source, 'mouse')
    })

    test('blur latches the last pose and keeps presence false until the pointer moves again', () => {
        const h = makeHarness({ observed: true })
        h.canvas.fire('pointermove', { clientX: 10, clientY: 20, pointerType: 'pen', target: h.canvas })
        assert.equal(h.pointer.state.phase, 'live')
        assert.equal(h.pointer.state.source, 'pen')

        h.canvas.fire('blur')
        assert.equal(h.pointer.state.phase, 'latched')
        assert.equal(h.pointer.state.present, false)
        assert.deepEqual(h.pointer.state.lastPose.position, [10, 20, 0])
        assert.equal(h.updates.at(-1), false)

        h.canvas.fire('pointermove', { clientX: 12, clientY: 24, target: h.canvas })
        assert.equal(h.pointer.state.phase, 'live')
        assert.equal(h.pointer.state.present, true)
    })
})
