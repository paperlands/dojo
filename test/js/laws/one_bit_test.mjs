import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/one-bit.plang',import.meta.url),'utf8')

test('same places, order, length and support; turning at a lift distinguishes the two walks', () => {
    const { runs, move } = instrument(score)
    const one = runs('one'), many = runs('many')
    assert.deepEqual(one.map(r=>r.length),[72])
    assert.deepEqual(many.map(r=>r.length),Array(24).fill(3))
    assert.deepEqual(one.flat(),many.flat())
    const length = paths => paths.reduce((sum,run)=>run.slice(1).reduce((s,p,i)=>
        s+Math.hypot(...p.map((x,j)=>x-run[i][j])),sum),0)
    assert.equal(length(one),24*304)
    assert.equal(length(many),length(one))
    for (const angle of [0,3,15,45,0]) {
        move({hand:[4*angle,-111]})
        assert.deepEqual(runs('held'),[one[0].map(([x,y,z])=>[x-100,y,z])])
        const free = runs('free')
        assert.equal(free.length,24)
        free.forEach((run,k)=>{
            assert.equal(run.length,3)
            const a = k*angle*Math.PI/180, c = Math.cos(a), s = Math.sin(a)
            run.forEach(([u,v,w],i)=>{
                const [x,y] = many[k][i]
                assert.ok(Math.hypot(u-100-c*x+s*y,v-s*x-c*y,w)<1e-9)
            })
        })
    }
})

test('every partition of six visits survives replay, mapping, reflection and a collapsing cast', () => {
    const places = [[1,1,2],[1,1,0],[1,1,0],[3,2,1],[5,1,3],[1,1,2]]
    for (let mask=0;mask<32;mask++) {
        const expected = [], commands = []
        places.forEach((p,i)=>{
            const start = !i || mask & (1<<(i-1))
            if (start) expected.push([])
            expected.at(-1).push(p)
            commands.push('  '+(start?'jmpto':'goto')+' '+p.join(' '))
        })
        const {runs} = instrument(`hide
def visit do
${commands.join('\n')}
end
def replay ink do
  path ink
end
fn same(p) p
let ink = visit
let copy = replay ink.path
let mapped = path(same,ink.path)
let mirror = flip([1,0],ink.path)
let shadow = cast([0,0,-1],ink.path)`)
        for (const name of ['ink','copy','mapped']) assert.deepEqual(runs(name),expected,name+' '+mask)
        assert.deepEqual(runs('mirror'),expected.map(run=>run.map(([x,y,z])=>[-x,y,z])))
        assert.deepEqual(runs('shadow'),expected.map(run=>run.map(([x,y])=>[x,y,0])))
    }
})

test('keeping visits cannot sew across a rejected place, or erase an existing break', () => {
    const {runs} = instrument(score+`
def select ink keep do
  hide
  fn last 0
  loop p in ink do
    fn take keep(p)
    when take do
      place p (1-last*(1-p.start))
    end
    fn last take
  end
end
fn above(p) p.y>0
def seed do
  path (-40,20) (-20,30) (0,-10) (20,30) (40,20)
  path (40,20) (60,20)
end
let trial = seed
let selected = select trial.path above
fn never(p) p.y>200
let empty = select trial.path never
let dot = select path((40,20)) above`)
    assert.deepEqual(runs('selected'),[
        [[-40,20,0],[-20,30,0]], [[20,30,0],[40,20,0]], [[40,20,0],[60,20,0]],
    ])
    assert.deepEqual(runs('empty'),[])
    assert.deepEqual(runs('dot'),[[[40,20,0]]])
})
