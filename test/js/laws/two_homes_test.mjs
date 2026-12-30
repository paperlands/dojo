import test from 'node:test'
import assert from 'node:assert/strict'
import { guessLine, trip, compare, swing, opening, secret } from '../../../scripts/play/challenges/two-homes.mjs'

test('even a perfect retrial of the opening does not distinguish the two instructions',()=>{
    const forward=trip(opening,'fw 1')
    const pinned=trip(opening,secret)
    assert.deepEqual(forward.path,pinned.path)
    assert.ok(forward.home && pinned.home)
    assert.equal(forward.facing,pinned.facing)
    const moved={...opening,x:1}
    const a=trip(moved,'fw 1'), b=trip(moved,secret)
    assert.equal(compare(a,b),2)
    assert.deepEqual(a.path[2],[3,1])
    assert.deepEqual(b.path[2],[2,1])
    assert.ok(a.home && !b.home)
    assert.deepEqual(b.landing,[0,0])
    assert.deepEqual(trip(opening,secret),pinned)
})

test('agreeing on the last point is weaker than agreeing on the journey',()=>{
    const a=trip(opening,'fw 0'), b=trip(opening,secret)
    assert.deepEqual(a.landing,b.landing)
    assert.equal(compare(a,b),2)
    for(const text of ['fw 7','fw 1\ngoto 0 0','goto 1','fw x','loop 3 do','goto -1 6 #'])
        assert.throws(()=>guessLine(text))
})

test('the last fixed visit erases the start; turning selects a different fixed point',()=>{
    for(const [turn,home] of [[0,[0,0]],[1,[3,-1]],[2,[4,2]],[3,[1,3]]]){
        for(const [x,y] of [home,[1,0],[-3,4],[6,-6],[2,1]]){
            const fixed=trip({x,y,turn},secret), free=trip({x,y,turn},'fw 1')
            assert.deepEqual(fixed.landing,home)
            assert.deepEqual(free.landing,[x,y])
            assert.equal(compare(fixed,free),fixed.home ? null : 2)
        }
    }
})

test('moving the fixed dot changes the centre, not the length of the tail',()=>{
    const moved='goto 5 -2'
    const landing=trip({...opening,turn:1},moved).landing
    assert.deepEqual(landing,[6,-4])
    assert.ok(trip({x:6,y:-4,turn:1},moved).home)
    assert.equal(trip({x:3,y:-1,turn:1},moved).home,false)
})

test('the reverse construction places the start, not the answer; rotating carries the whole error',()=>{
    for(const a of [0,1,30,45,73,90,145.5,180,237,270,359,360]){
        const t=a*Math.PI/180
        for (const [u,v] of [[-2,-1],[-1,-2],[0,0],[2,1]]) {
            const preview=swing(a,u,v,true)
            assert.equal(preview.landing,undefined)
            const r=swing(a,u,v)
            assert.deepEqual(preview.nest,r.nest)
            assert.equal(preview.source,r.source)
            assert.ok(Math.abs(r.miss-Math.hypot(u+2,v+1))<1e-8)
            assert.ok(Math.abs(r.landing[0]-(2-2*Math.cos(t)+Math.sin(t)))<1e-8)
            assert.ok(Math.abs(r.landing[1]-(1-2*Math.sin(t)-Math.cos(t)))<1e-8)
            assert.ok(Math.abs(Math.sin((r.facing+a-90)*Math.PI/360))<1e-8)
        }
    }
})
