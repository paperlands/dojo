import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cell, period, rises, signal, vine } from '../../../scripts/play/challenges/vine.mjs'

const rung = name => readFileSync(new URL('../../../scripts/play/rungs/'+name+'.plang',import.meta.url),'utf8')
const vineSource = rung('spiral-vine'), skySource = rung('invisible-floors')
const near = (p,q) => assert.ok(Math.hypot(...p.map((x,i)=>x-q[i]))<1e-8, p+' ≠ '+q)
const step = ([x,y,z],rise)=>[x+rise*period/4,-z,y]

test('each leaf agrees in three languages: turtle, paired mirrors, and a quarter-turn with axial translation',()=>{
    for (const rise of rises) {
        const {leaves,error} = vine(vineSource,rise)
        assert.ok(error<1e-8)
        let expected = leaves[0].walk
        assert.ok(expected.length>8)
        for (const {walk,fold} of leaves) {
            for (const run of [walk,fold]) {
                assert.equal(run.length,expected.length)
                run.forEach((point,i)=>near(point,expected[i]))
            }
            expected = expected.map(p=>step(p,rise))
        }
        const [x,y,z] = leaves[0].walk[7]
        near(leaves[4].walk[7],[x+period*rise,y,z])
    }
})

test('the last leaf alone cannot tell which way the turtle turned',()=>{
    const wrong = vine(vineSource.replace('roll 90','roll -90'),1)
    assert.ok(wrong.error>50)
    for (const [i,{walk,fold}] of wrong.leaves.entries()) {
        if (i%2) near(walk[7].slice(1),fold[7].slice(1).map(n=>-n))
        else near(walk[7],fold[7])
    }
})

test('one storey identifies +¾ and −¼ at every leaf, but does not identify their actual journeys',()=>{
    const up = vine(vineSource,3).leaves, down = vine(vineSource,-1).leaves
    for(const [i,a] of up.entries()) {
        const b = down[i]
        assert.equal(a.layer,b.layer)
        assert.equal(a.storey-b.storey,i)
        for (const [j,[x,y,z]] of a.walk.entries()) near([x-i*period,y,z],b.walk[j])
    }
    const half = vine(vineSource,2).leaves
    assert.equal(half[0].layer,half[2].layer)
    near(half[0].walk[7].slice(1),half[2].walk[7].slice(1).map(n=>-n))
})

test('each drawn arrow reads its leaf’s actual height, even when equal intensities conceal different turns',()=>{
    for (const rise of rises) {
        const {leaves} = vine(vineSource,rise)
        const lights = []
        for (let beat=1;beat<=8;beat++) {
            const {chain,bright} = signal(skySource,rise,beat)
            if (bright) lights.push(beat)
            for(let i=0;i<4;i++) {
                const phase = 2*Math.PI*beat*leaves[i].walk[0][0]/period
                const arrow = chain[i+1].map((x,j)=>x-chain[i][j])
                near(arrow,[40*Math.cos(phase),40*Math.sin(phase),0])
                assert.equal(cell(leaves[i].layer*beat).layer,cell(i*rise*beat).layer)
            }
        }
        assert.deepEqual(lights,rise===0?[1,2,3,4,5,6,7,8]:rise===2?[2,4,6,8]:[4,8])
    }
})
