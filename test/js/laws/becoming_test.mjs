import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { beads, perform, seams } from '../../../scripts/play/footprints/becoming.mjs'
import { distance, near } from './walk.mjs'

function score(name) {
    const source = readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
    return (settings, paper = source) => perform(name, paper, settings)
}
const velocity = score('invisible-velocity')
const river = score('living-river')
const wheel = score('dividing-wheel')
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} vs ${b}`)

test('the two pens measure what the walkers did; either rate can survive both corners', () => {
    const original = velocity()
    for (const [drift, spread, gap, middle] of [[-40,0,4,null], [0,10,null,22], [-40,10,null,null], [0,0,4,22], [-20,0,4,null]]) {
        const { rates, frames } = velocity({ drift, spread })
        const a = 20+drift-spread, b = 24+drift+spread
        assert.deepEqual(rates.A, [20, a === 20 ? 20 : null, a])
        assert.deepEqual(rates.B, [24, b === 24 ? 24 : null, b])
        assert.deepEqual(rates.gap, [4, gap, b-a])
        assert.deepEqual(rates.middle, [22, middle, (a+b)/2])
        assert.deepEqual(frames.slice(0,21), original.frames.slice(0,21))
        for (const f of frames) {
            const [[x],[y]] = f.link
            near(f.gap, [f.t*0.06-120,Math.abs(y-x)-18,0])
            near(f.middle, [f.t*0.06-120,(x+y)/2-50,0])
        }
    }
})

test('the raft retraces every sample and preserves area; the red traveller only approaches home', () => {
    let previous = Infinity
    for (const stepsOut of [16,32,64]) {
        const { frames } = river({ stepsOut })
        const last = frames.at(-1)
        for (const [i, f] of frames.entries()) {
            const area = f.raft.slice(1).reduce((total, [x,y], j) =>
                total + (f.raft[j][0]*y-f.raft[j][1]*x)/2, 0)
            close(area,7200)
            close(f.area,area)
            for (const key of ['A','B','C','D']) near(f[key], frames.at(-1-i)[key])
        }
        close(last.driftError, 60*((1+0.5*(4/stepsOut)**2)**stepsOut-1))
        assert.ok(last.driftError > 0 && last.driftError < previous)
        previous = last.driftError
    }
    const onward = river({ returnSign: 1 }).frames
    assert.ok(distance(onward[0].A, onward.at(-1).A) > 20)
})

test('recover spin and shear from one outbound step, without reading their bindings', () => {
    for (const shear of [0,0.5,0.75]) {
        const { dt, frames: [start, next] } = river({ shear })
        const h = dt/1000
        const spin = (next.A[1]-start.A[1])/(h*start.A[0])
        const east = 2*(next.B[0]-start.B[0])/(h*(next.B[1]+start.B[1]))
        close(spin, 1)
        close(east+spin, shear)
    }
})

function checkSeams(frame) {
    for (const [j,key] of seams.entries()) {
        const i = 4*j+3
        const crossed = j%2 ? frame.across : frame.upright
        near(frame[key][0], frame[beads[i]])
        near(frame[key][1], frame[beads[(i+1+8*crossed)%16]])
    }
}

test('a local squeeze chooses the seam and time of division; without it the circle rotates intact', () => {
    for (const [squeeze, split, offset] of [[0,-1,0],[0.05,7,0],[-0.05,7,4],[0.025,11,0]]) {
        const { frames } = wheel({ squeeze })
        assert.equal(frames.findIndex(f => !f.whole), split)
        for (const f of frames) {
            checkSeams(f)
            assert.equal(f.whole+f.across+f.upright,1)
            if (!squeeze) for (const name of beads) close(Math.hypot(...f[name]),80)
        }
        const last = frames.at(-1)
        if (!squeeze) {
            assert.ok(distance(frames[0].A,last.A) > 100)
            continue
        }
        assert.equal(last[offset ? 'upright' : 'across'],1)
        for (const start of [offset,offset+8]) {
            const points = Array.from({length:8}, (_,i) => last[beads[(i+start)%16]])
            const centre = [0,1,2].map(k => points.reduce((sum,p) => sum+p[k],0)/8)
            for (const p of points) assert.ok(Math.abs(distance(p,centre)-20.76)<0.04)
        }
    }
})

test('reversing the order of every actor changes neither the moment nor the partners', () => {
    const { frames, paper } = wheel()
    const start = paper.indexOf('as flank do')
    const actors = paper.slice(start).match(/^as \w+ do\n.*\nend\n/gm)
    assert.equal(actors.length,18)
    const other = wheel({},paper.slice(0,start)+actors.reverse().join(''))
    assert.deepEqual(other.frames,frames)
})
