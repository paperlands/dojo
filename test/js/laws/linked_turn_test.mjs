import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { rational } from '../../../assets/js/turtling/mafs/rational.js'
import { frameWorldTransform, localPoseAt } from '../../../assets/js/turtling/frame_tree.js'
import { buildWorld, fork } from './harness.mjs'
import { near, walk } from './walk.mjs'

const page = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const triangle = page('the-lancers-wrist')
const linkage = page('straight-from-turns')
const at = (frame, t) => frameWorldTransform(frame, t).position
const direction = (frame, t) => localPoseAt(frame, t).rotation.rotateVec(1,0,0)
const unit = a => [Math.cos(a), Math.sin(a), 0]
const R = 180 / Math.PI

test('a turn relates actions: a signed constant ratio, not a heading or an offset', () => {
    for (const [expr, ratio] of [['a.turn',1], ['-a.turn',-1], ['a.turn/2',rational(1n,2n)], ['(-2/3)*a.turn',rational(-2n,3n)]]) {
        const source = 'let b.turn = ' + expr
        const ast = parseProgram(source)
        assert.deepEqual(ast[0].meta.weights, [ratio])
        assert.equal(printAST(ast).trim(), source)
    }
    for (const expr of ['90', 'a.heading', 'a.turn+1', 'a.turn*b.turn', 'a.turn/0', '2/a.turn'])
        assert.equal(parseProgram('let b.turn = ' + expr)[0].type, 'Error')
})

test('a foreign driver or descendant cannot be wired as a local joint', () => {
    for (const [address, equation] of [
        ['as hand do','hand.turn = -other.turn'],
        ['as hand do','tip.turn = -rider.turn'],
    ]) {
        const s = buildWorld()
        s.hotSwapChild('host', fork('host', `as rider do
  ${address}
    as tip do
    end
  end
  let ${equation}
end`))
        for (let i = 0; i < 10 && !s.done; i++) s.tick(0)
        assert.match(s.errors[0]?.message, /immediate parent/)
    }
})

test('the wrist removes deliberate yaw, not the bend of the ground', () => {
    for (const span of [90,120]) for (const pace of ['', 'speed 73\n  turnSpeed 47']) {
        const w = walk(triangle.replace('span = 90', 'span = ' + span).replace('speed 90\n  turnSpeed 90', pace))
        const rider = w.point('rider'), wrist = rider.children.get('wrist'), spear = wrist.children.get('spear')
        w.advance(17000)
        assert.ok(w.s.done)
        near(at(rider), [0,0,R])
        near(direction(rider), [1,0,0])
        near(at(spear), [35*Math.cos(span/R),-35*Math.sin(span/R),R])
        assert.equal(spear.runIncarnation, 1)
        assert.equal(wrist.runIncarnation, 1)
    }
})

test('a delayed cut stops both rotations, including when the tip or the wrist is held', () => {
    for (const focus of ['rider','wrist','spear']) {
        const offers = []
        const w = walk(triangle, { admit(request) {
            offers.push(request.command)
            return { accepted: true, transform: request.requested }
        } })
        const rider = w.point('rider'), wrist = rider.children.get('wrist'), spear = wrist.children.get('spear')
        const target = { rider, wrist, spear }[focus]
        w.advance(1327)
        assert.ok(rider.inFlight.group)
        assert.equal(rider.inFlight.group, wrist.inFlight.group)
        const held = direction(rider,1327)
        const release = w.s.defer(target)
        assert.ok(w.s.cutEpochAt(target,1327))
        w.advance(2327)
        near(direction(rider,2327), held)
        near(at(spear,2327), [R,0,-35])
        release({ armed: true })
        for (const t of [2328,2555,2999]) {
            w.advance(t)
            near(at(spear,t), [R,0,-35])
            const angle = (t-2000)*Math.PI/2000
            near(direction(rider,t), [0,-Math.sin(angle),-Math.cos(angle)])
            assert.equal(rider.inFlight.group, wrist.inFlight.group)
        }
        assert.equal(offers.filter(c => c === 'rt').length, 1)
        w.advance(7100)
        near(at(spear), [0,-35,R])
    }
})

test('two turn ratios compose by multiplication, and restrict to the same off-grid intervals', () => {
    const w = walk(linkage)
    const wheel = w.point('wheel'), elbow = wheel.children.get('elbow')
    const axle = elbow.children.get('axle'), needle = axle.children.get('needle')
    for (const t of [0,713,1061,2000,3903,4000,6000,7864,8000]) {
        w.advance(t)
        const a = t * Math.PI / 4000
        near(direction(wheel,t), unit(a))
        near(direction(elbow,t), unit(-2*a))
        near(direction(axle,t), unit(a))
        near(at(axle,t), [160*Math.cos(a),0,0])
        near(at(needle,t), [160*Math.cos(a)+20,0,0])
        if (t % 2) w.cut('wheel', t)({ armed: false })
    }
    assert.ok(w.s.done)
})

const rotate = body => `as wheel do
  as hand do
  end
  let hand.turn = -wheel.turn/2
  ${body}
end`

test('a linked half-turn reads the full integer before either wheel reduces its phase', () => {
    for (const pace of ['', 'turnSpeed 14472334024676581\n  ']) {
        const w = walk(rotate(pace + 'rt 14472334024676581'))
        w.advance(1100)
        const wheel = w.point('wheel')
        near(direction(wheel), unit(-301 / R))
        near(direction(wheel.children.get('hand')), unit(330.5 / R))
    }
})
test('a fractional hold spends the original sweep exactly once', () => {
    for (const cut of [123.456, 1000 / 3]) {
        const w = walk(rotate('turnSpeed 360000000000000000001\n  rt 1080000000000000000003'))
        const wheel = w.point('wheel')
        w.advance(cut)
        w.cut('wheel', cut)({ armed: true })
        w.advance(3000)
        near(direction(wheel), unit(-3 / R))
        near(direction(wheel.children.get('hand')), unit(1.5 / R))
    }
})

test('naming a gear ratio cannot change the turn', () => {
    for (const definition of ['let third = 1/3', 'fn third 1/3']) {
        const w = walk(`as wheel do
  as hand do
  end
  ${definition}
  let hand.turn = third*wheel.turn
  rt 1080000000000000000003
end`)
        near(direction(w.point('wheel').children.get('hand')), unit(-1 / R))
    }
})
test('a turn factor uses the same decimal arithmetic before and after binding', () => {
    const heading = factor => {
        const w = walk(`as wheel do
  as hand do
  end
  let k = 0.1+0.2
  let hand.turn = (${factor})*wheel.turn
  rt 1080000000000000000003
end`)
        return direction(w.point('wheel').children.get('hand'))
    }
    near(heading('0.1+0.2'), heading('k'))
})
test('authored thirds survive gearing, cancellation and a second wheel', () => {
    for (const pace of ['', 'turnSpeed 1080000000000000000001']) {
        const w = walk(`as wheel do
  as hand do
  end
  as tip do
  end
  let hand.turn = (-2/3)*wheel.turn
  let tip.turn = wheel.turn+hand.turn
  ${pace}
  rt 3240000000000000000003
end`)
        const wheel = w.point('wheel')
        const hand = wheel.children.get('hand'), tip = wheel.children.get('tip')
        if (pace) {
            w.advance(1000)
            near(direction(hand, 1000), unit((2 / 3) / R))
            near(direction(tip, 1000), unit((-1 / 3) / R))
        }
        w.advance(3000)
        near(direction(hand), unit(2 / R))
        near(direction(tip), unit(-1 / R))
    }
})
test('one full turn can give half a turn even though the driver ends where it started', () => {
    for (const action of ['rt 360', 'arc 0 -360', 'turnSpeed 90\n  rt 360']) {
        const w = walk(rotate(action))
        w.advance(4100)
        const wheel = w.point('wheel')
        near(direction(wheel), [1,0,0])
        near(direction(wheel.children.get('hand')), [-1,0,0])
    }
})

test('a later law replaces the ratio for future turns only; pitch and a travelling arc are not yaw in place', () => {
    const w = walk(rotate('rt 90\n  let hand.turn = wheel.turn\n  pitch 30\n  arc (60/pi) 60\n  lt 45'))
    near(direction(w.point('wheel').children.get('hand')), [0,1,0])
})

test('one busy joint blocks the whole branch, without spending another joint’s turn', () => {
    const w = walk(`as wheel do
  as a do
  end
  as b do
    wait 1
  end
  let a.turn = -wheel.turn
  let b.turn = wheel.turn/2
  rt 90
end`)
    const wheel = w.point('wheel')
    assert.match(wheel.unresolved?.reason, /'b' must finish/)
    for (const f of [wheel, ...wheel.children.values()]) near(direction(f), [1,0,0])
})

test('a substituted endpoint cannot be mistaken for the offered turn', () => {
    const w = walk(rotate('rt 90'), { admit: req => ({ accepted: true, transform: req.from }) })
    const wheel = w.point('wheel')
    assert.match(wheel.unresolved?.reason, /different motion/)
    near(direction(wheel), [1,0,0])
    near(direction(wheel.children.get('hand')), [1,0,0])
})

test('a supplied receiver drives the same joint with signed, unequal turns', () => {
    const w = walk(`def steer body angle do
  as body do
    turnSpeed 45
    rt angle
  end
end
${rotate('')}
wait 0.1
steer wheel 60
wait 2
steer wheel -30`)
    const wheel = w.point('wheel'), hand = wheel.children.get('hand')
    w.advance(600)
    near(direction(hand,600), unit(11.25/R))
    w.advance(3200)
    near(direction(wheel), unit(-30/R))
    near(direction(hand), unit(15/R))
})
test('a refused turn moves no follower, and a new run has no inherited turn link', () => {
    const w = walk(rotate('turnSpeed 90\n  rt 180'), { admit: () => ({ accepted: false }) })
    const wheel = w.point('wheel')
    near(direction(wheel), [1,0,0])
    near(direction(wheel.children.get('hand')), [1,0,0])
    assert.ok(w.s.done)
    const fresh = walk(rotate('rt 90') + '\nwait 0.1\nas wheel do\n  lt 60\nend')
    fresh.advance(200)
    near(direction(fresh.point('wheel').children.get('hand')), unit(Math.PI/4))
})
