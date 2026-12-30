import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answer, strip, walkRim } from '../../../scripts/play/challenges/one-edge.mjs'
import { near, distance } from './walk.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/one-edge.plang',import.meta.url),'utf8')
const pairs = [[false,false],[false,true],[true,false],[true,true]]

test('the seam joins one edge for odd parity and two for even, without a connecting stroke',()=>{
    for (const links of pairs) {
        const band = strip(source,links)
        const odd = links[0]!==links[1]
        assert.deepEqual(band.runs.map(r=>r.length),odd?[193]:[97,97])
        for (const run of band.runs) {
            near(run[0],run.at(-1),'closed edge')
            for (let i=1;i<run.length;i++) assert.ok(distance(run[i-1],run[i])<7)
        }
        near(walkRim(band,96),[odd?50:90,0,0],'first return')
        near(walkRim(band,192),[90,0,0],'second return')
    }
})

test('moving the seam cannot split a single edge, even when the two landings share x and y',()=>{
    for (const start of [180,90,17,123,270,360]) {
        const shifted = source.replace('0..360',start+'..'+(start+360))
        assert.notEqual(shifted,source)
        for (const twists of [0,1,2,3]) {
            const links = Array(twists).fill(true)
            for (const dent of [false,true]) {
                const {runs,first,second} = strip(shifted,links,dent)
                assert.equal(runs.length,twists%2?1:2)
                for (const run of runs) near(run[0],run.at(-1),'closed from '+start)
                assert.ok(distance(first[0],second[0])>11)
                if (start===180 && twists===1) {
                    const width = dent?6:20
                    near(first[0],[-70,0,width],'departure above spine')
                    near(first.at(-1),[-70,0,-width],'return below spine')
                }
            }
        }
    }
})
test('a change inside the first lap distinguishes reading the trail from reading a template',()=>{
    const links = [true,false]
    const plain = strip(source,links)
    assert.deepEqual(strip(source,links,false,true).runs,plain.runs)
    const live = strip(source,links,true)
    const copy = strip(source,links,true,true)
    assert.deepEqual(live.first,copy.first)
    near(live.first[0],plain.first[0],'unchanged departure')
    near(live.first.at(-1),plain.first.at(-1),'unchanged landing')
    near(live.first[48],[-70,0,6],'dent')
    near(live.second[48],[-70,0,-6],'dent travels')
    near(copy.second[48],[-70,0,-20],'template misses it')
    for (const [i,p] of live.first.entries()) {
        const mid = p.map((x,j)=>(x+live.second[i][j])/2)
        near([Math.hypot(mid[0],mid[1]),mid[2]],[70,0],'cross section '+i)
    }
})

test('one denial leaves no consistent labels, but synchronous answers have period four',()=>{
    for (const links of pairs) {
        const odd = links[0]!==links[1]
        let fixed = 0
        for (const p of pairs) {
            const q = answer(p,links)
            const r = answer(q,links)
            if (q.every((x,i)=>p[i]===x)) fixed++
            assert.deepEqual(r,odd?p.map(x=>!x):p)
            assert.deepEqual(answer(answer(r,links),links),p)
        }
        assert.equal(fixed,odd?0:2)
    }
    assert.deepEqual(answer([true,true],[true,false]),[false,true])
})
