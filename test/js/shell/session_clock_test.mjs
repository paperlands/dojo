import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionClock } from '../../../assets/js/hooks/shell/session-clock.js'

const pinned = (tMs, endMs = null, source = 'walk 3') => {
    const clock = createSessionClock()
    clock.pinned({ tMs, endMs, source })
    return clock
}

test('a pin remembers its instant and anchors one reference', () => {
    const clock = pinned(1400)
    const read = clock.read()
    assert.equal(read.paused, true)
    assert.equal(read.pinMs, 1400)
    assert.deepEqual(read.baseline, { t0Ms: 0, t1Ms: 1400 })
    assert.equal(read.baselineSource, 'walk 3')
})

test('a pin beyond a finished walk anchors the walk, not the cursor', () => {
    const clock = pinned(1400, 900)
    assert.deepEqual(clock.read().baseline, { t0Ms: 0, t1Ms: 900 })
    assert.equal(clock.read().pinMs, 1400, 'the pin is intent and outlives the shorter walk')
})

test('a pin binds one observation, then falls back to its own frontier, not later time', () => {
    const clock = pinned(500)
    const held = clock.read()
    const observation = { at: 200 }
    clock.scrubbed(200, { play: { observation, ms: 500 } })
    const earlier = clock.read(observation)
    const live = clock.read(null)
    assert.equal(earlier.pinMs, 200)
    assert.equal(live.pinMs, 500)
    assert.equal(live.originMs, 500)
    assert.equal(live.baseline, held.baseline)
    assert.equal(clock.read({ at: 200 }).pinMs, 500, 'an equal time cannot renew the sample')
    assert.equal(clock.read(observation), earlier, 'projection is not a transition')
    clock.restore(earlier)
    assert.equal(clock.read(null).pinMs, 200, 'another walk inherits a destination, not a live binding')
    clock.scrubbed(800)
    assert.equal(clock.read(null).pinMs, 800)
})

test('a paused observation survives a cleared comparison but never another hold', () => {
    const clock = createSessionClock()
    const play = { ms: 450, observation: { at: 250 } }
    clock.pinned({ tMs: 250, play })
    assert.equal(clock.read(null).baseline.t1Ms, 250)
    clock.cleared()
    assert.equal(clock.read(null).pinMs, 450)
    assert.equal(clock.read(null).originMs, 250)
    clock.played()
    clock.pinned({ tMs: 600 })
    assert.equal(clock.read(null).pinMs, 600)
    assert.equal(clock.read(), clock.read(), 'a stable clock has a stable reading')
})
test('a second pin adopts the standing reference instead of re-anchoring', () => {
    const clock = pinned(1400)
    clock.played({ dirty: true })
    clock.pinned({ tMs: 600, source: 'walk 5' })
    const read = clock.read()
    assert.deepEqual(read.baseline, { t0Ms: 0, t1Ms: 1400 })
    assert.equal(read.baselineSource, 'walk 3')
    assert.equal(read.pinMs, 600)
})

test('scrub moves the pin only while a comparison stands and the door is open', () => {
    const clock = pinned(1400)
    assert.equal(clock.scrubbed(800), true)
    assert.equal(clock.read().pinMs, 800)
    assert.equal(clock.scrubbed(1200, { can: false }), false, 'a hand grab closes the scrub door')
    assert.equal(clock.read().pinMs, 800)

    const unheld = createSessionClock()
    assert.equal(unheld.scrubbed(200), false, 'no pin, nothing to scrub')
})

test('play keeps the reference only when the code was edited', () => {
    const clean = pinned(1400)
    assert.equal(clean.played({ dirty: false }), false)
    assert.equal(clean.read().paused, false)
    assert.equal(clean.read().baseline, null)

    const dirty = pinned(1400)
    assert.equal(dirty.played({ dirty: true }), true, 'an edited walk is worth racing against its own reference')
    assert.notEqual(dirty.read().baseline, null)
    assert.equal(dirty.read().pinMs, null)
})

test('rewind clears the pin and the reference', () => {
    const clock = pinned(1400)
    const read = clock.rewound()
    assert.equal(read.paused, false)
    assert.equal(read.pinMs, null)
    assert.equal(read.baseline, null)
})

test('revert clears the reference and keeps the pin when it stays paused', () => {
    const stays = pinned(1400)
    const kept = stays.reverted()
    assert.equal(kept.paused, true)
    assert.equal(kept.pinMs, 1400)
    assert.equal(kept.baseline, null)

    const leaves = pinned(1400)
    const gone = leaves.reverted({ stayPaused: false })
    assert.equal(gone.paused, false)
    assert.equal(gone.pinMs, null)
})

test('clearing the reference leaves the pin standing', () => {
    const clock = pinned(1400)
    const read = clock.cleared()
    assert.equal(read.baseline, null)
    assert.equal(read.pinMs, 1400)
    assert.equal(read.baselineSource, null)
})

test('restoring a tab preserves a scrubbed pin, its origin and a deliberately cleared reference', () => {
    const clock = createSessionClock()
    clock.pinned({ tMs: 100, source: "fw 30" })
    clock.scrubbed(500)
    const held = clock.read()
    clock.cleared()
    const cleared = clock.read()
    clock.reset()
    clock.restore(held)
    assert.deepEqual(clock.read(), held)
    clock.restore(cleared)
    assert.deepEqual(clock.read(), cleared)
})
test('reset leaves no residue', () => {
    const clock = pinned(1400)
    clock.played({ dirty: true })
    const read = clock.reset()
    assert.equal(read.paused, false)
    assert.equal(read.pinMs, null)
    assert.equal(read.baseline, null)
})

test('pause time belongs to the hold, not the document, pin or measured end', () => {
    const clock = pinned(1400.25)
    clock.scrubbed(300)
    assert.equal(clock.cleared().originMs, 1400.25)
    clock.reference({ tMs: 300, source: 'walk 2' })
    assert.equal(clock.read().baseline.t1Ms, 300)
    assert.equal(clock.reverted().originMs, 1400.25)
    assert.equal(clock.read().pinMs, 300)
    clock.played()
    assert.equal(clock.read().originMs, null)
    clock.pinned({ tMs: 800 })
    clock.played({ dirty: true })
    clock.pinned({ tMs: 500 })
    assert.equal(clock.read().baseline.t1Ms, 800)
    assert.equal(clock.read().originMs, 500)
    assert.equal(clock.reverted({ stayPaused: false }).originMs, null)
    clock.pinned({ tMs: 100 })
    assert.equal(clock.rewound().originMs, null)
    clock.pinned({ tMs: 200 })
    assert.equal(clock.reset().originMs, null)
})
test('reads are frozen snapshots, not live handles', () => {
    const clock = pinned(1400)
    const read = clock.read()
    assert.ok(Object.isFrozen(read))
    clock.scrubbed(300)
    assert.equal(read.pinMs, 1400, 'an earlier read does not mutate under the caller')
})
