import test from 'node:test'
import assert from 'node:assert/strict'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { querySubtreeCues } from '../../../assets/js/turtling/cue_ledger.js'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'
import { deps, fork } from '../laws/harness.mjs'

const ring = `loop 360 do
    fw 3
    rt 1
  end`

function orbit(body, options = {}, { prelude = '', move = 'fw 10\n  rt 30', invoke = null } = {}) {
    const scheduler = createScheduler(metaRoot(), {
        createDeps: deps, clock: () => 0,
        execOpts: { traceGeometry: true, reuseStrokes: true, ...options },
    })
    const host = scheduler.hotSwapChild('host', {
        ...fork('host', `${prelude}
loop 3 do
  ${move}
  ${invoke ?? `as moving do
    ${body}
  end`}
  wait 1
end`), source: { docId: 'orbit', sourceRev: 1 },
    }, { deferStart: true })
    const read = t => {
        scheduler.tick(t)
        host.channel.drain()
        const child = host.children.get('moving')
        assert.deepEqual(scheduler.errors, [])
        const state = child.actorState
        return {
            trace: scheduler.readAcceptedTrace(['host', 'moving']),
            events: child.channel.drain(),
            stroke: state.localStroke,
            copies: state.traceBuilder.counters.coordCopies,
            cues: querySubtreeCues([{ frame: child, ledger: state.cueLedger }], { whole: true }),
            commands: child.commandCount, reductions: state.reductions, pose: state.transform,
            recurses: state.recurseCount,
            birth: child.logicalBirth, run: child.runIncarnation,
        }
    }
    return { read, scheduler }
}

test('a rigid stroke reuses local geometry but every placement owns its world trace', () => {
    const fast = orbit(ring), slow = orbit(ring, { reuseStrokes: false })
    const a = fast.read(0), b = fast.read(1000), c = fast.read(2000)
    assert.ok(a.stroke)
    assert.equal(b.stroke, a.stroke)
    assert.equal(c.stroke, a.stroke)
    assert.equal(b.copies, 0)
    assert.equal(c.commands, 2160)
    fast.scheduler.removeChild('host')
    for (const [i, result] of [a, b, c].entries()) {
        const { stroke, copies, trace, ...actual } = result
        const { stroke: _, copies: __, trace: reference, ...expected } = slow.read(i * 1000)
        assert.deepEqual(actual, expected)
        assert.deepEqual([...tracePoints(trace)], [...tracePoints(reference)])
        assert.equal(trace.pointCount, 361)
        assert.equal(trace.runIncarnation, i + 1)
        assert.equal(trace.extent, reference.extent)
    }
    assert.notDeepEqual([...tracePoints(b.trace)][0].pt, [...tracePoints(c.trace)][0].pt)
})

function compare(body, setup) {
    const fast = orbit(body, {}, setup), slow = orbit(body, { reuseStrokes: false }, setup)
    return [0, 1000, 2000].map(t => {
        const { stroke, copies, trace, ...actual } = fast.read(t)
        const { stroke: _, copies: __, trace: reference, ...expected } = slow.read(t)
        assert.deepEqual(actual, expected)
        assert.deepEqual([...tracePoints(trace)], [...tracePoints(reference)])
        return { stroke, copies }
    })
}

test('a nested drawing compiles across calls, math functions, conditionals and multiple source spans', () => {
    const prelude = `fn radius(t) 3*(1-cos(t))
draw petal n do
  loop n do
    fw radius(count*10)
    when count<4 do
      fw 1
    end
    rt 360/n
  end
end
draw flower sides do
  loop 3 do
    petal sides
    lt 120
  end
end`
    const [a, b, c] = compare('flower 36', { prelude })
    assert.ok(a.stroke)
    assert.equal(b.stroke, a.stroke)
    assert.equal(c.copies, 0)
    assert.equal(c.stroke.points.length, 121)
    assert.equal(new Set(c.stroke.spans.map(s => s.line)).size, 2)
})

test('non-loop paths and spatial arcs preserve all samples and tags', () => {
    const [a, b] = compare('forward 5\n  pitch 45\n  arc (4/(sqrt(60*60+15*15+10*10)*pi/180)) 60 15 10\n  fd 2')
    assert.ok(a.stroke)
    assert.equal(b.stroke, a.stroke)
    assert.equal(b.copies, 0)
})

test('an inner count is bound, while enclosing count and birth time invalidate the shape', () => {
    const [a, b] = compare('loop 8 do\n fw count+1\n rt 45\nend')
    assert.ok(a.stroke)
    assert.equal(b.stroke, a.stroke)
    for (const expr of ['count+1', 'birthtime+1']) {
        const [first, next] = compare(`fw ${expr}`)
        assert.ok(first.stroke)
        assert.equal(first.stroke.plan, next.stroke.plan)
        assert.notEqual(first.stroke, next.stroke)
        assert.ok(next.copies > 0)
    }
})

test('a world-space curve can only be reused in the same placement', () => {
    const curve = 'loop 12 do\n goto (1-cos(count*30))*cos(count*30) (1-cos(count*30))*sin(count*30)\nend'
    for (const body of [curve, 'fw x+2']) {
        const [a, b] = compare(body, { move: '' })
        assert.ok(a.stroke)
        assert.equal(b.stroke, a.stroke)
        const [moving, changed] = compare(body)
        assert.notEqual(moving.stroke, changed.stroke)
        assert.ok(changed.copies > 0)
    }
})

test('a caller changing an unused argument does not invalidate a geometry plan', () => {
    const prelude = `draw stamp size unused do
  as moving do
    loop 4 do
      fw size
      rt 90
    end
  end
end`
    const [a, b] = compare(null, { prelude, invoke: 'stamp 3 count' })
    assert.ok(a.stroke)
    assert.equal(b.stroke, a.stroke)
    const [c, d] = compare(null, { prelude, invoke: 'stamp count+1 3' })
    assert.ok(d.copies > 0)
    assert.equal(c.stroke.plan, d.stroke.plan)
    assert.notEqual(d.stroke, c.stroke)
})

test('a new numeric definition replaces the previously compiled meaning', () => {
    const [a, b] = compare('fw length', { move: 'fn length count+2' })
    assert.ok(a.stroke)
    assert.notEqual(a.stroke, b.stroke)
    assert.ok(b.copies > 0)
})

test('repeated invocations of the same ambient site warm up even without a parent loop', () => {
    const scheduler = createScheduler(metaRoot(), {
        createDeps: deps, clock: () => 0, execOpts: { traceGeometry: true, reuseStrokes: true },
    })
    const host = scheduler.hotSwapChild('host', fork('host', `draw stamp do
  as moving do
    fw 5
    rt 90
    fw 3
  end
end
stamp
wait 1
stamp
wait 1
stamp`), { deferStart: true })
    for (const t of [0, 1000]) scheduler.tick(t)
    const child = host.children.get('moving')
    const saved = child.actorState.localStroke
    assert.ok(saved)
    scheduler.tick(2000)
    assert.equal(child.runIncarnation, 3)
    assert.equal(child.actorState.localStroke, saved)
    assert.equal(child.actorState.traceBuilder.counters.coordCopies, 0)
    assert.deepEqual(scheduler.errors, [])
})

test('volatile reads and effects inside callees cannot disappear on replay', () => {
    for (const [prelude, body] of [
        ['fn jitter(n) random*n', 'fw jitter(4)'],
        ['draw mark do\n fw 1\n shout "hello"\nend', 'mark'],
        ['draw mark do\n fw 1\n when count>0 do\n  wait 0\n end\nend', 'mark'],
        ['let side = 5', 'fw side'],
    ]) {
        const { read } = orbit(body, {}, { prelude })
        for (const t of [0, 1000]) {
            const result = read(t)
            assert.equal(result.stroke, undefined)
            assert.ok(result.copies > 0)
        }
    }
})

test('a draw that shadows a primitive is checked by its body, not its spelling', () => {
    const prelude = 'draw forward n do\n fd n+birthtime\nend'
    const [a, b] = compare('forward 2', { prelude })
    assert.ok(a.stroke)
    assert.notEqual(a.stroke, b.stroke)
    assert.ok(b.copies > 0)
})

test('volatile inputs, instrumented walks, split paths and bounded traces keep ordinary execution', () => {
    for (const [body, options] of [
        [ring.replace('fw 3', 'fw random+1'), {}],
        [ring, { witnessObserver() {} }],
        [ring, { traceOccurrences: true }],
        [ring, { strokeMax: 50 }],
        [ring, { traceMax: 12 }],
    ]) {
        const { read } = orbit(body, options)
        const first = read(0), second = read(1000)
        assert.equal(first.stroke, undefined)
        assert.equal(second.stroke, undefined)
        assert.ok(second.copies > 0)
    }
})

test('a changed cue ledger cannot be replayed into a later placement', () => {
    const { read } = orbit(ring)
    const first = read(0)
    first.stroke.ledger.clear()
    const second = read(1000)
    assert.notEqual(second.stroke, first.stroke)
    assert.equal(second.cues.segments.length, 360)
})
