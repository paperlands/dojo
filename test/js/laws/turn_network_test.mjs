import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { frameWorldTransform, localPoseAt } from '../../../assets/js/turtling/frame_tree.js'
import { buildWorld, fork } from './harness.mjs'
import { walkInside, near, walk } from './walk.mjs'

const page = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const rad = Math.PI/180
const at = (f,t) => frameWorldTransform(f,t).position
const bearing = (f,t,degrees) => near(localPoseAt(f,t).rotation.rotateVec(1,0,0),
    [Math.cos(rad*degrees), Math.sin(rad*degrees), 0], f.name)
const arm = (f,t,degrees) => near(frameWorldTransform(f,t).rotation.rotateVec(1,0,0),
    [Math.cos(rad*degrees), Math.sin(rad*degrees), 0], f.name)

test('three fixed axles: the two meshes reverse twice and the middle tooth count cancels', () => {
    const w = walk(page('gear-train'))
    const [a,b,c] = ['small','large','last'].map(w.point)
    const read = (t, elapsed) => {
        w.advance(t)
        near(at(a,t), [-126,0,0])
        near(at(b,t), [-18,0,0])
        near(at(c,t), [108,0,0])
        bearing(a,t,elapsed*0.072)
        bearing(b,t,-elapsed*0.036)
        bearing(c,t,elapsed*0.048)
    }
    read(713,713)
    const release = w.cut('large',713)
    read(1774,713)
    release({ armed:true })
    read(1775,714)
    assert.equal(a.inFlight.group, c.inFlight.group)
    assert.equal(c.inFlight.t1, 11061)
    read(11061,10000)
    assert.ok(w.s.done)
})

test('a clock defined in reverse dependency order keeps all sixty windings', () => {
    const w = walk(page('one-hour'))
    for (const t of [0,347,3300,7801,12000]) {
        w.advance(t)
        bearing(w.point('second'),t,-1.8*t)
        bearing(w.point('minute'),t,-0.03*t)
        bearing(w.point('hour'),t,-0.0025*t)
    }
    assert.ok(w.s.done)
})

test('an open belt closes on its tangent and gives the two rims equal signed travel', () => {
    const w = walk(page('open-belt'))
    near(at(w.point('belt')), [-96-32/6,32*Math.sqrt(35)/6,0])
    const a = w.point('small'), b = w.point('large')
    assert.equal(a.inFlight.omegaBody[2]*32,b.inFlight.omegaBody[2]*64)
    w.advance(10000)
    assert.ok(w.s.done)
})

test('the carrier moves the planet centre while the two contacts roll without slipping', () => {
    const w = walk(page('fixed-ring'))
    const sun = w.point('sun'), carrier = w.point('carrier'), planet = carrier.children.get('planet')
    const omega = f => f.inFlight.omegaBody[2]
    const v = 90*omega(carrier), spin = omega(planet)+omega(carrier)
    assert.ok(Math.abs(v+30*spin) < 1e-9)
    assert.ok(Math.abs(v-30*spin-60*omega(sun)) < 1e-9)
    for (const t of [619,3000,4600,9821,12000]) {
        w.advance(t)
        const a = t*0.03*rad
        near(at(planet,t), [90*Math.cos(a),90*Math.sin(a),0])
        arm(planet,t,-t*0.09)
    }
})

test('switching inputs adds two digits on a twenty-place dial without resetting it', () => {
    for (const [a,b] of [[7,5],[2,3],[9,9],[0,6]]) {
        const w = walk(page('adding-dials').replace('a = 7','a = '+a).replace('b = 5','b = '+b))
        const crank = w.point('crank')
        w.advance(500*a)
        bearing(crank.children.get('total'),500*a,-18*a)
        w.advance(10000)
        assert.ok(w.s.done)
        near(at(crank.children.get('first'),10000), [-88,65,0])
        near(at(crank.children.get('second'),10000), [88,65,0])
        near(at(crank.children.get('total'),10000), [0,-62,0])
        for (const [name,angle] of [['first',-36*a],['second',-36*b],['total',-18*(a+b)]])
            bearing(crank.children.get(name),10000,angle)
    }
})

test('the differential joins two paths once, preserving their sum and difference at each cut', () => {
    const w = walk(page('differential'))
    const group = w.point('motor').inFlight.group
    assert.equal(group.members.length,5)
    assert.equal(new Set(group.members.map(m => m.target)).size,5)
    for (const t of [713,1279,3001,6500,10000]) {
        w.advance(t)
        for (const [name,ratio] of [['inner',0.5],['outer',1.5],['carrier',1],['spin',0.5]])
            bearing(w.point(name),t,0.072*t*ratio)
        if (t < 10000) w.cut('spin',t)({armed:false})
    }
})

test('the sum of two circular motions makes an ellipse or straight harmonic motion', () => {
    for (const b of [38,82]) {
        const w = walk(page('epicycle').replace('shortArm = 38','shortArm = '+b))
        const tip = w.point('orbit').children.get('wheel').children.get('radius')
        for (const t of [0,513,1701,2905,5901,7000,16000]) {
            w.advance(t)
            const a = 0.045*t*rad
            near(at(tip,t), [(82+b)*Math.cos(a),(82-b)*Math.sin(a),0])
        }
    }
})

test('changing the middle wheel changes its speed and both placements, not the output speed', () => {
    const w = walk(page('gear-train').replace('"large" 24', '"large" 16'))
    w.advance(1000)
    near(at(w.point('large'),1000), [-42,0,0])
    near(at(w.point('last'),1000), [60,0,0])
    bearing(w.point('large'),1000,-54)
    bearing(w.point('last'),1000,48)
})
const source = `as A do
  wait 0.1
  turnSpeed 90
  lt 180
end
as B do
end
as C do
end
`

test('a new sibling equation at a hold acts only on the unpaid turn', () => {
    for (const [edit,b,c] of [['B.turn = -A.turn',-108,0],['C.turn = A.turn',180,144],['B.turn = C.turn',36,0]]) {
        const w = walk(source + 'let B.turn = A.turn\nwait 0.6\nlet ' + edit)
        w.advance(500)
        const release = w.cut('A',500)
        w.advance(900)
        release({ armed:true })
        w.advance(2500)
        bearing(w.point('A'),2500,180)
        bearing(w.point('B'),2500,b)
        bearing(w.point('C'),2500,c)
    }
})

test('sample a scalar occurrence once, before distributing it; cancelled routes cannot drive a joint', () => {
    const rule = 'let B.turn = random*(A.turn-A.turn)'
    assert.equal(printAST(parseProgram(rule)).trim(),rule)
    const w = walk(source + rule + '\nlet C.turn = 3*B.turn')
    w.advance(1100)
    assert.ok(w.point('A').inFlight)
    for (const name of ['B','C']) {
        assert.equal(w.point(name).inFlight,null)
        bearing(w.point(name),1100,0)
    }
})

test('a second independent input cannot take the output from a running or held turn', () => {
    for (const cut of [true,false]) {
        const w = walk(source.replace('as B do','as B do\n  wait 0.7\n  turnSpeed 90\n  lt 180') +
            'let C.turn = (A.turn+B.turn)/2')
        w.advance(500)
        const release = cut && w.cut('A',500)
        w.advance(900)
        assert.match(w.point('B').unresolved.reason, /must finish/)
        if (cut) release({armed:true})
        w.advance(2600)
        bearing(w.point('A'),2600,180)
        bearing(w.point('B'),2600,0)
        bearing(w.point('C'),2600,90)
    }
})

test('a recipe can bind both drawing identities and a numeric ratio', () => {
    const w = walk(source + `def mesh driven driver k do
  let driven.turn = -driver.turn * k
end
mesh B A 0.5
mesh C B 2`)
    w.advance(1100)
    bearing(w.point('A'),1100,90)
    bearing(w.point('B'),1100,-45)
    bearing(w.point('C'),1100,90)
})

test('a rotating relative landmark cannot be certified by its two equal endpoints', () => {
    const w = walk(`as wheel do
  jmpto 2 0 0
  let P
  home
  wait 0.1
  let distance(P,[1,0,0]) = 1
  as hand do
  end
  let hand.turn = -wheel.turn
  turnSpeed 90
  rt 360
end`)
    w.advance(2100)
    assert.match(w.point('wheel').unresolved.reason, /rotating offset/)
    bearing(w.point('wheel'),2100,0)
})

function atRest(s, t) {
    for (let i = 0; i < 20; i++) {
        s.tick(t)
        for (const frame of s.registry.values()) frame.channel.drain()
        if (s.isSettledThrough(t)) return
    }
    assert.fail('scheduler did not settle')
}

test('unlinking a driver does not grant another body the held interval', () => {
    const w = walk(source + `let B.turn=A.turn
def nudge body do
  as body do
    turnSpeed 90
    lt 90
  end
end
wait 0.6
let B.turn=C.turn
nudge A`)
    w.advance(500)
    const release = w.cut('A',500)
    w.advance(900)
    release({ armed: true })
    w.advance(3000)
    assert.match([...w.host.installations.values()][0].frame.unresolved.reason, /already moving/)
    bearing(w.point('A'),3000,180)
    bearing(w.point('B'),3000,36)
})

test('the same hold protects a translating follower that has no turn equation', () => {
    const w = walk(`let A
jmpto -10 0
let B
home
let distance(A,B)=10
as A do
  speed 10
  fw 20
end
wait 0.6
as B do
  fw 5
end`)
    w.advance(500)
    const release = w.cut('A',500)
    const run = w.point('B').run
    atRest(w.s,900)
    assert.equal(w.point('B').run, run)
    assert.match(w.host.notices[0].message, /already moving/)
    release({ armed: true })
    atRest(w.s,3000)
    near(at(w.point('A')), [20,0,0])
    near(at(w.point('B')), [10,0,0])
})
test('a refused summons cannot relocate an axle or erase its paid turn', () => {
    for (const held of [false, true]) for (const name of ['A', 'B']) {
        const s = buildWorld({ clock: () => 0 })
        const host = s.hotSwapChild('host', fork('host', 'jmpto 40 0\n' + source +
            `let B.turn = -A.turn
wait 0.6
jmpto -40 0
as ${name} do
  fw 5
end`), { deferStart: true })
        const advance = t => atRest(s,t)
        advance(0)
        advance(500)
        const A = host.children.get('A'), B = host.children.get('B')
        const release = held && s.defer(A)
        if (held) assert.ok(s.cutEpochAt(A,500))
        advance(900)
        for (const frame of [A,B]) near(at(frame,900),[40,0,0])
        bearing(B,900,held ? -36 : -72)
        if (name === 'B') assert.match(host.notices[0].message, /already moving/)
        if (held) release({ armed: true })
        advance(3000)
        bearing(B,3000,-180)
        near(at(B,3000),[40,0,0])
    }
})
test('a reading follows a finished carried tip, not the chord between its landings', () => {
    for (const pace of ['', 'turnSpeed 90']) for (const cap of ['', 'let Q.y>=-5']) {
        const w = walkInside(`as spear do
  jmp 35
end
wait 0.5
let Q=(spear.x,spear.y,0)
${cap}
let ink=trace Q
wait 0.1
${pace}
rt 180`)
        w.advance(600)
        if (pace) {
            w.advance(1600)
            const line = [...w.point('Q').plots][0].preview(1600)
            if (cap) assert.equal(line, null)
            else near(line.at(-1), [0,-35,0])
        }
        w.advance(2600)
        const runs = [...w.point('Q').plots][0].read().runs
        if (cap) assert.deepEqual(runs.map(r => r.length), [1,1])
        else {
            assert.equal(runs.length, 1)
            assert.ok(runs[0].some(p => p[1] < -34))
            for (const p of runs[0]) assert.ok(Math.abs(Math.hypot(...p)-35) < 1e-8)
        }
        assert.equal(w.point('spear').runIncarnation, 1)
    }
})

test('on an offset axle a full linked turn returns its tip without losing the circle', () => {
    for (const pace of ['', 'turnSpeed 90']) {
        const w = walk(`as motor do
  wait 0.5
  ${pace}
  lt 180
end
jmp 100
as wheel do
  as tip do
    jmp 35
  end
  wait 0.2
  let Q=(tip.x,tip.y,0)
  let ink=trace Q
end
let wheel.turn=2*motor.turn`)
        w.advance(200)
        w.advance(500)
        w.advance(2500)
        const [pencil] = w.point('wheel').children.get('Q').plots
        const [circle] = pencil.read().runs
        assert.ok(circle?.some(p => p[0] < 66))
        for (const [x,y] of circle) assert.ok(Math.abs(Math.hypot(x-100,y)-35) < 1e-8)
        near(circle[0], circle.at(-1))
    }
})
test('a second receiver cannot replace one joint of an active group with an unrelated movement', () => {
    const w = walk(source + `let B.turn = -A.turn
def nudge body do
  as body do
    speed 10
    fw 5
  end
end
wait 0.5
nudge B`)
    w.advance(900)
    assert.equal(w.point('B').inFlight.group,w.point('A').inFlight.group)
    assert.match([...w.host.installations.values()][0].frame.unresolved.reason, /already moving/)
    w.advance(2500)
    near(at(w.point('B')), [0,0,0])
    bearing(w.point('B'),2500,-180)
})

test('a turn equation cannot silently take over an ordinary free point', () => {
    const s = buildWorld()
    s.hotSwapChild('host', fork('host', source + 'let P\nlet P.turn = A.turn'))
    for (let i = 0; i < 10; i++) s.tick(2500)
    assert.match(s.errors[0]?.message, /local drawing/)
})
test('cycle detection is atomic and does not remove the last valid equation', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', source +
        'let B.turn = A.turn\nlet C.turn = B.turn\nlet B.turn = C.turn'))
    for (let i = 0; i < 10; i++) s.tick(2500)
    assert.match(s.errors[0]?.message, /cycle/)
    assert.equal(host.turnLinks.get(host.children.get('B')).get(host.children.get('A')),1)
})

test('my.turn drives a child inside a reusable recipe while parent.turn stays outside local authority', () => {
    const w = walk(`def counter name do
  as name do
    as wrist do
      as spear do
        fw 35
      end
    end
    let wrist.turn = -my.turn
    turnSpeed 90
    rt 90
  end
end
counter "rotor"`)
    w.advance(1200)
    const rotor = w.point('rotor')
    const wrist = rotor.children.get('wrist')
    bearing(rotor, 1200, -90)
    bearing(wrist, 1200, 90)
    arm(wrist, 1200, 0)

    const s = buildWorld()
    s.hotSwapChild('host', fork('host', `as wheel do
  as rim do
    let rim.turn = -parent.turn
  end
end`))
    for (let i = 0; i < 10; i++) s.tick(2500)
    assert.ok(s.errors.length > 0)
})
