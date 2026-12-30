import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    journey, remember, readers, allThree, buildReader, startingOrder,
} from '../../../scripts/play/challenges/thread.mjs'

const cases=[['ABba','ABab',18],['AABbaa','AABaab',6],['AABBbbaa','AABBaabb',0]]
const keys=xs=>xs.map(c=>c.key).join('')
const read=word=>Array.from(word,key=>({key}))
const sees=(xs,rule)=>remember(xs,rule).beads!==startingOrder(rule)
const inventory=run=>run.edges.map(({x,y,u,v})=>[x,y,u,v].join()).sort()

test('same ink, directed traversals, clock, net laps and returns; different thread',()=>{
    for(const [first,second,count] of cases){
        const left=journey(first), right=journey(second)
        assert.deepEqual(inventory(left),inventory(right))
        for(const run of [left,right]){
            assert.equal(run.length,first.length*18)
            assert.ok(run.returns.every(r=>r.atMs===0))
            assert.deepEqual(remember(run.crossings).winding,[0,0])
            run.crossings.forEach(({seq},i)=>{
                assert.ok((run.returns[i-1]?.seq??-1)<seq && seq<run.returns[i].seq)
            })
        }
        assert.equal(keys(left.crossings),first)
        assert.equal(keys(right.crossings),second)
        assert.equal(remember(left.crossings).thread,'')
        assert.equal(remember(right.crossings).thread,second)
        assert.ok(allThree.every(rule=>!sees(left.crossings,rule)))
        assert.equal(allThree.filter(rule=>sees(right.crossings,rule)).length,count)
        assert.equal(sees(right.crossings,readers.four),true)
    }
})

test('subdivision creates forward exits, not new gate passages or new distances',()=>{
    const cut=run=>run.crossings.map(({key,distance})=>[key,distance])
    for(const word of ['ABab','ABba','BbaA']){
        const a=journey(word), b=journey(word,true)
        assert.deepEqual([a.edges.length,a.exits.length,b.edges.length,b.exits.length],[28,0,40,4])
        assert.deepEqual(cut(a),cut(b))
        assert.deepEqual(b.crossings.map(r=>r.seq),b.exits.map(r=>r.seq))
        assert.equal(a.length,b.length)
    }
    assert.deepEqual(cut(journey('ABab')),[['A',13],['B',23],['a',41],['b',67]])
})

test('the reader is fixed for the whole walk, including the pairs that will disappear',()=>{
    const xs=journey('ABbaABab').crossings
    const rule=buildReader(xs)
    assert.equal(startingOrder(rule),'12345')
    assert.equal(remember(xs.slice(0,4),rule).beads,'12345')
    assert.equal(remember(xs,rule).beads.at(-1),'1')
    assert.equal(remember(read('AABaab')).beads,'123')
    assert.equal(remember(read('AABaab'),readers.roll).beads,'231')
    assert.equal(remember(read('AABBaabb'),readers.four).beads,'4321')
    assert.equal(remember(read('ABba'),buildReader(read('ABba'))).beads,'1')
})

test('the first reduced balanced words invisible to every three-bead rule have eight letters',()=>{
    assert.equal(new Set(allThree.map(r=>r.join(':'))).size,36)
    assert.ok(allThree.flat().every(p=>[...p].sort().join('')==='123'))
    const balanced=Array(9).fill(0), blind=Array(9).fill(0)
    function visit(word){
        const xs=read(word)
        const rule=buildReader(xs)
        const order=startingOrder(rule)
        for(const gate of rule)assert.equal([...gate].sort().join(''),order)
        assert.equal(remember(xs,rule).beads.indexOf('1'),word.length)
        if(word && !remember(xs).winding.some(Boolean)){
            balanced[word.length]++
            if(!allThree.some(r=>sees(xs,r)))blind[word.length]++
        }
        if(word.length===8)return
        for(const letter of 'ABab'){
            if(!['Aa','aA','Bb','bB'].includes(word.slice(-1)+letter))visit(word+letter)
        }
    }
    visit('')
    assert.deepEqual(balanced,[0,0,0,0,8,0,40,0,312])
    assert.deepEqual(blind,[0,0,0,0,0,0,0,0,16])
})
