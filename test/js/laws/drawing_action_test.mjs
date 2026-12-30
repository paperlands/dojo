import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from './walk.mjs'
import { worldOf } from './harness.mjs'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'

const square = readFileSync(new URL('../../../scripts/play/rungs/square-mirror.plang', import.meta.url),'utf8')
const play = source => {
    const w = walk(source,{trace:true})
    const runs = name => w.s.readScalar(name,'host').value.runs
    return { ...w, runs }
}

const mirrors = readFileSync(new URL('../../../scripts/play/rungs/point-mirror.plang', import.meta.url),'utf8')

test('a lamp casts a living shadow; a second cast fixes it instead of bringing depth back', () => {
    const score = readFileSync(new URL('../../../scripts/play/rungs/cast-shadow.plang', import.meta.url),'utf8')
    const w = play(score + `let flat = cast(lamp,shadow)
let P = (20,10,100)
let Q = cast(lamp,P)
let halfway = cast(lamp,world,(0,0,50))`)
    const check = expected => {
        assert.deepEqual(w.runs('shadow'), [expected])
        assert.deepEqual(w.runs('flat'), [expected])
        assert.deepEqual(worldOf(w.point('Q')), expected[0])
    }
    check([[40,20,0],[160,20,0],[160,-40,0]])
    assert.deepEqual(w.runs('halfway'), [[[30,15,50],[120,15,50],[120,-30,50]]])
    w.move('lamp',15,20)
    w.advance(0)
    check([[25,0,0],[145,0,0],[145,-60,0]])
})

test('a direction casts parallel strokes, a normal flips them, and both respect pen lifts', () => {
    const w = play(`as dart do
  jmpto 2 1 4
  fw 3
  jmp 1
  fw 2
end
let shadow = cast([1,0,-1],dart)
let twin = flip([1,0],shadow,(1,0))
let back = flip([1,0],twin,(1,0))
let wall = cast((10,0,0),dart,(0,0,0),[1,0,0])`)
    assert.deepEqual(w.runs('shadow'), [[[6,1,0],[9,1,0]],[[10,1,0],[12,1,0]]])
    assert.deepEqual(w.runs('twin'), [[[-4,1,0],[-7,1,0]],[[-8,1,0],[-10,1,0]]])
    assert.deepEqual(w.runs('back'), w.runs('shadow'))
    assert.deepEqual(w.runs('wall')[0][1], [0,2,8])
})
test('two free points: a sum locates the mirror, a product moves the walk', () => {
    const w = play(mirrors + `let step = B*A
let twice = flip(B,twin)
let direct = act(step,world)
let inline = act(A+B,world)
let back = act(inverse(step),echo)
let reflected = act(M,A)
let reverse = act(A*B,world)`)
    const original = [[[0,0,0],[60,0,0],[60,-30,0]]]
    const check = () => {
        const a = worldOf(w.point('A')), b = worldOf(w.point('B'))
        const delta = b.map((v,i) => 2*(v-a[i]))
        assert.deepEqual(worldOf(w.point('M')), a.map((v,i) => (v+b[i])/2))
        assert.deepEqual(worldOf(w.point('reflected')), b)
        assert.deepEqual(w.runs('inline'), w.runs('middle'))
        assert.deepEqual(w.runs('twice'), w.runs('echo'))
        assert.deepEqual(w.runs('direct'), w.runs('echo'))
        assert.deepEqual(w.runs('back'), original)
        assert.deepEqual(w.runs('echo')[0][0], delta)
        assert.deepEqual(w.runs('reverse')[0][0], delta.map(d => 0-d))
        assert.deepEqual(w.s.errors, [])
    }
    check()
    w.move('A',12,15)
    w.advance(0)
    assert.deepEqual(w.runs('twin'), [[[24,30,0],[-36,30,0],[-36,60,0]]])
    check()
    w.move('B',-48,15)
    w.advance(0)
    assert.deepEqual(w.runs('echo'), original)
    check()
})

test('a point acts on a broken spatial drawing through a formal without losing depth or pen lifts', () => {
    const w = play(`fn flip(a,p) act(a,p)
let A = (1,2,3)
as dart do
  fw 20
  jmp 7
  fw 5
end
let twin = flip(A,dart)
let back = act(inverse(A),twin)`)
    assert.deepEqual(w.runs('twin'), [[[2,4,6],[-18,4,6]],[[-25,4,6],[-30,4,6]]])
    assert.deepEqual(w.runs('back'), w.s.readPlace(['host','dart'],'path').value.runs)
})
test('a vector is the normal and the last point places the mirror', () => {
    const w = play(square + 'let again = act([-2,0], twin, (-10,0))')
    const original = w.s.readPlace(['host','square'],'path').value.runs
    assert.deepEqual(w.runs('twin'), [[[-20,0,0],[-120,0,0],[-120,-100,0],[-20,-100,0],[-20,0,0]]])
    assert.deepEqual(w.runs('again'), original)
    assert.deepEqual(original[0][1],[100,0,0])
})

test('a free hinge moves the image without running the figure again', () => {
    const w = play(`as dart do
  fw 20
  jmp 7
  fw 5
end
let A
let A.y = 0
let twin = act([1,0], dart, A)
let turn = [1,1]*[1,0]
let echo = act(turn, twin)`)
    const run = w.point('dart').run
    const ink = () => takeSync(w.host).find(mark => mark.type === 'pathmark' && mark.name === 'twin')
    assert.deepEqual(ink().runs[0][0],[0,0,0])
    w.move('A',5,0)
    w.advance(0)
    assert.deepEqual(ink().runs,w.runs('twin'))
    assert.deepEqual(w.runs('twin'), [[[10,0,0],[-10,0,0]],[[-17,0,0],[-22,0,0]]])
    assert.deepEqual(w.runs('echo'), [[[0,10,0],[0,-10,0]],[[0,-17,0],[0,-22,0]]])
    assert.equal(w.point('dart').run,run)
})

test('a place stays a point through an alias and a formal; only its explicit path supplies strokes', () => {
    const w = play(`jmpto 0 0 60
let lamp
let light = lamp
fn reflect(p) act((0,0,0),p)
let before = reflect(light)
as lamp do
  speed 20
  fw 40
end
let during = reflect(light)
let ink = reflect(light.path)
wait 2
let after = reflect(light)`)
    const at = name => worldOf(w.point(name))
    assert.deepEqual(at('during'),[0,0,-60])
    assert.deepEqual(w.runs('ink'),[])
    w.advance(1000)
    assert.deepEqual(w.runs('ink'),[[[0,0,-60],[-20,0,-60]]])
    w.advance(2000)
    for (const name of ['before','during','after']) assert.deepEqual(at(name),[-40,0,-60])
    assert.deepEqual(w.runs('ink'),[[[0,0,-60],[-40,0,-60]]])
})
test('the image of a paced walk follows accepted visits, not just its final pose', () => {
    const w = play(`as runner do
  speed 20
  fw 40
end
let twin = act([1,0], runner)`)
    assert.deepEqual(w.runs('twin'), [])
    w.advance(500)
    assert.deepEqual(w.runs('twin'), [[[0,0,0],[-10,0,0]]])
    w.advance(2000)
    assert.deepEqual(w.runs('twin'), [[[0,0,0],[-40,0,0]]])
})

test('world means the top-level walk; its image is not fed back into its ink', () => {
    const w = play(`let twin = act([1,0],world)
as child do
  fw 77
end
fw 30
rt 90
fw 10`)
    assert.deepEqual(w.runs('twin'), [[[0,0,0],[-30,0,0],[-30,-10,0]]])
})

test('a planar action leaves depth alone; a spatial normal can reverse it', () => {
    const w = play(`let edge = path((1,2,3),(4,5,6))
let flat = act([0,1],edge)
let deep = act([0,0,1],flat)`)
    assert.deepEqual(w.runs('flat'), [[[1,-2,3],[4,-5,6]]])
    assert.deepEqual(w.runs('deep'), [[[1,-2,-3],[4,-5,-6]]])
})
