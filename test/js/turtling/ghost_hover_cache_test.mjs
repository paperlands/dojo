import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { makeGhostCue } from '../../../assets/js/turtling/ghost_cue.js'

// Track samples sit at 0, 1000, 2000; hover beads sit in 400..590 — magnitude tells them apart.
const ledgerOf = (t1 = 2) => {
    const ledger = createGhostLedger()
    ledger.add({
        anchor: 'from-birth',
        epoch: { t0: 0, t1, sample: (tSec) => Object.freeze({ position: Object.freeze([tSec * 1000, 0, 0]) }) },
    })
    return ledger
}

function counting(ledger) {
    const counts = { segments: 0, points: 0, trackPoints: 0, sampled: 0 }
    const sample = ledger.sample.bind(ledger)
    ledger.sample = (tMs) => { counts.sampled++; return sample(tMs) }
    return counts
}

const envWith = (counts, view = null) => ({
    ...(view ? { view } : {}),
    project: (a, b) => { counts.segments++; return [[200 + a[0], 200 - a[1]], [200 + b[0], 200 - b[1]]] },
    projectPoint: ([x, y]) => {
        counts.points++
        if (Math.abs(x) >= 1000) counts.trackPoints++
        return [200 + x, 200 - y]
    },
    sink: { strokePolyline() {}, fillDisc() {}, fillPoly() {} },
})

describe('Ghost cue — hover is orthogonal to the group cache', () => {
    test('sweeping the hover on a paused ribbon re-projects no stroke and no track', () => {
        const ledger = ledgerOf()
        const counts = counting(ledger)
        const clock = { nowMs: 500, held: true }
        const cue = makeGhostCue({ ghosts: ledger, readClock: () => clock, ribbonSteps: 10, strobeCount: 3 })
        const view = { status: 'ready', width: 400, height: 400, dpr: 1, worldToView: new Array(16).fill(0), projection: new Array(16).fill(0) }
        const base = envWith(counts, view)

        cue.paint({ ...base, now: 300 })
        assert.ok(counts.segments > 0, 'the first paint projects its stroke geometry')
        assert.ok(counts.points > 0, 'the first paint projects its tracks and heads')

        const settled = { segments: counts.segments, points: counts.points, trackPoints: counts.trackPoints }
        assert.ok(settled.trackPoints > 0, 'the first paint projects tracks, not only heads')
        cue.paint({ ...base, now: 300 })
        assert.equal(counts.segments, settled.segments, 'an unchanged frame re-projects no stroke')
        assert.equal(counts.points, settled.points, 'an unchanged frame re-projects no point')

        for (let i = 0; i < 20; i++) {
            cue.setHoverMs(400 + i * 10)
            cue.paint({ ...base, now: 300 })
        }
        assert.equal(counts.segments, settled.segments, 'hovering rebuilds no ghost group: zero stroke re-projections')
        assert.equal(counts.trackPoints, settled.trackPoints, 'hovering re-projects no track sample')
        assert.ok(counts.points > settled.points, 'only the bead layer re-projects on hover')
        assert.ok(counts.sampled > 0, 'the hover still consults the ledger for its bead')
        assert.ok(cue.hoverMs != null, 'the hover is still applied')

        clock.nowMs = 700
        cue.paint({ ...base, now: 300 })
        assert.ok(counts.segments > settled.segments, 'a moved playhead does rebuild the groups')
    })

    test('a moving clock still rebuilds groups, so the cache does not freeze live geometry', () => {
        const ledger = ledgerOf(4)
        const counts = counting(ledger)
        const clock = { nowMs: 500, held: false }
        const cue = makeGhostCue({ ghosts: ledger, readClock: () => clock, ribbonSteps: 10, strobeCount: 3 })
        const base = envWith(counts)

        cue.paint({ ...base, now: 300 })
        const after = counts.segments
        clock.nowMs = 700
        cue.paint({ ...base, now: 301 })
        assert.ok(counts.segments > after, 'a live playhead rebuilds the groups')
    })
})

describe('Ghost geometry — the bead anchor is part of the aggregate anchors contract', () => {
    test('a hovered bead is reported in geom.anchors as well as geom.beadAnchors', async () => {
        const { buildGhostGeometry } = await import('../../../assets/js/turtling/ghost_cue.js')
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 500, held: true, hoverMs: 500, ribbonSteps: 10 })
        assert.ok(geom.beadAnchors.length > 0, 'the hover resolves at least one bead')
        const beads = geom.anchors.filter(a => a.kind === 'bead')
        assert.equal(beads.length, geom.beadAnchors.length, 'every bead anchor is also an aggregate anchor')
        assert.equal(new Set(beads).size, beads.length, 'and it is the same object, not a copy')
    })

    test('an unhovered geometry carries no bead anchors anywhere', async () => {
        const { buildGhostGeometry } = await import('../../../assets/js/turtling/ghost_cue.js')
        const geom = buildGhostGeometry({ ghosts: ledgerOf(), nowMs: 500, held: false, ribbonSteps: 10 })
        assert.equal(geom.beadAnchors.length, 0)
        assert.equal(geom.anchors.filter(a => a.kind === 'bead').length, 0)
    })
})
