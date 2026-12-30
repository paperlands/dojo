import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { near, walk } from './walk.mjs'
import { worldOf } from './harness.mjs'

import { classify } from '../../../scripts/play/symmetry/wallpaper.mjs'
import { act, compose, family, garden, home, inverse, trace } from '../../../scripts/play/challenges/glide.mjs'
const score = readFileSync(new URL('../../../scripts/play/rungs/glide-plane.plang',import.meta.url),'utf8')

function play(slide,extra = '') {
    const { s, point } = walk(score.replace('let slide = 1',`let slide = ${slide}`)+extra,{trace:true})
    const ink = name => s.readScalar(name).value.runs[0]
    const patch = s.readPlace(['host','patch'],'path').value.runs
    return { ink, patch, sprig:ink('sprig'), at:name => worldOf(point(name)) }
}

function same(actual,expected,label) {
    assert.equal(actual.length,expected.length,label)
    actual.forEach((p,i) => near(p,expected[i],`${label}, visit ${i}`))
}

const shift = (run,a,b,c) => run.map(([x,y,z]) => [x+a,y+b,z+c])

test('a bead on the glide plane slides along it while a bead on the diagonal stays put', () => {
    for (const slide of [0,1]) {
        const { at } = play(slide,`let bead = (25*slide,9,13)
let jewel = (7,50*slide-7,-8)
let still = D(jewel)
let once = G(bead)
let twice = G(once)`)
        near(at('still'),at('jewel'),'diagonal mirror')
        near(at('once'),[25*slide,9+50*slide,13],'on the plane')
        near(at('twice'),[25*slide,9+100*slide,13],'one period or no travel')
    }
})
test('the diagonal stays a mirror; changing its offset turns the composed reflection into a glide', () => {
    for (const slide of [0,1]) {
        const { sprig, ink } = play(slide,`let folded = D(sprig)
let twice = D(folded)
let step = G(sprig)
let again = G(step)
let reverse = R(D(R(D(sprig))))`)
        const d = 50*slide
        same(ink('folded'),sprig.map(([x,y,z]) => [d-y,d-x,z]),'diagonal')
        same(ink('twice'),sprig,'two folds')
        same(ink('step'),sprig.map(([x,y,z]) => [d-x,d+y,z]),'turn then fold')
        same(ink('again'),shift(sprig,0,2*d,0),'two steps')
        same(ink('reverse'),shift(sprig,-2*d,0,0),'two steps in the opposite order')
    }
})

test('a skew sprig has no symmetry of its own, even without labels or traversal order', () => {
    const { sprig } = play(1)
    const distances = new Set()
    assert.equal(sprig.length,7)
    for (const [i,[x,y,z]] of sprig.entries()) {
        assert.ok(0<y && y<x && x<25 && 0<z && z<80)
        const edges = sprig.slice(i+1).map(([u,v,w]) => [u-x,v-y,w-z])
        for (const [j,[a,b,c]] of edges.entries()) {
            distances.add(a*a+b*b+c*c)
            for (let k=j+1;k<edges.length;k++) for (let l=k+1;l<edges.length;l++) {
                const [d,e,f] = edges[k], [g,h,t] = edges[l]
                assert.ok(a*(e*t-f*h)+b*(f*g-d*t)+c*(d*h-e*g) !== 0)
            }
        }
    }
    assert.equal(distances.size,21)
})

test('P4mm and P4bm repeat two four-petal flowers without wrapping the glide into the central box', () => {
    for (const slide of [0,1]) {
        const { sprig, patch } = play(slide)
        const d = 50*slide
        const cell = []
        for (let bud of [sprig,sprig.map(([x,y,z]) => [d-x,d+y,z])]) {
            for (let n=0;n<4;n++) {
                cell.push(bud)
                bud = bud.map(([x,y,z]) => [-y,x,z])
            }
        }
        const cells = [-1,0,1]
        let index = 0
        assert.equal(patch.length,216)
        for (const i of cells) for (const j of cells) for (const k of cells) {
            for (const run of cell) same(patch[index++],shift(run,100*i,100*j,80*k),`slide ${slide}, cell ${i},${j},${k}`)
        }
    }
})

test('the two point groups agree but the axial mirror cosets have different squares',()=>{
    for (const slide of [0,1]) {
        const group = family(slide)
        const end = word=>group.walk(word).at(-1)
        assert.deepEqual(end('RD'),end('G'))
        assert.deepEqual(end('DD'),home)
        assert.deepEqual(end('GG'),slide?end('B'):home)
        assert.deepEqual(end('DRDR'),slide?end('a'):home)
        assert.equal(end('G').flip,true)
        for (let n=-3;n<=3;n++) {
            const lift = compose({...home,y:2*n},end('G'))
            const twice = compose(lift,lift)
            assert.equal(twice.y,4*n+2*slide)
            assert.equal(twice.y===0,!slide && n===0)
        }
    }
})

test('the exact actions preserve all 216 sprigs and the shadow recognises the wallpaper without the recipe',()=>{
    for (const slide of [0,1]) {
        const {group,patch,seed,cluster} = garden(score,slide)
        assert.equal(group.number,99+slide)
        assert.equal(cluster.length,8)
        const marks = cluster.flatMap(({run})=>run.map(([x,y])=>[x/100,y/100]))
        for (const {g,run} of patch) {
            assert.deepEqual(compose(g,inverse(g)),home)
            assert.deepEqual(compose(inverse(g),g),home)
            for (const step of Object.values(group.moves)) {
                const next = compose(step,g)
                assert.deepEqual(compose(inverse(step),next),g)
                assert.equal(Math.abs(next.x%2),next.flip?slide:0)
                assert.equal(Math.abs(next.y%2),next.flip?slide:0)
                same(run.map(p=>act(step,p)),seed.map(p=>act(next,p)),group.name)
            }
        }
        const shadow = classify([[1,0],[0,1]],marks)
        assert.equal(shadow.name,slide?'p4g':'p4m')
        assert.equal(shadow.mirrors,slide?2:4)
    }
})

test('the bead can lie on both planes; one fixes the bead and the other can move it',()=>{
    for (const slide of [0,1]) {
        const drawing = garden(score,slide)
        for (const distance of [-30,-18,0,30]) {
            const [start,once,twice] = trace(drawing,distance,'GG')
            const [x,y,z] = start[0]
            assert.deepEqual(once[0],[50*slide-x,y+50*slide,z])
            assert.deepEqual(twice,shift(start,0,100*slide,0))
            assert.deepEqual(trace(drawing,distance,'RD').at(-1),once)
            if (!distance) assert.deepEqual(trace(drawing,0,'D').at(-1)[0],start[0])
        }
    }
})
