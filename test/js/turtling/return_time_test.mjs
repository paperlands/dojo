import test from 'node:test'
import assert from 'node:assert/strict'
import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import {
    createWitnessCollector, encounterOrder, instantSlice, sightingsAtLine, stepEncounter,
} from '../../../assets/js/turtling/witness.js'

const nested=`def foot do
  fw 2
  wait 0.2
  lt 90
end
def stride do
  foot
  fw 1
end
loop 2 do
  stride
end`

function record(source,ageMs=null,options={}) {
    const captured=captureConditions(ageMs==null ? {} : {ageMs})
    const trial=runTrial(createSourceSnapshot(source),captured.conditions,{witness:true,terms:true,...options})
    assert.equal(trial.status,'ready')
    return trial.witness
}

test('a return belongs after its body, not at the time the call began',()=>{
    const w=record(nested)
    const [stride,next]=sightingsAtLine(w,11)
    const [foot]=sightingsAtLine(w,7)
    const [turn]=sightingsAtLine(w,4)
    const [lastMove]=sightingsAtLine(w,8)
    assert.equal(stride.atMs,0)
    assert.equal(stride.returnPose.atMs,200)
    assert.equal(foot.returnPose.atMs,200)
    assert.equal(next.atMs,200)
    assert.equal(next.returnPose.atMs,400)
    const events=[stride,foot,turn,foot.returnPose,lastMove,stride.returnPose,next]
    assert.ok(events.every((r,i)=>!i || events[i-1].seq<r.seq))
    assert.equal(instantSlice(events,5).size,5)
    assert.equal(stepEncounter(events,5,1).index,6)
    assert.ok(Object.isFrozen(stride.returnPose))
    assert.equal(w.sightings.length,15)
})

test('returning twice without an intervening movement still has an order',()=>{
    const w=record('def inner do\n  fw 2\nend\ndef outer do\n  inner\nend\nouter\nlt 90')
    const [a]=sightingsAtLine(w,7), [b]=sightingsAtLine(w,5)
    const [move]=sightingsAtLine(w,2), [turn]=sightingsAtLine(w,8)
    const mixed=[a.returnPose,b.returnPose,move,turn,b,a]
    assert.ok(mixed.every(row=>row.atMs===0))
    const order=encounterOrder(mixed)
    assert.deepEqual(Array.from({length:order.size},(_,i)=>order.index(i)),[5,4,2,1,0,3])
    assert.deepEqual(a.returnPose.position,b.returnPose.position)
    assert.notEqual(a.returnPose.seq,b.returnPose.seq)
})

test('an unfinished invocation has no return even when the next return would share the cutoff',()=>{
    const calls=age=>sightingsAtLine(record(nested,age),11)
    assert.equal(calls(100)[0].returnPose,undefined)
    const [first,second]=calls(200)
    assert.equal(first.returnPose.atMs,200)
    assert.equal(second.returnPose,undefined)
    assert.equal(calls(400)[1].returnPose.atMs,400)
})

test('overlapping calls borrow the clock of the same seat, not the age of either child',()=>{
    const w=record(`def swing do
  fw 1
  wait 0.2
  rt 90
end
wait 0.3
as a do
  swing
end
wait 0.1
as b do
  swing
end
wait 0.6`)
    const [a,b]=w.sightings.filter(r=>r.invocation)
    assert.deepEqual([a.atMs,b.atMs,a.returnPose.atMs,b.returnPose.atMs],[300,400,500,600])
    assert.ok(a.seq<b.seq && b.seq<a.returnPose.seq && a.returnPose.seq<b.returnPose.seq)
    assert.notEqual(a.owner,b.owner)
})

test('a bounded witness still counts visits, not returns, against the row limit',()=>{
    const w=record(nested,null,{maxSightings:10})
    assert.equal(w.sightings.length,10)
    assert.equal(w.dropped,5)
    assert.equal(w.truncated,true)
    const [a,b]=sightingsAtLine(w,11)
    assert.equal(a.returnPose.atMs,200)
    assert.equal(b.returnPose.atMs,400)
})

test('an unclocked completion does not borrow a time from its opening or fabricate zero',()=>{
    const collector=createWitnessCollector(), invocation={}
    const pose={position:[1,0,0],rotation:{x:0,y:0,z:0,w:1}}
    collector.observe({...pose,line:1,nodeType:'Call',nodeValue:'a',invocation,atMs:17})
    collector.complete(invocation,pose)
    const [row]=collector.seal().sightings
    assert.equal(row.returnPose.atMs,null)
    assert.ok(row.returnPose.seq>row.seq)
})
