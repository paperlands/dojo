import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { buildWorld, fork } from '../laws/harness.mjs'
import { createDial } from '../../../assets/js/hooks/shell/dial.js'

const stage = () => ({
    scene: {}, camera: {}, materials: new Map(),
    requestRender() {}, viewOffset: () => SE3.identity(),
})

function rig(source = 'fw 10\nwait 1\nfw 5') {
    const scheduler = buildWorld()
    const compositor = createCompositor(scheduler, stage(), { focus: { kindled: null } })
    const turtle = { scheduler, compositor }
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    scheduler.hotSwapChild('A', fork('A', source))
    scheduler.tick(0)
    return { turtle, scheduler, compositor }
}

function moonOf(r, initial = { comparing: true, count: 3 }) {
    const calls = []
    const state = { hoverMs: null, ...initial }
    r.turtle.moonState = state
    r.turtle.admitPauseComparison = () => { calls.push('admit'); state.comparing = false; return true }
    r.turtle.revertPauseComparison = () => { calls.push('revert'); state.comparing = false; return true }
    r.turtle.dismissMoonlight = () => { calls.push('dismiss'); state.count = 0; return true }
    r.turtle.setGhostHover = (tMs) => { calls.push(tMs == null ? 'hover:null' : `hover:${tMs}`); state.hoverMs = tMs; return true }
    return { calls, state }
}

function dialFor(r, over = {}) {
    const state = { allowed: true, acts: 0, opts: null, ok: true }
    const dial = createDial(r.turtle, {
        seat: () => ({ slot: 'A' }),
        authority: () => state.allowed,
        prepareReplay: () => (prepare, opts) => { state.opts = opts; return state.ok },
        acted: () => { state.acts++ },
        ...over,
    })
    return { dial, state }
}

describe('moonlight on the dial — one transaction, one admission', () => {
    test('a standing moon keeps the reading alive even before the program has waited', () => {
        const r = rig('fw 10')
        const { dial } = dialFor(r)
        assert.equal(dial.read(), null, 'an unwaited, moonless run paints nothing')

        const moon = moonOf(r, { comparing: false, count: 2 })
        const reading = dial.read()
        assert.ok(reading)
        assert.deepEqual(reading.moon, { count: 2, comparing: false, hoverMs: null })
        moon.state.count = 0
        assert.equal(dial.read(), null, 'and the moon alone keeps it painted')
    })

    test('admit and revert are offered only while the comparison stands', () => {
        const r = rig()
        const moon = moonOf(r)
        const { dial, state } = dialFor(r)
        assert.equal(dial.read().pause(), true)
        const reading = dial.read()
        assert.equal(reading.moon.comparing, true)

        assert.equal(reading.dismissMoon(), false, 'a comparison is admitted or reverted, never dismissed')
        const actsBefore = state.acts
        assert.equal(reading.admit(), true)
        assert.deepEqual(moon.calls, ['admit'])
        assert.equal(state.acts, actsBefore + 1)
        assert.equal(dial.read().moon.comparing, false, 'admitting ends the comparison')
    })

    test('resume admits the change before releasing the lease', () => {
        const r = rig()
        const moon = moonOf(r)
        const { dial } = dialFor(r)
        dial.read().pause()
        const reading = dial.read()
        assert.equal(reading.resume(), true)
        assert.deepEqual(moon.calls.slice(0, 2), ['admit', 'hover:null'])
        assert.equal(r.scheduler.held, false)
    })

    test('a standing moon is dismissed, a comparison is not', () => {
        const r = rig()
        const moon = moonOf(r, { comparing: false, count: 2 })
        const { dial } = dialFor(r)
        const reading = dial.read()
        assert.equal(reading.revert(), false, 'nothing to revert without a comparison')
        assert.equal(reading.dismissMoon(), true)
        assert.deepEqual(moon.calls, ['dismiss'])
    })

    test('ended and close never leak an unadmitted comparison', () => {
        const first = rig()
        const moonA = moonOf(first)
        const dialA = dialFor(first).dial
        dialA.read().pause()
        dialA.read()
        dialA.ended()
        assert.deepEqual(moonA.calls, ['revert'])

        const second = rig()
        const moonB = moonOf(second)
        const dialB = dialFor(second).dial
        dialB.read()
        dialB.close()
        assert.deepEqual(moonB.calls, ['revert'])
    })

    test('replay asks for moonlight, admits only after the restart commits, and a refusal costs nothing', () => {
        const r = rig()
        const moon = moonOf(r)
        const { dial, state } = dialFor(r)
        assert.equal(dial.read().replay(), true)
        assert.deepEqual(state.opts, { keepMoon: true })
        assert.deepEqual(moon.calls, ['admit', 'hover:null'])
        assert.equal(state.acts, 1)

        const refused = rig()
        const refusedMoon = moonOf(refused)
        const refusedDial = dialFor(refused)
        refusedDial.state.ok = false
        assert.equal(refusedDial.dial.read().replay(), false)
        assert.deepEqual(refusedMoon.calls, [], 'a refused restart never admits anything')
        assert.equal(refusedDial.state.acts, 0)
    })
})

describe('moonlight edges — revocation and the order of admission', () => {
    test('a revoked, shared or foreign-held reading cannot dismiss the moon', () => {
        const revoked = rig()
        moonOf(revoked, { comparing: false, count: 2 })
        const revokedDial = dialFor(revoked)
        revokedDial.state.allowed = false
        const revokedReading = revokedDial.dial.read()
        assert.ok(revokedReading, 'the moon keeps the reading painted')
        assert.equal(revokedReading.dismissMoon(), false, 'no authority, no dismissal')

        const shared = rig()
        moonOf(shared, { comparing: false, count: 2 })
        shared.scheduler.hotSwapChild('B', fork('B', 'fw 1\nwait 1\nfw 1'))
        shared.scheduler.tick(0)
        const sharedDial = dialFor(shared)
        assert.equal(sharedDial.dial.read()?.dismissMoon(), false, 'shared stage, no dismissal')

        const heldElsewhere = rig()
        moonOf(heldElsewhere, { comparing: false, count: 2 })
        heldElsewhere.compositor.setHeld(true)
        const foreignDial = dialFor(heldElsewhere)
        assert.equal(foreignDial.dial.read()?.dismissMoon(), false, 'another owner holds the clock')
    })

    test('prepare() admits the comparison before the fresh seat prunes the stage', () => {
        const r = rig()
        const moon = moonOf(r)
        const order = []
        r.turtle.admitPauseComparison = () => {
            order.push('admit')
            moon.state.comparing = false
            return true
        }
        const { dial } = dialFor(r, {
            prepareReplay: () => (prepare) => {
                prepare()
                order.push('prune')
                return true
            },
        })
        assert.equal(dial.read().replay(), true)
        assert.deepEqual(order, ['admit', 'prune'], 'the hand is flushed before the old seat retires')
    })
})
