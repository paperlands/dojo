import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument, withRule, kite, second, secondBar } from '../../../scripts/play/footprints/mirror.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/looking-glass.plang',import.meta.url),'utf8')
const machine = readFileSync(new URL('../../../scripts/play/rungs/midpoint-mirror.plang',import.meta.url),'utf8')
const broken = kite + source.replace('place star','place kite')
const near = (p,q) => assert.ok(Math.hypot(...p.map((x,i)=>x-q[i])) < 1e-8, `${p} ≠ ${q}`)

function compare(runs, expected, transform) {
    assert.deepEqual(runs.map(r=>r.length),expected.map(r=>r.length))
    runs.forEach((run,i)=>run.forEach((p,j)=>near(p,transform(expected[i][j]))))
}

test('the same three places serve every vertex; two midpoint machines give back the original', () => {
    const { move, runs, bar } = instrument(machine+secondBar)
    const original = runs('target')
    for (const x of [10,0,-120,40]) {
        move({ A:[x,-90], B:[x,90], C:[x,90], D:[x,-90] })
        assert.equal(runs('target'),original)
        compare(runs('image'),original,([u,v,w])=>[2*x-u,v,w])
        compare(runs('echo'),original,p=>p)
        for (const name of ['image','echo']) {
            const [p,m,q] = bar(name)
            near(m,[x,p[1],p[2]])
            near(q,runs(name).at(-1).at(-1))
            near(p.map((v,i)=>m[i]-v),q.map((v,i)=>v-m[i]))
        }
    }
})
test('moving the mirror by 20 moves only the image by 40; crossing it exchanges sides', () => {
    const { move, runs } = instrument(source)
    const star = runs('target'), first = runs('image')
    assert.equal(star[0].length,6)
    move({ A:[20,-90], B:[20,90] })
    assert.equal(runs('target'),star)
    compare(runs('image'),first,([x,y,z])=>[x+40,y,z])
    const bar = runs('glass')
    move({ S:[20,0] })
    near(runs('image')[0][0],[20,0,0])
    move({ S:[50,8] })
    assert.equal(runs('glass'),bar)
    near(runs('image')[0][0],[-10,8,0])
})

test('turn the glass across a broken drawing, then reflect the image again', () => {
    const { move, runs } = instrument(broken+second)
    const original = runs('target')
    assert.deepEqual(original.map(r=>r.length),[4,2])
    move({ A:[-90,-90], B:[90,90] })
    compare(runs('image'),original,([x,y,z])=>[y,x,z])
    compare(runs('echo'),original,([x,y,z])=>[y,108-x,z])
    const first = runs('image')
    move({ C:[90,90], D:[-90,-90] })
    assert.equal(runs('target'),original)
    assert.equal(runs('image'),first)
    compare(runs('echo'),original,p=>p)
})

test('an arbitrary line bisects every pair at right angles; jumps stay separate', () => {
    const { move, runs } = instrument(kite + machine.replace('place star','place kite'))
    for (let i=0; i<24; i++) {
        const t = i*Math.PI/12, dx = Math.cos(t), dy = Math.sin(t)
        move({ B:[100*dx,100*dy], A:[-31,18], S:[i,2*i] })
        const [[a,b],[c,d]] = runs('glass')[0]
        const ink = runs('target'), image = runs('image')
        assert.deepEqual(image.map(run=>run.length),[4,2])
        ink.forEach((run,j)=>run.forEach(([x,y,z],k)=>{
            const [u,v,w] = image[j][k]
            near([(x-u)*(c-a)+(y-v)*(d-b),(x+u-2*a)*(d-b)-(y+v-2*b)*(c-a),z-w],[0,0,0])
        }))
    }
})

test('a missing direction is not an arbitrary reflection; separating the ends restores the image', () => {
    const { move, runs } = instrument(source)
    assert.throws(()=>move({ B:[0,-90] }),/No measure/)
    assert.deepEqual(runs('image'),[])
    move({ B:[0,90] })
    near(runs('image')[0][0],[120,20,0])
})

test('the author chooses the reach: keep, flatten, reflect, stretch', () => {
    const { runs, move } = instrument(source)
    const original = runs('target')
    for (const reach of [0,0.5,1,2,3]) {
        move({ A:[10,-90], B:[10,90], dial:[reach,0] })
        assert.equal(runs('target'),original)
        compare(runs('image'),runs('target'),([x,y,z])=>[x+reach*(10-x),y,z])
    }
})

test('a different point rule changes the instrument, not the traversal', () => {
    const { runs } = instrument(withRule(broken,'p + [p.y,4,p.x]'))
    compare(runs('image'),runs('target'),([x,y,z])=>[x+y,y+4,z+x])
    const slide = instrument(withRule(source,'p + reach*turn(toGlass(p))'))
    compare(slide.runs('image'),slide.runs('target'),([x,y,z])=>[x,y-2*x,z])
    assert.throws(()=>withRule(source,'p +'))
    assert.throws(()=>withRule(source,'p)\\nfw 30'))
})
