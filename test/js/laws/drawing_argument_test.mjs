import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const mirror = readFileSync(new URL('../../../scripts/play/rungs/mirror.plang', import.meta.url), 'utf8')

function run(source, refused = false) {
    const s = buildWorld({ trace:true, clock:()=>0 })
    const host = s.hotSwapChild('host',fork('host',source))
    drive(s)
    assert.ok(s.done)
    if (!refused) assert.deepEqual(s.errors,[])
    return { s,host }
}

const near = (p,q) => assert.ok(Math.hypot(...p.map((c,i) => c-q[i])) < 1e-8, `${p} ≠ ${q}`)
const stroke = f => (f.batch ?? f.actorState).traceBuilder.materializeRuns()[0]

test('mirror star seats both walks on the caller’s axis and leaves the caller free', () => {
    for (const deg of [0,30,90]) {
        const { host } = run(`lt ${deg}\n` + mirror + 'lt 90\nfw 10')
        const a = deg*Math.PI/180
        const x = Math.cos(a), y = Math.sin(a)
        const front = stroke(host.children.get('original'))
        const back = stroke(host.children.get('reflection'))
        assert.equal(front.length,6)
        assert.equal(back.length,6)
        near(front[0],[100*x,100*y,0])
        near(front[1],[200*x,200*y,0])
        for (const [i,[u,v]] of front.entries()) {
            const d = x*u + y*v
            near(back[i],[2*d*x-u,2*d*y-v,0])
        }
        near(worldOf(host),[100*x-10*y,100*y+10*x,0])
    }
})

test('a bare drawing keeps its definition across forwarding; a quoted name is looked up at use', () => {
    const program = `def mark do
  fw 7
end
def stamp picture do
  def mark do
    fw 21
  end
  picture
end
def pass item do
  stamp item
end
`
    near(worldOf(run(program+'pass mark').host),[7,0,0])
    near(worldOf(run(program+'pass "mark"').host),[21,0,0])
})

test('calling a drawing is distinct from passing it, including inside a new actor', () => {
    const { host } = run(`def arm n do
  fw n
end
def twice path do
  as pen do
    path 3
    lt 90
    path 4
  end
end
jmp 10
twice arm`)
    near(worldOf(host),[10,0,0])
    near(worldOf(host.children.get('pen')),[13,4,0])
})

test('turning the mirror moves both walks around the same hinge without reintroducing star', () => {
    const { s,host } = run(mirror.replace('mirror star', `def turnMirror drawing angle do
  lt angle
  mirror drawing
end
let hand
let pair = turnMirror star hand.x-100`))
    const { hand, pair } = Object.fromEntries(host.children)
    let time = 50000
    for (const degrees of [30,90,0]) {
        assert.equal(s.requestMotion(hand,at(100+degrees),s.motionRevision,'world').kind,'accept')
        s.tick(time += 1000)
        drive(s)
        assert.deepEqual(s.errors,[])
        assert.ok(s.done)
        const angle = degrees*Math.PI/180
        for (const name of ['original','reflection']) {
            const trace = stroke(pair.children.get(name))
            near(trace[0],[100,0,0])
            near(trace[1],[100+100*Math.cos(angle),100*Math.sin(angle),0])
        }
    }
})
test('a living figure holds the drawing and refreshes its other input', () => {
    const { s,host } = run(`def mirror pen size do
  let front = pen size
  roll 180
  let back = pen size
  roll 180
end

def arm size do
  fw size
  lt 90
  fw size/2
end

let hand
jmp 100
let pair = mirror arm hand.x+10`)
    const hand = host.children.get('hand'), pair = host.children.get('pair')
    let time = 50000
    for (const x of [0,5,20,-5,0]) {
        assert.equal(s.requestMotion(hand,at(x),s.motionRevision,'world').kind,'accept')
        do { s.tick(time += 1000) } while (!s.done && time < 150000)
        assert.ok(s.done)
        assert.deepEqual(s.errors,[])
        assert.equal(host.children.get('pair'),pair)
        const size = x+10
        near(worldOf(pair.children.get('front')),[100+size,size/2,0])
        near(worldOf(pair.children.get('back')),[100+size,-size/2,0])
    }
})

test('a scalar, a being and a number function keep their existing readings', () => {
    const prefix = `def dot do
  fw 99
end
def use n do
  fw n
end
`
    near(worldOf(run(prefix+'let dot = 11\nuse dot').host),[11,0,0])
    near(worldOf(run(prefix+'fn dot 12\nuse dot').host),[12,0,0])
    near(worldOf(run(prefix+`def visit who do
  goto who
end
jmp 8
let dot
jmp 3
visit dot`).host),[8,0,0])
})

test('a supplied drawing is not a receiver or an invented ambient name', () => {
    const { s,host } = run(`def petal do
  fw 3
end
def place p do
  as p do
    fw 22
  end
end
place petal`,true)
    assert.match(s.errors[0].message,/petal is a drawing, not a receiver/)
    assert.equal(host.children.size,0)
})
test('a drawing does not weaken finite inputs or bypass the callee’s arity', () => {
    const prefix = `def petal do
  fw 50
end
def apply picture do
  `
    for (const [body,message] of [['picture 20',/takes 0 arguments/],['fw picture',/petal is a drawing/]]) {
        const { s,host } = run(prefix+body+'\nend\napply petal',true)
        assert.match(s.errors[0].message,message)
        near(worldOf(host),[0,0,0])
    }
    assert.match(run('def petal do\nfw 1\nend\nfw petal',true).s.errors[0].message,/Undefined variable: petal/)
})
