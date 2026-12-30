import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bar, crossing, cloth, puzzle } from '../../../scripts/play/challenges/garden.mjs'
import { near } from './walk.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/crossed-threads.plang',import.meta.url),'utf8')

test('same hand, opposite ends: holding a different bead changes which end must move', () => {
    const [end,middle,free] = ['A','M',''].map(key=>bar(key))
    for (const b of [end,middle,free]) b.pull('B',90,30)
    near(end.read().A,[-90,0,0])
    near(end.read().M,[0,15,0])
    near(middle.read().M,[0,0,0])
    near(middle.read().A,[-90,-30,0])
    near(free.read().A,[-90,-6,0])
    near(free.read().M,[0,12,0])
    assert.equal(end.offers('A'),false)
    assert.equal(middle.offers('M'),false)
})

test('matched pulls agree across machines; a middle is an input in only one', () => {
    const read=bar('A',true), equal=bar('A')
    for (const [x,y] of [[30,-70],[135,70],[90,0]]) {
        for (const b of [read,equal]) b.pull('B',x,y)
        near(read.read().M,equal.read().M)
    }
    assert.equal(read.offers('M'),false)
    assert.equal(equal.offers('M'),true)
    equal.pull('M',0,25)
    near(equal.read().B,[90,50,0])
    near(read.read().B,[90,0,0])
})

test('crossings can coincide again without becoming tied', () => {
    const tied=crossing(source,true), loose=crossing(source,false)
    for (const [x,y] of [[52,81],[18,-24],[100,55]]) {
        for (const b of [tied,loose]) b.pull('B',x,y)
        near(tied.compare().at.p,tied.compare().at.q)
        near(loose.read().C,[-100,55,0])
    }
    near(loose.compare().at.p,loose.compare().at.q)
    assert.equal(loose.compare().necessary,false)
    tied.close()
    assert.equal(tied.compare(),null)
})

test('all eight cloths fit at rest; each pair recovers the omitted row, no single row does', () => {
    for (let mask=0;mask<8;mask++) {
        const active=[1,2,4].map(bit=>Boolean(bit&mask))
        const b=cloth(active), count=active.filter(Boolean).length
        assert.equal(b.w.s.laws.count(),count)
        for (const [i,rule] of b.inspect().entries()) {
            assert.equal(rule.status,'holds')
            assert.equal(rule.entailed,active[i]||count>=2)
        }
        b.pull('B',110,70)
        assert.equal(b.inspect().every(rule=>rule.status==='holds'),count>=2)
        assert.equal(b.w.s.laws.count(),count)
        b.close()
        assert.ok(b.inspect().every(rule=>!rule.entailed&&rule.status==='unknown'))
    }
})

test('trace records attempts, not repaints; a quarter-turn can keep length without matching the jump', () => {
    for (let round=0;round<3;round++) {
        const b=puzzle(source,round)
        assert.deepEqual(b.inspect().trace,[])
        const {at:{A,C,D},landing}=b.inspect()
        const x=D[0]+C[1]-A[1], y=D[1]-C[0]+A[0]
        b.pull('B',x,y)
        const side=b.inspect()
        assert.equal(side.close,true)
        assert.equal(side.meets,false)
        assert.equal(side.trace.length,1)
        b.pull('B',x,y)
        assert.equal(b.inspect().trace.length,1)
        b.pull('B',...landing)
        assert.equal(b.inspect().meets,true)
        assert.equal(b.inspect().trace.length,2)
        b.pull('B',D[0],D[1])
        assert.equal(b.inspect().close,false)
        assert.equal(b.inspect().trace.length,2)
    }
})
