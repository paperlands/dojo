import test from 'node:test'
import assert from 'node:assert/strict'
import { incidence } from '../../../assets/js/turtling/geometry.js'
import { collectFlowContinuations } from '../../../assets/js/turtling/hand_ghost.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { frameWorldTransform, takeSync } from '../../../assets/js/turtling/scheduler.js'
import { worldOf } from './harness.mjs'
import { distance, near, walk } from './walk.mjs'

function latitude(move) {
    const offers = []
    const w = walk(`jmpto 10 5 0
rt 90
let paper
home
jmpto 0 40 30
let A
home
let distance(A,origin) = 50
let A.z = 30
let ink = trace A
let Q = (2*A.x,A.y,A.z)
let image = trace Q paper
as A do
  speed 40
  ${move}
end`, { admit: ({ command, requested }) => {
        if (['fw', 'goto'].includes(command)) offers.push(command)
        return { accepted: true, transform: requested }
    } })
    const pause = t => {
        w.advance(t)
        return w.cut('A', t)
    }
    return { ...w, A: w.point('A'), offers, pause, ink: name => w.s.readScalar(name).value }
}

const pointAt = t => [40*Math.sin(t),40*Math.cos(t),30]
const heading = a => frameWorldTransform(a).rotation.rotateVec(1,0,0)

for (const move of ['fw (20*pi)', 'goto 40 0 30', 'fw (-20*pi)', 'fw (160*pi)']) {
    test(`a pause adds the knot, not another grid or offer: ${move}`, () => {
        const whole = latitude(move), split = latitude(move)
        const cuts = [200,500,900,1200]
        for (const t of cuts) {
            split.pause(t)({ armed: false })
            split.advance(t+1)
        }
        for (const w of [whole,split]) {
            w.advance(13000)
            assert.ok(w.s.done)
            assert.equal(w.A.unresolved, null)
            assert.deepEqual(w.offers, [move.split(' ')[0]])
        }
        near(worldOf(split.A), worldOf(whole.A))
        near(heading(split.A), heading(whole.A))
        const [local] = takeSync(split.point('paper')).find(m => m.name === 'image').runs
        const [points] = split.ink('ink').runs
        let next = 0
        for (const [x,y,z] of points) {
            const at = [5-y,2*x-10,z]
            while (next < local.length && distance(local[next], at) > 1e-8) next++
            assert.ok(next < local.length, `missing visit on turned paper: ${at}`)
            next++
        }
        for (const name of ['ink','image']) {
            const base = whole.ink(name), actual = split.ink(name)
            assert.equal(actual.runs.length, 1)
            assert.equal(actual.runs[0].length, base.runs[0].length + cuts.length)
            for (const point of base.runs[0]) assert.ok(incidence(actual, point), `${name}: ${point}`)
        }
    })
}

test('cuts at departure and on an existing sample do not add points', () => {
    const w = latitude('goto 40 0 30')
    for (const t of [0,250*Math.PI]) {
        w.pause(t)({ armed: false })
        w.advance(t+1)
    }
    w.advance(1600)
    assert.deepEqual(w.offers, ['goto'])
    assert.equal(w.ink('ink').runs[0].length, 25)
    assert.equal(w.ink('image').runs[0].length, 25)
})
test('delay shifts the clock; replacing the same law starts a new interval', () => {
    for (const replace of [false,true]) {
        const w = latitude('goto 40 0 30')
        const release = w.pause(500)
        if (replace) w.s.laws.apply(w.s.laws.active().find(l => l.feature === 'distance'))
        w.s.lastTickTime = 800
        release({ armed: true })
        w.advance(801)
        assert.equal(w.offers.length, replace ? 2 : 1)
        assert.equal(w.A.inFlight.t0, 800)
        assert.ok(Math.abs(w.A.inFlight.u0 - (replace ? 0 : 1/Math.PI)) < 1e-10)
        w.advance(1871)
        near(worldOf(w.A), [40,0,30])
    }
})

function rebase(frame, position, rotation = frame.transform.deref().rotation) {
    const pose = { rotation, position }
    frame.transform.swap(() => pose)
    frame.batch.rebase = pose
}

test('a preview after rebasing reads the remaining instruction, not just its old rotation', () => {
    for (const move of ['fw (20*pi)', 'fw (-20*pi)', 'goto 40 0 30', 'arc (20*pi) -90']) {
        const w = latitude(move)
        const release = w.pause(500)
        assert.deepEqual(collectFlowContinuations(w.s,500), [])
        w.s.laws.retract(w.s.laws.active().find(l => l.feature === 'distance').owner)
        rebase(w.A, [20,-15,0])
        const revision = w.s.motionRevision, offers = w.offers.length, ink = w.ink('ink')
        const [preview] = collectFlowContinuations(w.s,500)
        near(preview.segments[0].from, [20,25,30])
        assert.equal(w.s.motionRevision, revision)
        assert.equal(w.offers.length, offers)
        assert.deepEqual(w.ink('ink'), ink)
        release({ armed: false })
        w.advance(501)
        w.advance(3000)
        near(preview.segments.at(-1).to, worldOf(w.A), move)
        near(preview.endHead.forward, heading(w.A))
    }
})

test('arriving by an edit leaves no phantom landing to predict', () => {
    const w = latitude('goto 40 0 30')
    const release = w.pause(500)
    w.s.laws.clear()
    rebase(w.A, [40,-40,0])
    assert.deepEqual(collectFlowContinuations(w.s,500), [])
    release({ armed: false })
    w.advance(501)
    assert.ok(w.s.done)
    near(worldOf(w.A), [40,0,30])
})
test('a tighter ground samples the new winding, not the old short arc', () => {
    const w = walk(`jmpto 0 1000 0
let A
home
let distance(A,origin) = 1000
as A do
  speed 1
  fw (1+48*pi)
end`)
    const A = w.point('A'), rotation = A.transform.deref().rotation
    w.advance(1000)
    const release = w.cut('A',1000)
    const [law] = w.s.laws.active()
    w.s.laws.apply({ ...law, predicate: 1, expression: { ...law.expression, radius: 1 } })
    rebase(A, [0,-999,0], rotation)
    const [track] = collectFlowContinuations(w.s,1000)
    release({ armed: false })
    w.advance(1001)
    assert.equal(track.segments.length, A.inFlight.segments)
    let sweep = 0
    for (const { from: [a,b], to: [x,y] } of track.segments) {
        sweep += Math.atan2(b*x-a*y, a*x+b*y)
    }
    assert.ok(Math.abs(sweep - 48*Math.PI) < 1e-8)
})
test('a changed departure needs a fresh surface arc or no prediction', () => {
    for (const antipodal of [false,true]) {
        const w = latitude('goto 40 0 30')
        const release = w.pause(500)
        rebase(w.A, antipodal ? [-40,-40,0] : [0,-80,0])
        const [preview] = collectFlowContinuations(w.s,500)
        release({ armed: false })
        w.advance(501)
        w.advance(3000)
        if (antipodal) {
            assert.equal(preview, undefined)
            assert.match(w.A.unresolved.reason, /waypoint/)
        } else {
            near(worldOf(w.A), [40,0,30])
            near(preview.segments.at(-1).to, worldOf(w.A))
            near(preview.endHead.forward, heading(w.A))
            assert.ok(preview.segments.length > 2)
            for (const { to: [x,y,z] } of preview.segments) {
                assert.ok(Math.abs(Math.hypot(x,y) - 40) < 1e-9 && Math.abs(z - 30) < 1e-9)
            }
        }
    }
})
function globe(w) {
    return bindLaw({ feature: 'distance', endpoints: [w.point('A').id, { value: [0,0,0] }],
        scope: w.host.id, frame: w.host.id, predicate: 50, owner: { line: 11 } })
}

test('a straight start can owe a curved finish without the hand moving the cut', () => {
    for (const [start,move,t,angle] of [
        ['-20 50','fw 60',500,0.8], ['20 50','fw -60',500,-0.8],
        ['-20 70','goto 50 0 0',500*Math.SQRT2,Math.PI/2],
    ]) {
        const w = walk(`jmpto ${start}\nlet A\nhome\nas A do\nspeed 40\n${move}\nend`)
        const A = w.point('A')
        w.advance(t)
        const release = w.cut('A', t)
        near(worldOf(A), [0,50,0])
        assert.deepEqual(collectFlowContinuations(w.s,t), [])
        w.s.laws.apply(globe(w))
        const [preview] = collectFlowContinuations(w.s,t)
        const finish = [50*Math.sin(angle),50*Math.cos(angle),0]
        assert.ok(preview, move)
        near(preview.segments.at(-1).to, finish)
        release({ armed: false })
        w.advance(t+1)
        assert.equal(A.inFlight.kind, 'screw')
        assert.ok(Math.abs(A.inFlight.t1-t-1250*Math.abs(angle)) < 1e-8)
        w.advance(4000)
        near(worldOf(A), finish)
        near(preview.endHead.forward, heading(A))
    }
})

test('a change of ground at the same knot is visible; an unrelated edit is not', () => {
    const w = latitude('fw (20*pi)')
    const release = w.pause(500)
    const active = w.s.laws.active()
    const law = active.find(l => l.feature === 'distance')
    w.s.laws.apply(bindLaw({ feature: 'coordinate', axis: 'z', scope: w.host.id, frame: w.host.id,
        endpoints: [w.point('paper').id], predicate: 0 }))
    assert.deepEqual(collectFlowContinuations(w.s,500), [])
    w.s.laws.retract(law.owner)
    const [track] = collectFlowContinuations(w.s,500)
    assert.equal(track.segments.length, 1)
    release({ armed: false })
    w.advance(1600)
    near(track.segments[0].to, worldOf(w.A))
    near(track.endHead.forward, heading(w.A))
})
test('after intact cuts only the unspent promise survives a change of ground', () => {
    for (const move of ['fw (20*pi)', 'fw (-20*pi)', 'goto 40 0 30']) {
        const w = latitude(move)
        for (const t of [211,357]) {
            w.pause(t)({ armed: false })
            w.advance(t+1)
        }
        const release = w.pause(500)
        const sign = move.includes('-') ? -1 : 1
        const knot = pointAt(sign*0.5)
        near(worldOf(w.A), knot)
        const laws = w.s.laws
        laws.retract(laws.active().find(l => l.feature === 'distance').owner)
        release({ armed: false })
        w.advance(501)
        w.advance(1600)
        assert.deepEqual(w.offers, Array(2).fill(move.split(' ')[0]))
        const left = sign*(20*Math.PI-20)
        near(worldOf(w.A), move.startsWith('goto') ? [40,0,30] :
            [knot[0]+left*Math.cos(0.5),knot[1]-left*Math.sin(sign*0.5),30])
    }
})
