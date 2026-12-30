import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, near } from '../laws/walk.mjs'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { createObservation, reflectPoint } from '../../../assets/js/turtling/optics.js'
import { planeOf } from '../../../assets/js/turtling/laws/relationships.js'
import { difference, distanceReading, inner, magnitude, normal, position, reflected } from '../../../assets/js/turtling/quantity.js'

const retained = (w, frame) => capturePreviousWalkSpecs(w.s).find(g => g.meta?.frameId === frame.id && g.epoch.timed)?.epoch

test('a horizontal gaze cannot change where a constructed carrier takes its rider', () => {
    for (const gaze of ['', 'let B.facing = (100,3,0)']) {
        const w = walk(`let A
let B = (A.x/2,3,0)
${gaze}
as B do
  as tip do
    speed 5
    fw 5
  end
end
as A do
  speed 4
  fw 4
end
wait 2`)
        const b = w.point('B'), tip = b.children.get('tip')
        w.advance(500)
        const now = createObservation(w.s, 500)
        near(now.motion(b).position, [1, 3, 0])
        near(preparePointRead(w.s, 500)(b).at, [1, 3, 0])
        near(now.motion(tip).position, [3.5, 3, 0])
        near(w.s.poseAt(tip, 500).position, [3.5, 3, 0])
        w.advance(1100)
        const history = retained(w, tip)
        w.s.removeChild('host')
        near(history.observe(0.5).position, [3.5, 3, 0])
        assert.equal(history.observe(0.5).velocity, null)
    }
})

test('replacing a dependency cannot rewrite a ride already witnessed', () => {
    for (const edit of ['let B=(A.x+10,3,0)', 'let k=2', 'let y=1\nlet y=2']) {
        const w = walk(`let A
let k=0.5
let B=(k*A.x,3,0)
as B do
  as tip do
    speed 5
    fw 5
  end
end
as A do
  speed 4
  fw 4
end
wait 0.5
${edit}
wait 1`)
        const tip = w.point('B').children.get('tip')
        w.advance(450)
        const held = createObservation(w.s, 450).history(tip)
        w.advance(750)
        const at = createObservation(w.s, 750).motion(tip)
        w.advance(1200)
        const later = retained(w, tip)
        w.s.removeChild('host')
        near(held.observe(0.25).position, [1.75, 3, 0])
        if (edit.startsWith('let y')) near(later.observe(0.25).position, [1.75, 3, 0])
        else assert.equal(later.observe(0.25), null)
        near(later.observe(0.75).position, at.position)
    }
})

test('a missing direction leaves a local drawing, not a world measurement', () => {
    const w = walk('let owl\nlet owl.facing=(0,0,0)\nas owl do\n as tip do\n speed 5\n fw 5\n end\nend\nwait 2')
    const tip = w.point('owl').children.get('tip')
    w.advance(500)
    assert.equal(createObservation(w.s, 500).motion(tip), null)
    w.advance(1100)
    const history = retained(w, tip)
    near(history.sample(0.5).position, [2.5, 0, 0])
    assert.equal(history.observe(0.5), null)
    assert.equal(history.observe(1), null)
})

test('a small translation cannot hide a turning mirror', () => {
    const w = walk(`let A
let owl
let owl.facing = (1,0,A.x)
as owl do
  as paper do
    speed 0.01
    fw 0.01
  end
end
as A do
  speed 10
  fw 10
end
wait 2`)
    const paper = w.point('owl').children.get('paper')
    w.advance(500)
    const live = createObservation(w.s, 500).motion(paper)
    const point = position({ ...live, position: [0, 0, 10] })
    w.advance(1000)
    const history = retained(w, paper)
    w.s.removeChild('host')
    near(reflected(point, history.observe(0.5)).value, reflected(point, live).value)
})

test('a bent gaze can agree at the ends and midpoint without following the chord', () => {
    const w = walk(`let A
let owl
let owl.facing = (1,A.x*(A.x-5)*(A.x-10)/50,0)
as owl do
  as tip do
    speed 10
    fw 10
  end
end
as A do
  speed 10
  fw 10
end
wait 2`)
    const tip = w.point('owl').children.get('tip')
    w.advance(250)
    const here = createObservation(w.s, 250).motion(tip)
    w.advance(1000)
    near(retained(w, tip).observe(0.25).position, here.position)
})

const screen = { width: 360, height: 240 }
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} != ${y}`)
const stage = (action, other = 'jmp 10\nspeed 5\nfw 5') => walk(`as paper do
  turnSpeed 90
  speed 5
  ${action}
end
as star do
  ${other}
end
wait 2`)

function readings(paper, star) {
    const ray = difference(position(star), position(paper))
    const image = reflected(position(star), paper)
    return {
        distance: magnitude(ray),
        depth: inner(ray, normal(paper)),
        image,
        twice: reflected(image, paper),
        squared: inner(ray, ray),
    }
}

test('the observer, the screen and the moving mirror are three uses of one ordinary being', () => {
    const w = stage('pitch 90')
    w.advance(500)
    const paper = w.point('paper'), star = w.point('star')
    const instant = createObservation(w.s, 500)
    const revision = w.s.motionRevision
    assert.equal(instant.being(paper, screen).status, 'ready')
    const p = instant.motion(paper), s = instant.motion(star)
    const result = readings(p, s)
    assert.deepEqual(result.distance, distanceReading(p, s))
    close(result.distance.rate, 5)
    close(result.squared.rate, 125)
    close(result.depth.value, 12.5 / Math.SQRT2)
    close(result.depth.rate, (5 + 12.5 * Math.PI / 2) / Math.SQRT2)
    const { point, normal: axis } = planeOf(instant.pose(paper))
    near(result.image.value, reflectPoint(s.position, point, axis))
    near(result.image.rate, [-12.5 * Math.PI, 0, -5])
    near(result.twice.value, s.position)
    near(result.twice.rate, s.velocity)
    assert.equal(w.s.motionRevision, revision)
    assert.throws(() => { result.image.rate[0] = 0 }, TypeError)
    assert.throws(() => { p.angularVelocity[1] = 0 }, TypeError)
    w.advance(1200)
    assert.equal(instant.motion(paper), null)
    const history = capturePreviousWalkSpecs(w.s)
    const past = being => history.find(g => g.meta.frameId === being.id && g.epoch.timed).epoch
    const mirror = past(paper), light = past(star)
    w.s.removeChild('host')
    assert.deepEqual(readings(mirror.observe(0.5), light.observe(0.5)), result)
    assert.deepEqual(readings(p, light.observe(0.5)), result)
    assert.equal(reflected(position(s), mirror.observe(0.501)), null)
    assert.equal(reflected(position(s), mirror.observe(0.5, 'left')), null)
})

for (const action of ['fw 5', 'lt 90']) test(`sliding or spinning the paper in its own plane cannot move the image: ${action}`, () => {
    const w = stage(action, 'jmpto 10 0 3')
    w.advance(500)
    const at = createObservation(w.s, 500)
    const image = reflected(position(at.motion(w.point('star'))), at.motion(w.point('paper')))
    near(image.value, [10, 0, -3])
    near(image.rate, [0, 0, 0])
})

test('zero depth does not imply zero depth rate: a mirror sweeps through its subject', () => {
    const w = stage('pitch -45\npitch 90', 'jmpto 10 0 0')
    w.advance(1000)
    const at = createObservation(w.s, 1000)
    const { depth, image } = readings(at.motion(w.point('paper')), at.motion(w.point('star')))
    close(depth.value, 0)
    close(depth.rate, 5 * Math.PI)
    near(image.value, [10, 0, 0])
    near(image.rate, [0, 0, -10 * Math.PI])
})

test('a live construction and a standing gaze must not inherit the physical frame’s zero rate', () => {
    const w = walk(`let A
let B = (A.x/2,3,0)
jmpto 0 4
let C
let C.facing = A
as A do
  speed 4
  fw 4
end
wait 2`)
    w.advance(500)
    const at = createObservation(w.s, 500)
    const a = at.motion(w.point('A')), b = at.motion(w.point('B')), c = at.motion(w.point('C'))
    near(b.position, [1, 3, 0])
    assert.equal(b.velocity, null)
    assert.equal(c.angularVelocity, null)
    close(distanceReading(a, b).value, Math.sqrt(10))
    assert.equal(distanceReading(a, b).rate, null)
    assert.equal(reflected(position(a), c).rate, null)
    assert.equal(createObservation(w.s, 501).motion(w.point('A')), null)
})

test('the hand and a local write each end the previous rest, even on a childless point', () => {
    const w = walk('jmpto 2 0\nlet P\nwait 2')
    const p = w.point('P')
    w.advance(500)
    const at = createObservation(w.s, 500)
    const held = at.motion(p)
    near(held.velocity, [0, 0, 0])
    const edit = w.s.requestMotion(p, { ...at.pose(p), position: [0, 0, 0] }, w.s.motionRevision, 'world', { drag: true })
    assert.equal(edit.kind, 'accept')
    assert.equal(at.motion(p).velocity, null)
    near(held.position, [2, 0, 0])
    w.advance(600)
    const next = createObservation(w.s, 600)
    near(next.motion(p).velocity, [0, 0, 0])
    p.transform.swap(t => ({ ...t, position: [4, 0, 0] }))
    assert.equal(next.motion(p).velocity, null)
    w.s.removeChild('host')
    assert.equal(next.motion(p), null)
    near(held.position, [2, 0, 0])
})
test('an unrecorded gaze does not erase a known translation or borrow its direction', () => {
    const w = walk(`let A
jmpto 0 4
let C
let C.facing = A
as A do
  speed 4
  fw 4
end
as C do
  speed 1
  fw 1
end
wait 2`)
    const eye = w.point('C')
    w.advance(500)
    const at = createObservation(w.s, 500), watching = at.motion(eye)
    near(watching.velocity, [0, -1, 0])
    assert.ok(watching.rotation)
    assert.equal(watching.angularVelocity, null)
    w.advance(1200)
    const held = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === eye.id && g.epoch.timed).epoch
    const replay = held.observe(0.5)
    assert.deepEqual(position(replay), position(watching))
    assert.equal(normal(replay), null)
    assert.equal(normal(held.observe(held.t1)), null)
})
test('live motion rotates local spin into the world before differentiating the normal', () => {
    const w = walk(`as arm do
  as paper do
    turnSpeed 90
    pitch 90
  end
  turnSpeed 90
  lt 90
end
wait 2`)
    const paper = w.point('arm').children.get('paper')
    w.advance(500)
    const at = createObservation(w.s, 500), p = at.motion(paper)
    const k = Math.PI / 2
    near(p.angularVelocity, [-k / Math.SQRT2, k / Math.SQRT2, k])
    near(normal(p).rate, [0, k, -k / Math.SQRT2])
    w.advance(1200)
    const archived = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === paper.id && g.epoch.timed).epoch
    near(normal(archived.observe(0.5)).rate, normal(p).rate)
})
