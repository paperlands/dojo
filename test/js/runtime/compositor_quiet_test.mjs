import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { buildWorld, fork } from '../laws/harness.mjs'

const stage = () => ({
    scene: new Group(), camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
    requestRender() {}, viewOffset: () => SE3.identity(),
})

function rig(source, opts = {}) {
    const scheduler = buildWorld(opts)
    const compositor = createCompositor(scheduler, stage(), {
        focus: createFocus(scheduler),
        createText() { throw Error('fixture has no labels') },
    })
    const seat = scheduler.root.children.get('A')
    scheduler.hotSwapChild('A', fork('A', source))
    return { scheduler, compositor, seat: seat ?? scheduler.root.children.get('A') }
}

test('a quiet seek drains a breakpoint mid-loop and still feeds no catch', () => {
    const { scheduler, compositor } = rig("wait 0.5\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1", {
        capacity: 4, clock: () => 0,
    })
    scheduler.tick(0)
    const frame = [...scheduler.registry.values()].find((f) => f !== scheduler.root && f.batch)
    assert.ok(frame, 'the walk owns a batch channel')
    frame.batch.breakRequest = Object.freeze({ path: null })
    frame.batch.breakLine = 2

    let breakpointsMidLoop = 0
    let drains = 0
    const drain = frame.channel.drain.bind(frame.channel)
    frame.channel.drain = (...args) => {
        const events = drain(...args)
        if (!scheduler.done && events.some((e) => e.type === 'breakpoint')) breakpointsMidLoop += 1
        drains += 1
        return events
    }

    const sunk = []
    const stop = compositor.watchCatch({ sink: (_ambient, event) => sunk.push(event.type) })
    try {
        assert.equal(compositor.seekTo(1000, { quiet: true }), true)
    } finally {
        stop()
        frame.channel.drain = drain
    }

    assert.ok(drains > 0, 'the drive drained inside the loop, not only at the pass end')
    assert.ok(breakpointsMidLoop >= 1, 'a breakpoint was drained while the walk was still unfinished')
    assert.deepEqual(sunk, [], 'a quiet seek never feeds a catch, even mid-loop')
})

test('caughtUp is the honest completion signal, not a frontier comparison', () => {
    const { scheduler, compositor } = rig("fw 10\nwait 1\nfw 5")
    scheduler.tick(0)
    assert.equal(compositor.seekTo(700, { quiet: true }), true)
    assert.equal(compositor.caughtUp, true, 'nothing is pending between the cursor and H')
    assert.equal(compositor.seekTo(1400, { quiet: true }), true)
    assert.equal(compositor.caughtUp, true, 'a seek past a pending wait catches up')
    assert.equal(scheduler.done, true)
})
