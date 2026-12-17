import test from 'node:test'
import assert from 'node:assert/strict'
import { TraceBuilder, tracePoints, wholeWalk } from '../../../assets/js/turtling/trace_builder.js'
import { liveCursor, coldScan, equalRatios, equalGaps } from '../../../assets/js/challenge/first_three_visits.js'
import { spanOccurrence } from '../../../assets/js/turtling/geometry.js'

const root = (b, commitSeq) => ({ ...b.seal(), frameId: 'coil', runIncarnation: 1, commitSeq })

test('an exactly shared 3D vertex is one visit across accepted cuts and a dwell', () => {
    const start = [8.285714285714286, -0.18181818181818182, 0.11764705882352941]
    const vertex = [8, 0, 0], end = [7, 1, 1]
    const b = new TraceBuilder(), c = liveCursor()
    b.recordSegment(start, vertex, true)
    assert.deepEqual(c.update(root(b, 1)).marks.map(m => m.at), [vertex])
    b.recordSegment(vertex, vertex, true)
    b.recordSegment(vertex, end, true)
    b.recordPlace(vertex)
    b.recordSegment(vertex, end, true)
    assert.deepEqual(c.update(root(b, 2)).marks.map(m => m.pointIndex), [1, 5])
    assert.deepEqual(c.update(root(b, 2)), coldScan(root(b, 2)))
})

test('a hairpin inside the tolerance tube has two interior visits even when parameters round to endpoints', () => {
    const screen = { from: [0, 0, 0], to: [32, 0, 0] }
    for (const h of [1e-10, Number.MIN_VALUE]) {
        const from = [7, 1, 0], turn = [8, -h, 0], to = [9, 1, 0]
        const b = new TraceBuilder()
        const incoming = spanOccurrence({ from, to: turn }, screen)
        const outgoing = spanOccurrence({ from: turn, to }, screen)
        assert.equal(incoming.aEnd, null)
        assert.equal(outgoing.aEnd, null)
        if (h === Number.MIN_VALUE) assert.equal(incoming.t, 1)
        b.recordSegment(from, turn, true)
        b.recordSegment(turn, to, true)
        assert.deepEqual(coldScan(root(b, 1)).marks.map(m => m.pointIndex), [1, 2])
    }
})

test('short collinear overlap is ambiguous, not a vertex; a skew span is not an incidence', () => {
    const b = new TraceBuilder()
    b.recordSegment([32 - 1e-10, 0, 0], [33, 0, 0], true)
    assert.equal(coldScan(root(b, 1)).cause, 'overlap')
    const screen = { from: [0, 0, 0], to: [32, 0, 0] }
    assert.equal(spanOccurrence({ from: [6, -1, -1], to: [9, 1, 1 + 2 ** -52] }, screen).kind, 'none')
    assert.deepEqual(spanOccurrence({ from: [32, 0, 0], to: [33, 0, 0] }, screen),
        { kind: 'point', at: [32, 0, 0], aEnd: 'from', bEnd: 'to', bParam: { num: 1n, den: 1n }, t: 0 })
})

test('dwell across points 63/64 is one passage; truncation cannot invalidate a closed prefix', () => {
    const b = new TraceBuilder(70), c = liveCursor()
    let seq = 0
    function append(x, y, cont = true) {
        b.recordSegment(null, [x,y,0], cont)
        const r = root(b, ++seq), a = c.update(r)
        assert.deepEqual(a, coldScan(r))
        return a
    }
    for (let i = 0; i < 63; i++) append(4, 1, false)
    append(4,0); append(4,0)
    assert.deepEqual(append(4,-1).marks.map(m => m.pointIndex), [63])
    append(8,1,false); append(8,-1); append(16,1,false)
    assert.equal(append(16,-1).status, 'closed')
    const cost = c.extractionSteps, pin = root(b,seq)
    const a = append(32,0)
    assert.equal(root(b,seq).truncatedAtTail,true)
    assert.deepEqual(wholeWalk(root(b,seq), () => assert.fail('incomplete walk scanned')), { kind: 'unavailable', reason: 'trace-overflow' })
    assert.equal(pin.truncatedAtTail,false)
    assert.equal(equalRatios(a).status, 'holds'); assert.equal(equalGaps(a).status, 'misses')
    assert.equal(c.extractionSteps,cost)
    assert.equal(b.counters.spineRefCopies,0)
})

test('stationary run, same-place pen lift and atomic overflow', () => {
    const b = new TraceBuilder(6), p = [8,0,0]
    b.recordSegment(p,p,true)
    assert.equal(coldScan(root(b,1)).marks.length,0)
    b.recordSegment(p,[8,1,0],true); b.recordPlace(p); b.recordSegment(p,[8,-1,0],true)
    assert.equal(coldScan(root(b,2)).marks.length,2)
    const pin = root(b,2)
    assert.equal(b.recordSegment(p,p,true,null,true),false)
    p[0]++
    const r = root(b,3)
    assert.equal(r.pointCount,5); assert.equal(coldScan(r).status,'trace-overflow')
    assert.equal(r.tail,pin.tail); assert.equal([...tracePoints(pin)][0].pt[0],8)
})

test('stale delivery cannot revive a replaced walk of the same length', () => {
    const cursor = liveCursor()
    const walk = x => {
        const b = new TraceBuilder()
        b.recordSegment([x,1,0],[x,-1,0],true)
        return b
    }
    const old = root(walk(4),7), fresh = { ...root(walk(9),8), runIncarnation: 2 }
    assert.equal(cursor.update(old).marks[0].at[0],4)
    const next = cursor.update(fresh)
    assert.equal(next.marks[0].at[0],9)
    assert.equal(cursor.update(old),next)
})

test('a materialized run list is frozen and stable until the next write', () => {
    const b = new TraceBuilder()
    b.recordSegment([0, 0, 0], [1, 0, 0], true)
    const first = b.materializeRuns()
    assert.equal(b.materializeRuns(), first)
    assert.equal(first[0][1], [...tracePoints(b.seal())][1].pt)
    assert.equal(Object.isFrozen(first), true)
    assert.equal(Object.isFrozen(first[0]), true)
    assert.throws(() => { first.push([]) })
    assert.throws(() => { first[0].push([2, 0, 0]) })
    b.recordSegment(null, [2, 0, 0], true)
    assert.notEqual(b.materializeRuns(), first)
    assert.deepEqual(b.materializeRuns(), [[[0, 0, 0], [1, 0, 0], [2, 0, 0]]])
})
