import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, fork, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'
import { collectErrors, parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { facingOf } from '../../../assets/js/turtling/facing.js'
import { frameWorldTransform, headPoseAt } from '../../../assets/js/turtling/frame_tree.js'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { forwardOf } from '../../../assets/js/turtling/laws/relations.js'

const nose = (frame, t) => forwardOf(frameWorldTransform(frame, t).rotation)
const toward = (a, b, t) => {
    const p = frameWorldTransform(a, t).position
    const d = frameWorldTransform(b, t).position.map((x,i) => x-p[i])
    near(nose(a,t), d.map(x => x/Math.hypot(...d)), 'nose follows the two actual positions')
}
const read = (s, who, facet = 'heading') => s.readPlace(['host',who], facet).value

test('facing takes one expression and preserves its spelling', () => {
    for (const target of ['dancer','origin','"star 1"','(position.x^2, position.y^2)','mark.position','(3,4,5)']) {
        const src = 'let eye.facing = ' + target
        assert.equal(printAST(parseProgram(src)), src)
    }
    for (const wrong of ['let A.facing = (3,','let A.facing = B +','let A.facing <= B'])
        assert.equal(collectErrors(parseProgram(wrong)).length, 1)
})

test('an anonymous point is a live reading, not another place', () => {
    const w = walk('let position\nlet eye\nlet eye.facing = (position.x^2, position.y^2)')
    const eye = w.point('eye')
    assert.deepEqual([...w.host.children.keys()],['position','eye'])
    assert.equal(w.s.registry.size,4)
    assert.equal(w.s.laws.count(),0)
    assert.equal(headPoseAt(eye),null)
    w.move('position',3,-4)
    const r = Math.hypot(9,16)
    near(nose(eye),[9/r,16/r,0],'square both live coordinates')
    w.move('position',-4,3)
    near(nose(eye),[16/r,9/r,0],'the expression is not a captured point')
    near(worldOf(eye),[0,0,0],'reading only changes the direction')
})

test('a point expression borrows the same height as faceto, and a step borrows it once', () => {
    const w = walk(`jmpto (0,0,12)
let eye
let once
let eye.facing = (3,4)
as once do
  faceto (3,4)
end
as eye do
  fw 10
end`)
    near(nose(w.point('once')),[0.6,0.8,0],'one turn')
    near(worldOf(w.point('eye')),[6,8,12],'level departure')
    near(nose(w.point('eye')),[-0.6,-0.8,0],'now looks back')
})

test('a standing reading uses the same instant for all source positions, not endpoint interpolation', () => {
    const w = walk(`let A
let B
let eye
let eye.facing = (A.x^2, B.y, 2)
as A do
  speed 4
  fw 4
end
as B do
  lt 90
  speed 6
  fw 6
end`)
    for (const t of [0,250,500,750,1000]) {
        w.advance(t)
        const v = [(4*t/1000)**2,6*t/1000,2]
        near(nose(w.point('eye'),t),v.map(x=>x/Math.hypot(...v)),'square before aiming')
    }
})

test('a point-valued function and a recipe retain the same source, through different spellings', () => {
    const w = walk(`fn image(p) (p.x^2,p.y^2)
def aim p do
  let leftNeedle
  let leftNeedle.facing=(p.x^2,p.y^2)
end
let A
aim A
let rightNeedle
let rightNeedle.facing=image(A.position)`)
    w.move('A',-3,4)
    for (const name of ['leftNeedle','rightNeedle']) {
        const frame = w.point(name)
        assert.equal(facingOf(frame).frames[0],w.point('A'))
        const r = Math.hypot(9,16)
        near(nose(frame),[9/r,16/r,0],name)
    }
})

test('a scalar binding contributes its underlying position, not a helper being', () => {
    const w = walk('let A\nlet k=A.x\nlet eye\nlet eye.facing=(k^2,12)\nlet bearingNow=eye.heading')
    assert.equal(w.s.readScalar('bearingNow').value,0)
    w.move('A',3,0)
    w.advance(0)
    near(nose(w.point('eye')),[0.6,0.8,0],'follow through scalar')
    assert.ok(Math.abs(w.s.readScalar('bearingNow').value - Math.atan2(3,4)*180/Math.PI)<1e-8)
})

test('a live alias cannot turn an unsupported facet into a constant', () => {
    for (const expr of ['(A.heading,90)', '(k,90)', '(m,90)', '(k+A.x,90)', 'image(k)']) {
        const s = buildWorld({ clock: () => 0 })
        const h = s.hotSwapChild('host', fork('host', `let A
as A do
  lt 30
end
let k = A.heading
let m = k+1
fn image(x) (x,90)
let eye
let eye.facing = ${expr}`))
        s.tick(0)
        assert.match(s.errors[0]?.message ?? '', /facing needs/, expr)
        assert.equal(facingOf(h.children.get('eye')), undefined)
    }
})

test('revising a scalar slot transfers the standing direction to its current inputs', () => {
    const w = walk(`let A
let B
let eye
let k = A.x
let m = k+0
let eye.facing = (m,4)
wait 1
let k = A.x
wait 1
let k = B.x`)
    const eye = w.point('eye')
    w.move('A',3,0)
    w.move('B',3,0)
    for (const t of [0,1000,2000]) {
        w.advance(t)
        near(nose(eye),[0.6,0.8,0],'equal answers preserve the direction')
        assert.equal(facingOf(eye)?.frames[0]?.name,t < 2000 ? 'A' : 'B')
    }
    w.move('A',-3,0)
    near(nose(eye),[0.6,0.8,0],'no longer asks A')
    w.move('B',-3,0)
    near(nose(eye),[-0.6,0.8,0],'now asks B')
})

test('a standing direction notices the first nearer binding of an inherited coefficient', () => {
    const w = walk(`let k = 1
as G do
  let needle
  let needle.facing = (k, 4)
  wait 1
  let k = -3
end`)
    const eye = w.point('G').children.get('needle')
    near(nose(eye), [1 / Math.sqrt(17), 4 / Math.sqrt(17), 0], 'inherited')
    w.advance(1000)
    near(nose(eye), [-0.6, 0.8, 0], 'nearer binding')
})
test('a replaced function refreshes its point reading without another declaration of facing', () => {
    const w = walk(`fn aim(x) (x,4)
let A
let eye
let eye.facing = aim(A.x)
wait 1
fn aim(x) (4,x)`)
    w.move('A',3,0)
    near(nose(w.point('eye')),[0.6,0.8,0],'first function')
    w.advance(1000)
    near(nose(w.point('eye')),[0.8,0.6,0],'second function')
})

test('a live point can leave and re-enter its domain, including at the first instant', () => {
    const w = walk('let A\nlet eye\nlet eye.facing = (1/A.x,1)')
    const eye = w.point('eye')
    for (const x of [0,1,0,-1]) {
        w.move('A',x,0)
        if (x === 0) {
            assert.equal(headPoseAt(eye), null)
            assert.ok(facingOf(eye), 'the standing rule remains even when its direction is unmeasured')
        }
        else near(nose(eye),[x*Math.SQRT1_2,Math.SQRT1_2,0],'direction returns with the point')
    }
})

test('a replacement with no positional interpretation releases the previous turn', () => {
    const w = walk(`let A
as A do
  lt 30
end
let k=A.x
let eye
let eye.facing=(k,4)
wait 1
let k=A.heading
as eye do
  lt 90
end`)
    w.advance(1000)
    assert.equal(facingOf(w.point('eye')),undefined)
    assert.deepEqual(w.s.errors,[])
    near(nose(w.point('eye')),[0,1,0],'the new turn belongs to eye')
})

test('a position-only reading can include the very head it directs', () => {
    const w = walk('let eye\nlet eye.facing=(eye.x,eye.y+1)\nas eye do\n  fw 30\nend')
    near(worldOf(w.point('eye')),[0,30,0],'no circular orientation read')
    near(nose(w.point('eye')),[0,1,0],'same direction')
})

test('retiring any expression input releases the head and does not redirect it to a namesake', () => {
    const s = buildWorld({clock:()=>0})
    s.hotSwapChild('u',fork('u','jmpto (3,0)'))
    s.hotSwapChild('v',fork('v','jmpto (0,4)'))
    const h = s.hotSwapChild('host',fork('host','let eye\nlet eye.facing=(u.x,v.y)'))
    s.tick(0)
    const eye = h.children.get('eye')
    near(nose(eye),[0.6,0.8,0],'both inputs')
    s.removeChild('v')
    s.hotSwapChild('v',fork('v','jmpto (0,-4)'))
    s.tick(0)
    assert.equal(facingOf(eye),undefined)
    assert.deepEqual(s.errors,[])
})

test('one turn and a standing direction agree at departure; only the latter follows a hand', () => {
    const w = walk(`let mark
let once
let needle
as mark do
  jmpto (0,80,0)
end
as once do
  faceto mark
end
let needle.facing = mark
let ink = trace needle world`)
    const a = w.point('needle'), b = w.point('mark')
    near(nose(a), nose(w.point('once')), 'same initial direction')
    const before = a.transform.deref()
    w.move('mark', -40, 0)
    toward(a,b)
    near(nose(w.point('once')), [0,1,0], 'faceto is not a subscription')
    assert.equal(read(w.s,'needle'), 270)
    assert.equal(a.transform.deref(), before)
    assert.deepEqual(w.s.readScalar('ink').value.runs, [])
    const revision = w.s.motionRevision
    for (let i = 0; i < 50; i++) toward(a,b)
    assert.equal(w.s.motionRevision, revision)
    w.move('needle', 40, 40)
    toward(a,b)
})

test('a recipe takes a being, and a later declaration redirects just that head', () => {
    const w = walk(`def aim needle mark do
  let needle.facing = mark
end
let north=(0,80)
let east=(80,0)
let A
let B
aim A north
aim B north
wait 1
aim A east`)
    assert.equal(facingOf(w.point('A')).frames[0], w.point('north'))
    w.advance(1000)
    assert.equal(facingOf(w.point('A')).frames[0], w.point('east'))
    assert.equal(facingOf(w.point('B')).frames[0], w.point('north'))
    assert.equal(read(w.s,'A'), 90)
    assert.equal(read(w.s,'B'), 0)
    w.s.removeChild('host')
    assert.equal(w.s.root._facings, null)
})

test('world aim is independent of a tilted birth; a step uses the same direction', () => {
    const w = walk(`let mark=(30,40,120)
rt 30
pitch 52
roll 71
let A
let A.facing=mark
as A do
  fw 13
end`)
    near(worldOf(w.point('A')), [3,4,12], 'one tenth of the way')
    toward(w.point('A'),w.point('mark'))
})
test('the observed pose samples both flights at one time, not the last painted frame', () => {
    const score = `let A
let B
let A.facing = B
let B.facing = A
as A do
  jmpto (0,20,0)
  speed 20
  goto (40,20,0)
end
as B do
  jmpto (50,0,0)
  speed 30
  goto (50,60,0)
end`
    const run = grid => {
        const { point, advance } = walk(score)
        const a = point('A'), b = point('B')
        for (const t of grid) {
            advance(t)
            toward(a,b,t)
            toward(b,a,t)
            near(frameWorldTransform(a,t).position, [t/50,20,0], 'first trip')
            near(frameWorldTransform(b,t).position, [50,0.03*t,0], 'second trip')
        }
        return nose(a, grid.at(-1))
    }
    near(run([1500]), run([5,517,1000,1500]), 'partition independent')
    run([2000])
})

test('a forward step borrows its departure direction once; a second step can choose another', () => {
    const w = walk(`let A
let B
as B do
  jmpto (0,100)
  wait 0.5
  jmpto (100,10)
end
let A.facing = B
as A do
  speed 10
  fw 10
  fw 10
end`)
    w.advance(750)
    near(frameWorldTransform(w.point('A'),750).position,[0,7.5,0],'no pursuit curve')
    toward(w.point('A'),w.point('B'),750)
    w.advance(2000)
    near(worldOf(w.point('A')),[10,10,0],'second departure')
})

const freeSky = `let sky
let eye
fw 100
let distance(eye,sky) = 200
as sky do
  let eye.tilt = 60
  fw 200
end
let eye.facing = sky`

test('without a pole the cone belongs to the walking being, not its original placement', () => {
    const w = walk(freeSky)
    near(worldOf(w.point('sky')), [100,0,0], 'walked from -100')
    near(worldOf(w.point('eye')), [200,0,100*Math.sqrt(3)], 'moving cone')
    toward(w.point('eye'),w.point('sky'))
})
const stillPole = freeSky.replace('let sky', 'let pole=(0,0,0)\nlet sky')
    .replace('  let eye.tilt = 60', '  let tilt(eye,pole) = 60')
function checkSky(w, x, t) {
    const sky = w.point('sky'), eye = w.point('eye')
    const centre = frameWorldTransform(sky, t).position
    const p = frameWorldTransform(eye, t).position
    near(centre, [x,0,0], 'the sky walks from its share of the initial separation')
    const r = Math.hypot(...p)
    assert.ok(Math.abs(2*p[0] - r) < 1e-8, 'same forward half of the birth cone')
    assert.ok(Math.abs(Math.hypot(...p.map((v,i) => v-centre[i])) - 200) < 1e-8, 'live separation')
    return p
}

test('a named pole keeps the original cone while the unpinned sky walks', () => {
    const w = walk(stillPole)
    checkSky(w,100)
    toward(w.point('eye'),w.point('sky'))
    assert.deepEqual(w.s.laws.active().map(l => l.feature).sort(), ['distance','position','tilt'])
    assert.equal(w.s.requestMotion(w.point('sky'),at(90),w.s.motionRevision).kind,'accept')
    checkSky(w,90)
    toward(w.point('eye'),w.point('sky'))
})

test('the paced follower stays on one cone generator, not a chord between two answers', () => {
    const paced = stillPole.replace('  fw 200', '  speed 100\n  fw 200')
    const w = walk(paced)
    for (const t of [0,1,123,517,999,1000,1493,1999,2000]) {
        w.advance(t)
        const p = checkSky(w, t/10 - 100, t)
        if (t === 1000) near(p,[100,0,100*Math.sqrt(3)],'at the apex crossing')
    }
    toward(w.point('eye'),w.point('sky'))
    near(worldOf(w.point('eye')),worldOf(walk(stillPole).point('eye')), 'same endpoint')
})

test('facing distinguishes a failed construction from a missing being', () => {
    const s = buildWorld({ clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', stillPole.replace('let sky', 'let sky\njmpto (0,10)')))
    for (let i = 0; i < 8 && !s.done; i++) s.tick(0)
    const sky = h.children.get('sky')
    assert.ok(sky.unresolved?.reason)
    assert.ok(s.errors[0].message.includes(sky.unresolved.reason))
    assert.match(s.errors[0].message, /sky/)
    assert.doesNotMatch(s.errors[0].message, /reachable/)
})
test('ordinary eye: the sphere and cone locate it; facing moves neither endpoint', () => {
    const { point } = walk(`let sky = (0,0,0)
let eye
let distance(eye,sky) = 200
as sky do
  let eye.tilt = 60
end
let eye.facing = sky`)
    const eye = point('eye'), sky = point('sky')
    near(worldOf(sky),[0,0,0],'fixed sky')
    const [x,y,z] = worldOf(eye)
    near([x,Math.hypot(y,z),0],[100,100*Math.sqrt(3),0],'circle of admissible eyes')
    toward(eye,sky)
})

test('a constrained walker cannot leave its ground to obey facing', () => {
    const w = walk(`let A
let B=(0,100)
let distance(A,B)=100
let A.facing=B
as A do
  fw 20
end`)
    near(worldOf(w.point('A')), [0,0,0], 'the radial command cannot become a tangent')
    toward(w.point('A'), w.point('B'))
})

test('coincidence has no direction, a pole has elevation but no compass bearing', () => {
    const w = walk('let A\nlet B\nlet A.facing=B')
    const a = w.point('A'), b = w.point('B')
    assert.equal(headPoseAt(a), null)
    assert.equal(read(w.s, 'A'), null)
    assert.equal(w.s.requestMotion(b, { ...at(0), position: [0,0,25] }, w.s.motionRevision).kind, 'accept')
    toward(a,b)
    assert.equal(read(w.s,'A'), null)
    assert.equal(read(w.s,'A','elevation'), 90)
    w.move('B', 0, -20)
    assert.equal(read(w.s,'A'), 180)
})

for (const lost of [false, true]) test(`a flying tip remembers a pointer that ${lost ? 'vanishes' : 'turns'} mid-flight`, () => {
    const s = buildWorld({ clock: () => 0 })
    const star = s.ambients.mount('star', { spatial: true })
    star.update(at(0, 10))
    const host = s.hotSwapChild('host', fork('host', `let owl
let owl.facing = star
as owl do
  as tip do
    speed 10
    fw 10
  end
end
wait 2`))
    const advance = t => {
        for (let i = 0; i < 16; i++) {
            s.tick(t)
            if (s.isSettledThrough(t)) return
        }
        assert.fail('did not settle at ' + t)
    }
    advance(500)
    const tip = host.children.get('owl').children.get('tip')
    const before = s.poseAt(tip, 250).position
    near(before, [0, 2.5, 0])
    star.update(lost ? false : at(10, 0))
    advance(1000)
    const past = capturePreviousWalkSpecs(s).find(spec => spec.meta.frameId === tip.id)
    if (lost) {
        assert.equal(past.anchor, null)
        assert.equal(past.epoch.sample(0.25), null)
    } else {
        near(past.epoch.sample(0.25).position, before)
    }
    near(past.epoch.sample(0.75).position, [7.5, 0, 0])
})
test('loss of a pointer sample suspends its expression; unmount releases the relation', () => {
    const s = buildWorld({clock:()=>0})
    const p = s.ambients.mount('pointer',{spatial:true})
    p.update(at(3,4))
    const host = s.hotSwapChild('host',fork('host','let eye\nlet eye.facing=(pointer.y,pointer.x)'))
    s.tick(0)
    const eye = host.children.get('eye')
    near(nose(eye),[0.8,0.6,0],'swap x and y')
    p.update(false)
    s.tick(0)
    assert.equal(headPoseAt(eye),null)
    p.update(at(3,-4))
    s.tick(0)
    near(nose(eye),[-0.8,0.6,0],'resume expression')
    p.unmount()
    assert.equal(facingOf(eye),undefined)
    assert.deepEqual(s.errors,[])
})

test('an absent hand may return; a remounted namesake is not that hand', () => {
    const s = buildWorld({ clock: () => 0 })
    const pointer = s.ambients.mount('pointer', { spatial: true })
    const host = s.hotSwapChild('host', fork('host', 'let needle\nlet needle.facing=pointer'))
    s.tick(0)
    const a = host.children.get('needle')
    assert.equal(headPoseAt(a), null)
    for (const point of [at(0,30), false, at(-50,0)]) {
        pointer.update(point)
        s.tick(0)
        if (point) toward(a,pointer.frame)
        else assert.equal(headPoseAt(a), null)
    }
    pointer.unmount()
    s.ambients.mount('pointer',{ spatial:true }).update(at(0,-20))
    s.tick(0)
    assert.equal(facingOf(a), undefined)
    assert.equal(s.readPlace(['host','needle'], 'heading').kind, 'unsupported')
    assert.deepEqual(s.errors, [])
})

test('retiring the mark returns the right to turn before any namesake arrives', () => {
    const s = buildWorld({ clock: () => 0 })
    s.hotSwapChild('mark', fork('mark', 'jmpto (0,30)'))
    const host = s.hotSwapChild('host', fork('host', `let A
let A.facing = mark
wait 1
as A do
  rt 90
end`))
    s.tick(0)
    const a = host.children.get('A')
    near(nose(a), [0,1,0], 'first mark')
    s.removeChild('mark')
    assert.equal(facingOf(a), undefined)
    s.hotSwapChild('mark', fork('mark', 'jmpto (-30,0)'))
    s.tick(1000)
    near(nose(a), [0,-1,0], 'released performer')
    assert.deepEqual(s.errors, [])
})

test('a landmark can be a construction and its follower can ride another walker', () => {
    const w = walk(`let L
let R
let middle = ((L.x+R.x)/2,(L.y+R.y)/2,0)
as cart do
  as needle do
    jmp 20
  end
  let needle.facing = middle
  wait 1
  turnSpeed 90
  lt 90
end`)
    const a = w.point('cart').children.get('needle')
    w.move('L', 80, 20)
    w.move('R', 20, 80)
    w.advance(0)
    const mark = w.point('middle')
    near(worldOf(mark), [50,50,0], 'construction')
    for (const t of [0,1000,1500,2000]) {
        w.advance(t)
        toward(a,mark,t)
    }
    near(worldOf(a), [0,20,0], 'the cart still carries the follower')
})
test('replaying the owner clears its direction, replaying the performer does not', () => {
    const w = walk(`let A
let B=(0,100)
let A.facing=B
as A do
  fw 5
end
as A do
  fw 5
end`)
    near(worldOf(w.point('A')), [0,10,0], 'two runs')
    const fresh = w.s.hotSwapChild('host', fork('host', 'let A\nlet B=(0,100)'))
    w.advance(0)
    assert.equal(w.s.readPlace(['host','A'],'heading').kind, 'unsupported')
    near(nose(fresh.children.get('A')), [1,0,0], 'no stale direction')
})

test('a scalar or an unprojectable live expression is not silently frozen into a target', () => {
    for (const expr of ['30','(A.x+random,1)','(A.heading+A.x,12)']) {
        const s = buildWorld({clock:()=>0})
        const h = s.hotSwapChild('host',fork('host','let A\nas A do\n  lt 30\nend\nlet eye\nlet eye.facing='+expr))
        s.tick(0)
        assert.match(s.errors[0]?.message ?? '', /facing needs/,expr)
        assert.equal(facingOf(h.children.get('eye')),undefined)
    }
})

test('a standing aim carries a child whether the direction or the child comes first', () => {
    const body = 'as A do\n  as child do\n    fw 5\n  end\nend'
    for (const order of [[body, 'let A.facing=B'], ['let A.facing=B', body]]) {
        const w = walk(['let A', 'let B=(0,30)', ...order].join('\n'))
        const child = w.point('A').children.get('child')
        near(frameWorldTransform(child).position,[0,5,0])
        near(nose(child),[0,1,0])
    }
})

test('a named sheet takes the same departure as a carried sister, not its later directions', () => {
    for (const sheet of ['world','parent','me']) {
        const w = walk(`let stage
jmpto 0 50
let star
home
let stage.facing = star
as stage do
  as oath ${sheet} do
    fw 20
  end
  as tip do
    fw 20
  end
end
as star do
  wait 1
  speed 25
  fw 50
end`)
        const p = (name,t) => frameWorldTransform(w.point('stage').children.get(name),t).position
        near(p('oath',0),[0,20,0])
        near(p('tip',0),[0,20,0])
        w.advance(3000)
        near(p('oath',3000),[0,20,0])
        near(p('tip',3000),[10*Math.SQRT2,10*Math.SQRT2,0])
    }
})
test('competing turns, circular carriage and laws on carried ink refuse', () => {
    for (const [score, message] of [
        ['let A.facing=A', /itself/],
        ['let A.facing=lost', /reachable/],
        ['let A.facing=B\nas A do\n  rt 90\nend', /standing direction/],
        ['as A do\nend\nas B do\nend\nlet A.turn = B.turn\nlet A.facing=B', /linked turn/],
        ['as A do\nend\nas B do\nend\nlet A.facing=B\nlet A.turn = B.turn', /linked turn/],
        ['as A do\n  as child do\n    fw 5\n  end\nend\nlet A.facing=child', /carries/],
        ['let A.facing=B\nas A do\n  as child do\n    fw 5\n  end\nend\nlet child.distance=5', /carried drawing/],
    ]) {
        const s = buildWorld({clock: () => 0})
        s.hotSwapChild('host', fork('host', 'let A\nlet B=(0,30)\n' + score))
        s.tick(0)
        assert.match(s.errors[0]?.message ?? '', message, score)
    }
})
