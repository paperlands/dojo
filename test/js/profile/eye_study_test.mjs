import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { drive } from '../laws/harness.mjs'
import { walk } from '../laws/walk.mjs'
import { coverage, equalBudget, interiorEye, study } from './eye_study.mjs'

const center = [60, 12, 0]
const rim = Array.from({ length: 192 }, (_, i) => {
    const t = i * Math.PI / 96
    return [center[0] + Math.cos(t), center[1] - Math.sin(t)]
})

function drag() {
    const events = [], world = []
    const history = { events, capture: { events: world, gaps: [], dropped: 0, total: 0 } }
    let revision = 0
    const see = event => world.push({ seq: ++history.capture.total, ...event })
    function accept(at) {
        const request = 'w' + ++revision
        see({ at: at - 1, stage: 'request', roles: { to: { request } } })
        see({ at, stage: 'reply', revision, status: 'accept', roles: { from: { request }, about: { grip: 'g1' } } })
        events.push({ at, type: 'accept', revision, center })
        see({ at, stage: 'landing', status: 'accepted', roles: { from: { grip: 'g1' } }, landed: center })
    }
    function step(queued, start, at, count, done = false) {
        events.push({ type: 'step', revision, queued, start, at, done, count })
        const id = events.length
        events.push({ type: 'publish', revision, at, count, partial: !done, id })
        return { id, revision, key: 'hand-proposal', center, focus: center, rim: rim.slice(0,count), instances: 3*count, ms: 1 }
    }
    function frame(at, layer, submit = true) {
        events.push({ type: 'frame', revision, at, layers: [layer], keep: true, owed: true, other: false,
            submit: submit ? { start: at - 1, at } : null })
    }
    function release(at) { events.push({ type: 'release', revision, at }) }
    return { history, accept, step, frame, release }
}

test('the same number of stitches can describe one arc or the whole rim', () => {
    const { prefix, spaced } = equalBudget({ center, rim })
    assert.equal(prefix.gap, 301.9)
    assert.equal(spaced.gap, 11.3)
    assert.equal(spaced.sectors, '############')
    assert.equal(coverage(center, []), null)
    assert.equal(coverage(center, [rim[191], rim[0], rim[1]]).gap, 356.3)
})

test('an even rim can lose to a prefix near the edge of the eye', () => {
    const source = readFileSync(new URL('../../../scripts/play/shapes/shut-eye.plang', import.meta.url), 'utf8')
    for (const [x,y,prefix,spaced] of [[58,15,36.2,96.7], [97,1,52.1,75.2], [99.9,1,71.2,54.6]]) {
        const w = walk(source, { trace: true })
        w.move('B', x - 76, y)
        drive(w.s)
        const { runs } = w.s.readPlace(['host','lace'], 'path').value
        const segments = runs.map(([from,to]) => ({ from, to }))
        const visits = runs.slice(0,192).map(run => run[0])
        const comparison = equalBudget({ center: [x/2,y/2], rim: visits })
        assert.ok(Math.abs(comparison.prefix.gap - 301.875) < 0.1)
        assert.ok(Math.abs(comparison.spaced.gap - 11.25) < 0.1)
        const result = interiorEye({ center: [x,y], segments, firstOffer: segments.slice(0,32) })
        assert.deepEqual([result.firstCount, result.firstOffer], [32, prefix])
        assert.deepEqual([result.prefix,result.spaced,result.full], [prefix,spaced,100])
        if (x === 99.9) assert.deepEqual([result.start,result.centered], [176,100])
        assert.equal(interiorEye({ center: [100,0], segments }), null)
    }
})

test('attribute work to submitted offers, not the latest step when a frame arrives', () => {
    const { history, accept, step, frame, release } = drag()
    accept(1)
    const first = step(1, 3, 7, 32)
    const second = step(8, 11, 13, 64)
    frame(15, first)
    frame(18, second)
    step(15, 19, 22, 192, true)
    accept(25)
    frame(26, second)
    const final = step(25, 28, 30, 192, true)
    frame(32, final, false)
    release(34)
    frame(35, final)
    const [a,b] = study(JSON.parse(JSON.stringify(history)))
    assert.deepEqual([a.state,a.yielded,a.first,a.last,a.fullMs], ['done',192,32,64,null])
    assert.deepEqual([a.requestMs,a.firstMs,a.lastMs,a.byFirst], [1,14,17,6])
    assert.deepEqual([a.parked,a.initial,a.refinement,a.unseen,a.work], [9,4,2,3,9])
    assert.deepEqual([b.stale,b.wet,b.first,b.byFirst,b.unseen,b.hatchOnly], [1,192,0,null,2,2])
})

test('a restart is not a completed but unsubmitted answer; reject an ungrounded rim', () => {
    const { history, accept, step, release } = drag()
    accept(1)
    step(1, 3, 4, 32)
    accept(6)
    release(7)
    assert.deepEqual(study(history).map(r => r.state), ['restarted','unserved'])
    history.events[0].center = [-16,12,0]
    assert.throws(() => study(history), /world landing/)
    history.capture.dropped = 1
    assert.throws(() => study(history), /incomplete history/)
})
