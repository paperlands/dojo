import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { act, compose, crystal, family, home, inverse } from '../../../scripts/play/challenges/crystal.mjs'
import { cell, rises } from '../../../scripts/play/challenges/vine.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/crystal-garden.plang',import.meta.url),'utf8')
const endpoint = (group,word)=>group.walk(word).at(-1)

test('four primitive tetragonal groups, five ways to choose the screw',()=>{
    for (const [rise,number,name] of [[0,75,'P4'],[1,76,'P4₁'],[2,77,'P4₂'],[3,78,'P4₃'],[-1,78,'P4₃']]) {
        const group = family(rise)
        assert.equal(group.name,name)
        assert.equal(group.number,number)
        const end = word=>endpoint(group,word)
        assert.deepEqual(end('SSSS'),end(rise<0?'c':'C'.repeat(rise)))
        assert.deepEqual(end('AS'),end('SB'))
        assert.deepEqual(end('BS'),end('Sa'))
        assert.notDeepEqual(end('AS'),end('SA'))
        assert.deepEqual(end('CS'),end('SC'))
        assert.deepEqual(end('ABC'),end('CBA'))
        assert.deepEqual(end('ASbsCaAcSBsa'),home)
        assert.equal(group.address(0,0,0,1).h===0,rise===0)
        assert.equal(group.address(0,0,0,2).h===0,rise%2===0)
        assert.deepEqual(end('SSc'),{...home,h:2*rise-4,q:2})
    }
    assert.deepEqual(endpoint(family(3),'Sc'),endpoint(family(-1),'S'))
    assert.throws(()=>family(0.5))
})

test('every generator permutes the infinite orbit, not just neighbours inside the display window',()=>{
    for (const rise of rises) {
        const {group,patch,seed} = crystal(score,rise)
        for (const {g,run} of patch) {
            assert.deepEqual(compose(inverse(g),g),home)
            assert.deepEqual(compose(g,inverse(g)),home)
            for (const move of Object.values(group.moves)) {
                const next = compose(move,g)
                const {a,b,h,q} = next
                assert.deepEqual(group.address(a,b,cell(h).storey,q),next)
                assert.deepEqual(compose(inverse(move),next),g)
                assert.deepEqual(run.map(p=>act(move,p)),seed.map(p=>act(next,p)))
            }
        }
        const far = endpoint(group,'A'.repeat(41)+'B'.repeat(29)+'sCCC')
        assert.deepEqual(far,{a:29,b:-41,h:12-rise,q:3})
    }
})

test('whole-garden reflection swaps the floor axes and negates the turn, not the height',()=>{
    const mirror = ([x,y,z])=>[y,x,z]
    for (const rise of rises) {
        const original = family(rise)
        const reflected = family(cell(-rise).layer)
        for (const g of original.walk('ASBssCSAcsbc')) {
            const other = reflected.address(g.b,g.a,cell(g.h).storey,cell(-g.q).layer)
            assert.equal(other.h,g.h)
            const p = [5,3,2]
            assert.deepEqual(mirror(act(g,p)),act(other,mirror(p)))
        }
    }
    const full = crystal(score,3,-1)
    const sprig = crystal(score,1,1).seed
    assert.deepEqual(full.seed,sprig.map(mirror))
    assert.throws(()=>crystal(score.replace('60*i','61*i'),1),/Unexpected vertex/)
})
