import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createCuePick, PICK_ORDER } from '../../../assets/js/turtling/cue_pick.js'

function makeHarness(tracks = []) {
    let held = true
    let handGrabbing = false
    let hoverMs = null

    const pickTime = (_pt, _radius, filter) => {
        for (const t of tracks) {
            if (!filter || filter(t)) return t
        }
        return null
    }

    const pick = createCuePick({
        pickTime,
        hasGhosts: () => tracks.length > 0,
        isHeld: () => held,
        isHandGrabbing: () => handGrabbing,
        setGhostHover: (tMs) => { hoverMs = tMs },
    })

    return {
        pick,
        get hoverMs() { return hoverMs },
        setHeld(v) { held = v },
        setHandGrabbing(v) { handGrabbing = v },
    }
}

describe('Cue Pick — ordered canvas hit-test stack (witness > potential > past)', () => {
    test('only a traceable hit takes the drag, and movement keeps the initiating hit', () => {
        const { pick } = makeHarness()
        const seen = []
        pick.setHandler('witness', {
            pick: ([x]) => ({ x }), onDown() {},
            onMove(hit, event, start) { seen.push([start.x, hit.x]) },
        }, { drag: hit => hit.x > 0 })
        const event = { pointerId: 1, button: 0 }
        pick.pointerDown([0, 0], event)
        assert.equal(pick.pointerMove([2, 0], event), false)
        pick.pointerDown([1, 0], event)
        assert.equal(pick.pointerMove([2, 0], event), true)
        pick.pointerUp(1, event)
        assert.deepEqual(seen, [[1, 2]])
    })
    test('a coincident peer mark cannot steal a canvas gesture', () => {
        assert.deepEqual(PICK_ORDER, ['witness', 'potential', 'past'])
        const peer = { ghostId: 2, tMs: 200, voice: 'peer', pick: 'inspect' }
        const empty = makeHarness([peer])
        assert.throws(() => empty.pick.setHandler('peer', () => {}), RangeError)
        assert.equal(empty.pick.hover([50, 50]).cursor, 'default')
        assert.equal(empty.pick.pointerDown([50, 50], { pointerId: 1 }).claimed, false)

        const past = { ghostId: 3, tMs: 300, voice: 'past', pick: 'scrub' }
        const pot = { ghostId: 1, tMs: 100, voice: 'potential', pick: 'accept' }
        const h = makeHarness([peer, past, pot])
        const calls = []
        const offPot = h.pick.setHandler('potential', hit => calls.push(hit.ghostId))
        h.pick.setMoonScrubHandler(tMs => calls.push(tMs))
        assert.equal(h.pick.hover([50, 50]).hit, pot)
        assert.equal(h.pick.pointerDown([50, 50], { pointerId: 1 }).hit, pot)
        offPot()
        assert.equal(h.pick.hover([50, 50]).hit, past)
        assert.equal(h.pick.pointerDown([50, 50], { pointerId: 2 }).hit, past)
        h.pick.pointerUp(2, {})
        assert.deepEqual(calls, [1, 300])
    })

    test('custom pick source works with zero ghosts, beats overlapping potential only when active, and never reranks an active drag', () => {
        const pot = { ghostId: 1, tMs: 100, voice: 'potential', pick: 'accept' }
        const past = { ghostId: 2, tMs: 200, voice: 'past', pick: 'scrub' }
        const empty = makeHarness([])
        const emptyClicks = []
        empty.pick.setHandler('witness', {
            pick: (pt) => ({ kind: 'sighting', pt }),
            onDown: (hit) => emptyClicks.push(hit.pt),
        }, { canPick: () => true })

        const emptyHover = empty.pick.hover([12, 34])
        assert.equal(emptyHover.cursor, 'pointer', 'custom pick hovers even when host.hasGhosts() is false')
        assert.deepEqual(emptyHover.hit, { kind: 'sighting', pt: [12, 34] })
        const emptyDown = empty.pick.pointerDown([12, 34], { pointerId: 1 })
        assert.equal(emptyDown.claimed, true)
        assert.deepEqual(emptyClicks, [[12, 34]])

        const h = makeHarness([pot, past])
        let witnessActive = true
        const hits = []
        h.pick.setHandler('witness', {
            pick: (pt) => ({ kind: 'sighting', pt }),
            onDown: () => hits.push('witness'),
        }, { canPick: () => witnessActive })
        h.pick.setHandler('potential', {
            onDown: () => hits.push('potential'),
        })
        h.pick.setMoonScrubHandler((tMs) => hits.push(`past:${tMs}`))

        assert.equal(h.pick.pointerDown([5, 5], { pointerId: 2 }).claimed, true)
        assert.deepEqual(hits, ['witness'], 'active witness inspects instead of editing overlapping potential')

        witnessActive = false
        assert.equal(h.pick.pointerDown([5, 5], { pointerId: 3 }).claimed, true)
        assert.deepEqual(hits, ['witness', 'potential'], 'idle witness leaves potential > past untouched')

        const hDrag = makeHarness([past])
        let witnessDuringDrag = false
        const dragEvents = []
        hDrag.pick.setHandler('witness', {
            pick: () => ({ kind: 'sighting' }),
            onDown: () => dragEvents.push('witness-down'),
        }, { canPick: () => witnessDuringDrag })
        hDrag.pick.setHandler('past', (hit) => dragEvents.push(`scrub:${hit.tMs}`))

        assert.equal(hDrag.pick.pointerDown([10, 10], { pointerId: 11 }).claimed, true)
        witnessDuringDrag = true
        past.tMs = 555
        assert.equal(hDrag.pick.pointerMove([20, 20], { pointerId: 11 }), true)
        assert.equal(hDrag.pick.pointerUp(11, { pointerId: 11 }), true)
        assert.deepEqual(dragEvents, ['scrub:200', 'scrub:555'], 'active drag never reranks to higher-priority voice mid-drag')
    })

    test('Thoth Hand grab completely blocks hover and pointerDown across all voices', () => {
        const pot = { ghostId: 1, tMs: 100, voice: 'potential', pick: 'accept' }
        const past = { ghostId: 2, tMs: 200, voice: 'past', pick: 'scrub' }
        const h = makeHarness([pot, past])
        let downCalls = 0
        h.pick.setHandler('potential', () => { downCalls += 1 })
        h.pick.setMoonScrubHandler(() => { downCalls += 1 })

        h.setHandGrabbing(true)
        const hov = h.pick.hover([10, 10])
        assert.equal(hov.hit, null)
        assert.equal(hov.cursor, 'default')
        assert.equal(h.pick.pointerDown([10, 10], { pointerId: 1 }).claimed, false)
        assert.equal(downCalls, 0)
    })

    test('hover previews a ghost time; a click or tap lands there once on release', () => {
        const past = { ghostId: 5, tMs: 420, voice: 'past', pick: 'scrub' }
        const h = makeHarness([past])
        const jumped = [], captured = [], released = []
        h.pick.setMoonScrubHandler((tMs) => jumped.push(tMs))
        assert.equal(h.pick.hover([10, 10]).cursor, 'pointer')
        assert.equal(h.hoverMs, 420)
        assert.deepEqual(jumped, [])

        const down = h.pick.pointerDown([10, 10], { pointerId: 7 }, {
            capturePointer: (id) => captured.push(id),
        })
        assert.equal(down.claimed, true)
        assert.equal(down.cursor, 'pointer')
        assert.deepEqual(captured, [7])
        assert.deepEqual(jumped, [], 'press does not seek')
        h.pick.pointerMove([12, 10], { pointerId: 7 })
        assert.equal(h.pick.pointerUp(7, { clientX: 12, clientY: 10 }, {
            releasePointer: (id) => released.push(id),
        }), true)
        assert.deepEqual(jumped, [420])
        assert.deepEqual(released, [7])
        assert.equal(h.pick.activePointerId, null)
    })

    test('dragging or cancelling a ghost press never scrubs or lands', () => {
        const h = makeHarness([{ ghostId: 5, tMs: 420, voice: 'past', pick: 'scrub' }])
        const jumped = []
        h.pick.setMoonScrubHandler((tMs) => jumped.push(tMs))
        h.pick.pointerDown([10, 10], { pointerId: 7 })
        assert.equal(h.pick.pointerMove([30, 30], { pointerId: 7 }), true)
        assert.equal(h.hoverMs, null)
        h.pick.pointerMove([10, 10], { pointerId: 7 })
        h.pick.pointerUp(7, { clientX: 10, clientY: 10 })
        h.pick.pointerDown([10, 10], { pointerId: 8 })
        assert.equal(h.pick.pointerCancel(8, {}), true)
        assert.equal(h.hoverMs, null)
        assert.equal(h.pick.pointerUp(8, {}), false)
        assert.deepEqual(jumped, [])
    })

    test('a ghost click must release over the same target and still own the paused action', () => {
        const tracks = [{ ghostId: 5, tMs: 420, voice: 'past', pick: 'scrub' }]
        const h = makeHarness(tracks)
        const jumped = []
        h.pick.setMoonScrubHandler((tMs) => jumped.push(tMs))
        assert.equal(h.pick.pointerDown([10, 10], { pointerId: 7, button: 2 }).claimed, false)
        h.pick.pointerDown([10, 10], { pointerId: 7 })
        tracks[0] = { ...tracks[0], ghostId: 6, tMs: 300 }
        h.pick.pointerUp(7, {})
        h.pick.pointerDown([10, 10], { pointerId: 8 })
        h.setHeld(false)
        h.pick.pointerUp(8, {})
        assert.deepEqual(jumped, [])
    })

    test('validates voice names and keeps disposers idempotent', () => {
        const h = makeHarness([{ ghostId: 1, tMs: 50, voice: 'potential', pick: 'accept' }])
        assert.throws(() => h.pick.setHandler('unknown', () => {}), RangeError)

        const seen = []
        const off1 = h.pick.setHandler('potential', () => seen.push('first'))
        const off2 = h.pick.setHandler('potential', () => seen.push('second'))
        off1()
        h.pick.pointerDown([0, 0], { pointerId: 1 })
        assert.deepEqual(seen, ['second'], 'stale disposer does not clobber newer registration')
        off2()
        assert.equal(h.pick.pointerDown([0, 0], { pointerId: 2 }).claimed, false)
    })
})
