import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'
import { at, worldOf } from './harness.mjs'
import { walk, near } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const loom = rung('mirror-loom')

function play(source) {
    const { s, host, point, advance } = walk(source, { trace: true, breathEvery: 0 })
    const drawn = name => s.readPlace(['host', name], 'path').value.runs
    const position = name => worldOf(point(name))
    const mark = name => s.readScalar(name).value.runs[0]
    function pull(name, x, y, z = 0) {
        const pose = { ...at(x, y), position: [x, y, z] }
        const result = s.requestMotion(point(name), pose, s.motionRevision, 'world', { drag: true })
        assert.equal(result.kind, 'accept', result.message)
        advance(0)
    }
    return { s, host, point, position, mark, drawn, pull }
}

function checkCloth(w, x, y, columns = 4, pairs = 3) {
    assert.deepEqual(takeSync(w.host).filter(mark => mark.type === 'vector'), [])
    near(w.position('A'), [x, y, 0])
    near(w.position('B'), [-x, -y, 0])
    const cloth = w.drawn('cloth'), length = w.drawn('lengths').flat(), area = w.drawn('balance').flat()
    const cells = 2 * columns * pairs
    assert.deepEqual(cloth.map(run => run.length), Array(cells).fill(5))
    assert.equal(length.length, 5 * cells)
    assert.equal(area.length, 5 * cells)
    const signed = 2 * x * y
    let sum = 0
    cloth.forEach((run, i) => {
        const row = Math.floor(i / columns), parity = row % 2
        const u = (2 * (i % columns - Math.floor(columns / 2)) + parity) * x
        const v = (row - 2 * Math.floor(pairs / 2)) * y
        const dx = parity ? -x : x
        const corners = [[u,v+y], [u-dx,v], [u,v-y], [u+dx,v], [u,v+y]]
        corners.forEach(([a,b], j) => {
            near(run[j], [a,b,0])
            near(length[5*i+j], [a,b,40*(4*i+j)])
        })
        near(area[5*i], [u,v+y,sum])
        sum += parity ? -signed : signed
        near(area[5*i+4], [u,v+y,sum])
    })
    near(w.position('lengths'), length.at(-1))
    near(w.position('balance'), area.at(-1))
    near(w.mark('scale')[1], [160,-174,0])
    near(w.mark('here')[1], [signed/10,-169,0])
    near(w.mark('there')[1], [-signed/10,-179,0])
    near(w.mark('zero')[0], [0,-183,0])
}

test('either pin turns the same cloth; the signed area reverses through collapse without losing a stitch', () => {
    for (const [hand, sign] of [['A',1], ['B',-1]]) {
        const w = play(loom)
        checkCloth(w, 32, 24)
        for (const [x,y] of [[24,32], [0,40], [-32,24], [40,0], [32,24]]) {
            const revision = w.s.motionRevision
            w.pull(hand, 1.5*sign*x, 1.5*sign*y, sign*10)
            checkCloth(w, x, y)
            assert.equal(w.s.requestMotion(w.point(hand), at(1,2), revision, 'world').kind, 'stale')
        }
    }
})

test('one pair is the gold rim and its glide', () => {
    const w = play(loom.replace('columns = 4', 'columns = 1').replace('pairs = 3', 'pairs = 1'))
    for (const [x,y] of [[24,32], [0,40], [-24,32]]) {
        w.pull('A', x, y)
        checkCloth(w, x, y, 1, 1)
        const [cell, twin] = w.drawn('cloth')
        cell.forEach((p, i) => near(w.mark('rim')[i], p))
        twin.forEach((p, i) => near(w.drawn('twin')[0][i], p))
    }
})

test('fewer rows change both scans, not the mean perimeter; viewing does not add visits', () => {
    const w = play(loom.replace('columns = 4', 'columns = 3').replace('pairs = 3', 'pairs = 2'))
    const edge = 40 / Math.sqrt(2)
    w.pull('A', edge, edge)
    const revision = w.s.motionRevision
    for (let i = 0; i < 5; i++) {
        w.s.syncDisplayAt(0)
        takeSync(w.host)
    }
    checkCloth(w, edge, edge, 3, 2)
    assert.equal(w.s.motionRevision, revision)
})

test('complementary pin rules keep their midpoint while the gold arc reverses across the straight walk', () => {
    const w = play(rung('counterturns'))
    const guide = w.mark('guide')
    for (const x of [-100, -1, 0, 1, 10, 20, 30, 100]) {
        w.pull('dial', x, -122)
        const u = (x + 100) / 200
        const ink = w.mark('ink'), echo = w.mark('echo'), ties = w.drawn('threads')
        assert.equal(ties.length, 12)
        ties.forEach(([a,b], i) => {
            near(a, ink[4*i])
            near(b, echo[4*i])
            near(a.map((v,j) => (v+b[j])/2), guide[4*i])
            near(w.mark('guide')[4*i], guide[4*i])
            if (x === 0) near(a, b)
        })
        near(ink[12], [0,90-150*u,0])
        near(w.mark('tip').at(-1), [(90-30*u)/2, (90-150*u)*Math.sqrt(3)/2, 0])
        if (x === 20) assert.ok(ink.every(p => Math.abs(p[1]) < 1e-8))
    }
})

test('same effect on every seed, different first step, even when the same point is visited twice', () => {
    const w = play(rung('two-memories') + '\nlet seven = answer(7)')
    for (const [x,y] of [[60,0], [0,-18], [-60,9], [30,-36]]) {
        w.pull('hand', x, -96)
        w.pull('launch', -96, y)
        const fixed = w.drawn('fixed')[0], free = w.drawn('free')[0]
        for (const run of [fixed, free]) {
            assert.equal(run.length, 3)
            near(run[0], [-96,y,0])
            near(run[2], [96,4*y+108,0])
        }
        near(fixed[1], [0,2*y+18,0])
        near(free[1], [0,2*y+18*(1+x/60),0])
        near(w.mark('finish')[0], [91,4*y+108,0])
        assert.equal(w.s.readScalar('seven').value, 34)
    }
})

test('a finished walk can supply a nonlinear rule to a different hand', () => {
    const w = play(rung('two-memories').replace('2*s+x', 's*s+x') + `
let book = memory path((1,0),(4,0),(3,0)) 0
let read = book.effect
let readout = read(hand.x)`)
    const record = w.drawn('book')
    for (const x of [1, 7, 0]) {
        w.pull('hand', x, -96)
        assert.equal(w.s.readScalar('readout').value, ((x*x + 1)**2 + 4)**2 + 3)
        assert.equal(w.drawn('book'), record)
    }
})
