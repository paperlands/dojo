import test from 'node:test'
import assert from 'node:assert/strict'
import { paper } from '../../../scripts/play/challenges/paper.mjs'
import { captureCut, readEquality, measureAtCut } from '../../../scripts/play/challenges/check.mjs'
import { names, opening, pack, unpack, questionPaper } from '../../../scripts/play/challenges/question.mjs'
import { checkAffineCombination, checkAffineCounterexample } from '../../../assets/js/turtling/laws/affine_proof.js'

const points = [...names].map((name,i)=>`jmpto ${i} 0\nlet ${name}`).join('\n')
const sheet = () => paper(points)
const freeze = w => captureCut(w.s,Object.fromEntries([...names].map(n=>[n,w.point(n)])))

test('same authored phrase and occurrence order; reading it never installs it', () => {
    const text = 'let B.position-A.position = C.position-B.position'
    const w = sheet(), before = freeze(w)
    const q = readEquality(text,before)
    assert.equal(measureAtCut(before,q).status,'holds')
    assert.equal(w.s.laws.count(),0)
    assert.equal(w.s.motionRevision,before.revision)
    const installed = paper(points+'\n'+text)
    const active = installed.s.laws.active()[0]
    const read = readEquality(text,freeze(installed))
    assert.deepEqual(read.expression.references,active.expression.references)
    assert.deepEqual(read.expression.value,active.expression.value)
    assert.deepEqual(read.expression.sections,active.expression.sections)
    assert.equal(checkAffineCombination(read,[active],{weights:[1]}).status,'derived')
    w.pull('B',1,2)
    assert.equal(measureAtCut(freeze(w),q).status,'misses')
    assert.equal(measureAtCut(before,q).status,'holds')
    assert.equal(measureAtCut(freeze(installed),q).status,'unknown')
    for (const bad of ['fw 5',text+'\n'+text,text.replace('A.','X.'),text.replace('C.position-B.position','k*(C.position-B.position)')])
        assert.throws(()=>readEquality(bad,before))
})

test('a third shelf opens six counterexamples; an illegal picture never counts as one', () => {
    const world=sheet(), read=questionPaper(world)
    const first=read(opening)
    assert.equal(first.allowed,2)
    assert.deepEqual(first.breaks,[])
    assert.deepEqual(first.supports(),[])
    const three={...opening,shelves:3}
    const answer=read(three)
    assert.equal(answer.allowed,9)
    assert.equal(answer.breaks.length,6)
    const hill={...three,pose:'01210'}
    assert.equal(read(hill).status,'counterexample')
    assert.equal(read({...hill,pose:'00200'}).status,'outside')
    assert.equal(read({...hill,shelves:2}).offShelf,true)
    assert.equal(read({...hill,shelves:2}).status,'outside')
    assert.equal(read(hill).status,'counterexample')
    assert.equal(world.s.laws.count(),0)
    assert.deepEqual(freeze(world).points.map(p=>p.position[1]),[0,0,0,0,0])
    assert.deepEqual(read(opening).breaks,[])
})

test('each offered change has a witness; restoring any released condition closes that opening', () => {
    const read=questionPaper(sheet())
    assert.deepEqual(read(opening).variations.map(v=>v.drop).sort(),[0,1,4])
    for (const shelves of [2,3]) for (let ask=0;ask<5;ask++) for (let keep=0;keep<32;keep++) {
        if (keep & 1<<ask) continue
        const state={...opening,ask,keep,shelves}
        const before=read(state)
        const variations=before.variations
        for (const {drop,addShelf,pose} of variations) {
            const other={...state,keep:keep & ~drop,shelves:addShelf?3:shelves,pose}
            assert.equal(read(other).status,'counterexample')
            if (addShelf) assert.equal(read({...other,shelves}).breaks.length,0)
            for (let i=0;i<5;i++) if (drop & 1<<i)
                assert.equal(read({...other,keep:other.keep | 1<<i}).breaks.length,0)
        }
        assert.equal(variations.length>0,before.breaks.length===0)
        assert.deepEqual(read(state).breaks,before.breaks)
    }
})

test('a third proof emerges only when we allow twice the goal', () => {
    const read=questionPaper(sheet())
    const request={...opening,ask:4,keep:15,shelves:3}
    const supports=read(request).supports()
    assert.deepEqual(supports.map(row=>row.terms.map(t=>t.index)),[[0,1,2],[1,3],[0,2,3]])
    assert.deepEqual(supports.map(row=>row.scale),[1,1,2])
    assert.deepEqual(read(request).variations.map(v=>v.drop).sort((a,b)=>a-b),[3,6,9,10,12])
    for (const keep of [7,10]) {
        const answer=read({...request,keep})
        assert.equal(answer.supports().length,1)
        assert.equal(answer.breaks.length,0)
    }
    assert.deepEqual(read({...request,keep:5}).supports(),[])
    assert.ok(read({...request,keep:5}).breaks.length>0)
    const empty=read({...opening,keep:16,jumps:'ABAC'})
    assert.equal(empty.allowed,0)
    assert.equal(empty.status,'outside')
})

test('a postcard rebinds locally, never reuses a frame id, a verdict or a program from the link', () => {
    const first=sheet(), read=questionPaper(first)
    const message={...opening,jumps:'ACCE',ask:4,shelves:3,pose:'01210'}
    const token=pack(message)
    first.s.removeChild('host')
    const second=sheet(), again=questionPaper(second)
    assert.deepEqual(unpack(token),message)
    assert.equal(read(message).status,'counterexample')
    assert.equal(again(unpack(token)).status,read(message).status)
    for (const bad of [token+'.fits',token+'\n','v2.4.5.3.01210.ABDE','v1.4.16.3.01210.ABDE',
        'v1.3.45.3.00000.ABDE','v1.1.0.3.00000.ABDF','v1.2.00.2.00000.ABDE','let M = (0,0)'])
        assert.equal(unpack(bad),null)
    assert.throws(()=>again({...message,keep:16}))
})

test('all 243 pictures agree with direct premise-first checking for every choice of question', () => {
    const w=sheet(), cut=freeze(w), read=questionPaper(w)
    const lines=read(opening).clauses.map(text=>readEquality(text,cut))
    for (let ask=0;ask<5;ask++) {
        const keep=31 ^ (1<<ask)
        const premises=lines.filter((_,i)=>i!==ask)
        const query={...opening,ask,keep,shelves:3}
        for(let n=0;n<243;n++) {
            const pose=n.toString(3).padStart(5,'0')
            const positions=new Map(cut.points.map(({id},i)=>[id,[i,+pose[i],0]]))
            const exact=checkAffineCounterexample(lines[ask],premises,id=>positions.get(id))
            assert.equal(read({...query,pose}).status,{'premise-failed':'outside','goal-holds':'fits',refuted:'counterexample'}[exact.status])
        }
    }
})
