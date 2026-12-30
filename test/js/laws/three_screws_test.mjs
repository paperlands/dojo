import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { walk as paper } from './walk.mjs'
import { act, compose, drawing, fold, home, inCell, inverse, moves, screws, sides, walk, walkBack } from '../../../scripts/play/challenges/screws.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/three-screws.plang',import.meta.url),'utf8')
const move = (run,dx,dy,dz) => run.map(([x,y,z]) => [x+dx,y+dy,z+dz])

function play(extra = '') {
    const { s } = paper(score+extra,{trace:true})
    const stroke = name => s.readScalar(name).value.runs[0]
    const runs = name => s.readPlace(['host',name],'path').value.runs
    return { stroke, runs, sprig:stroke('sprig') }
}

test('two screws make the third: one order returns home, the other reaches another cell', () => {
    const { stroke, sprig } = play(`let xy = X(Y(sprig))
let yx = Y(X(sprig))
let right = Z(sprig)
let home = X(Y(Z(sprig)))
let away = Z(Y(X(sprig)))`)
    assert.deepEqual(stroke('home'),sprig)
    assert.deepEqual(stroke('away'),move(sprig,60,-70,80))
    assert.deepEqual(stroke('xy'),move(stroke('right'),0,0,-80))
    assert.deepEqual(stroke('yx'),move(stroke('right'),-60,70,0))
})

test('squaring each screw grows a stem, a hedge and a garden without joining the strokes', () => {
    const { runs, sprig } = play()
    const cell = [sprig,
        sprig.map(([x,y,z]) => [30+x,35-y,-z]),
        sprig.map(([x,y,z]) => [-x,35+y,40-z]),
        sprig.map(([x,y,z]) => [30-x,-y,40+z])]
    assert.deepEqual(runs('cell'),cell)
    const spread = (ink,dx,dy,dz) => [-1,0,1].flatMap(n => ink.map(run => move(run,n*dx,n*dy,n*dz)))
    const stem = spread(cell,0,0,80)
    const hedge = spread(stem,0,70,0)
    assert.deepEqual(runs('stem'),stem)
    assert.deepEqual(runs('hedge'),hedge)
    assert.deepEqual(runs('patch'),spread(hedge,60,0,0))
})

const end = word=>walk(word).at(-1)

test('parity carries the turn through every step, even beyond the 27-cell sample',()=>{
    const {patch,seed} = screws(score)
    assert.equal(new Set(patch.map(({g})=>g.join())).size,108)
    for (const {g,run} of patch) {
        const [i,j,k] = g
        assert.ok((i+j+k)%2===0)
        assert.deepEqual(compose(g,inverse(g)),home)
        assert.deepEqual(compose(inverse(g),g),home)
        const folded = run.map((p)=>p.map((x,d)=>x-sides[d]*Math.floor(x/sides[d])))
        assert.deepEqual(seed.map(p=>act(inCell(g),p)),folded)
        for (const step of Object.values(moves)) {
            const next = compose(step,g)
            assert.deepEqual(run.map(p=>act(step,p)),seed.map(p=>act(next,p)))
            assert.deepEqual(compose(inverse(step),next),g)
            assert.deepEqual(fold(next),fold(compose(g,step)))
        }
    }
    assert.deepEqual(end('X'.repeat(100)+'yyZZ'),[100,-2,2])
})

test('reading a walk backwards preserves the folded result; retracing it also inverts each step',()=>{
    assert.deepEqual(end('xy'),end('Z'))
    assert.deepEqual(end('YX'),end('z'))
    assert.deepEqual(end('ZYX'),home)
    assert.deepEqual(end('XYZ'),[2,-2,2])
    for (const word of ['XYZ','YZX','ZXY','YXZ','ZYX','XZY','zXYyZXzyxXY']) {
        const other = end([...word].reverse().join(''))
        assert.deepEqual(fold(end(word)),fold(other))
        const trace = walk(word)
        assert.deepEqual(walk(word+walkBack(word)),[...trace,...trace.slice(0,-1).reverse()])
    }
})

test('growing the ink and folding the journey do not alter the world address',()=>{
    const garden = screws(score), trail = walk('XYZ')
    for (const [stage,count] of [4,12,36,108].entries()) {
        const world = drawing(garden,trail,stage,false)
        const cell = drawing(garden,trail,stage,true)
        assert.equal(world.sprigs.length,count)
        assert.equal(cell.sprigs.length,4)
        assert.deepEqual(cell.route[0],cell.route.at(-1))
        assert.deepEqual(world.route.at(-1),move(world.route[0],60,-70,80))
        for (const run of cell.route) assert.ok(cell.sprigs.some(other=>JSON.stringify(run)===JSON.stringify(other)))
    }
    assert.deepEqual(trail.at(-1),[2,-2,2])
})
