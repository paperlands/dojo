import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tales, story } from '../../../scripts/play/challenges/fables.mjs'

function play(key,alternate = false) {
    const tale = tales.find(t=>t.key===key)
    return story(tale,readFileSync(new URL(`../../../scripts/play/rungs/${key}.plang`,import.meta.url),'utf8'),alternate)
}

const near = (a,b) => assert.ok(Math.hypot(...a.map((x,i)=>x-b[i])) < 1e-7,`${a} differs from ${b}`)

test('every invitation shows real ink before and after the child changes the rule', () => {
    for (const tale of tales) {
        const pages = (tale.edit ? [false,true] : [false]).map(alt=>{
            const page = play(tale.key,alt)
            for (const run of tale.sample ?? []) {
                for (const point of run) page.pen(point)
                page.pen(null)
            }
            const [grip] = Object.keys(tale.grips ?? {})
            if (grip) page.move(grip,30,0)
            const ink = page.ink()
            assert.ok(ink.length,tale.key)
            for (const mark of ink) {
                assert.ok(mark.runs.length,`${tale.key}.${mark.name}`)
                assert.ok(mark.runs.flat(2).every(Number.isFinite))
            }
            return ink.map(m=>m.runs)
        })
        if (tale.edit) assert.notDeepEqual(pages[0],pages[1],tale.key)
    }
})

test('rain moves the whole reflection, but only the next step of the fish', () => {
    const river = play('river-stories')
    river.move('bird',0,75)
    river.move('bird',60,40)
    assert.deepEqual(river.lines('then'),river.lines('now'))
    const before = structuredClone(river.lines('then')[0])
    river.move('river',0,10)
    const [then] = river.lines('then'), [now] = river.lines('now')
    assert.deepEqual(then.slice(0,-1),before)
    assert.deepEqual(then.at(-1),now.at(-1))
    assert.deepEqual(now,before.map(([x,y])=>[x,y+20,0]))
})

test('changing the fold keeps both strokes of an invented letter separate', () => {
    for (const key of ['pond-words','second-hand']) for (const alt of [false,true]) {
        const page = play(key,alt)
        const runs = [[[1,4],[2,3],[3,4]],[[1,2],[3,2]]]
        for (const run of runs) {
            run.forEach(p=>page.pen(p))
            page.pen(null)
        }
        for (const {name,runs:ink} of page.ink()) {
            if (name==='water') continue
            assert.deepEqual(ink.map(r=>r.length),[3,2])
            const expected = { mine:[1,4,0], yours:[-1,4,0], word:[1,4,0],
                answer:alt?[-1,4,0]:[1,-4,0], ours:alt?[-4,-1,0]:[1,-4,0], theirs:alt?[4,-1,0]:[-1,-4,0] }
            near(ink[0][0],expected[name])
        }
    }
})

test('both outlines, veins and eyes follow the same wingtip', () => {
    const moth = play('borrow-a-wing')
    for (const p of [[111,32],[54,78]]) {
        moth.move('tip',...p)
        near(moth.lines('wing')[0][2],[...p,0])
        for (const [a,b] of [['wing','twin'],['eye','eyes'],['veins','pair']]) {
            moth.lines(a)[0].forEach(([x,y],i)=>near(moth.lines(b)[0][i],[-x,y,0]))
        }
    }
})

test('a look is taken once; a gaze follows a firefly, even after changing sides', () => {
    for (const both of [false,true]) {
        const w = play('look-again',both)
        const first = w.lines('stare')[0][1]
        for (const [x,y] of [[85,15],[-94,70]]) {
            w.move('fly',x,y)
            for (const name of ['stare','gaze']) {
                const [[u,v],tip] = w.lines(name)[0]
                const scale = 28/Math.hypot(x-u,y-v)
                near(tip,name==='stare'&&!both ? first : [u+(x-u)*scale,v+(y-v)*scale,0])
            }
        }
    }
})

test('a tag changes the wearer on entry, not at every sample while touching', () => {
    const w = play('tag-you')
    const wearer = name=>near(w.position('hat'),w.position(name))
    wearer('cat')
    w.move('cat',30,0)
    wearer('cat')
    w.move('cat',40,0)
    wearer('mouse')
    w.move('cat',55,0)
    wearer('mouse')
    w.move('mouse',-40,20)
    wearer('mouse')
    w.move('mouse',44,10)
    wearer('cat')
    const long = play('tag-you',true)
    long.move('cat',30,0)
    near(long.position('hat'),long.position('mouse'))
})

test('the same five coins trade fortunes when the gifts swap places', () => {
    for (const justGive of [false,true]) {
        const w = play('kings-gifts',justGive)
        for (const first of [1,2,3,4]) {
            w.move('hand',40*first-100,-69)
            assert.equal(w.lines('yours').length,justGive?5:5+first)
            assert.equal(w.lines('mine').length,justGive?5:10-first)
        }
    }
})
