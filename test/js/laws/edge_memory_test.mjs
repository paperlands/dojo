import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'
import { walk } from './walk.mjs'

const score = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`,import.meta.url),'utf8')
const square = score('fold-the-square'), arrow = score('returning-arrow')
const sub = (a,b) => a.map((x,i)=>x-b[i])
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0)
const length = v => Math.hypot(...v)
const near = (p,q) => assert.ok(length(sub(p,q))<1e-8,`${p} ≠ ${q}`)

function checkPartition(points,first,last,apex) {
    const a = points[first], b = points[last]
    const ab = sub(b,a), ac = sub(apex,a)
    assert.ok(Math.abs(dot(ac,sub(apex,b)))<1e-7)
    if (last-first===1) return
    const middle = (first+last)/2
    near(points[middle],apex)
    const t = dot(ac,ab)/dot(ab,ab)
    assert.ok(t>0 && t<1)
    const foot = a.map((x,i)=>x+t*ab[i])
    checkPartition(points,first,middle,foot)
    checkPartition(points,middle,last,foot)
}

test('two half walks partition a rectangle; every child inherits the true altitude foot', () => {
    const w = instrument(square)
    for (const [x,y] of [[0,120],[72,96],[-96,72],[0,120]]) {
        w.move({C:[x,y]})
        const [top] = w.runs('top'), [bottom] = w.runs('bottom')
        assert.equal(top.length,257)
        assert.equal(bottom.length,top.length)
        near(top[0],[-120,0,0])
        near(top.at(-1),[120,0,0])
        checkPartition(top,0,256,[x,y,0])
        for (const [i,p] of top.entries()) near(bottom[i],p.map(v=>-v))
        const factor = Math.sqrt((120+Math.abs(x))/240)
        const longest = Math.max(...top.slice(1).map((p,i)=>length(sub(p,top[i]))))
        assert.ok(Math.abs(longest-240*factor**8)<1e-8)
    }
})

test('refinement commutes with one more generation, without folding across a lift', () => {
    const w = instrument(square+`
def split do
  path (-40,10) (-10,50)
  path (20,30) (20,30) (20,70)
end
let seed = split
let shallow = weave seed.path 0.8 0.4 1
let again = weave shallow.path 0.8 -0.4 2
let direct = weave seed.path 0.8 0.4 3`)
    const result = w.runs('again')
    assert.deepEqual(result.map(run=>run.length),[9,17])
    for (const [i,run] of w.runs('direct').entries()) run.forEach((p,j)=>near(result[i][j],p))
    near(result[0][8],[-10,50,0])
    near(result[1][0],[20,30,0])
    near(result[1][8],[20,30,0])
})

test('transport preserves tangency and length; the return angle follows the signed area on the unit sphere', () => {
    const w = instrument(arrow+`
let spoke = path((0,0,90),(0,12,90))
let other = act(arrows.g,spoke,(0,0,90))
let twice = act(arrows.g*arrows.g,start,(0,0,90))
let back = act(inverse(arrows.g),finish,(0,0,90))`)
    for (const degrees of [90,0,30,37,-90,113]) {
        const theta = degrees*Math.PI/180, u = [Math.cos(theta),Math.sin(theta),0]
        w.move({hand:u.map(x=>90*x)})
        const [route] = w.runs('route'), arrows = w.runs('arrows')
        assert.equal(route.length,25)
        assert.equal(arrows.length,route.length)
        near(route[0],route.at(-1))
        for (const [i,[base,tip]] of arrows.entries()) {
            near(base,route[i])
            const v = sub(tip,base)
            assert.ok(Math.abs(length(base)-90)<1e-9)
            assert.ok(Math.abs(length(v)-22)<1e-9)
            assert.ok(Math.abs(dot(base,v))<1e-8)
        }
        near(sub(arrows.at(-1)[1],arrows.at(-1)[0]),u.map(x=>22*x))
        near(w.runs('finish')[0][1],[44*u[0],44*u[1],90])
        for (const [name,n] of [['seed',0],['once',1],['double',2],['reverse',-1]]) {
            near(w.runs(name)[0][3],[192+75*Math.cos(n*theta),75*Math.sin(n*theta),0])
        }
        near(w.runs('other')[0][1],[-12*u[1],12*u[0],90])
        near(w.runs('twice')[0][1],[44*Math.cos(2*theta),44*Math.sin(2*theta),90])
        w.runs('start')[0].forEach((p,i)=>near(w.runs('back')[0][i],p))
    }
})

test('subdivision leaves the return alone; reversing unwinds it, lifting starts afresh', () => {
    const w = instrument(arrow+`
def routePair do
  path (0,0,90) (90,0,0) (0,90,0) (0,0,90) (0,90,0) (90,0,0) (0,0,90)
  path (0,0,90) (90,0,0) (0,90,0) (0,0,90)
  path (0,0,90) (0,90,0) (90,0,0) (0,0,90)
end
let trips = routePair
let result = brush trips.path nib`)
    const arrows = w.runs('result')
    near(arrows[3][1],w.runs('arrows').at(-1)[1])
    near(arrows[6][1],[22,0,90])
    near(arrows[10][1],[0,22,90])
    near(arrows[11][1],[22,0,90])
    near(arrows[14][1],[0,-22,90])
})

test('one journey carries any nib; the last action, the printed runs and the edge count are different readings', () => {
    const w = instrument(arrow+`
def fork do
  path (0,0,90) (4,0,90)
  path (0,2,90) (0,5,90)
end
let forked = fork
let marks = brush route.path forked.path
let after = arrows.carry(forked.path)
let again = marks.carry(start)
let tally = path((0,0),(arrows.edges,marks.edges))
let open = brush path((0,0,90),(90,0,0)) nib
let tip = open.carry(start)
let still = brush path((0,0,90)) nib
let plain = still.carry(start)`)
    near(w.runs('tip')[0][1],[90,0,-44])
    assert.deepEqual(w.runs('plain'),w.runs('start'))
    for (const [x,y] of [[0,90],[90,0],[54,72],[0,-90]]) {
        w.move({hand:[x,y,0]})
        const marks = w.runs('marks')
        assert.equal(marks.length,50)
        assert.ok(marks.every(run=>run.length===2))
        near(w.runs('tally')[0][1],[24,24,0])
        assert.deepEqual(w.runs('after'),marks.slice(-2))
        assert.deepEqual(w.runs('again'),w.runs('finish'))
        near(w.runs('finish')[0][1],[44*x/90,44*y/90,90])
    }
})

test('take away the printing and the journey still acts on another drawing', () => {
    const w = instrument(arrow.replace('    path act(g,nib)',''))
    assert.deepEqual(w.runs('arrows'),[])
    near(w.runs('finish')[0][1],[0,44,90])
    w.move({hand:[54,72]})
    near(w.runs('finish')[0][1],[26.4,35.2,90])
    near(w.runs('once')[0][3],[237,60,0])
})
test('a rule captures the value at its definition, not the last write in the walk', () => {
    const w = instrument(`hide
def brush ink do
  hide
  fn g 1
  fn before(shape) act(g,shape)
  loop p in ink do
    fn g p*g
  end
  fn after(shape) act(g,shape)
end
let turns = brush path((1,0),(1,1))
let mark = path((1,0),(2,0))
let first = turns.before(mark)
let last = turns.after(mark)
let direct = act(turns.g,mark)`)
    assert.deepEqual(w.runs('first'),w.runs('mark'))
    assert.deepEqual(w.runs('last'),[[[0,1,0],[0,2,0]]])
    assert.deepEqual(w.runs('direct'),w.runs('last'))
})

test('a single change crosses one path and one definition once, by value or by named walk', () => {
    const w = walk(`hide
let hand

def line k do
  hide
  path (0,0) (k,0)
end

def journey ink do
  hide
  loop p in ink do
    fn g p.x
  end
  fn carry(s) g*s
end

def read trip do
  line trip.carry(2)+trip.g
end

def ignore trip do
  line 5
end

let road = line hand.x
let trip = journey road.path
let scalar = line trip.g
let rule = line trip.carry(2)
let both = read trip
let idle = ignore trip`, {trace:true})
    const runs = name => w.point(name).runIncarnation
    for (const [i,x] of [0,20,35,0].entries()) {
        w.move('hand',x,0)
        w.advance(0)
        for (const name of ['road','trip','scalar','rule','both']) assert.equal(runs(name),i+1,name)
        assert.equal(runs('idle'),1)
        for (const [name,n] of [['scalar',1],['rule',2],['both',3]]) {
            near(w.s.readPlace(['host',name],'path').value.runs[0][1],[n*x,0,0])
        }
    }
})

test('a word of mirrors and its reverse undo each other; a recursive reader follows the named word', () => {
    const w = instrument(score('two-mirrors')+`
let undo = ba.carry(forward)
let direct = act(ab.g,leaf)`)
    for (const degrees of [45,15,30,0,-22.5,90,17]) {
        const t = degrees*Math.PI/180
        w.move({hand:[60*Math.SQRT2*Math.cos(t),60*Math.SQRT2*Math.sin(t)]})
        assert.deepEqual(w.runs('ab'),[])
        assert.deepEqual(w.runs('ba'),[])
        assert.deepEqual(w.runs('direct'),w.runs('forward'))
        const [leaf] = w.runs('leaf')
        w.runs('undo')[0].forEach((p,i)=>near(p,leaf[i]))
        const tip = (i,x=0) => [x+77*Math.cos(2*i*t),77*Math.sin(2*i*t),0]
        near(w.runs('forward')[0][2],tip(1))
        near(w.runs('reverse')[0][2],tip(-1))
        const wheel = w.runs('wheel')
        assert.equal(wheel.length,12)
        wheel.forEach((petal,i)=>near(petal[2],tip(i,200)))
    }
})
test('perpendicular mirrors give opposite products but the same half-turn', () => {
    const w = walk(score('two-mirrors').replace('jmpto 60 60','jmpto 0 (60*sqrt(2))')+`
let left = ab.g
let right = ba.g`, {trace:true})
    const coefficients = name => w.s.readScalar(name).value.coefficients
    assert.ok(length(coefficients('left'))>0)
    near(coefficients('left'),coefficients('right').map(x=>-x))
    const points = name => w.s.readScalar(name).value.runs[0]
    points('leaf').forEach(([x,y],i)=>{
        near(points('forward')[i],[-x,-y,0])
        near(points('reverse')[i],[-x,-y,0])
    })
})
test('a constructed path stays live across a walk call; a retained cut or sampled path stays held', () => {
    const w = instrument(`hide
jmpto 10 0
let hand
jmpto 0 0

def mirror xshift do
  hide
  fn image(ink) flip([1,0],ink,(xshift,0))
  fn roll(ink) flip([1,0],ink,(xshift+random,0))
  fn same(ink) ink
  fn stroke path((xshift,0),(xshift,10))
  path (xshift,0) (xshift,10)
end

let glass = mirror hand.x
let wing = path((0,0),(2,0))
let computed = glass.image(wing)
let held = glass.path
let nested = glass.same(glass.path)
let authored = glass.stroke
let direct = flip([1,0],wing,(hand.x,0))
let dice = flip([0,1],glass.roll(wing))`)
    const rolled = w.runs('dice')
    for (const x of [10,25,-10]) {
        w.move({hand:[x,0]})
        assert.deepEqual(w.runs('computed'),w.runs('direct'))
        near(w.runs('computed')[0][0],[2*x,0,0])
        near(w.runs('authored')[0][0],[x,0,0])
        near(w.runs('held')[0][0],[10,0,0])
        assert.deepEqual(w.runs('held'),w.runs('nested'))
        assert.deepEqual(w.runs('dice'),rolled)
    }
})
