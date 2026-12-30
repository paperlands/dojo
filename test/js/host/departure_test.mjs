import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, fork } from '../laws/harness.mjs'
import { near, settle } from '../laws/walk.mjs'
import { departure, scoreURL, setCourse } from '../profile/departure.mjs'
import { AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { position, velocityAt } from '../../../assets/js/turtling/quantity.js'

const source = readFileSync(scoreURL, 'utf8')
const close = (x, y, tolerance = 1e-8) => assert.ok(Number.isFinite(x) && Math.abs(x - y) < tolerance, `${x} != ${y}`)
const views = ['deck', 'wheel', 'against', 'twin']

test('the carriers exchange spin without changing the motion of the diamond at departure', () => {
    const s = buildWorld({ clock: () => 0, trace: true, capacity: 512 })
    const host = s.hotSwapChild('host', fork('host', source), { deferStart: true })
    const advance = ms => assert.deepEqual(settle(s, ms), { settled: true, errors: [] })
    advance(0)
    const ferry = host.children.get('ferry'), rail = ferry.children.get('rail')
    const bead = ferry.children.get('wheel').children.get('bead'), twin = rail.children.get('twin')
    assert.notEqual(bead, twin)
    for (const ms of [1001, 2500, 3000, 3100, 4000]) {
        advance(ms)
        const a = s.readScalar('held').value.runs[0][0], b = s.readScalar('loose').value.runs[0][0]
        const [p, q] = createObservation(s, ms).motions([bead, twin])
        near(a, [p.position[0]+4, p.position[1], 0])
        near(b, [q.position[0], q.position[1]+3, 0])
        close(s.readScalar('gap').value, Math.hypot(a[0]-4-b[0], a[1]-b[1]+3))
    }
    const [wheelMark, freeMark, carrier] = createObservation(s, 4000).histories([bead, twin, rail])
    s.removeChild('host')
    for (const side of ['left','right']) {
        const a = wheelMark.observe(3, side), b = freeMark.observe(3, side)
        near(a.position, b.position)
        near(a.velocity, b.velocity)
        near(a.rotation.rotateVec(1,0,0), b.rotation.rotateVec(1,0,0))
        near(a.angularVelocity, b.angularVelocity)
        near(velocityAt(position(a), b).value, a.velocity)
        close(carrier.observe(3, side).angularVelocity[2], side === 'left' ? Math.PI / 4 : 0)
    }
})

test('one prefix, two continuations: the gap distinguishes what the two balances cannot', () => {
    const origin = SE3.rotateLocal(at(24, -19), AXIS_Z, 37)
    for (const [release, spin] of [[30,90], [90,45], [135,60], [240,30]]) {
        const run = (leave, options) => departure(setCourse(source, { release, spin, leave }), options)
        const free = run(true), carried = run(true, { origin, step: 67 }), stay = run(false)
        const turn = spin * Math.PI / 180, speed = free.radius * turn
        close(free.cut, 1 + release / spin)
        for (const view of views) for (const dt of [-0.2, 0, 0.25, 1]) {
            const t = free.cut + dt, side = dt === 0 ? 'right' : 'at'
            const a = free.look(t, view, side), b = carried.look(t, view, side), c = stay.look(t, view, side)
            for (const body of ['bead','twin']) {
                near(a[body].value, b[body].value)
                near(a[body].rate, b[body].rate)
                if (dt <= 0) {
                    near(a[body].value, c[body].value)
                    near(a[body].rate, c[body].rate)
                }
                for (const sample of [a,b,c]) {
                    close(sample[body].energy, speed ** 2 / 2)
                    close(sample[body].momentum, free.radius * speed)
                }
            }
            close(c.gap, 0)
            close(c.slip, 0)
            close(a.slip, speed * turn * Math.max(0, dt))
            if (dt <= 0) close(a.gap, 0)
            else assert.ok(a.gap > 0)
        }
    }
})

test('halving the interval exposes the bend without assigning an instantaneous rate to a hole', () => {
    const w = departure(source)
    const bend = w.radius * (Math.PI / 4) ** 2
    let error = Infinity
    for (const dt of [1, 0.5, 0.25, 0.125, 0.0625]) {
        const { gap, slip } = w.look(w.cut + dt)
        close(slip / dt, bend)
        const next = Math.abs(2 * gap / dt ** 2 - bend)
        assert.ok(next < error)
        error = next
    }
    assert.ok(error < 0.002)
    assert.equal(w.look(w.launch).bead.energy, null)
    assert.equal(w.look(w.finish + 1), null)
})
