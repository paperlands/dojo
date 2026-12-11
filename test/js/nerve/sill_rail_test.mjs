import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
    RAIL_PAD_LEFT,
    RAIL_SPAN,
    railHorizonMs,
    railLayout,
    railMsFromFraction,
    railX,
} from '../../../assets/js/nerve/sill-rail.js'

describe('sill-rail — open-ended linear Konark sundial geometry', () => {
    test('horizon scales to 1.25x of peak (tMs, pinMs, endMs, baselineEndMs) with a 2s floor', () => {
        assert.equal(railHorizonMs({ tMs: 400 }), 2000)
        assert.equal(railHorizonMs({ tMs: 1400, pinMs: 1400, baselineEndMs: 2000 }), 2500)
        assert.equal(railHorizonMs({ tMs: 900, pinMs: 3200, endMs: 900 }), 4000)
    })

    test('shortened walk exposes a distinct ghost pin tick at pinMs while cursor sits at tMs', () => {
        const layout = railLayout({
            tMs: 900,
            pinMs: 1800,
            endMs: 900,
            baseline: { t0Ms: 0, t1Ms: 2000 },
        })
        assert.equal(layout.horizonMs, 2500)
        assert.equal(layout.showPinGhost, true)
        assert.ok(layout.pinX > layout.nowX)
        assert.equal(layout.baselineSpan.x0, RAIL_PAD_LEFT)
        assert.ok(layout.baselineSpan.x1 > layout.pinX)
    })

    test('lockedHorizonMs keeps the scale stationary during an active scrub drag', () => {
        const layout = railLayout({ tMs: 2400, pinMs: 2400 }, { lockedHorizonMs: 3000 })
        assert.equal(layout.horizonMs, 3000)
        assert.equal(layout.nowX, railX(2400, 3000))
    })

    test('railMsFromFraction maps [0, 1] linearly across the open horizon', () => {
        assert.equal(railMsFromFraction(0, 4000), 0)
        assert.equal(railMsFromFraction(0.5, 4000), 2000)
        assert.equal(railMsFromFraction(1, 4000), 4000)
        assert.equal(railMsFromFraction(-0.2, 4000), 0)
        assert.equal(railX(0, 4000), RAIL_PAD_LEFT)
        assert.equal(railX(4000, 4000), RAIL_PAD_LEFT + RAIL_SPAN)
    })
})
