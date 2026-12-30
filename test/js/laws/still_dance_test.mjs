import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stage, gap } from '../../../scripts/play/footprints/still-dance.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/still-dance.plang',import.meta.url),'utf8')
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} differs from ${b}`)
const turn = ([x,y,z], c, s) => [c*x-s*y, s*x+c*y, z]

function compare(runs, original, transform = p => p) {
    assert.deepEqual(runs.map(run => run.length),original.map(run => run.length))
    runs.forEach((run,i) => run.forEach((point,j) => {
        const expected = transform(original[i][j])
        point.forEach((v,k) => near(v,expected[k]))
    }))
}

test('recover the echo by hand, then express the coordination as a distance', () => {
    const free = stage(source)
    const original = free.runs('original'), echo = free.runs('echo')
    compare(echo,original,p => turn(p,7/25,24/25))
    free.move({ A:[0,120] })
    compare(free.runs('echo'),echo,p => turn(p,-1,0))
    free.move({ B:[-90,120] })
    compare(free.runs('echo'),echo)
    compare(free.runs('middle'),original,([x,y,z]) => [-x,y,z])

    const linked = stage(source,{from:free,linked:true})
    assert.equal(linked.law,'let distance(A,B) = 90')
    for (let i=1;i<=24;i++) {
        const t=i*Math.PI/12
        linked.move({ A:[-120*Math.sin(t),120*Math.cos(t)] })
        near(gap(linked),90)
        compare(linked.runs('original'),original)
        compare(linked.runs('middle'),original,([x,y,z]) => turn([-x,y,z],Math.cos(2*t),Math.sin(2*t)))
        compare(linked.runs('echo'),echo)
    }
})

test('changing the score, moving its source, and reversing the order preserve pen lifts', () => {
    const steps = 'fw 17\nlt 50\njmp 8\nrt 95\nfw 21'
    const w = stage(source,{steps,reverse:true})
    for (const S of [[51,-4],[-24,70]]) {
        w.move({ S })
        assert.deepEqual(w.runs('original').map(run=>run.length),[2,2])
        compare(w.runs('echo'),w.runs('original'),p => turn(p,7/25,-24/25))
    }
    assert.throws(() => stage(source,{steps:'fw 20\nend\nlet X'}),/steps/)
})

test('the handle gap is not the operation: change the representative or change the branch', () => {
    const w = stage(source)
    const echo = w.runs('echo')
    w.move({ B:[-120,-90] })
    near(gap(w),Math.sqrt(65700))
    compare(w.runs('echo'),echo)
    w.move({ B:[120,-90] })
    near(gap(w),90)
    compare(w.runs('echo'),w.runs('original'),p => turn(p,7/25,-24/25))
})

test('a learner can hold a different gap and release it without resetting their mirrors', () => {
    const free = stage(source)
    free.move({ B:[0,150] })
    const held = stage(source,{from:free,linked:true})
    const before = gap(free)
    near(gap(held),before)
    held.move({ B:[-90,120] })
    compare(held.runs('echo'),free.runs('echo'))
    const released = stage(source,{from:held})
    compare(released.runs('middle'),held.runs('middle'))
    released.move({ B:[0,150] })
    assert.ok(Math.abs(gap(released)-before)>1)
})
