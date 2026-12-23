import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk, near } from './walk.mjs'
import { at, buildWorld, fork, worldOf } from './harness.mjs'
import { parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { frameWorldTransform as pose } from '../../../assets/js/turtling/frame_tree.js'
import { forwardOf } from '../../../assets/js/turtling/laws/relations.js'
import { dot, sub, len, unit } from '../../../assets/js/turtling/laws/vec3.js'

const score = readFileSync(new URL('../../../scripts/play/rungs/living-sky.plang', import.meta.url), 'utf8')
const setup = `let sky
let eye
let distance(eye,sky) = 200
let tilt(eye,sky) = 60
let eye.facing = sky`

function measure(w, t, tilt = 60, distance = 200) {
    const sky = pose(w.point('sky'), t), eye = pose(w.point('eye'), t)
    const offset = sub(eye.position, sky.position)
    const cosine = dot(unit(offset), forwardOf(sky.rotation))
    assert.ok(Math.abs(len(offset) - distance) < 1e-8, `distance at ${t}`)
    assert.ok(Math.abs(cosine - Math.cos(tilt * Math.PI / 180)) < 1e-8, `tilt at ${t}`)
    near(forwardOf(eye.rotation), unit(sub(sky.position, eye.position)), `facing at ${t}`)
    return offset
}

test('the explicit spelling accepts two named beings and an angle expression', () => {
    const src = 'let tilt(eye, "north star")=30+30'
    const [law] = parseProgram(src)
    assert.equal(law.type, 'Law')
    assert.deepEqual(law.meta.subjects, ['eye','"north star"'])
    assert.equal(printAST([law]), src)
    for (const bad of ['tilt(A)', 'tilt(A,B,C)', 'tilt(1,A)', 'tilt(A,(0,0))', 'tilt(A,B)+1'])
        assert.equal(parseProgram(`let ${bad} = 60`)[0].type, 'Error', bad)
})

test('sky moves, turns, moves: one local separation at every exposure including mid-turn', () => {
    const w = walk(score)
    for (const t of [0,130,1700,2000,2199,2500,2999,3000,3341,4999,5000]) {
        w.advance(t)
        const angle = Math.min(1,Math.max(0,(t-2000)/1000))*Math.PI/2
        near(measure(w,t), [100*Math.cos(angle),100*Math.sin(angle),100*Math.sqrt(3)], 'carried offset')
    }
    near(worldOf(w.point('sky')), [100,200,0], 'sky travelled both legs')
    assert.equal(w.point('eye').isLens, false)
    const [run] = w.s.readScalar('orbit').value.runs
    assert.ok(run.length > 10)
    for (const [x,y] of run.slice(1,-1)) assert.ok(Math.abs(Math.hypot(x-100,y)-100) < 1e-8)
})

test('an ambient and an explicit reference agree given the same starting places', () => {
    const start = 'let sky\njmp 200\nlet eye\nlet eye.facing = sky\n'
    const body = '  fw 50\n  pitch 30\n  lt 90\n  fw 80\nend'
    const explicit = walk(start + 'let distance(eye,sky)=200\nlet tilt(eye,sky)=60\nas sky do\n' + body)
    const ambient = walk(start + 'as sky do\n  let eye.distance = 200\n  let eye.tilt = 60\n' + body)
    for (const name of ['eye','sky']) near(worldOf(explicit.point(name)),worldOf(ambient.point(name)), name)
    for (const w of [explicit,ambient]) {
        const law = w.s.laws.active().find(l => l.feature === 'tilt')
        assert.equal(law.frame,w.point('sky').id)
        assert.equal(law.scope,w === explicit ? w.host.id : w.point('sky').id)
        measure(w)
    }
})

test('a tilted pair may acquire its distance later, without freezing either end', () => {
    const w = walk('let sky\nlet eye\nlet tilt(eye,sky)=60\nlet distance(eye,sky)=200\nlet eye.facing=sky')
    measure(w)
    for (const [x,y] of [[15,30],[60,50],[-30,30]]) {
        assert.equal(w.s.requestMotion(w.point('sky'), at(x,y),w.s.motionRevision,'world').kind, 'accept')
        near(worldOf(w.point('sky')), [x,y,0], 'unfixed centre')
        measure(w)
    }
})

test('showing the follower does not pin either end, and the hand can spend the remaining angle', () => {
    const w = walk(score)
    w.advance(5000)
    const sky = w.point('sky'), eye = w.point('eye')
    const move = (frame, position) => {
        const request = { ...frame.transform.deref(), position }
        assert.equal(w.s.requestMotion(frame, request, w.s.motionRevision).kind, 'accept')
    }
    move(sky,[140,180,0])
    near(worldOf(sky),[140,180,0],'hand moves the reference')
    measure(w)
    move(eye,[140-100*Math.sqrt(3),280,0])
    near(worldOf(sky),[140,180,0],'the reference did not follow the eye')
    near(measure(w),[-100*Math.sqrt(3),100,0],'another point on the circle')
})

test('a driven revision reads the retained axis after it has turned', () => {
    for (const [from,to,angle,radius] of [['60','60+knob.x',70,200],['200','200+knob.x',60,210]]) {
        const w = walk('let knob\n' + setup.replace(from,to) + '\nas sky do\n  lt 90\nend')
        w.move('knob',10,0)
        w.advance(0)
        measure(w,0,angle,radius)
        assert.equal(w.s.laws.active().length,2)
    }
})
test('a full turn has a circular passage even though its endpoints agree', () => {
    for (const pace of ['', '  turnSpeed 90']) {
        const w = walk(`${setup}\nlet ink = trace eye world\nas sky do\n${pace}\n  lt 720\nend`)
        w.advance(8000)
        const [run] = w.s.readScalar('ink').value.runs
        let angle = 0
        for (let i = 1; i < run.length; i++) {
            const [x,y] = run[i-1], [u,v] = run[i]
            angle += Math.atan2((x+100)*v-y*(u+100), (x+100)*(u+100)+y*v)
        }
        assert.ok(Math.abs(angle - 4*Math.PI) < 1e-8)
        measure(w)
    }
})

test('the current actor has a live pose before its first wait', () => {
    const w = walk('let A\njmpto (10,20,0)\nlt 90\nlet A.distance = 50\nlet A.tilt = 0')
    const offset = sub(worldOf(w.point('A')), worldOf(w.host))
    assert.ok(Math.abs(len(offset)-50) < 1e-8)
    assert.ok(Math.abs(Math.abs(offset[1])-50) < 1e-8)
})

test('a named recipe retains the supplied frame; replaying its body leaves the outer law intact', () => {
    const w = walk(`def aim a b do
  let tilt(a,b) = 60
end
let sky
let eye
let distance(eye,sky)=200
aim eye sky
let eye.facing=sky
as sky do
  fw 30
end
as sky do
  lt 90
end`)
    measure(w)
    near(worldOf(w.point('sky')), [-70,0,0], 'second run turns from the first')
    assert.equal(w.s.laws.active().filter(l => l.feature === 'tilt').length,1)
})

test('an accepted turn cannot leave a pinned tilt between identical endpoints', () => {
    for (const command of ['lt 180','lt 360','lt 720','pitch 360','roll 360']) {
        const w = walk(`let sky
let eye = (200,0,0)
let tilt(eye,sky) = 0
as sky do
  turnSpeed 90
  ${command}
end`)
        const sky = w.point('sky')
        const rolls = command.startsWith('roll')
        assert.equal(w.s.root._lastAttempt.verdict === 'accept', rolls, command)
        w.advance(1000)
        near(forwardOf(pose(sky,1000).rotation), [1,0,0], command)
        assert.equal(Boolean(sky.inFlight), rolls)
    }
})

test('an eye on the spin axis stays fixed: the turn itself is not forbidden', () => {
    const w = walk('let sky\nlet eye=(0,0,100)\nlet tilt(eye,sky)=90\nas sky do\n  turnSpeed 90\n  lt 360\nend')
    assert.equal(w.s.root._lastAttempt.verdict, 'accept')
    w.advance(1000)
    near(forwardOf(pose(w.point('sky'),1000).rotation),[0,1,0],'quarter turn')
    near(worldOf(w.point('eye')),[0,0,100],'fixed point on the axis')
})

test('a coordinate at the returns of a double turn cannot hide the intervening excursion', () => {
    const w = walk(setup + '\nlet eye.y=0\nas sky do\n  turnSpeed 90\n  lt 720\nend')
    assert.notEqual(w.s.root._lastAttempt.verdict,'accept')
    assert.ok(!w.point('sky').inFlight && !w.point('eye').inFlight)
    near(measure(w),[100,0,100*Math.sqrt(3)],'no partial turn')
})

test('roll changes no axis: a coordinate through the eye need not oppose it', () => {
    const w = walk(setup + '\nlet eye.y=0\nas sky do\n  roll 90\nend')
    assert.equal(w.s.root._lastAttempt.verdict, 'accept')
    near(measure(w),[100,0,100*Math.sqrt(3)],'eye stays')
    near(pose(w.point('sky')).rotation.rotateVec(0,1,0),[0,0,1],'sky rolled')
})

test('a translation composes radial and local offsets without choosing one for the whole tree', () => {
    for (const mask of [0,1,2,3]) {
        const w = walk(`let sky
let eye
let distance(eye,sky)=200
let other
let distance(other,sky)=70
${mask & 1 ? 'let tilt(eye,sky)=0' : ''}
${mask & 2 ? 'let tilt(other,sky)=0' : ''}
let sky.z=0
let eye.z=0
as sky do
  speed 10
  fw 20
end`)
        for (const t of [0,1000,2000]) {
            w.advance(t)
            const at = name => pose(w.point(name),t).position
            near(at('sky'),[-100+t/100,0,0],`driver, mask ${mask}`)
            near(at('eye'),[100+t/100,0,0],`eye, mask ${mask}`)
            near(at('other'),[-30+t/100,0,0],`second follower, mask ${mask}`)
        }
    }
})

test('a radial follower can itself follow an orbiting point, not its chord', () => {
    const w = walk(setup + '\nlet P\nlet distance(P,eye)=70\nas sky do\n  turnSpeed 90\n  lt 360\nend')
    for (const t of [0,510,1000,2247,3600,4000]) {
        w.advance(t)
        const angle = t*Math.PI/2000
        near(measure(w,t),[100*Math.cos(angle),100*Math.sin(angle),100*Math.sqrt(3)],'orbit')
        const d = sub(pose(w.point('P'),t).position,pose(w.point('eye'),t).position)
        assert.ok(Math.abs(len(d)-70)<1e-8)
    }
})

test('showing a point is not a position hold, with or without tilt', () => {
    for (const style of ['show 10', 'hide', 'beColour coral\n  bold 2\n  show 8']) {
        for (const law of ['', 'let tilt(eye,sky)=0']) {
            const w = walk(`let sky
let eye
as eye do
  ${style}
end
let distance(eye,sky)=200
${law}
as sky do
  fw 20
end`)
            near(worldOf(w.point('sky')),[-80,0,0],'driver')
            near(worldOf(w.point('eye')),[120,0,0],'visible or hidden follower')
        }
    }
})

test('an empty first performance neither removes a participant nor creates a direction', () => {
    for (const [before,after] of [['',''],['as sky do\nend\n',''],['','as sky do\nend\n']]) {
        const w = walk('rt 90\nlet sky\nlet eye\n' + before +
            'let distance(eye,sky)=200\nlet tilt(eye,sky)=60\n' + after)
        assert.equal(w.s.laws.active().length,2)
        assert.equal(w.s.readPlace(['host','sky'],'heading').value,180)
        near(forwardOf(pose(w.point('sky')).rotation),[0,-1,0],'inherited axis')
    }
})

test('missing, self and indirectly driven axes cannot install a partial relation', () => {
    for (const source of ['let tilt(eye,missing)=30', 'let tilt(eye,eye)=30',
        'let sky.facing=eye\nlet tilt(eye,sky)=30']) {
        const s = buildWorld({clock: () => 0})
        s.hotSwapChild('host', fork('host', 'let sky\nlet eye\n'+source))
        s.tick(0)
        assert.equal(s.laws.active().length, 0)
        assert.match(s.errors[0]?.message ?? '', /reference|tilt/)
    }
})
