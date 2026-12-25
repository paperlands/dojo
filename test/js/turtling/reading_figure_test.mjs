import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { recordTerms } from '../../../assets/js/editor/term-focus.js'
import { readingFigure } from '../../../assets/js/turtling/reading_figure.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'

function look(expression, setup = 'let a = (120,65,12)\nlet b = (-50,-15,12)') {
    const text = `${setup}\nas child do\n  jmpto 10 10\n  wait 1\n  label ${expression}\nend`
    const row = recordTerms(text).sightings.find(s => s.nodeValue === 'label')
    const term = row.terms.find(t => t.argument)
    return { row, term, figure: readingFigure(row, term) }
}

test('the same free point casts three different projections, without inventing a heading', () => {
    for (const [facet, tip] of [['x',[120,0,0]], ['y',[0,65,0]], ['z',[0,0,12]]]) {
        const { figure } = look('a.' + facet)
        assert.deepEqual(figure.guides, [{ from: [120,65,12], to: tip }])
        assert.deepEqual(figure.spans, [{ from: [0,0,0], to: tip, directed: true }])
        assert.equal(figure.sources[0].pose, undefined)
    }
})

test('distance follows the actual observer-to-subject segment, not its projection', () => {
    const { figure } = look('a.distance/2')
    assert.deepEqual(figure.spans, [{ from: [10,10,0], to: [65,37.5,6], directed: false }])
    assert.deepEqual(figure.guides, [{ from: [65,37.5,6], to: [120,65,12] }])
})

test('heading extends the recorded nose, not the final one', () => {
    const { row, figure } = look('beacon.heading', 'as beacon do\n  rt 90\n  wait 2\n  lt 90\nend')
    const lines = []
    visitCue({ sighting: row, moves: [], figure }).paint({
        now: 0, projectPoint: ([x,y]) => [x,y],
        sink: { strokePolyline: paths => lines.push(...paths), fillPoly() {} },
    })
    const [[from, to]] = lines
    assert.ok(from[1] < 0 && to[1] < from[1])
    assert.equal(to[0], from[0])
})

test('a difference is anchored at its subtrahend through nested partitions and reversal', () => {
    for (const [expr, start, end] of [
        ['((a.x-b.x)/2)/2', -50, -7.5], ['0.5*(b.x-a.x)', 120, 35],
        ['(a.x+b.x)/2', 0, 35], ['(a.x-b.x)/(2+3)', -50, -16],
    ]) {
        const { figure } = look(expr)
        assert.deepEqual(figure.spans, [{ from: [start,0,0], to: [end,0,0], directed: true }], expr)
    }
    assert.deepEqual(look('(a.x-a.x)/2').figure.spans, [])
})

test('mixed axes, discarded operands and mismatched clocks cannot become a measured interval', () => {
    for (const expr of ['a.x-b.y', 'a.x*b.x', 'a.x*sin(b.x)', 'a.x^2'])
        assert.equal(look(expr).figure, null, expr)
    const { row, term } = look('(a.x-b.x)/2')
    for (const patch of [{ discarded: true }, { facetMs: 900 }, { slot: 9 }]) {
        const terms = row.terms.map((entry, i) => i === 1 ? { ...entry, ...patch } : entry)
        assert.equal(readingFigure({ ...row, terms }, term), null)
    }
    assert.equal(readingFigure({ ...row, termsTruncated: true }, term), null)
})

test('a deferred binding cannot put the offsets of its private calculation on the calling line', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/differential-hoist.plang', import.meta.url), 'utf8')
    const row = recordTerms(source).sightings.find(s => s.line === 19)
    assert.deepEqual(row.terms.filter(t => t.slot === 0).map(t => [source.slice(t.from, t.to), t.value]), [['mid', -9]])
    assert.deepEqual(row.terms.filter(t => t.argument).map(t => t.value), [-9, -126])
})
