import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import {
    examples,recipe,measure,perform,instrument,findClosures,relativeWalk,
} from '../../../scripts/play/challenges/spirals.mjs'

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' ≠ '+b)
function samePoint(p,q){
    near(p[0],q[0])
    near(p[1],q[1])
}

test('two unexpectedly closed walks have different responses to adding the same length',()=>{
    for(const [index,units,totals] of [[0,[2,2,2,2],[8,10,8,10]],[1,[4,4,3],[22,22,22]]]){
        const plan=recipe(examples[index]),m=measure(plan)
        assert.equal(m.turn,360)
        assert.deepEqual([...m.counts.values()],units)
        assert.deepEqual([...m.sums.values()],totals)
        assert.equal(m.unitHome,index===0)
        const {base,unit,at}=instrument(plan)
        assert.equal(base.source.split('end')[0],unit.source.split('end')[0])
        near(Math.hypot(...unit.path.at(-1)),index)
        for(const k of [0,1,3,6]){
            const shifted=at(k)
            assert.equal(shifted.home,k===0||index===0)
            near(Math.hypot(...shifted.actual.path.at(-1)),index*k)
            shifted.actual.path.forEach((p,i)=>samePoint(p,shifted.predicted[i]))
        }
    }
})

test('four right turns and three right then one left have the same first drawing but different futures',()=>{
    const [all,half]=examples.slice(2,4).map(recipe)
    const spiral=perform(all,{blocks:4,grow:true}), pairs=perform(half,{blocks:4,grow:true})
    assert.deepEqual(spiral.path.slice(0,5),pairs.path.slice(0,5))
    assert.deepEqual(spiral.seams.map(s=>s.point),[[0,0],[-2,2],[-4,4],[-6,6],[-8,8]])
    assert.deepEqual(pairs.seams.map(s=>s.point),[[0,0],[-2,2],[0,0],[-2,2],[0,0]])
    assert.deepEqual(pairs.path.slice(0,9),perform(recipe(examples[0])).path)
    const unit=instrument(half).unit.seams[1]
    assert.deepEqual(unit.point,[0,0])
    assert.equal(unit.heading,270)
})

test('changing the growth rule changes the walk, not necessarily the return positions',()=>{
    for(const ex of examples.filter(e=>e.word)){
        const plan=recipe(ex),m=measure(plan)
        const blocks=2*Math.max(2,m.period)
        const fixed=perform(plan,{blocks}), growing=perform(plan,{blocks,grow:true})
        for(const [j,run] of [fixed,growing].entries()){
            for(const [n,end] of run.seams.entries()){
                const {home,facing}=m.atBoundary(n,j===1)
                assert.equal(home,Math.hypot(...end.point)<1e-7)
                assert.equal(facing,Math.abs(end.heading-90)<1e-7)
                samePoint(end.point,run.path[end.step])
                if(n && m.unitHome)samePoint(end.point,fixed.seams[n].point)
            }
        }
        if(m.period>1){
            assert.equal(m.atBoundary(m.period,false).home,true)
            assert.equal(m.atBoundary(m.period,true).home,m.unitHome)
        }
    }
})

test('unbounded angle input hides a repeated local action: a star and a translating piece',()=>{
    for(const [start,turn,q] of [[2,3096,5],[10,3240,1]]){
        const plan=recipe({start}),m=measure(plan)
        assert.equal(m.turn,turn)
        assert.equal(m.period,q)
        const run=perform(plan,{blocks:24})
        assert.equal(run.path.length,433)
        assert.match(run.source,/360\*j/)
        run.seams.forEach(({point},j)=>{
            if(q===1)samePoint(point,[3*j,-3*j])
            else samePoint(point,run.seams[j%5].point)
            assert.equal(m.atBoundary(j,false).home,q===1?j===0:j%5===0)
        })
    }
})

test('the relative walk sums each diagonal of the squared gap, including wraparound',()=>{
    const run=perform(recipe({start:10}))
    let sum=0
    for(let h=0;h<18;h++){
        const relative=relativeWalk(run,h)
        samePoint(relative.at(-1),[h?0:18,0])
        sum+=relative.at(-1)[0]
    }
    near(sum,Math.hypot(...run.path.at(-1))**2)
    assert.throws(()=>relativeWalk(perform(recipe({start:2})),1),/heading/)
})

test('a search over turn patterns keeps the closing test separate from its stability',()=>{
    for(const [size,angle,expected,stable] of [[8,90,2,2],[11,120,2,0],[9,120,2,2],[12,120,4,0],[10,90,0,0]]){
        const hits=findClosures(size,angle)
        assert.equal(hits.length,expected)
        assert.equal(hits.filter(h=>h.unit).length,stable)
        for(const {word,unit} of hits){
            const p=recipe({word,angle})
            assert.equal(measure(p,1).home,unit)
            samePoint(perform(p).path.at(-1),[0,0])
        }
    }
})

test('one arm: blue changes its rhythm, orange leaves the same trail',()=>{
    const page=readFileSync(new URL('../../../scripts/play/rungs/one-arm.plang',import.meta.url),'utf8')
    function walk(beat){
        const snapshot=createSourceSnapshot(page.replace('wait 0.4','wait '+beat))
        const trial=runTrial(snapshot,captureConditions().conditions,{witness:true})
        assert.equal(trial.extent,'finished')
        const points=name=>trial.witness.sightings.filter(r=>r.nodeValue===name).map(r=>r.endPosition.slice(0,2))
        return {orange:points('fw'),blue:points('goto')}
    }
    const slow=walk('0.4'),fast=walk('0.3')
    assert.equal(slow.orange.length,32)
    assert.deepEqual(fast.orange,slow.orange)
    assert.deepEqual(slow.blue,slow.orange.filter((_,i)=>(i+1)%4===0))
    assert.deepEqual(fast.blue,slow.orange.filter((_,i)=>(i+1)%3===0).slice(0,8))
})

test('the same spiral has four straight arms; a fifth-step reading loses the constant jump',()=>{
    const run=perform(recipe(examples[2]),{blocks:14,grow:true})
    const jumps=[[-2,2],[2,2],[2,-2],[-2,-2]]
    for(let start=0;start<4;start++){
        const visits=run.sample(4,start)
        assert.equal(visits[0],run.path[start])
        for(let i=1;i<visits.length;i++){
            samePoint(visits[i].map((x,k)=>x-visits[i-1][k]),jumps[start])
        }
    }
    const [a,b,c]=run.sample(5,0)
    assert.notDeepEqual(b.map((x,i)=>x-a[i]),c.map((x,i)=>x-b[i]))
})

test('rotating a simple rising walk by one step moves its endpoint by exactly the number of steps at a heading return',()=>{
    for(const angle of [45,60,72,90,120,144]){
        const n=measure(recipe({word:'R',angle})).period
        const plan=recipe({word:'R'.repeat(n),angle})
        const m=measure(plan)
        assert.ok(m.unitHome && !m.home && m.period===1)
        const d=Math.hypot(...perform(plan).path.at(-1))
        near(2*d*Math.sin(angle*Math.PI/360),n)
    }
})
