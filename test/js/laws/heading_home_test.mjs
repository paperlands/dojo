import test from 'node:test'
import assert from 'node:assert/strict'
import { departure, possibilities, ask } from '../../../scripts/play/challenges/home.mjs'

const rising=[1,2,3,4,5,6,7,8]
const route='RRRLRRRL'

test('the whole field agrees with every PaperLang stop, not just the last pose',()=>{
    const field=possibilities(rising)
    assert.equal(new Set(field.map(w=>w.turns)).size,256)
    const counts={holds:0,mixed:0,fails:0,absent:0}
    for(const {turns,history} of field){
        const answer=ask(history,p=>p.facing,p=>p.home)
        counts[answer.status]++
        if(answer.visits.length)assert.equal(answer.visits[0].home,false)
        const w=departure(rising,turns)
        try{
            for(const expected of history){
                w.step()
                const {slots,path,lines,...actual}=w.read()
                assert.deepEqual(actual,expected)
            }
        } finally {w.close()}
    }
    assert.deepEqual(counts,{holds:0,mixed:2,fails:238,absent:16})
})

test('the time to look and the proposition are independent of the walk',()=>{
    const history=possibilities(rising).find(w=>w.turns===route).history
    const whenEast=ask(history,p=>p.facing,p=>p.home)
    assert.deepEqual(whenEast.visits.map(p=>p.i),[6,8])
    assert.equal(whenEast.focus.i,6)
    assert.equal(ask(history,p=>p.home,p=>p.facing).status,'holds')
    assert.equal(ask(history,p=>p.done,p=>p.facing && p.home).status,'holds')
    const w=departure(rising,route)
    w.watch(p=>p.home)
    assert.equal(w.read().i,8)
    w.close()
    const survey=possibilities(Array(8).fill(1)).map(w=>ask(w.history,p=>p.facing,p=>p.home))
    assert.equal(survey.filter(a=>a.status==='holds').length,12)
    const never=survey.find(a=>a.status==='absent')
    assert.equal(never.visits.length,0)
    assert.equal(never.focus.i,8)
})

test('same heading is a legitimate stopping test for the square, not for growing steps',()=>{
    for (const [lengths,expected] of [[[4,4,4,4],[0,0]],[rising,[-2,2]]]) {
        const w=departure(lengths,'R'.repeat(lengths.length))
        w.watch()
        const {i,x,y,facing}=w.read()
        assert.deepEqual([i,x,y,facing],[4,...expected,true])
        w.close()
    }
})

test('a pause is a counterexample to the stop rule, not to eventual closure',()=>{
    const walk=departure(rising,route)
    walk.watch()
    const first=walk.read()
    assert.deepEqual([first.i,first.x,first.y,first.facing,first.done],[6,-7,8,true,false])
    walk.watch()
    const last=walk.read()
    assert.deepEqual([last.i,last.home,last.facing,last.done],[8,true,true,true])
    assert.equal(first.path.length,7)
    assert.equal(first.slots.flat().length,6)
    const other=departure(rising,'RRRLRRRR')
    for (let i=0;i<8;i++) other.step()
    assert.deepEqual(other.read().path,last.path)
    assert.equal(other.read().home,true)
    assert.equal(other.read().facing,false)
    other.close()
    walk.close()
})

test('adding a common increment to the second four preserves closure; perturbing only the last length does not',()=>{
    for(const sides of [[2,5,1,4],[6,3,9,2],[5,5,5,5]]) for(const increment of [0,1,7]) {
        const lengths=[...sides,...sides.map(n=>n+increment)]
        for(const delta of [0,1]) {
            const w=departure([...lengths.slice(0,7),lengths[7]+delta],route)
            while(!w.read().done) w.watch()
            const {x,y,facing}=w.read()
            assert.deepEqual([x,y,facing],[0,0-delta,true])
            w.close()
        }
    }
})
