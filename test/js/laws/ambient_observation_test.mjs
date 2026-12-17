import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, fork, worldOf } from './harness.mjs'

function world(source, start = at(2, 3)) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const input = s.ambients.mount('pointer', { spatial: true })
    input.update(start)
    const host = s.hotSwapChild('host', fork('host', source))
    const frame = name => host.children.get(name)
    const events = []
    function settle() {
        for (let i = 0; i < 80 && !s.done; i++) {
            s.tick(1000)
            for (const f of s.registry.values()) for (const e of f.channel.drain()) events.push([f.name, e.type])
        }
        assert.deepEqual(s.errors, [])
        assert.equal(s.done, true)
    }
    settle()
    return { s, host, frame, input, events, settle, update(pose) { input.update(pose); settle() },
        point: name => worldOf(frame(name)), runs: name => s.readScalar(name).value.runs }
}

test('a hand-grown bloom starts on the first visit and keeps its last center during absence', () => {
    const w = world(readFileSync(new URL('../../../scripts/play/rungs/hand-bloom.plang', import.meta.url), 'utf8'), false)
    assert.ok(w.s.atCut && w.s.isSettledThrough(1000))
    assert.equal(w.frame('flower'), undefined)
    w.update(at(10,30))
    w.update(at(50,60))
    const flower = w.frame('flower')
    const run = flower.runIncarnation
    w.update(false)
    assert.equal(flower.runIncarnation, run)
    assert.deepEqual(w.point('flower').map(Math.round), [50,60,0])
    w.update(at(-20,5))
    w.update(at(-40,50))
    assert.deepEqual(w.runs('trail'), [[[10,30,0],[50,60,0]], [[-20,5,0],[-40,50,0]]])
})

test('a staircase in the hand keeps its separated treads', () => {
    const w = world('let Q = (pointer.x,round(pointer.x),0)\nlet ink = trace Q', at(0))
    w.update(at(12))
    const steps = w.runs('ink')
    assert.equal(steps.length, 13)
    steps.forEach((r, i) => assert.ok(r.every(p => p[1] === i)))
})
test('an explicit position waits for the hand without exposing a spurious intermediate answer', () => {
    const w = world('let P\nlet P.position = (pointer.x/2,pointer.y,0)\nlet ink = trace P', false)
    assert.ok(w.s.atCut && w.s.isSettledThrough(1000))
    w.update(at(4,3))
    w.update(at(6,3))
    assert.deepEqual(w.runs('ink'), [[[2,3,0],[3,3,0]]])
})
test('a coordinate can start before its source without manufacturing an initial origin', () => {
    const w = world(`let half = pointer.x/2
let Q = (half,0,0)
let ink = trace Q`, false)
    assert.equal(w.frame('Q'), undefined)
    w.update(at(6))
    assert.deepEqual(w.point('Q'), [3,0,0])
    w.update(at(10))
    assert.deepEqual(w.runs('ink'), [[[3,0,0],[5,0,0]]])
})

test('loss of a figure input does not replace the last figure with one at zero', () => {
    const w = world(`def leaf n do
  fw n
end
let size = pointer.x/2
let flake = leaf size`, at(10))
    const run = w.frame('flake').runIncarnation
    w.update(false)
    assert.equal(w.frame('flake').runIncarnation, run)
    w.update(at(10))
    assert.equal(w.frame('flake').runIncarnation, run)
    w.update(at(14))
    assert.equal(w.frame('flake').runIncarnation, run + 1)
})
test('a settled world answers a new hand reading once, without a wait or a render clock', () => {
    const w = world(`def leaf n do
  fw n
end
let half = pointer.x/2
let P = (half,0,0)
let flake = leaf round(half)`)
    const run = () => w.frame('flake').runIncarnation
    const n = run()
    w.update(at(6, 4))
    assert.deepEqual(w.point('P'), [3,0,0])
    assert.equal(run(), n + 1)
    w.update(at(6.2, 8))
    assert.deepEqual(w.point('P'), [3.1,0,0])
    assert.equal(run(), n + 1)
    assert.equal(w.input.update(at(6.2, 8)), false)
    assert.ok(w.s.done)
})

test('absence is neither a zero nor a sample, including through arithmetic and a named scalar', () => {
    for (const x of ['pointer.x/2', 'half']) {
        const w = world(`let half = pointer.x/2
let P = (${x},0,0)
let ink = trace P`)
        w.update(at(4))
        w.update(false)
        assert.deepEqual(w.point('P'), [2,0,0])
        w.update(at(8))
        w.update(at(10))
        assert.deepEqual(w.runs('ink'), [[[1,0,0],[2,0,0]], [[4,0,0],[5,0,0]]])
    }
})

test('a pencil can wait for its first visit and does not draw through a missing hand', () => {
    const w = world('let ink = trace pointer', false)
    assert.deepEqual(w.runs('ink'), [])
    for (const p of [at(1),at(2),false,at(4),at(5)]) w.update(p)
    assert.deepEqual(w.runs('ink'), [[[1,0,0],[2,0,0]], [[4,0,0],[5,0,0]]])
    w.input.unmount()
    w.settle()
    assert.equal(w.input.frame.plots.size, 0)
})

test('an ordinary hand sample and its identity image agree, including a change of engagement', () => {
    const w = world(`let Q = (pointer.x,pointer.y,0)
let hand = trace pointer
let copy = trace Q`, at(1))
    w.update(at(2))
    w.update({ ...at(10), delegate: 'handle' })
    w.update({ ...at(11), delegate: 'handle' })
    assert.deepEqual(w.runs('hand'), [[[1,0,0],[2,0,0]], [[10,0,0],[11,0,0]]])
    assert.deepEqual(w.runs('copy'), w.runs('hand'))
})

test('trace eye subscribes before its first authored use without introducing a camera', () => {
    const empty = world('let ink = trace eye')
    assert.equal(empty.frame('eye'), undefined)
    assert.deepEqual(empty.runs('ink'), [])
    for (const pace of ['', 'speed 120']) {
        const w = world(`let ink = trace eye
as eye do
  ${pace}
  arc 120 360
end`)
        const [r] = w.runs('ink')
        assert.equal(r.length, 49)
        assert.ok(Math.hypot(...r[0]) < 1e-9 && Math.hypot(...r.at(-1)) < 1e-9)
        assert.ok(Math.hypot(...r[24]) > 30)
    }
})
test('the authored eye can be observed without painting, jumps and turns leave no lines', () => {
    for (const pace of ['', 'speed 24']) {
        const w = world(`as eye do
end
let ink = trace eye
as eye do
  ${pace}
  fw 6
  jmp 6
  fw 6
  rt 90
end`)
        assert.deepEqual(w.runs('ink').map(r => r.map(p => Math.round(p[2]))), [[0,-6],[-12,-18]])
        assert.equal(w.events.some(([name, type]) => name === 'eye' && type === 'path'), false)
    }
})
