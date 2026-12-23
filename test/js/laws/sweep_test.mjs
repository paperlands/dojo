import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, near } from './walk.mjs'
import { resolveBinding } from '../../../assets/js/turtling/scheduler.js'
import { at, worldOf, buildWorld, drive, fork } from './harness.mjs'
import { readFileSync } from 'node:fs'
import { instrument, visits } from '../../../scripts/play/footprints/score.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`,import.meta.url),'utf8')

const path = (w, name = 'ink') => w.s.readScalar(name)?.value
const move = (w, name, x, y = 0) => {
    assert.equal(w.s.requestMotion(w.point(name), at(x,y), w.s.motionRevision, 'world').kind, 'accept')
    w.advance(0)
}

test('two beats at the same crossing, with opposite sideways velocities', t => {
    const score = instrument(rung('orchestra'))
    t.after(score.close)
    const moments = score.runs('moments')
    assert.deepEqual(visits(moments,0,0), [90,270])
    assert.deepEqual(visits(moments,90,0), [0,360])
    assert.deepEqual(visits(moments,90,90), [])
    const played = beat => {
        score.move('beat',beat-180)
        const p = score.point('P')
        near(p, [score.point('A')[0],score.point('B')[1],0])
        near(score.runs('song')[0].at(-1),p)
        return p
    }
    for (const beat of [90,270]) near(played(beat),[0,0,0])
    assert.ok(played(91)[0] < 0 && played(271)[0] > 0)
    const cut = score.runs('song')
    score.move('phase',90)
    near(played(90), [0,-90,0])
    assert.deepEqual(visits(moments,0,0),[90,270])
    assert.deepEqual(visits(score.runs('moments'),0,0),[])
    assert.ok(cut[0].at(-1)[0] > 0)
})

test('the same rails and the same ends can enclose two different parabolas', () => {
    const w = walk(rung('same-rails'))
    for (const [y,height] of [[-125,-40],[-115,0],[-105,40]]) {
        move(w,'hand',0,y)
        near(path(w,'song').runs[0].at(-1),[0,height,0])
        move(w,'hand',80,y)
        const [run] = path(w,'song').runs
        near(run[0],[-80,-80,0])
        near(run.at(-1),[80,80,0])
        for (const [x,v] of run) near([v],[x+height*(1-(x/80)**2)])
    }
})

test('a crossing on the floor is two different heights in the score', () => {
    const w = walk(rung('crossing-in-time'))
    const line = path(w,'song').runs[0], heights = []
    for (let i = 1; i < line.length; i++) {
        const [x,y,z] = line[i-1], [a,b,c] = line[i]
        if (x*a >= 0) continue
        const u = x/(x-a)
        near([y+(b-y)*u],[0])
        heights.push(z+(c-z)*u)
    }
    near(heights,[-30,30])
    assert.ok(path(w,'shadow').runs[0].every(p=>p[2] === -92))
})
test('factoring a path preserves the intersection; naming a cut keeps the old answer', () => {
    const w = walk(`let H
fn level(t) (t,H.y)
let needle = path((10,-15),(10,15))
let drawn = path((0,H.y),(20,H.y))
let ink = path(level,0..20)
let saved = ink.path
let X = intersect(path(level,0..20),needle)
let Y = intersect(ink,needle)
let Z = intersect(drawn,needle)`)
    for (const y of [7,11,-4]) {
        move(w,'H',0,y)
        for (const name of ['X','Y','Z']) near(worldOf(w.point(name)),[10,y,0])
        assert.deepEqual(path(w,'saved').runs,[[[0,0,0],[20,0,0]]])
    }
})

test('one itinerary can run a finite loop and a polygon; a span is continuous', () => {
    const w = walk(rung('five-bells'))
    const [run] = path(w,'heard').runs
    assert.equal(run.length,5)
    assert.ok(path(w,'score').runs[0].some(p=>p[1]>84))
    for (const [i,x] of [85,0,-85,0,85].entries()) {
        w.advance(500*i)
        near(run[i],[x,0,0])
        near(worldOf(w.host),run[i])
    }
})

test('finite traversals keep repeats and order, lift at invalid visits, and map only recorded vertices', () => {
    const w = walk(`fn note(t) (t,1/t)
fn square(p) (p.x,p.x^2)
let ink = path(note,stops(-1,-1,0,1,3,1))
let copy = path(square,ink.path)
let segment = path((-1,0),(1,0))
let chord = path(square,segment)
loop t in stops(3,-4,3) do
  jmp t
end`)
    assert.deepEqual(path(w,'copy').runs,[[[-1,1,0],[-1,1,0]],[[1,1,0],[3,9,0],[1,1,0]]])
    assert.deepEqual(path(w,'chord').runs,[[[-1,1,0],[1,1,0]]])
    near(worldOf(w.host),[2,0,0])
})
test('the same construction answers in world coordinates, whether named or inline', () => {
    const s = buildWorld({ trace:true })
    const host = s.hotSwapChild('host', fork('host',`let H
fn line(t) (t,H.y)
let ink=path(line,0..20)
let rail=path((10,-50),(10,50))
let direct=intersect(path(line,0..20),rail)
let named=intersect(ink,rail)
let literal=path((0,H.y),(20,H.y))`, at(10,30)))
    drive(s)
    for (const y of [30,9]) {
        assert.deepEqual(s.errors,[])
        for (const key of ['direct','named']) near(worldOf(host.children.get(key)),[10,y,0])
        assert.deepEqual(s.readScalar('literal').value.runs,s.readScalar('ink').value.runs)
        s.requestMotion(host.children.get('H'),at(10,9),s.motionRevision,'world')
        drive(s)
    }
})

test('steps and stops count visits, not distinct positions or pencil probes', () => {
    const w = walk(`fn bar(t) (t,0)
let out = path(bar,steps(3..-3,3))
let ink = path(bar,stops())
loop t in steps(7.3..7.3,3) do
  jmp 1
end`)
    assert.deepEqual(path(w,'out').runs[0].map(p=>Math.round(p[0])), [3,1,-1,-3])
    assert.deepEqual(path(w).runs,[])
    near(worldOf(w.host),[4,0,0])
})

test('a changed definition revises a rule even if the starting point is unchanged', () => {
    const w = walk(`fn rule(t) (t,t)
let ink=path(rule,0..10)
fn rule(t) (t,2*t)`)
    near(path(w).runs[0].at(-1),[10,20,0])
})

test('trace watches a participant; only finite visits can execute a loop', () => {
    for (const [source,message] of [
        ['loop t in 0..10 do\n  fw 1\nend',/steps/],
        ['loop t in [1,2] do\n  fw 1\nend',/finite stops/],
        ['let x=0..1..2',/two bounds/],
        ['let x=steps(0..10,0)',/subdivision/],
        ['let x=steps(0..10,1000000000)',/subdivision/],
        ['let x=stops([1,2])',/finite numbers/],
        ['let x=path(none,0..1)',/unary/],
        ['fn bar(t) (t,t)\nlet x=path(bar,[1,2])',/traversal/],
        ['fn bar(t) (t,random)\nlet x=path(bar,0..1)',/deterministic/],
        ['trace (t,t) for t from 0 to 10',/trace needs/],
    ]) {
        const s = buildWorld()
        const host = s.hotSwapChild('host',fork('host',source))
        drive(s)
        assert.match(s.errors[0]?.message ?? '',message,source)
        near(worldOf(host),[0,0,0])
    }
})
test('two voices, one score, no walker: the parameter is lexical and the result ordinary path material', () => {
    const w = walk(`hide
let t = 17
fn east(u) (70*cos(u))
fn north(u) (70*sin(u))
fn duet(t) (east(t), north(t))
let ink = path(duet, 0..360)
let outside = t + 2
let needle = path((0,-80),(0,80))
let cuts = intersect(ink.path,needle.path)`)
    assert.equal(path(w,'outside'),19)
    assert.equal(w.host.children.size,0)
    const [ring] = path(w).runs
    assert.ok(ring.length > 60)
    for (const p of ring) near([Math.hypot(...p)], [70])
    near(ring[0],[70,0,0])
    near(ring.at(-1),ring[0])
    const points = path(w,'cuts').points
    assert.equal(points.length,2)
    assert.ok(points.every(([x,y]) => Math.abs(x)<1e-8 && Math.abs(Math.abs(y)-70)<0.05))
})

test('a stationary decimal parameter has one visit, not interpolation jitter', () => {
    const w = walk('fn line(t) (t,0)\nlet ink=path(line, 7.3..7.3)', { traceMax:1 })
    assert.deepEqual(path(w).runs,[[[7.3,0,0]]])
})

test('two path constructions spend separate place budgets; a saved cut survives overflow', () => {
    const w = walk(`let hand
fn line(t) (t,0)
let base = path(line,0..1)
fn bend(t) (t,hand.x*t*t)
let ink = path(bend,0..1)
let previous = ink.path`, {traceMax:2})
    const old = path(w,'previous')
    assert.deepEqual(old.runs, [[[0,0,0],[1,0,0]]])
    move(w,'hand',4)
    assert.equal(w.s.readScalar('ink').kind,'unsupported')
    assert.deepEqual(path(w,'previous').runs,old.runs)
    move(w,'hand',0)
    assert.deepEqual(path(w).runs,old.runs)
})
test('reverse and zero spans, a reused name and a one-dimensional projection', () => {
    const w = walk(`fn square(u) (u,u*u)
fn axis(u) (u,)
let first = path(square,-3..2)
let ink = path(square,2 .. -3)
let rest = path(square,2..2)
let ray = path(axis,1..2 * 3)`)
    const [back] = path(w).runs
    const [forward] = path(w,'first').runs
    assert.equal(back.length,forward.length)
    for (let i = 0; i < back.length; i++) near(back[i],forward.at(-1-i))
    assert.deepEqual(path(w,'rest').runs,[[[2,4,0]]])
    assert.deepEqual(path(w,'ray').runs,[[[1,0,0],[6,0,0]]])
})

test('a hand revises the score rather than dragging old ink or writing into a saved cut', () => {
    const w = walk(`let hand
let beats=1+hand.y
fn voice(u) (40*sin(beats*u))
fn duet(t) (40*cos(t),voice(t))
let ink = path(duet, 0..(90+hand.x))`)
    const saved = path(w)
    near(saved.runs[0].at(-1),[0,40,0])
    move(w,'hand',270,1)
    const [line] = path(w).runs
    near(line.at(-1),[40,0,0])
    const crossings = line.slice(1).filter(([x],i) => x * line[i][0] < 0)
    assert.equal(crossings.length,2)
    assert.ok(crossings[0][1]*crossings[1][1] > 0)
    near(saved.runs[0].at(-1),[0,40,0])
    move(w,'hand',-90,0)
    assert.deepEqual(path(w).runs,[[[40,0,0]]])
})

test('a pole lifts, a discrete choice visits and a discarded component cannot tear the paper', () => {
    const w = walk(`fn pole(t) (t,1/(t-0.13))
fn stair(t) (t,t//4)
fn flat(t) (t,0,0,1/(t-6))
let ink = path(pole,-1..1)
let steps = path(stair,0..12)
let shadow = path(flat,0..12)`)
    const [left,right] = path(w).runs
    assert.ok(left.every(([x]) => x<0.13) && right.every(([x]) => x>0.13))
    const pieces = path(w,'steps').runs
    assert.deepEqual(pieces.map(r=>r[0][1]),[0,1,2,3])
    for (const piece of pieces) assert.ok(piece.every(p=>p[1]===piece[0][1]))
    assert.deepEqual(path(w,'shadow').runs,[[[0,0,0],[12,0,0]]])
})

test('sweeps sit on a receiving paper; moving it changes fresh readings but not old cuts', () => {
    const w = walk(`jmpto 10 20
let sheet
jmpto 0 0
as player sheet do
  fn line(t) (t,3)
  let ink = path(line,0..25)
end`)
    const ink = () => resolveBinding(w.point('player'),'ink')
    const old = ink()
    assert.deepEqual(old.runs, [[[0,3,0],[25,3,0]]])
    move(w,'sheet',50,25)
    assert.deepEqual(old.runs, [[[0,3,0],[25,3,0]]])
    assert.deepEqual(ink().runs, [[[40,8,0],[65,8,0]]])
    const paper = w.point('sheet')
    assert.equal(paper.papers.size,1)
    w.s.removeChild('host')
    assert.equal(paper.papers.size,0)
})

test('an invalid bound retracts the answer, not the question', () => {
    const w = walk(`let hand
fn diagonal(t) (t,t)
let ink = path(diagonal,0..(1/(1-hand.x)))`)
    const saved = path(w)
    move(w,'hand',1)
    assert.equal(w.s.readScalar('ink').kind,'unsupported')
    move(w,'hand',0)
    assert.deepEqual(path(w).runs,saved.runs)
    move(w,'hand',3)
    assert.deepEqual(path(w).runs,[[[0,0,0],[-0.5,-0.5,0]]])
})
test('a periodic voice cannot vanish by completing whole turns between probes', () => {
    for (const n of [24,48,96,148,192,296]) {
        const w = walk(`fn voice(t) (t,sin(${n}*t))\nlet ink = path(voice,0..360)`)
        const [line] = path(w).runs
        const positive = line.filter(([,y],i) => i && y > 0.9 && line[i-1][1] <= 0.9)
        assert.equal(positive.length, n)
    }
})
test('a rhythm can cross the same place many times without losing its winding', () => {
    for (const turns of [1,2,3,12,24,48]) {
        const w = walk(`fn ring(t) (50*cos(${turns}*t),50*sin(${turns}*t))\nlet ink = path(ring,0..360)`)
        const [ring] = path(w).runs
        let angle = 0
        for (let i=1; i<ring.length; i++) {
            const [x,y] = ring[i-1], [a,b] = ring[i]
            angle += Math.atan2(x*b-y*a,x*a+y*b)
        }
        assert.ok(Math.abs(angle - turns*2*Math.PI) < 1e-8, `${turns}: ${angle}`)
    }
})
