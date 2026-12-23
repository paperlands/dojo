import test from 'node:test'
import assert from 'node:assert/strict'
import { relationship } from '../../../assets/js/turtling/laws/section.js'
import { SE3, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { circle, line, meet, nearest, points } from '../../../assets/js/turtling/laws/meet.js'
import { rational, ratioEqual } from '../../../assets/js/turtling/mafs/rational.js'
import { captureProgram, pullback } from './pullback.mjs'

const q = rational
const pt = (x, y, z = q(0n)) => [x, y, z]

function uniquePlaces(result) {
    assert.equal(result.kind, 'finite')
    assert.ok(Array.isArray(result.visits))
    const out = []
    for (const { place } of result.visits) {
        if (!out.some(seen => seen.every((c, i) => ratioEqual(c, place[i])))) out.push(place)
    }
    return out
}

function nearestPlace(result, guide) {
    const attained = uniquePlaces(result)
    assert.ok(attained.length > 0)
    const locus = attained.length === 1
        ? { kind: 'point', at: attained[0].map(Number) }
        : points(attained.map(p => p.map(Number)))
    return nearest(locus, guide)
}

const gateY = relationship(`def gate p do
  let p.y = 0
end`)

const onCircle = relationship(`fn sq(t) (t*t)
def orbit p do
  let sq(p.x) + sq(p.y) - 5*p.x + 4 = 0
end`)

const fixedByMirror = relationship(`def fixed p do
  let 5 - p.x = p.x
  let p.y = p.y
end`)

const fixedByInversion = relationship(`fn sq(t) (t*t)
fn r2(p) (sq(p.x) + sq(p.y))
def fixed p do
  let 4*p.x/r2(p) = p.x
  let 4*p.y/r2(p) = p.y
end`)

const circleHeader = `fn keep(a, b) a
fn sq(t) (t*t)
fn r2(p) (sq(p.x) + sq(p.y))
fn q(u) ((4 + u*u)/(1 + u*u), 3*u/(1 + u*u))
fn s(u) (5/2 + 3*u/(1 + u*u), (3/2)*(u*u - 1)/(1 + u*u))
fn mirror(p) (5 - p.x, p.y)
fn invert(p) (4*p.x/r2(p), 4*p.y/r2(p))
fn poleInvert(p) (1 + (p.x - 1)/(sq(p.x - 1) + sq(p.y)), p.y/(sq(p.x - 1) + sq(p.y)))`

test('support is not image: finite rational circle misses its point at infinity on the gate', () => {
    const supportHits = meet(circle([2.5, 0, 0], [0, 0, 1], 1.5), line([0, 0, 0], [1, 0, 0]))
    assert.equal(supportHits.kind, 'points')
    assert.deepEqual(supportHits.at.map(p => p[0]).sort((a, b) => a - b), [1, 4])

    const flight = captureProgram(`${circleHeader}\nfn subject(u) q(u)`)
    const membership = pullback(onCircle, [null], flight)
    assert.equal(membership.kind, 'family')
    assert.deepEqual(membership.except, [])

    const hits = pullback(gateY, [null], flight)
    assert.equal(hits.kind, 'finite')
    assert.deepEqual(hits.visits, [{ input: q(0n), place: pt(q(4n), q(0n)) }])
})

test('mirror and inversion preserve the same circle setwise, fix different points, and split nearest equivariance', () => {
    const qFlight = captureProgram(`${circleHeader}\nfn subject(u) q(u)`)
    const qMirrorFixed = pullback(fixedByMirror, [null], qFlight)
    assert.equal(qMirrorFixed.kind, 'finite')
    assert.deepEqual(qMirrorFixed.visits, [
        { input: q(-1n), place: pt(q(5n, 2n), q(-3n, 2n)) },
        { input: q(1n), place: pt(q(5n, 2n), q(3n, 2n)) },
    ])
    const qInvertFixed = pullback(fixedByInversion, [null], qFlight)
    assert.equal(qInvertFixed.kind, 'finite')
    assert.deepEqual(qInvertFixed.visits, [
        { input: q(-2n), place: pt(q(8n, 5n), q(-6n, 5n)) },
        { input: q(2n), place: pt(q(8n, 5n), q(6n, 5n)) },
    ])

    const sFlight = captureProgram(`${circleHeader}\nfn subject(u) s(u)`)
    const sMirror = captureProgram(`${circleHeader}\nfn subject(u) mirror(s(u))`)
    const sInvert = captureProgram(`${circleHeader}\nfn subject(u) invert(s(u))`)

    for (const c of [sFlight, sMirror, sInvert]) {
        const on = pullback(onCircle, [null], c)
        assert.equal(on.kind, 'family')
        assert.deepEqual(on.except, [])
    }

    const sMirrorFixed = pullback(fixedByMirror, [null], sFlight)
    assert.deepEqual(sMirrorFixed.visits, [{ input: q(0n), place: pt(q(5n, 2n), q(-3n, 2n)) }])
    const sInvertFixed = pullback(fixedByInversion, [null], sFlight)
    assert.deepEqual(sInvertFixed.visits, [
        { input: q(-3n), place: pt(q(8n, 5n), q(6n, 5n)) },
        { input: q(-1n, 3n), place: pt(q(8n, 5n), q(-6n, 5n)) },
    ])

    const origHits = pullback(gateY, [null], sFlight)
    const mirrorHits = pullback(gateY, [null], sMirror)
    const invertHits = pullback(gateY, [null], sInvert)
    assert.deepEqual(origHits.visits, [
        { input: q(-1n), place: pt(q(1n), q(0n)) },
        { input: q(1n), place: pt(q(4n), q(0n)) },
    ])
    assert.deepEqual(mirrorHits.visits, [
        { input: q(-1n), place: pt(q(4n), q(0n)) },
        { input: q(1n), place: pt(q(1n), q(0n)) },
    ])
    assert.deepEqual(invertHits.visits, [
        { input: q(-1n), place: pt(q(4n), q(0n)) },
        { input: q(1n), place: pt(q(1n), q(0n)) },
    ])

    assert.equal(nearestPlace(origHits, [11 / 5, 0, 0]).at[0], 1)
    assert.equal(nearestPlace(mirrorHits, [14 / 5, 0, 0]).at[0], 4)
    assert.equal(nearestPlace(invertHits, [20 / 11, 0, 0]).at[0], 1)
})

test('moving the inversion pole onto the circle deletes only the visit that actually meets the pole', () => {
    const vertical = relationship(`def line p do
  let 3*p.x = 4
end`)
    const sPole = captureProgram(`${circleHeader}\nfn subject(u) poleInvert(s(u))`, 'subject', 2)
    const qPole = captureProgram(`${circleHeader}\nfn subject(u) poleInvert(q(u))`, 'subject', 2)

    const sLine = pullback(vertical, [null], sPole)
    assert.equal(sLine.kind, 'family')
    assert.deepEqual(sLine.except, [q(-1n)])
    const sGate = pullback(gateY, [null], sPole)
    assert.deepEqual(sGate.visits, [{ input: q(1n), place: pt(q(4n, 3n), q(0n)) }])

    const qLine = pullback(vertical, [null], qPole)
    assert.equal(qLine.kind, 'family')
    assert.deepEqual(qLine.except, [])
    const qGate = pullback(gateY, [null], qPole)
    assert.deepEqual(qGate.visits, [{ input: q(0n), place: pt(q(4n, 3n), q(0n)) }])
})

test('folded flights pair distinct visits before deduplication and survive removing one visit', () => {
    const folded = captureProgram(`${circleHeader}\nfn subject(u) q(u*u - 1)`)
    const hits = pullback(gateY, [null], folded)
    assert.equal(hits.kind, 'finite')
    assert.deepEqual(hits.visits, [
        { input: q(-1n), place: pt(q(4n), q(0n)) },
        { input: q(1n), place: pt(q(4n), q(0n)) },
    ])
    assert.deepEqual(uniquePlaces(hits), [pt(q(4n), q(0n))])

    const cutFolded = captureProgram(`${circleHeader}\nfn subject(u) keep(q(u*u - 1), 1/(u - 1))`, 'subject', 2)
    const cutHits = pullback(gateY, [null], cutFolded)
    assert.deepEqual(cutHits.visits, [{ input: q(-1n), place: pt(q(4n), q(0n)) }])

    const cutSingle = captureProgram(`${circleHeader}\nfn subject(u) keep(q(u), 1/u)`, 'subject', 2)
    const singleHits = pullback(gateY, [null], cutSingle)
    assert.deepEqual(singleHits.visits, [])
})

test('authored equation guards are captured symbolically before cancellation and never pretend completeness', () => {
    const ratio = relationship(`fn ratio(a) (a.x/a.x)
def defined a do
  let ratio(a) = 1
end`)
    const lineX = captureProgram('fn subject(u) (u - 1, 0)')
    const defined = pullback(ratio, [null], lineX)
    assert.equal(defined.kind, 'family')
    assert.deepEqual(defined.except, [q(1n)])

    const emptyGuard = relationship(`fn keep(a, b) a
def dead p do
  let keep(p.y, 1/0) = 0
end`)
    const bird = captureProgram('fn subject(t) (5/2 + (3/2)*cos(t), (3/2)*sin(t))')
    const dead = pullback(emptyGuard, [null], bird)
    assert.equal(dead.kind, 'finite')
    assert.deepEqual(dead.visits, [])
    assert.equal(dead.restriction.excludedCount, Infinity)

    const overflowGuard = relationship(`fn keep(a, b) a
def tooHigh p do
  let keep(p.y, 1/(p.y^7)) = 0
end`)
    const diag = captureProgram('fn subject(u) (u, u)')
    const unresolved = pullback(overflowGuard, [null], diag)
    assert.equal(unresolved.kind, 'unresolved')
    assert.equal(unresolved.restriction.complete, false)
})

test('pullback certifies all three spatial lanes and ignores unprojected fourth lanes', () => {
    const poleInZ = captureProgram('fn subject(t) (t, t, 1/t)', 'subject', 2)
    const hit = pullback(gateY, [null], poleInZ)
    assert.equal(hit.kind, 'finite')
    assert.deepEqual(hit.visits, [])
    assert.deepEqual(hit.restriction.names(), [q(0n)])

    const hidden4 = captureProgram('fn subject(t) (t, t, 0, 1/t)', 'subject', 2)
    const admitted = pullback(gateY, [null], hidden4)
    assert.equal(admitted.kind, 'finite')
    assert.deepEqual(admitted.visits, [{ input: q(0n), place: pt(q(0n), q(0n), q(0n)) }])
})

test('unnamed Sturm root counts stay separate from exact named visits and never collapse to empty', () => {
    const heightOne = relationship(`def level p do
  let p.y = 1
end`)
    const qFlight = captureProgram(`${circleHeader}\nfn subject(u) q(u)`)
    const irrational = pullback(heightOne, [null], qFlight)
    assert.equal(irrational.kind, 'finite')
    assert.equal(irrational.visits, undefined)
    assert.equal(irrational.count, 2)
    assert.equal(irrational.rank(q(0n)) - irrational.rank(q(1n)), 1)
    assert.equal(irrational.rank(q(1n)) - irrational.rank(q(3n)), 1)

    const cubicGate = relationship(`def hit p do
  let p.x = 1
end`)
    const cubicFlight = captureProgram('fn subject(u) (u^3 - 3*u, 0)')
    const three = pullback(cubicGate, [null], cubicFlight)
    assert.equal(three.kind, 'finite')
    assert.equal(three.visits, undefined)
    assert.equal(three.count, 3)
    assert.equal(three.rank(q(-2n)) - three.rank(q(2n)), 3)
})

test('non-rational flights separate domain completeness from value representability, and held/frame/shape contracts stay exact', () => {
    const puncturedBird = captureProgram(`fn keep(a, b) a
fn subject(t) keep((5/2 + (3/2)*cos(t), (3/2)*sin(t)), 1/(t - 180))`, 'subject', 90)
    const birdHit = pullback(gateY, [null], puncturedBird)
    assert.equal(birdHit.kind, 'unresolved')
    assert.equal(birdHit.restriction.complete, true)
    assert.equal(birdHit.restriction.allows(180), false)
    assert.equal(birdHit.restriction.allows(90), true)

    const ratioY = relationship('def defined p do\n  let p.y/p.y = 1\nend')
    const opaqueGuard = pullback(ratioY, [null], puncturedBird)
    assert.equal(opaqueGuard.kind, 'unresolved')
    assert.equal(opaqueGuard.restriction.complete, false)
    assert.equal(opaqueGuard.restriction.allows(180), false)
    assert.equal(opaqueGuard.restriction.allows(90), null)

    assert.equal(gateY.residuals([null], [[1], 2, 3], { nonzero: ['x'] }).kind, 'unresolved')

    const matchPoint = relationship(`def eq p q do
  let p.x = q.x
  let p.y = q.y
end`)
    const stay = captureProgram('fn subject(u) (4, 0, 0)')
    const exact = pullback(matchPoint, [null, [4, 0, 0]], stay)
    assert.equal(exact.kind, 'family')
    assert.deepEqual(exact.except, [])

    const sFlight = captureProgram(`${circleHeader}\nfn subject(u) s(u)`)
    const oneHit = pullback(matchPoint, [null, [4, 0, 0]], sFlight)
    assert.deepEqual(oneHit.visits, [{ input: q(1n), place: pt(q(4n), q(0n)) }])
    const noHit = pullback(matchPoint, [null, [1, 1, 0]], sFlight)
    assert.deepEqual(noHit.visits, [])

    const noZ = pullback(gateY, [null], sFlight, { nonzero: ['z'] })
    assert.equal(noZ.kind, 'finite')
    assert.deepEqual(noZ.visits, [])
    assert.equal(noZ.restriction.excludedCount, Infinity)

    const rotated = SE3.rotateLocal(SE3.identity(), AXIS_Z, 90)
    const refused = pullback(gateY, [null], sFlight, { frame: rotated })
    assert.equal(refused.kind, 'unresolved')
})

test('exact Ratio zeros trigger empty-domain guards and visit places compose back as exact held inputs', () => {
    const zGuards = [
        relationship('def f p do\n  let p.z/p.z = 1\nend'),
        relationship('def f p do\n  let p.z^(-1) = 1\nend'),
        relationship('fn keep(a, b) a\ndef f p do\n  let keep(p.x, 1/p.z) = 0\nend'),
    ]
    const flatCurves = [
        captureProgram('fn subject(t) (t, 0)'),
        captureProgram('fn subject(t) (t, 0, 0)'),
        captureProgram('fn subject(t) (t, 0, t - t)'),
    ]
    for (const rel of zGuards) for (const curve of flatCurves) {
        const res = pullback(rel, [null], curve)
        assert.equal(res.kind, 'finite')
        assert.deepEqual(res.visits, [])
        assert.equal(res.restriction.excludedCount, Infinity)
    }

    const heldZero = relationship(`fn keep(a, b) a
def f p h do
  let keep(p.x, 1/h) = 0
end`)
    const fromRatioZero = pullback(heldZero, [null, q(0n)], flatCurves[0])
    assert.equal(fromRatioZero.kind, 'finite')
    assert.deepEqual(fromRatioZero.visits, [])
    assert.equal(fromRatioZero.restriction.excludedCount, Infinity)

    const matchPoint = relationship(`def eq p q do
  let p.x = q.x
  let p.y = q.y
end`)
    const sPole = captureProgram(`${circleHeader}\nfn subject(u) poleInvert(s(u))`, 'subject', 2)
    const qPole = captureProgram(`${circleHeader}\nfn subject(u) poleInvert(q(u))`, 'subject', 2)
    const firstVisit = pullback(gateY, [null], sPole).visits[0]
    assert.deepEqual(firstVisit.place, pt(q(4n, 3n), q(0n)))
    const echo = pullback(matchPoint, [null, firstVisit.place], qPole)
    assert.equal(echo.kind, 'finite')
    assert.deepEqual(echo.visits, [{ input: q(0n), place: firstVisit.place }])
})

test('light cone, shared witnesses, and rational Lorentz boost separate interval invariance from simultaneity and future order', () => {
    const cone = relationship(`fn sq(t) (t*t)
def lightCone p do
  let sq(p.y) - sq(p.x) - sq(p.z) = 0
end`)
    const coneAt = relationship(`fn sq(t) (t*t)
def lightConeAt p x0 do
  let sq(p.y) - sq(p.x) - sq(p.z) = 0
  let p.x = x0
end`)
    const coneBoth = relationship(`fn sq(t) (t*t)
def impossible p do
  let sq(p.y) - sq(p.x) - sq(p.z) = 0
  let p.x = 1
  let p.x = -1
end`)
    const slice = captureProgram('fn subject(u) (u, 1, 0)')
    assert.deepEqual(pullback(cone, [null], slice).visits, [
        { input: q(-1n), place: pt(q(-1n), q(1n)) },
        { input: q(1n), place: pt(q(1n), q(1n)) },
    ])
    assert.deepEqual(pullback(coneAt, [null, 1], slice).visits, [
        { input: q(1n), place: pt(q(1n), q(1n)) },
    ])
    assert.deepEqual(pullback(coneAt, [null, -1], slice).visits, [
        { input: q(-1n), place: pt(q(-1n), q(1n)) },
    ])
    assert.deepEqual(pullback(coneBoth, [null], slice).visits, [])

    const folded = captureProgram('fn subject(t) (t*t - 1, t, 0)')
    const onX0 = relationship('def f p do\n  let p.x = 0\nend')
    const sharedPort = relationship('def f p y0 do\n  let p.x = 0\n  let p.y = y0\nend')
    assert.deepEqual(pullback(onX0, [null], folded).visits, [
        { input: q(-1n), place: pt(q(0n), q(-1n)) },
        { input: q(1n), place: pt(q(0n), q(1n)) },
    ])
    assert.deepEqual(pullback(sharedPort, [null, 1], folded).visits, [
        { input: q(1n), place: pt(q(0n), q(1n)) },
    ])
    assert.deepEqual(pullback(sharedPort, [null, 2], folded).visits, [])

    const minkowskiHeader = `fn h(u) (2*u/(1 - u*u), (1 + u*u)/(1 - u*u), 0)
fn ray(u) (u, u, 0)
fn boost(p) ((5/3)*p.x + (4/3)*p.y, (4/3)*p.x + (5/3)*p.y, p.z)
fn reverseTime(p) (p.x, -p.y, p.z)`
    const properTime = relationship(`fn sq(t) (t*t)
def hyperbola p do
  let sq(p.y) - sq(p.x) - sq(p.z) = 1
end`)
    const fixedByBoost = relationship(`def fixed p do
  let (5/3)*p.x + (4/3)*p.y = p.x
  let (4/3)*p.x + (5/3)*p.y = p.y
end`)
    const atTime = relationship('def slice p t0 do\n  let p.y = t0\nend')

    const nullRay = captureProgram(`${minkowskiHeader}\nfn subject(u) ray(u)`)
    const boostedRay = captureProgram(`${minkowskiHeader}\nfn subject(u) boost(ray(u))`)
    assert.equal(pullback(cone, [null], boostedRay).kind, 'family')
    assert.deepEqual(pullback(cone, [null], boostedRay).except, [])
    assert.deepEqual(pullback(fixedByBoost, [null], nullRay).visits, [
        { input: q(0n), place: pt(q(0n), q(0n)) },
    ])

    const worldline = captureProgram(`${minkowskiHeader}\nfn subject(u) h(u)`, 'subject', 0)
    const boosted = captureProgram(`${minkowskiHeader}\nfn subject(u) boost(h(u))`, 'subject', 0)
    const reversed = captureProgram(`${minkowskiHeader}\nfn subject(u) reverseTime(h(u))`, 'subject', 0)

    for (const c of [worldline, boosted, reversed]) {
        const inv = pullback(properTime, [null], c)
        assert.equal(inv.kind, 'family')
        assert.deepEqual(inv.except, [q(-1n), q(1n)])
    }

    assert.deepEqual(pullback(atTime, [null, 1], worldline).visits, [
        { input: q(0n), place: pt(q(0n), q(1n)) },
    ])
    assert.deepEqual(pullback(atTime, [null, 1], boosted).visits, [
        { input: q(-1n, 2n), place: pt(q(0n), q(1n)) },
    ])
    assert.deepEqual(pullback(atTime, [null, 1], reversed).visits, [])
    assert.deepEqual(pullback(atTime, [null, -1], reversed).visits, [
        { input: q(0n), place: pt(q(0n), q(-1n)) },
    ])
})

test('pullback also resolves a scalar parameter slot in an authored relationship', () => {
    const stripe = relationship(`fn slant(a, k) (a.y - k*a.x)
def match a b k do
  let slant(a, k) = slant(b, k)
end`)
    const slope = captureProgram('fn subject(u) (2*u + 1)')
    const hit = pullback(stripe, [[0, 2, 0], [3, 8, 0], null], slope)
    assert.equal(hit.kind, 'finite')
    assert.deepEqual(hit.visits, [{ input: q(1n, 2n), place: q(2n) }])
})


