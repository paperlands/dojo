import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/crystal-garden.plang',import.meta.url),'utf8')

function garden(rise,hand = 1) {
    const source = score.replace('let rise = 1',`let rise = ${rise}`).replace('let hand = 1',`let hand = ${hand}`)
    const { s } = walk(source,{trace:true})
    const sprig = s.readScalar('sprig').value.runs[0]
    const patch = s.readPlace(['host','patch'],'path').value.runs
    assert.equal(patch.length,3*3*3*4)
    return { sprig, patch }
}

const minus = (p,q) => p.map((x,i) => x-q[i])
const volume = ([x,y,z],[a,b,c],[u,v,w]) => x*(b*w-c*v)+y*(c*u-a*w)+z*(a*v-b*u)
const turn = ([x,y,z]) => [-y,x,z]
const across = ([x,y,z]) => [y,x,z]

test('a single open sprig stays inside one quadrant and floor, with no repeated distances or coplanar fours', () => {
    const { sprig } = garden(1)
    assert.equal(sprig.length,7)
    const distances = new Set()
    for (const [i,p] of sprig.entries()) {
        const [x,y,z] = p
        assert.ok(x>0 && x<28 && y>0 && y<28 && z>0 && z<20)
        const edges = sprig.slice(i+1).map(q => minus(q,p))
        for (const [j,a] of edges.entries()) {
            distances.add(a.reduce((sum,d) => sum+d*d,0))
            for (let k=j+1;k<edges.length;k++) for (let l=k+1;l<edges.length;l++)
                assert.notEqual(volume(a,edges[k],edges[l]),0)
        }
    }
    assert.equal(distances.size,21)
})

test('each cell carries four ordered quarter turns, reduced before three independent translations', () => {
    for (const rise of [0,1,2,3,-1]) {
        const { sprig, patch } = garden(rise)
        const cells = [-1,0,1]
        let index = 0
        for (const i of cells) for (const j of cells) for (const k of cells) {
            let bud = sprig
            for (let n=0;n<4;n++) {
                const floor = (n*rise+4)%4
                const expected = bud.map(([x,y,z]) => [x+60*i,y+60*j,z+80*k+20*floor])
                assert.deepEqual(patch[index++],expected,`rise ${rise}, cell ${i},${j},${k}, turn ${n}`)
                bud = bud.map(turn)
            }
        }
    }
})

test('reversing the screw alone is not a mirror of the garden: the sprig must change hand too', () => {
    const { patch } = garden(1)
    const reversed = garden(3), mirror = garden(-1,-1)
    const reflected = patch.map(run => run.map(across))
    const strokes = runs => new Set(runs.map(run => JSON.stringify(run)))
    const expected = strokes(reflected)
    assert.equal(expected.size,108)
    assert.deepEqual(strokes(mirror.patch),expected)
    assert.notDeepEqual(strokes(reversed.patch),expected)
})
