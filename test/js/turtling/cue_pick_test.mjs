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

describe('Cue Pick — ordered canvas hit-test stack (witness > potential > peer > past)', () => {
    test('enforces strict priority order witness > potential > peer > past on overlapping tracks', () => {
        assert.deepEqual(PICK_ORDER, ['witness', 'potential', 'peer', 'past'])
        const pot = { ghostId: 1, tMs: 100, voice: 'potential', pick: 'accept', group: 'unveil', meta: { cmd: 'fw 50' } }
        const peer = { ghostId: 2, tMs: 200, voice: 'peer', pick: 'inspect', group: 'peer:alice', meta: { peerId: 'alice' } }
        const past = { ghostId: 3, tMs: 300, voice: 'past', pick: 'scrub', group: 'pause-baseline', meta: null }

        const h = makeHarness([past, peer, pot])
        const calls = []
        const offPot = h.pick.setHandler('potential', {
            onHover: (hit) => calls.push(['pot-hover', hit?.ghostId ?? null]),
            onDown: (hit) => calls.push(['pot-down', hit.ghostId]),
        })
        const offPeer = h.pick.setHandler('peer', {
            onHover: (hit) => calls.push(['peer-hover', hit?.ghostId ?? null]),
            onDown: (hit) => calls.push(['peer-down', hit.ghostId]),
        })
        const offPast = h.pick.setMoonScrubHandler((tMs) => calls.push(['past-scrub', tMs]))

        const hov1 = h.pick.hover([50, 50])
        assert.equal(hov1.hit.ghostId, 1, 'potential beats peer and past on hover')
        assert.equal(hov1.cursor, 'pointer')
        assert.equal(h.hoverMs, null, 'non-past hover clears scrub time-bead')

        const down1 = h.pick.pointerDown([50, 50], { pointerId: 1 })
        assert.equal(down1.claimed, true)
        assert.equal(down1.hit.ghostId, 1)
        assert.equal(h.pick.activePointerId, null, 'non-drag accept does not lock drag capture')

        offPot()
        const hov2 = h.pick.hover([50, 50])
        assert.equal(hov2.hit.ghostId, 2, 'peer beats past when no potential handler is registered')
        const down2 = h.pick.pointerDown([50, 50], { pointerId: 2 })
        assert.equal(down2.claimed, true)
        assert.equal(down2.hit.ghostId, 2)

        offPeer()
        const hov3 = h.pick.hover([50, 50])
        assert.equal(hov3.hit.ghostId, 3, 'past wins when potential and peer are absent')
        assert.equal(hov3.cursor, 'ew-resize')
        assert.equal(h.hoverMs, 300)

        assert.deepEqual(calls, [
            ['pot-hover', 1],
            ['pot-down', 1],
            ['peer-hover', 2],
            ['peer-down', 2],
        ])
        offPast()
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
        assert.deepEqual(hits, ['witness', 'potential'], 'idle witness leaves potential > peer > past untouched')

        const hDrag = makeHarness([past])
        let witnessDuringDrag = false
        const dragEvents = []
        hDrag.pick.setHandler('witness', {
            pick: () => ({ kind: 'sighting' }),
            onDown: () => dragEvents.push('witness-down'),
        }, { canPick: () => witnessDuringDrag })
        hDrag.pick.setMoonScrubHandler((tMs) => dragEvents.push(`scrub:${tMs}`))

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

    test('past moon scrub captures drag pointer, moves with drag radius, and releases cleanly on up or cancel', () => {
        const past = { ghostId: 5, tMs: 420, voice: 'past', pick: 'scrub' }
        const h = makeHarness([past])
        const scrubbed = []
        const captured = []
        const released = []
        h.pick.setMoonScrubHandler((tMs) => scrubbed.push(tMs))

        const down = h.pick.pointerDown([10, 10], { pointerId: 7 }, {
            capturePointer: (id) => captured.push(id),
        })
        assert.equal(down.claimed, true)
        assert.equal(down.cursor, 'grabbing')
        assert.equal(h.pick.activePointerId, 7)
        assert.deepEqual(captured, [7])
        assert.equal(h.hoverMs, 420)
        assert.equal(h.pick.hover([20, 20]), null, 'hover yields while drag is active')
        assert.equal(h.pick.leave(), false, 'leave does not break an active drag')

        past.tMs = 680
        assert.equal(h.pick.pointerMove([30, 30], { pointerId: 7 }), true)
        assert.equal(h.hoverMs, 680)
        assert.deepEqual(scrubbed, [420, 680])

        assert.equal(h.pick.pointerUp(7, { pointerId: 7 }, {
            releasePointer: (id) => released.push(id),
        }), true)
        assert.equal(h.pick.activePointerId, null)
        assert.deepEqual(released, [7])

        h.pick.pointerDown([10, 10], { pointerId: 9 }, { capturePointer: (id) => captured.push(id) })
        assert.equal(h.pick.pointerCancel(9, { pointerId: 9 }, {
            releasePointer: (id) => released.push(id),
        }), true)
        assert.equal(h.pick.activePointerId, null)
        assert.equal(h.hoverMs, null, 'cancel clears hover bead')
    })

    test('validates voice names and keeps disposers idempotent', () => {
        const h = makeHarness([{ ghostId: 1, tMs: 50, voice: 'peer', pick: 'inspect' }])
        assert.throws(() => h.pick.setHandler('unknown', () => {}), RangeError)

        const seen = []
        const off1 = h.pick.setHandler('peer', () => seen.push('first'))
        const off2 = h.pick.setHandler('peer', () => seen.push('second'))
        off1()
        h.pick.pointerDown([0, 0], { pointerId: 1 })
        assert.deepEqual(seen, ['second'], 'stale disposer does not clobber newer registration')
        off2()
        assert.equal(h.pick.pointerDown([0, 0], { pointerId: 2 }).claimed, false)
    })
})
