import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'
import { recipes, classify, axisLines, linear, inverse, plus, minus, times } from '../../../scripts/play/symmetry/wallpaper.mjs'
import { flight } from '../../../scripts/play/symmetry/print.mjs'

const score = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`,import.meta.url),'utf8')
const cloth = instrument(score('swifts'))
const ink = cloth.runs('swift')
const groups = [
    ['oblique','p1 p2'], ['rectangular','pm pg pmm pmg pgg'], ['centred rectangular','cm cmm'],
    ['square','p4 p4m p4g'], ['hexagonal','p3 p3m1 p31m p6 p6m'],
]

test('the Paperlang sampler alone supplies both periods and every image of all seventeen groups', () => {
    const sampler = instrument(score('wallpaper'))
    const patches = []
    for (const [type,names] of groups) for (const name of names.split(' ')) {
        const runs = sampler.runs(name)
        const points = runs.flat()
        const bounds = [0,1].map(i=>points.map(p=>p[i])).map(a=>[Math.min(...a),Math.max(...a)])
        for (const other of patches) {
            assert.ok(bounds.some(([lo,hi],i)=>hi<other[i][0] || other[i][1]<lo),name+' overlaps another sample')
        }
        patches.push(bounds)
        const count = runs.length/4
        assert.ok(Number.isInteger(count) && count>0)
        const basis = [count,2*count].map(i=>minus(runs[i][0],runs[0][0]))
        for (const [cell,shift] of [[1,basis[0]],[2,basis[1]],[3,plus(...basis)]]) {
            for (let i=0;i<count;i++) {
                const copy = runs[cell*count+i]
                assert.equal(copy.length,3)
                for (const [j,p] of copy.entries()) {
                    assert.ok(Math.hypot(...minus(minus(p,runs[i][j]),shift))<1e-9,name)
                }
            }
        }
        const marks = runs.slice(0,count).flat().map(p=>inverse(basis,p))
        const answer = classify(basis,marks)
        assert.equal(answer.name,name)
        assert.equal(answer.type,type)
        assert.equal(answer.maps.length,count)
    }
})
for (const [type,names] of groups) test('read the '+type+' swifts without the recipe, order, origin or chosen basis', () => {
    for (const name of names.split(' ')) {
        const {basis,marks} = flight(name,ink)
        for (const basisChange of [[[1,0],[0,1]],[[0,1],[1,0]],[[1,2],[0,1]]]) {
            const shifted = marks.map(p=>inverse(basisChange,plus(p,[.137,.243]))).reverse()
            const answer = classify(basisChange.map(v=>linear(basis,v)), shifted)
            assert.equal(answer.name,name)
            assert.equal(answer.type,type)
            assert.equal(answer.maps.length*3,marks.length)
        }
    }
})

test('the same highest order does not determine the mirrors', () => {
    const read = name => flight(name,ink).signature
    const hubs = name => {
        const {hubs,n} = read(name)
        return hubs.filter(h=>h.order===n).map(h=>h.onMirror).sort()
    }
    assert.deepEqual(hubs('p4m'),[true,true])
    assert.deepEqual(hubs('p4g'),[false,false])
    assert.deepEqual(hubs('p3m1'),[true,true,true])
    assert.deepEqual(hubs('p31m'),[false,false,true])
    assert.deepEqual(['pmm','pmg','pgg'].map(name=>read(name).mirrors),[2,1,0])
    const lines = name => [...new Set(axisLines(recipes[name][0],read(name).axes[0],2).map(l=>l.glide))].sort()
    assert.deepEqual(lines('pm'),[false])
    assert.deepEqual(lines('pg'),[true])
    assert.deepEqual(lines('cm'),[false,true])
})

test('classify the marks, not the shape of the cell; refuse a hidden smaller period', () => {
    const {basis,marks} = flight('p4m',ink)
    const altered = [...marks.slice(1),plus(marks[0],[.001,0])]
    assert.equal(classify(basis,altered).name,'p1')
    const doubled = marks.flatMap(([x,y])=>[[x/2,y],[x/2+.5,y]])
    assert.throws(()=>classify([times(basis[0],2),basis[1]],doubled), /primitive/)
    assert.throws(()=>classify(basis,[]),/empty/)
    assert.throws(()=>classify([[1,0],[2,0]],marks),/independent/)
})

const cross = ([x,y],[u,v])=>x*v-y*u
const mod = x => (Math.round(1e5*x)%20000000+20000000)%20000000
const key = p => p.slice(0,2).map(mod).join(',')
const edges = ring => ring.slice(1).map((b,i)=>[ring[i],b])
const straddles = ([a,b],[c,d]) => cross(minus(b,a),minus(c,a))*cross(minus(b,a),minus(d,a)) < -1e-7

function checkSeams(runs) {
    const seams = new Set(), marks = []
    for (let i=0;i<8;i++) {
        const [rim,cut,eye,beak,wing] = runs.slice(6*i)
        const ring = rim.concat(cut.slice().reverse().slice(1))
        const sides = edges(i<4 ? ring : ring.reverse())
        assert.equal(key(ring[0]),key(ring.at(-1)))
        assert.ok(Math.abs(sides.reduce((s,[a,b])=>s+cross(a,b)/2,0)-5000)<1e-7)
        for (const edge of sides) {
            assert.ok(!sides.some(other=>straddles(edge,other)&&straddles(other,edge)))
            const [a,b] = edge
            const seam = [a,times(plus(a,b),.5),b].map(key).join('>')
            assert.ok(!seams.has(seam),seam)
            seams.add(seam)
        }
        for (const p of [eye[0],beak[1],wing[0]]) marks.push(times(p,1/200))
    }
    for (const seam of seams) assert.ok(seams.has(seam.split('>').reverse().join('>')),seam)
    assert.equal(classify([[1,0],[0,1]],marks).name,'p4g')
}

test('the score itself: eight simple swifts fill one cell, each cut paid back by its neighbour, even after a drag', () => {
    for (const tip of [21,12,34]) {
        if (tip!==21) cloth.move({tip:[26,-tip]})
        const runs = cloth.runs('flock')
        for (const [stage,copies] of [['swift',1],['wheel',4],['cell',8],['row',24]]) {
            const paths = cloth.runs(stage)
            assert.equal(paths.length,copies*6)
            assert.equal(paths[0][2][1],-tip-(stage==='row' ? 200 : 0))
        }
        assert.equal(runs.length,9*8*6)
        checkSeams(runs)
        for (let i=0;i<9;i++) {
            const shift = [200*(i%3),200*Math.floor(i/3)]
            for (let j=0;j<48;j++) {
                const copy = runs[48*i+j]
                assert.equal(copy.length,runs[j].length)
                for (const [k,p] of copy.entries()) {
                    assert.ok(Math.hypot(...minus(minus(p,runs[j][k]),shift))<1e-7)
                }
            }
        }
        assert.equal(runs[0][2][1],-200-tip)
    }
})
