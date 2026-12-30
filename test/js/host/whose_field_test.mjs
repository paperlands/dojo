import test from 'node:test'
import assert from 'node:assert/strict'
import { at } from '../laws/harness.mjs'
import { near } from '../laws/walk.mjs'
import { crossing, fieldAt, report } from '../profile/whose_field.mjs'
import { AXIS_X, AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { add, cross, sub } from '../../../assets/js/turtling/laws/vec3.js'
import { difference, inFrame, inner, overTime, position, velocityAt } from '../../../assets/js/turtling/quantity.js'

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, `${x} != ${y}`)
const displaced = SE3.rotateLocal(at(24,-19), AXIS_Z, 37)
const framesOf = w => [w.wheel, ...w.observers, ...w.marks]
const local = [[42,0,0], [-24,24,0], [-12,-30,0]]
const panels = ['deck','still','fast']

test('one concurrent triangle: the three portraits agree with their observers, not their screen positions', () => {
    for (const origin of [SE3.identity(), displaced]) for (const step of [Infinity, 67]) {
        const w = crossing(origin)
        let next = step
        for (const time of [1001, 2450, 3000, 6473, 8999]) {
            for (; next < time; next += step) w.advance(next)
            const [wheel, deck, rider, against, ...marks] = w.advance(time).motions(framesOf(w))
            for (const [j, frame] of [deck, rider, against].entries()) {
                const ink = w.s.readScalar(panels[j]).value.runs[0]
                const turn = [1,0,2][j] * Math.PI / 4
                const angle = turn * (time / 1000 - 1)
                const points = marks.map(p => inFrame(position(p), frame))
                for (const [i, point] of points.entries()) {
                    const [x,y] = local[i]
                    const c = Math.cos(angle), s = Math.sin(angle)
                    near(point.value, [c*x-s*y, s*x+c*y, 0])
                    near(point.rate, [-turn*point.value[1], turn*point.value[0], 0])
                    near(ink[i], add(point.value, [(j-1)*130,0,0]))
                    near(velocityAt(position(marks[i]), wheel).value, marks[i].velocity)
                    near(fieldAt(position(marks[i]), wheel, frame), point.rate)
                }
                const ab = difference(points[1], points[0]), ac = difference(points[2], points[0])
                close(inner(ab, ab).rate, 0)
                close(inner(ab, ac).rate, 0)
                close(cross(ab.value, ac.value)[2], 3276)
            }
        }
    }
})

test('the same material reading can be smooth through a shared start and stop', () => {
    const w = crossing()
    const [deck, rider, against, a] = w.advance(9500).histories([...w.observers, w.marks[0]])
    w.s.removeChild('host')
    const p = overTime(position, a)
    const locked = overTime(inFrame, p, rider)
    for (const time of [1,9]) {
        assert.equal(p.observe(time).rate, null)
        assert.equal(rider.observe(time).angularVelocity, null)
        near(locked.observe(time).value, local[0])
        near(locked.observe(time).rate, [0,0,0])
        for (const frame of [deck, against]) assert.equal(overTime(inFrame, p, frame).observe(time).rate, null)
    }
    near(overTime(inFrame, p, against).observe(3).rate, [0,-21*Math.PI,0])
    assert.equal(locked.observe(10), null)
})

test('an ambient sample locates a field query but does not establish the speed of the beacon', () => {
    const w = crossing(displaced)
    const sample = w.s.ambients.mount('beacon')
    const obs = w.advance(3000)
    const deck = obs.motion(w.observers[0])
    sample.update({ rotation: deck.rotation, position: SE3.apply(deck, [20,10,0]) })
    const [beacon, wheel, rider] = w.advance(3000).motions([sample.frame, w.wheel, w.observers[1]])
    const p = position(beacon)
    assert.equal(p.rate, null)
    assert.equal(inFrame(p, rider).rate, null)
    near(inFrame(p, rider).value, [10,-20,0])
    near(fieldAt(p, wheel, deck), [-10*Math.PI/4,20*Math.PI/4,0])
    near(fieldAt(p, wheel, rider), [0,0,0])
    sample.update(false)
    assert.equal(w.advance(3000).motions([sample.frame,w.wheel]), null)
    near(fieldAt(p, wheel, rider), [0,0,0])
    const view = origin => report({ seconds: 3, probe: [20,10], origin }).split('\n')
    const first = view(SE3.identity()), other = view(displaced)
    assert.notEqual(first.pop(), other.pop())
    assert.deepEqual(first, other)
})

test('change all three axes and carry the whole scene on a translating, spinning frame', () => {
    const { rotation, position: origin } = SE3.rotateLocal(displaced, AXIS_X, 41)
    const translate = [7,-8,11], spin = [3,1,-2]
    const turn = v => rotation.rotateVec(...v)
    const carry = state => ({ ...state,
        position: add(origin, turn(state.position)), rotation: rotation.multiply(state.rotation),
        velocity: add(translate, add(turn(state.velocity), cross(spin, turn(state.position)))),
        angularVelocity: add(spin, turn(state.angularVelocity)),
    })
    const w = crossing()
    const [wheel, deck, rider, against, a] = w.advance(2812).motions(framesOf(w))
    for (const frame of [deck, rider, against]) {
        const prior = inFrame(position(a), frame), next = inFrame(position(carry(a)), carry(frame))
        near(next.value, prior.value)
        near(next.rate, prior.rate)
        near(velocityAt(position(carry(a)), carry(wheel)).value, carry(a).velocity)
    }
})

test('remove the common drift before adding spin, and refuse incompatible cuts or absent evidence', () => {
    const frame = { ...at(0,1), velocity: [1e16,0,0], angularVelocity: [0,0,1], time: 2, side: 'left' }
    const point = position({ ...frame, position: [1,0,0] })
    near(inFrame(point, frame).rate, [-1,-1,0])
    for (const changed of [{ time: 3 }, { side: 'right' }]) {
        assert.equal(inFrame(point, { ...frame, ...changed }), null)
        assert.equal(velocityAt(point, { ...frame, ...changed }), null)
    }
    assert.equal(inFrame(point, { ...frame, rotation: null }), null)
    for (const missing of [{ velocity: null }, { angularVelocity: null }]) {
        const partial = { ...frame, ...missing }
        near(inFrame(point, partial).value, [1,-1,0])
        assert.equal(inFrame(point, partial).rate, null)
        assert.equal(velocityAt(point, partial), null)
    }
})

test('equal area alone cannot authorize rigid transport', () => {
    const [a,b,c] = local.map(([x,y,z]) => position({
        time: 0, side: 'at', position: [x,y,z], velocity: [y,0,0],
    }))
    const u = difference(b, a), v = difference(c, a)
    const areaRate = add(cross(u.rate, v.value), cross(u.value, v.rate))
    near(areaRate, [0,0,0])
    assert.notEqual(inner(u, u).rate, 0)
})
