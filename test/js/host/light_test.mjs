import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk, near } from '../laws/walk.mjs'
import { createObservation, reflectPoint } from '../../../assets/js/turtling/optics.js'
import { planeOf } from '../../../assets/js/turtling/laws/relationships.js'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { cast, difference, distanceReading, irradiance, magnitude, normal, overTime, position, reflected } from '../../../assets/js/turtling/quantity.js'

function close(value, expected) {
    assert.ok(Number.isFinite(value) && Math.abs(value - expected) <= 1e-12 * Math.abs(expected), `${value} != ${expected}`)
}

function retain(w) {
    const past = capturePreviousWalkSpecs(w.s)
    const saved = new Map(past.filter(g => g.epoch.timed).map(g => [g.meta.frameId, g.epoch]))
    return name => saved.get(w.point(name).id)
}

test('two kinks cancel in the shadow, although neither moving point has a velocity at the cut', () => {
    const score = readFileSync(new URL('../../../scripts/play/rungs/steady-shadow.plang', import.meta.url), 'utf8')
    for (const change of [0, 20]) {
        const w = walk(score.replace('speed 140', 'speed ' + (140 + change)))
        const visits = [250, 499, 500, 501, 750].map(ms => {
            w.advance(ms)
            return createObservation(w.s, ms).motion(w.point('shadow'))
        })
        w.advance(1200)
        const past = retain(w), lamp = overTime(position, past('lamp')), mark = overTime(position, past('mark'))
        const image = overTime(cast, lamp, mark, past('paper'))
        w.s.removeChild('host')
        for (const visit of visits) near(image.observe(visit.time).value, visit.position)
        assert.equal(lamp.observe(0.5).rate, null)
        assert.equal(mark.observe(0.5).rate, null)
        near(image.observe(0.5, 'left').rate, [-120, 0, 0])
        near(image.observe(0.5, 'right').rate, [-120 + 2*change, 0, 0])
        if (change) assert.equal(image.observe(0.5).rate, null)
        else near(image.observe(0.5).rate, [-120, 0, 0])
    }
})

test('a shared quantity is measured once per side, not once per route to it', () => {
    const calls = []
    let q = overTime(position, { observe(time, side) {
        calls.push(side)
        return { time, side, position: [1, 0, 0], velocity: null }
    } })
    for (let i = 0; i < 12; ++i) q = overTime(difference, q, q)
    for (let i = 0; i < 2; ++i) {
        const value = q.observe(0.5)
        near(value.value, [0, 0, 0])
        assert.equal(value.rate, null)
        assert.deepEqual(calls.splice(0), ['at', 'left', 'right'])
    }
    const evidence = q.rateAt(0.5)
    assert.equal(evidence.status, 'insufficient')
    assert.equal(evidence.at.rate, null)
    assert.deepEqual(calls, ['at', 'left', 'right'])
})

test('a half-ulp drop is doubled before subtracting it from the point', () => {
    const w = walk('jmpto 1 0 0\nlt 45\npitch 90\nlet plane\nwait 1')
    w.advance(500)
    const plane = createObservation(w.s, 500).motion(w.point('plane'))
    const mark = position({ ...plane, position: [1, 2**-53, 0] })
    const image = reflected(mark, plane), chart = planeOf(plane)
    assert.deepEqual(image.value, reflectPoint(mark.value, chart.point, chart.normal))
    assert.equal(image.value[0], 1 - 2**-53)
})
test('differentiate the separation, not the separate speeds, at a shared change of pace', () => {
    const run = (name, start) => `as ${name} do
  jmp ${start}
  speed 10
  fw 5
  speed 20
  fw 10
end`
    const w = walk(`${run('A', 0)}\n${run('B', 3)}\nwait 2`)
    w.advance(1300)
    const past = retain(w), a = past('A'), b = past('B')
    const separation = overTime(distanceReading, a, b)
    const offset = overTime(difference, overTime(position, a), overTime(position, b))
    const length = overTime(magnitude, offset)
    w.s.removeChild('host')
    assert.equal(a.observe(0.5).velocity, null)
    assert.equal(b.observe(0.5).velocity, null)
    near(offset.observe(0.5).rate, [0, 0, 0])
    assert.deepEqual(separation.observe(0.5), { time: 0.5, side: 'at', value: 3, rate: 0 })
    assert.deepEqual(separation.observe(0.5), length.observe(0.5))
    assert.equal(overTime(position, a).rateAt(0.5).status, 'corner')
    const held = separation.rateAt(0.5)
    assert.equal(held.status, 'known')
    assert.deepEqual(held.at, length.observe(0.5))
    assert.ok(Object.isFrozen(held))
    const edge = length.rateAt(1)
    assert.equal(edge.status, 'insufficient')
    assert.equal(edge.left.rate, 0)
    assert.equal(edge.right, null)
    assert.equal(length.rateAt(1.1).at, null)
    assert.equal(separation.observe(0).rate, null)
    assert.equal(separation.observe(1).rate, null)
    assert.equal(separation.observe(1.1), null)
})

test('equal one-sided slopes cannot bridge a jump in the measured value', () => {
    const w = walk(`as A do
  speed 10
  fw 5
  speed
  jmp 2
  speed 10
  fw 5
end
as B do
  jmp 4
  speed 10
  fw 10
end
wait 2`)
    w.advance(1300)
    const past = retain(w), gap = overTime(distanceReading, past('A'), past('B'))
    assert.equal(gap.observe(0.5, 'left').value, 4)
    assert.equal(gap.observe(0.5, 'right').value, 2)
    assert.equal(gap.observe(0.5).rate, null)
    const cut = gap.rateAt(0.5)
    assert.equal(cut.status, 'jump')
    assert.equal(cut.left.rate, cut.right.rate)
    assert.equal(cut.at.rate, null)
})

test('a point of light and a pinhole need no heading; a receiving plane does', () => {
    const w = walk(`let paper
jmpto 0 0 60
let lamp
let lamp.facing = (0,0,60)
jmpto 5 0 30
let mark
wait 2`)
    w.advance(500)
    const now = createObservation(w.s, 500)
    const lamp = w.point('lamp'), paper = w.point('paper')
    assert.equal(now.pose(lamp), null)
    const light = now.motion(lamp), plane = now.motion(paper)
    assert.equal(normal(light), null)
    assert.equal(irradiance(position(plane), light), null)
    const point = position(light)
    near(point.value, [0, 0, 60])
    near(point.rate, [0, 0, 0])
    close(irradiance(point, plane).value, 1 / 3600)
    assert.equal(irradiance(point, plane).rate, 0)
    assert.equal(now.window(lamp, paper, { width: 360, height: 240, halfWidth: 18, halfHeight: 12 }).status, 'ready')
    near(cast(point, position(now.motion(w.point('mark'))), plane).value, [10, 0, 0])
    assert.equal(irradiance(position(plane), plane), null)
})

test('one pitch: grazing incidence is a corner, independent of the camera near plane', () => {
    const w = walk(`let paper
jmpto 0 0 60
let lamp
as paper do
  turnSpeed 180
  pitch 180
end
as lamp do
  turnSpeed 45
  lt 45
end
wait 2`)
    w.advance(499)
    const lamp = w.point('lamp'), paper = w.point('paper'), instant = createObservation(w.s, 499)
    assert.equal(instant.window(lamp, paper, { width: 360, height: 240, halfWidth: 18, halfHeight: 12 }).status, 'unavailable')
    const before = irradiance(position(instant.motion(lamp)), instant.motion(paper))
    close(before.value, Math.cos(0.499 * Math.PI) / 3600)
    w.advance(1400)
    const past = retain(w)
    const light = overTime(position, past('lamp')), surface = past('paper')
    const brightness = overTime(irradiance, light, surface)
    w.s.removeChild('host')
    assert.deepEqual(brightness.observe(0.499), before)
    assert.equal(brightness.observe(0.5).value, 0)
    assert.equal(brightness.observe(0.5).rate, null)
    close(brightness.observe(0.5, 'left').rate, -Math.PI / 3600)
    assert.equal(brightness.observe(0.5, 'right').rate, 0)
    assert.equal(brightness.observe(0.8).value, 0)
    assert.equal(brightness.observe(0.8).rate, 0)
    assert.deepEqual(brightness.observe(0.499), before)
})

test('a moving projected point can itself be reflected and measured, without replaying a producer', () => {
    const w = walk(`as paper do
  turnSpeed 90
  lt 90
end
as lamp do
  jmpto 0 0 60
  speed 20
  fw 20
end
as mark do
  jmpto 5 0 30
  speed 4
  fw 4
end
wait 2`)
    w.advance(1200)
    const past = retain(w), surface = past('paper')
    const lamp = overTime(position, past('lamp')), mark = overTime(position, past('mark'))
    const image = overTime(cast, lamp, mark, surface)
    const mirror = overTime(reflected, image, surface)
    w.s.removeChild('host')
    for (const t of [0.8, 0.5, 0.2, 0.5]) {
        near(image.observe(t).value, [10 - 12*t, 0, 0])
        near(image.observe(t).rate, [-12, 0, 0])
        near(mirror.observe(t).rate, [-12, 0, 0])
        const e = irradiance(lamp.observe(t), surface.observe(t))
        const r = Math.hypot(60, 20*t)
        close(e.value, 60 / r**3)
        close(e.rate, -3 * 60 * 400*t / r**5)
    }
    assert.equal(cast(lamp.observe(0.5), mark.observe(0.4), surface.observe(0.5)), null)
    assert.equal(cast(lamp.observe(0.5), lamp.observe(0.5), surface.observe(0.5)), null)
})

test('a moving plane must not renormalize an exactly grazing ray into a finite projection', () => {
    const w = walk('as sheet do\n  turnSpeed 90\n  pitch 90\nend\nwait 2')
    w.advance(5)
    const pose = createObservation(w.s, 5).motion(w.point('sheet'))
    const sheet = { ...pose, position: [0, 0, -1] }
    const [x, , z] = planeOf(sheet).normal
    const eye = position({ ...pose, position: [0, 10, 0] })
    for (const sign of [-1, 1]) {
        const point = position({ ...pose, position: [sign*z, 10, -sign*x] })
        assert.equal(cast(eye, point, sheet), null)
    }
})

test('an inverse square can be representable when the cube of the range is not', () => {
    const w = walk('let paper\nwait 2')
    w.advance(500)
    const plane = createObservation(w.s, 500).motion(w.point('paper'))
    for (const z of [1e110, 1e-110]) {
        const lamp = position({ ...plane, position: [0, 0, z], velocity: [0, 0, z] })
        const e = irradiance(lamp, plane)
        close(e.value, 1 / z**2)
        close(e.rate, -2 / z**2)
    }
})
