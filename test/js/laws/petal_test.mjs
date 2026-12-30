import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { distance, near, walk } from './walk.mjs'

const paper = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`,import.meta.url),'utf8')
function play(source) {
    const w = walk(source,{trace:true})
    const ink = name => w.s.readScalar(name).value.runs[0]
    const drag = (...args) => { w.move(...args); w.advance(0) }
    return { ink, drag, at:name => worldOf(w.point(name)) }
}

const same = (left,right) => {
    assert.equal(left.length,right.length)
    left.forEach((p,i) => near(p,right[i],`visit ${i}`))
}

test('one number moves every visit through midpoint, collapse, enlargement and point mirror', () => {
    for (const k of [0.5,0,1,2,-1]) {
        const src = paper('grow-a-petal').replace('1/2',String(k))
        const { ink, drag, at } = play(src+'let opposite = flip(seed,petal)\nlet check = change(tip)')
        drag('seed',7,-13)
        drag('tip',-4,8)
        const seed = at('seed')
        same(ink('image'),ink('petal').map(p => p.map((x,i) => seed[i]+k*(x-seed[i]))))
        near(at('check'),ink('image').at(-1),'single tip and mapped visit')
        if (k === -1) same(ink('image'),ink('opposite'))
    }
})

test('a flat petal cannot tell a sheet from a string; lifting the tip separates only depth', () => {
    const src = paper('lift-one-tip')+'let check = change(tip)'
    const string = play(src), sheet = play(src.replace('p.y,seed.z','p.y,p.z'))
    for (const z of [0,37,-29,0]) {
        for (const w of [string,sheet]) w.drag('lift',0,z)
        const turned = string.ink('image'), reflected = string.ink('mirror')
        same(sheet.ink('image'),reflected)
        for (const w of [string,sheet]) near(w.at('check'),w.ink('image').at(-1),'one or many')
        same(turned.map(p => p.slice(0,2)),reflected.map(p => p.slice(0,2)))
        assert.equal(distance(turned.at(-1),reflected.at(-1)),2*Math.abs(z))
        assert.equal(distance(string.ink('red').at(-1),string.ink('green').at(-1)),2*Math.abs(z))
        if (!z) same(turned,reflected)
    }
})

test('same endpoints, different journeys: the taut thread never shortens, even at a quarter-turn', () => {
    const src = paper('through-or-around')
    const { ink, drag, at } = play(src+'let twice = path(turn,swung)')
    const reverse = play(src.replace('mirror(angle/2)*mirror(0)','mirror(0)*mirror(angle/2)'))
    const radius = p => Math.hypot(p[0]-at('seed')[0],p[2]-at('seed')[2])
    const length = line => distance(...ink(line))
    let twoQuarters
    for (const x of [90,45,0,-45,-90]) {
        drag('dial',x,0)
        reverse.drag('dial',x,0)
        const source = ink('petal'), turn = ink('swung'), stretch = ink('pulled')
        near([length('taut'),length('loose')],[radius(at('tip')),Math.abs(x/90)*radius(at('tip'))],'thread lengths')
        source.forEach((p,i) => {
            near([turn[i][1],stretch[i][1],radius(turn[i])],[p[1],p[1],radius(p)],'same knot')
            if (!x) near(stretch[i],[-10,p[1],0],'on the string')
        })
        if (Math.abs(x) === 90) {
            same(turn,stretch)
            same(reverse.ink('swung'),turn)
        }
        if (x === 90) same(turn,source)
        if (!x) {
            near(turn.at(-1),[8,80,-88],'a new spoke')
            near(reverse.ink('swung').at(-1),[-28,80,88],'the other way round')
            twoQuarters = ink('twice')
        }
        if (x === -90) same(twoQuarters,stretch)
    }
})
