import test from 'node:test'
import assert from 'node:assert/strict'
import { strides } from '../../../scripts/play/challenges/occasions.mjs'
import { question, walkUntil } from '../../../scripts/play/challenges/turn-watch.mjs'

test('same clock, position and heading, but a different visit changes the answer',()=>{
    const tape=strides(0.25)
    const {instant,rows,after,later}=tape.focus(6,'return')
    assert.deepEqual(instant.map(r=>[r.n,r.stage]),[[6,'wait'],[6,'rt'],[6,'return'],[7,'call'],[7,'fw']])
    assert.ok(instant.every(r=>r.atMs===1500))
    const q=question('heading == 90','mod(n,2) == 0')
    assert.deepEqual(instant.map(q),[null,true,true,false,false])
    assert.deepEqual(rows.filter(question('1','atMs == 1500')),[instant[2]])
    assert.equal(after,instant[3])
    assert.equal(later.atMs,1750)
    assert.equal(later.stage,'wait')
    assert.equal(tape.focus(7,'call').before,instant[2])
    for(const k of ['atMs','x','y','heading']) assert.equal(instant[2][k],after[k])
    assert.notEqual(instant[2].seq,after.seq)
})

test('an explicit zero wait keeps an occasion but spends no time; leaving it out loses the occasion',()=>{
    const waited=strides(0), bare=strides(null)
    assert.equal(waited.focus(6,'rt').instant.length,40)
    assert.equal(bare.focus(6,'rt').instant.length,32)
    assert.throws(()=>bare.focus(6,'wait'))
    for(const tape of [waited,bare]){
        const focus=tape.focus(6,'rt')
        assert.equal(focus.later,null)
        assert.equal(tape.focus(1,'call').before,undefined)
        assert.equal(tape.focus(8,'return').after,undefined)
        assert.deepEqual(focus.rows.map(({n,x,y,heading})=>({n,x,y,heading})),walkUntil().first.rows)
    }
})
