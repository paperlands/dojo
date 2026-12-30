import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tales } from '../../../scripts/play/challenges/fables.mjs'
import { seeds, sketch, grow } from '../../../scripts/play/challenges/seeds.mjs'

const near = (p,q) => assert.ok(Math.hypot(...p.map((x,i)=>x-q[i]))<1e-8,`${p} differs from ${q}`)

function tryOn(key,i,...moves) {
    const w = sketch(seeds[key].steps.at(i)[1])
    moves.forEach(m=>w.move(m))
    return w.picture()
}
const stroke = [['',5,1],['',12,37],['']]
const dot = (view,name) => view.points.find(p=>p.name===name)
const tracks = view => view.marks.map(m=>m.run)

test('every story starts on a fresh sheet with at most five lines and grows without a prelude', () => {
    assert.deepEqual(new Set(Object.keys(seeds)),new Set(tales.map(t=>t.key)))
    assert.deepEqual(sketch('').picture().points,[])
    for (const [key,{steps}] of Object.entries(seeds)) {
        assert.ok(steps[0][1].split('\n').length<=5,key)
        for (const [i,[,code]] of steps.entries()) {
            const p = tryOn(key,i,...stroke)
            assert.ok(p.points.length+p.marks.length>0,key+': '+code)
            assert.ok(p.marks.flatMap(m=>m.run).flat().every(Number.isFinite))
        }
    }
})

test('a real blank page: a child’s own name, move and turn are not garden fixtures', () => {
    const sheet = sketch('fw 30\nlt 90\nfw 20\nlet pip')
    sheet.move(['pip',44,22])
    const p = sheet.picture()
    assert.equal(dot(p,'pip').handle,true)
    near(dot(p,'pip').position,[44,22,0])
    near(p.marks[0].run.at(-1),[30,20,0])
})

test('a new branch keeps earlier words, or leaves the old draft intact when an edit collides', () => {
    const {steps} = seeds['borrow-a-wing']
    const draft = steps[0][1].replace('80 55','40 19')
    const [grown] = grow(steps,3,i=>i===0?draft:undefined)
    assert.equal(grown,steps[3][1].replace('80 55','40 19'))
    const changed = steps[2][1].replace('flip([1,0],friend)','flip([0,1],friend)')
    const stored = i=>i===2?changed:undefined
    const [example,notice] = grow(steps,3,stored)
    assert.equal(example,steps[3][1])
    assert.match(notice,/saved/)
    assert.equal(grow(steps,2,stored)[0],changed)
})

test('the second fold undoes the first, but a stroke of ink alone does not name a mirror', () => {
    const [original,reflected,returned] = tracks(tryOn('borrow-a-wing',2,['tip',45,7]))
    assert.notDeepEqual(original,reflected)
    assert.deepEqual(original,returned)
    const fork = seeds['sun-tree'].steps[3][1].replace('flip([1,0],twig,bud)','flip(stem,twig)')
    assert.throws(()=>sketch(fork),/flip over path and path/)
})

test('turn the normal around: same pond. Exchange two slanting folds: opposite quarter-turns', () => {
    const pond = i=>tracks(tryOn('pond-words',i,...stroke)).at(-1)
    assert.deepEqual(pond(1),pond(2))
    assert.notDeepEqual(pond(1),pond(3))
    const blue = i=>tracks(tryOn('second-hand',i,...stroke)).at(-1).at(-1)
    near(blue(3),[-37,12,0])
    near(blue(4),[37,-12,0])
})

test('the same move can separate memories, distinguish glances, or change who always wore the hat', () => {
    const [flight,now,then] = tracks(tryOn('river-stories',3,['bird',50,40],['river',0,10]))
    near(flight[0],[-70,52,0])
    near(now[0],[-70,-32,0])
    near(then[0],[-70,-52,0])
    near(then.at(-1),now.at(-1))
    const fox = i=>dot(tryOn('look-again',i,['fly',89,35]),'fox').heading
    assert.equal(fox(2),45)
    assert.notEqual(fox(2),fox(3))
    const hat = i=>tracks(tryOn('tag-you',i,['cat',34,10],['mouse',8,40]))[0]
    assert.deepEqual(hat(1),[[0,18,0],[34,28,0]])
    assert.deepEqual(hat(2),[[75,18,0],[8,58,0]])
})

test('three opposite promises reject the same hand that a single swapped difference frees', () => {
    const tryLift = i=>tryOn('loose-ends',i,['two',0,22])
    assert.match(tryLift(3).message,/refused/)
    near(dot(tryLift(3),'one').position,[-90,0,0])
    near(dot(tryLift(4),'one').position,[-90,-22,0])
    const sky = sketch(seeds['moon-face'].steps[2][1].replace('75','50'))
    sky.move(['friend',-32,99])
    near(dot(sky.picture(),'friend').position,[-32,50,0])
    assert.equal(dot(sky.picture(),'moon').heading,180)
})

test('a purse counts travel, not the address: moving the start breaks the shortcut', () => {
    const lengths = i=>tracks(tryOn('kings-gifts',i)).map(run=>run.at(-1)[0]-run[0][0])
    assert.deepEqual(lengths(0),[50,50])
    assert.deepEqual(lengths(2),[60,90])
    assert.deepEqual(lengths(3),[60,80])
    assert.deepEqual(lengths(4),[60,90])
})
