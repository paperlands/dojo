import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { steps, wheel } from './wheel.mjs'
import { camView, chain, compose, paperInk, readings, recipe, recipes, sketch, strokes } from './machines.mjs'

const source = name => readFileSync(new URL('../rungs/' + name + '.plang', import.meta.url), 'utf8')
const base = readings([...wheel(source('footprints-wheel'))])
const run = (name,change={}) => compose(base,[{...recipe(name), ...change}])[0]
const close = (x,y) => assert.ok(Math.abs(x-y) < 1e-6, `${x} ≠ ${y}`)
const same = (p,q) => p.forEach((x,i) => close(x,q[i]))
const gap = (p,q) => Math.hypot(p[0]-q[0],p[1]-q[1])

function play(code) {
    const s = buildWorld({ trace:true, clock:()=>0 })
    const host = s.hotSwapChild('host',fork('host',code))
    drive(s,{ maxTicks:300 })
    assert.ok(s.done)
    assert.deepEqual(s.errors,[])
    assert.ok(!host.error)
    return { s, actors:Object.fromEntries(host.children) }
}

test('all eight machines make ordinary walks that replay their vertices', () => {
    const results = new Set()
    for (const name of Object.keys(recipes)) {
        const { pens } = run(name)
        const ink = paperInk(pens)
        results.add(ink)
        const { actors } = play(ink)
        assert.equal(Object.keys(actors).length,pens.length)
        pens.forEach((points,i) => {
            const pen = actors['trail'+(i+1)]
            const [trace] = (pen.batch ?? pen.actorState).traceBuilder.materializeRuns()
            assert.equal(trace.length,steps+1)
            trace.forEach((p,j) => same(p,points[j%steps]))
        })
    }
    assert.equal(results.size,8)
})

test('mix agrees with an authored hand, even beyond the ends of the bar', () => {
    const { s,actors } = play(source('mixing-bar'))
    let time = 50000
    const move = (f,x,y) => {
        assert.equal(s.requestMotion(f,at(x,y),s.motionRevision,'world').kind,'accept')
        for (let i=0; !s.done && i<16; i++) s.tick(time++)
        assert.ok(s.done)
        assert.deepEqual(s.errors,[])
    }
    for (const i of [0,18,24,30,36,48]) {
        const [x,y] = base.wheel[i]
        move(actors.P,3+x,24+y)
        for (const amount of [0, 30, 50, 100, 150, -50]) {
            move(actors.hand,amount*.3,-22)
            same(run('Mixing bar',{amount}).pens[0][i],worldOf(actors.tip))
        }
    }
})

test('only synchronized shadows give a rigid trammel; nudging the pen leaves the bar alone', () => {
    const plain = run('Trammel'), live = run('Trammel',{driver:'wheel'})
    live.joints.forEach(({ left,right,pen },i) => {
        close(gap(left,right),15)
        same(left,plain.joints[i].left)
        same(right,plain.joints[i].right)
        const t = .32 + base.wheel[i][0]/30
        same(pen, [left[0]*(1-t),right[1]*t,0])
    })
    assert.ok(run('Trammel',{lag:3}).joints.some(j => Math.abs(gap(j.left,j.right)-15)>2))
})

test('the second wheel can reverse, the loom borrows separate axes, the echo wraps the recorded cycle', () => {
    const carry = run('Wheel on wheel'), loom = run('Loom'), echo = run('Echo')
    for (let i=0; i<steps; i++) {
        const b = base.wheel[(steps-i*4%steps)%steps]
        same(carry.pens[0][i],base.wheel[i].map((x,j) => x + .46*b[j]))
        same(loom.pens[0][i],[base.wheel[3*i%steps][0],base.wheel[4*i%steps][1],0])
        same(echo.joints[i].right,base.area[(steps+i-9)%steps])
    }
})

test('a hand-drawn cam is read from outside, not by vertex order; lost contact cuts the path', () => {
    const outline = sketch([[-10,-5,0],[10,-5,0],[10,5,0],[-10,5,0]])
    const { joints } = compose({...base,outline},[{...recipe('Cam'),a:'outline'}])[0]
    close(joints[0].left[1],5)
    close(joints[steps/4].left[1],10)
    close(Math.max(...camView(outline,steps/4).map(p=>p[1])),10)
    assert.equal(sketch([[0,0],[0,0],[0,0]]),null)
    const [miss, child] = compose(base,[{...recipe('Cam'),a:'length'},{...recipe('Garden'),mount:'pen0'}])
    assert.equal(miss.pens[0][0],null)
    assert.ok(miss.pens[0].some(Boolean))
    for (const track of child.pens) {
        assert.equal(track[0],null)
        for (const run of strokes(track)) {
            for (let k=1; k<run.length; k++) assert.equal(track.indexOf(run[k]),track.indexOf(run[k-1])+1)
        }
    }
    const { actors } = play(paperInk(child.pens))
    assert.equal(Object.keys(actors).length,child.pens.flatMap(strokes).length)
})

test('every pair can share a pen through either input, the carrier or the nudge', () => {
    const gaps = []
    for (const a of Object.keys(recipes)) for (const b of Object.keys(recipes)) {
        for (const link of ['a','b','mount','driver']) {
            const [, result] = compose(base,[recipe(a),{...recipe(b),[link]:'pen0'}])
            for (const track of result.pens) {
                const places = track.filter(Boolean)
                assert.ok(places.length > 0 && places.flat().every(Number.isFinite))
                if (places.length < steps) gaps.push([a,b,link,steps-places.length])
            }
        }
    }
    assert.deepEqual(gaps,[['Travelling garden','Cam','a',7]])
})

test('a midpoint makes a circle and removes the cam lift from every visit', () => {
    const jobs = chain()
    jobs[0].amount = 50
    const [,cam,loom] = compose(base,jobs)
    cam.joints.forEach(({ left,pen }) => {
        close(left[1],7.5)
        close(pen[1],0)
    })
    loom.pens[0].forEach(p => close(p[1],0))
})
test('a live graft propagates upstream edits; a kept pen is not another live connection', () => {
    const jobs = chain()
    const first = jobs[0]
    const original = compose(base,jobs)
    const saved = structuredClone(original[3].pens[0])
    const changed = compose(base,[{...first,amount:42}, ...jobs.slice(1)])
    const fixed = compose({...base,saved},[{...jobs.at(-1),mount:'saved'}])
    assert.deepEqual(fixed[0].pens,original.at(-1).pens)
    assert.notDeepEqual(changed.at(-1).pens,fixed[0].pens)
    const local = run('Travelling garden',{mount:'still'})
    changed.at(-1).pens.forEach((track,j) => track.forEach((p,i) => {
        same(p,local.pens[j][i].map((x,k) => x+changed[3].pens[0][i][k]))
    }))
    assert.throws(() => compose(base,[{...first,driver:'pen0'}]),/earlier/)
})
