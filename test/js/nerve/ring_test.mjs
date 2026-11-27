// THE FACE IS A STATE, SO IT CAN BE PROVED. The ring ships as one closed contour, one
// track the light rides, and one open band whose load is a function of the head — a brush
// that is wettest where the light stands and dries behind it. (id:nav-core-sill)
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CLOSED, LAP_MS, OPEN, START_DEG, TRACK, dialAngle, nearestAngle, openAt, radians } from '../../../assets/js/nerve/ring.js'

const R = 15.1, GAP = Math.PI * 58 / 180, APERTURE = -Math.PI / 9
const TAU = 2 * Math.PI
const points = d => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => ({ x: +m[1], y: +m[2] }))
const radii = d => points(d).map(p => Math.hypot(p.x - 20, p.y - 20))
const angles = d => points(d).map(p => Math.atan2(p.y - 20, p.x - 20))
const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
// No ink in the opening: every point stands at least half a gap away from its centre.
// The tips stand exactly on that boundary, so the test allows the rounding of a point.
const inAperture = d => angles(d).filter(a => apart(a, APERTURE) < GAP / 2 - .002)
// The band's thickness at one angle on the rim: outer radius minus inner radius.
const widthNear = (d, ang) => {
    const r = points(d)
        .filter(p => apart(Math.atan2(p.y - 20, p.x - 20), ang) < .08)
        .map(p => Math.hypot(p.x - 20, p.y - 20))
    return Math.max(...r) - Math.min(...r)
}
test('an open play leaves an aperture, and both tips taper to one point', () => {
    const band = openAt(radians(START_DEG + 137))
    assert.equal(band.match(/M/g).length, 1, 'one contour')
    assert.match(band, /Z$/)
    assert.deepEqual(inAperture(band), [], 'the opening stays open')
    const p = points(band)
    assert.deepEqual(p.at(0), p.at(-1), 'the path returns to the tip it began on')
    const r = radii(band)
    assert.ok(Math.min(...r) >= 13.55 && Math.max(...r) <= 16.65, 'the band stays inside its rim')
    assert.ok(Math.max(...r) - Math.min(...r) > 2.5, 'the tips taper rather than cut')
})

// The load is the brush's, not the clock's: it stands where the light stands, and the
// same rim point is thinner once the head has moved on. (id:nav-core-sill)
test('the load rides the head, so the band dries behind it', () => {
    const head = radians(150)
    const band = openAt(head)
    assert.ok(widthNear(band, head) > 2.8, 'the wetted head carries the whole band')
    assert.ok(widthNear(band, radians(-30)) < 1, 'the tail has run out')
    assert.ok(widthNear(openAt(radians(-30)), radians(-30)) > widthNear(band, radians(-30)),
        'the load arrives where the head arrives')
    // Elapsed time only moves the head: the band a lap paints is still one open contour.
    assert.equal(openAt(radians(150)), openAt(radians(150 - 360)), 'the load is periodic, not cumulative')
})

test('a finished play closes into two contours, heaviest at noon', () => {
    assert.equal(CLOSED.match(/M/g).length, 2, 'outer and inner contour')
    assert.equal(CLOSED.match(/Z/g).length, 2, 'both closed: evenodd fills an annulus')
    assert.ok(inAperture(CLOSED).length > 0, 'closure covers the opening')
    const p = points(CLOSED)
    const r = radii(CLOSED)
    assert.ok(Math.max(...r) - Math.min(...r) > 0.6, 'the ring is weighted, not a pipe')
    const heaviest = p[r.indexOf(Math.max(...r))]
    assert.ok(Math.abs(heaviest.x - 20) < 1 && heaviest.y < 20, 'the weight rests at the zenith')
})

test('the light travels the band it belongs to', () => {
    assert.equal(TRACK.match(/M/g).length, 1)
    assert.ok(!TRACK.includes('Z'), 'the track ends where the opening begins')
    assert.deepEqual(inAperture(TRACK), [])
    for (const r of radii(TRACK)) assert.ok(Math.abs(r - R) < 1e-3, 'the light rides the rim')
    // Where the band begins, the light begins; the two never disagree about the aperture.
    const tip = OPEN.match(/M(-?[\d.]+ -?[\d.]+)/)[1].split(' ').map(Number)
    const start = TRACK.match(/M(-?[\d.]+ -?[\d.]+)/)[1].split(' ').map(Number)
    assert.deepEqual(tip, start, 'one aperture for the body and its light')
    assert.ok(apart(Math.atan2(start[1] - 20, start[0] - 20), APERTURE + GAP / 2) < 1e-3)
    assert.ok(TAU > 0)
})

test('elapsed time maps linearly around the rim and discontinuities unwrap within half a turn', () => {
    assert.equal(START_DEG, 99, 'zero elapsed starts at the aperture tip')
    assert.equal(dialAngle(0), START_DEG)
    assert.equal(dialAngle(LAP_MS), START_DEG + 360)
    // Finish from 306.7° glides forward +53.3° to zenith (360°), never backward 306°.
    assert.ok(Math.abs(nearestAngle(306.7, 0) - 360) < 1e-9)
    // Replay from zenith (360°) glides +99° clockwise to the aperture tip (459°).
    assert.ok(Math.abs(nearestAngle(360, START_DEG) - 459) < 1e-9)
    // Rewind after five laps stays within ±180°, never whipping across laps.
    for (const from of [1899, 1720, 1480, 1550]) {
        const to = nearestAngle(from, START_DEG)
        assert.ok(Math.abs(to - from) <= 180 + 1e-9, `from ${from} -> ${to} stays within half a turn`)
        assert.ok(Math.abs((((to - START_DEG) % 360) + 360) % 360) < 1e-9, 'lands congruent to START_DEG')
    }
})
