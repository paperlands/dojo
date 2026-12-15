import test from 'node:test'
import assert from 'node:assert/strict'
import { TracePassage, previewLine, unavailable } from '../../../assets/js/turtling/trace_passage.js'
import { walk } from './walk.mjs'

const [a, b, c, d] = [0, 1, 2, 3].map(x => [x, 0, 0])

test('coordinates do not say whether we travelled, visited, or lost the reading', () => {
    const line = new TracePassage(a).stroke(b)
    const visits = new TracePassage(a).visit(b)
    const gap = new TracePassage(a).break().stroke(b)
    assert.deepEqual(line.events, [{ kind: 'stroke', points: [a, b] }])
    assert.deepEqual(visits.events, [{ kind: 'visit', point: a }, { kind: 'visit', point: b }])
    assert.deepEqual(gap.events, [{ kind: 'break' }])
    assert.deepEqual(previewLine(line), [a, b])
    assert.deepEqual(previewLine(visits), [a, a, null, b, b])
    assert.equal(previewLine(gap), null)
    assert.deepEqual(previewLine(gap.stroke(c)), [b, c])
})

test('contiguous restrictions compose without duplicating endpoints or lending an edge across a break', () => {
    const legs = [
        p => p.stroke(b), p => p.visit(b), p => p.break().stroke(b),
    ]
    for (const first of legs) for (const middle of ['stroke', 'visit']) for (const last of ['stroke', 'visit']) {
        const plain = first(new TracePassage(a))[middle](c)[last](d)
        const x = first(new TracePassage(a)), y = new TracePassage(b)[middle](c), z = new TracePassage(c)[last](d)
        assert.deepEqual(new TracePassage(a).append(x).append(y).append(z), plain)
        assert.deepEqual(new TracePassage(a).append(x).append(new TracePassage(b).append(y).append(z)), plain)
    }
})

test('a return composed with itself visits the departure three times, not indefinitely', () => {
    for (const move of ['visit', 'stroke']) {
        const turn = new TracePassage(a, 4)[move](b)[move](a)
        const twice = new TracePassage(a, 4).append(turn).append(turn)
        assert.deepEqual(turn.append(turn), twice)
        assert.equal(turn.overflow, false)
        assert.deepEqual(turn.end, a)
    }
})

test('after a break, the next departure costs one place exactly when it becomes visible', () => {
    for (const next of ['visit', 'stroke']) {
        const direct = new TracePassage(a, 1).break().stroke(b)[next](c)
        const explicit = new TracePassage(a, 1).break().visit(b)[next](c)
        const prefix = new TracePassage(a, 1).break().stroke(b)
        assert.equal(prefix.overflow, false)
        assert.deepEqual(direct, explicit)
        assert.deepEqual(prefix.append(new TracePassage(b)[next](c)), direct)
        assert.equal(direct.overflow, true)
        const exact = new TracePassage(a, 2).append(new TracePassage(a).break().visit(b)[next](c))
        assert.equal(exact.overflow, false)
        assert.deepEqual(exact.events, direct.events)
        const full = new TracePassage(a, 1).stroke(b).break().stroke(c)[next](d)
        const cut = new TracePassage(a, 1).stroke(b)
        assert.deepEqual(cut.append(new TracePassage(b).break().visit(c)[next](d)), full)
        assert.equal(full.overflow, true)
        assert.deepEqual(full.events.at(-1), { kind: 'visit', point: c })
    }
})

test('a mismatched departure cannot borrow the last contact, even for isolated visits', () => {
    const path = new TracePassage(a).stroke(b).append(new TracePassage(c).stroke(d))
    assert.deepEqual(previewLine(path), [a, b, null, c, d])
    assert.deepEqual(previewLine(new TracePassage(a).break().visit(c)), [c, c])
    assert.equal(new TracePassage(a).append(unavailable), unavailable)
    const prefix = new TracePassage(a).stroke(b)
    assert.deepEqual(prefix.append(new TracePassage(d)), new TracePassage(a).stroke(b))
})

test('a bounded pending buffer keeps the first overrun for the recorder, never a complete-looking prefix', () => {
    const path = new TracePassage(a, 1).stroke(b).stroke(c).stroke(d)
    assert.equal(path.overflow, true)
    assert.equal(path.end, d)
    assert.deepEqual(path.events[0].points, [a, b, c])
    assert.equal(previewLine(path), null)
    assert.equal(new TracePassage(a).append(path), unavailable)
})

test('a constant discrete image has no caps to preview and spends no places', () => {
    const w = walk('let M\nlet A=(0,0*round(M.x),0)\nlet ink=trace A\nas M do\nspeed 12\nfw 12\nend')
    w.advance(500)
    const [trace] = w.point('A').plots
    assert.equal(trace.preview(NaN), null)
    assert.equal(trace.preview(500), null)
    w.cut('M', 500)({ armed: false })
    w.advance(1000)
    assert.deepEqual(w.s.readScalar('ink').value.runs, [])
})
