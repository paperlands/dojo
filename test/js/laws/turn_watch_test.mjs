import test from 'node:test'
import assert from 'node:assert/strict'
import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import { sightingsAtLine } from '../../../assets/js/turtling/witness.js'
import { source, walkUntil, turnFact, question } from '../../../scripts/play/challenges/turn-watch.mjs'

const east='heading == 90', here='x*x + y*y == 0'
const homeWhenEast=question(east,here)
const eastWhenHome=question(here,east)

function record(code) {
    const trial=runTrial(createSourceSnapshot(code),captureConditions().conditions,{witness:true,terms:true})
    assert.equal(trial.status,'ready')
    assert.equal(trial.extent,'finished')
    assert.equal(trial.witness.truncated,false)
    return trial.witness
}

test('one time, one line, eight visits; two questions on the same native witness',()=>{
    const witness=record(source)
    const exits=sightingsAtLine(witness,3)
    assert.deepEqual(exits.map(r=>r.atMs),Array(8).fill(0))
    const rows=exits.map(turnFact)
    assert.deepEqual(rows,walkUntil().first.rows)
    assert.deepEqual(rows.map(homeWhenEast),[null,null,null,null,null,false,null,true])
    assert.deepEqual(rows.map(eastWhenHome),[null,null,null,null,null,null,null,true])
    assert.equal(rows.filter(r=>question('heading == 45','0')(r)!==null).length,0)
    assert.throws(()=>turnFact({...exits[0],displaced:true}))
})

test('questions do not own the pause; a fresh run can stop before the next step',()=>{
    const live=walkUntil(homeWhenEast)
    assert.ok(live.first.stopped)
    const {rows}=live.first
    assert.ok(Object.isFrozen(rows) && rows.every(Object.isFrozen))
    assert.deepEqual(rows.at(-1),{n:6,x:-7,y:8,heading:90})
    assert.deepEqual(rows.map(eastWhenHome),Array(6).fill(null))
    const full=live.finish()
    assert.deepEqual(full,walkUntil().first)
    assert.equal(rows.length,6)
    assert.ok(rows.every((row,i)=>row===full.rows[i]))
    assert.throws(()=>live.finish())
    assert.deepEqual(walkUntil(eastWhenHome).first,full)
})

test('each possible first miss, including a terminal miss with nothing left to stop',()=>{
    for(let n=1;n<=8;n++){
        const q=question('n >= '+n,'0')
        const live=walkUntil(q)
        assert.equal(live.first.stopped,n<8)
        assert.equal(live.first.rows.length,n)
        assert.equal(q(live.first.rows.at(-1)),false)
        live.close()
        assert.throws(()=>live.finish())
    }
})

test('unknowns and refusals are not false answers; only read the claim on matching rows',()=>{
    for(const e of ['my.heading','random()','(x,y)','unknown','n <','']) assert.throws(()=>question(e,'1'))
    const bad=question('n == 6','0/0')
    const rows=walkUntil().first.rows
    assert.equal(bad(rows[0]),null)
    assert.throws(()=>bad(rows[5]))
    assert.throws(()=>walkUntil(bad))
    assert.deepEqual(rows.map(question('mod(n,2) == 0','x < 0')),[null,false,null,true,null,true,null,false])
})

test('a self-read sees the published pose, not necessarily the just-completed turn',()=>{
    const inline=boundary=>record(source.replace('\nend',`
  ${boundary}
  when my.heading == 90 do
    label ((my.x == 0)*(my.y == 0))
  end
end`))
    const labels=w=>w.sightings.filter(r=>r.nodeValue==='label').map(r=>[r.vars.n,r.scalar])
    const plain=inline(''), published=inline('wait 0')
    assert.deepEqual(labels(plain),[[1,1],[7,0]])
    assert.deepEqual(labels(published),[[6,0],[8,1]])
    const points=w=>sightingsAtLine(w,3).map(turnFact)
    assert.deepEqual(points(plain),points(published))
    assert.deepEqual(points(published),points(record(source)))
    assert.deepEqual(sightingsAtLine(published,5).map(r=>r.condition),points(published).map(p=>p.heading===90))
})
