import test from 'node:test'
import assert from 'node:assert/strict'
import { pencilGrid } from '../../../assets/js/turtling/pencil.js'
import { visits } from '../../../assets/js/turtling/geometry.js'
import { near, walk } from './walk.mjs'

const run = (w, name) => w.s.readScalar(name).value.runs[0]
const line = move => `let A = (0,0)
let M
let H
let H.position - A.position = M.position - H.position
let Q = (M.x/2,M.y/2,0)
let hand = trace M
let half = trace H
let reading = trace Q
as M do
  ${move}
end`

test('one line fits the same two-place budget through either midpoint, with or without a clock', () => {
    for (const speed of ['', 'speed 120']) for (const command of ['fw 120', 'goto 120 0', 'fw 120']) {
        const w = walk(line(speed + '\n  ' + command), { traceMax: 2 })
        w.advance(1000)
        for (const name of ['hand', 'half', 'reading']) {
            assert.deepEqual(run(w, name), [[0,0,0], [name === 'hand' ? 120 : 60,0,0]], command)
        }
    }
})

test('a real cut and a second authored leg remain contacts even along the same straight line', () => {
    const w = walk(line('speed 120\n  fw 60\n  fw 60'), { traceMax: 4 })
    w.advance(137)
    w.cut('M', 137)({ armed: false })
    w.advance(1000)
    for (const name of ['hand', 'half', 'reading']) {
        const points = run(w, name), scale = name === 'hand' ? 1 : 0.5
        assert.equal(points.length, 4)
        const expected = [0, 16.44, 60, 120]
        expected.forEach((x, i) => near(points[i], [scale*x,0,0], name))
    }
})

test('a nonlinear reading of a straight trip keeps the turn, not every different speed', () => {
    const w = walk(`let M
let S = ((M.x-6)^2,0,0)
let Q = (S.x,-2*S.x,3*S.x)
let shadow = trace S
let image = trace Q
as M do
  speed 12
  fw 12
end`, { traceMax: 3 })
    const [pencil] = w.point('S').plots
    w.advance(250)
    assert.deepEqual(pencil.preview(250), [[36,0,0], [9,0,0]])
    w.advance(750)
    assert.deepEqual(pencil.preview(750), [[36,0,0], [0,0,0], [9,0,0]])
    w.advance(1000)
    assert.deepEqual(run(w, 'shadow'), [[36,0,0], [0,0,0], [36,0,0]])
    assert.deepEqual(run(w, 'image'), [[36,-72,108], [0,0,0], [36,-72,108]])
})

test('the shadow of a complete turn retains each extremum and the second visit to the origin', () => {
    for (const speed of ['', 'speed 120']) {
        const w = walk(`let M
let S = (M.x,0,0)
let shadow = trace S
as M do
  ${speed}
  arc (120/(2*pi)) 360
end`, { traceMax: 4 })
        w.advance(1000)
        const path = w.s.readScalar('shadow').value
        const seen = [...visits(path)], r = 60 / Math.PI
        assert.deepEqual(seen.map(v => v.start), [true,false,false,false])
        const expected = [0, r, -r, 0]
        seen.forEach(({ place }, i) => near(place, [expected[i],0,0], 'visit ' + i))
    }
})

test('a sampled corner below the refinement threshold is still a corner', () => {
    const frame = { id: 1 }
    for (const width of [1, 1e15]) {
        const sample = u => new Map([[1, { position: [u * width, Math.abs(u - 0.5) / 1024, 0] }]])
        const mark = pencilGrid(sample, [{ frame }], 8).get(frame)
        assert.deepEqual(mark.points, [[0.5 * width,0,0]])
        assert.deepEqual(mark.parameters, [0.5])
    }
})

test('collinear pieces on opposite sides of a missing reading keep both lips of the gap', () => {
    const frame = { id: 1 }
    const sample = u => new Map([[1, { position: u === 0.5 ? null : [u,0,0] }]])
    const mark = pencilGrid(sample, [{ frame, spec: {} }], 4).get(frame)
    const [before, gap, after] = mark.points
    assert.equal(mark.points.length, 3)
    assert.equal(gap, null)
    assert.ok(before[0] < 0.5 && after[0] > 0.5)
    assert.deepEqual(mark.parameters, [before[0],0.5,after[0]])
    const prefix = [{ kind: 'stroke', points: [[0,0,0], before] }, { kind: 'break' }]
    assert.deepEqual(mark.through(0.5).events, prefix)
    assert.deepEqual(mark.through(0.75).events, [...prefix, { kind: 'stroke', points: [after, [0.75,0,0]] }])
})

test('a column is independent of its neighbour’s bends and its own sampling rate', () => {
    const straight = { id: 1 }, curved = { id: 2 }
    for (const n of [8, 24, 48]) {
        const calls = []
        const sample = u => {
            calls.push(u)
            return new Map([[1, { position: [u*u, 3*u*u, -u*u] }], [2, { position: [u, 100*u*u, 0] }]])
        }
        const grid = pencilGrid(sample, [{ frame: straight }, { frame: curved }], n)
        assert.ok(calls.length >= 2*n + 1)
        assert.equal(new Set(calls).size, calls.length)
        assert.deepEqual(grid.get(straight).through(1).events, [{ kind: 'stroke', points: [[0,0,-0], [1,3,-1]] }])
        assert.ok(grid.get(curved).points.length >= n - 1)
    }
})
