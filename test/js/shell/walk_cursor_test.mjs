import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'

const sorted = set => [...set].sort((a, b) => a - b)
const runsOf = selection => selection.runs.map(({ from, to }) => from === to ? `${from}` : `${from}-${to}`)

test('a statement line covers itself and a block line covers its whole range from either end', () => {
    const ast = parseProgram([
        'loop 4 do',
        '  # a comment stays silent',
        '  fw 20',
        '  rt 90',
        '',
        '  jmp 5',
        'end',
        'rt 45',
        'fw 10',
    ].join('\n'))
    const idx = indexWalkCursor(ast)
    assert.ok(idx)

    const loopHead = resolveSelection(idx, 1)
    assert.deepEqual(sorted(loopHead.coveredLines), [1, 2, 3, 4, 5, 6, 7])
    assert.deepEqual(runsOf(loopHead), ['1-7'])
    assert.equal(resolveSelection(idx, 7).signature, loopHead.signature, 'the end keyword addresses the same block')
    assert.equal(resolveSelection(idx, 2), null, 'a comment addresses nothing')
    assert.equal(resolveSelection(idx, 5), null, 'a blank line addresses nothing')
    assert.deepEqual(sorted(resolveSelection(idx, 3).coveredLines), [3])
    assert.deepEqual(runsOf(resolveSelection(idx, 3)), ['3'])
    assert.deepEqual(sorted(resolveSelection(idx, 4).coveredLines), [4])
    assert.deepEqual(sorted(resolveSelection(idx, 6).coveredLines), [6])
    assert.deepEqual(sorted(resolveSelection(idx, 8).coveredLines), [8])
    assert.deepEqual(sorted(resolveSelection(idx, 9).coveredLines), [9])
})

test('runs are the maximal contiguous union of what was addressed', () => {
    const ast = parseProgram([
        'loop 4 do',
        '  fw 20',
        '  rt 90',
        'end',
        'jmp 5',
        'fw 10',
    ].join('\n'))
    const idx = indexWalkCursor(ast)

    const drag = resolveSelection(idx, [{ line: 2, endLine: 3 }])
    assert.deepEqual(sorted(drag.coveredLines), [2, 3])
    assert.deepEqual(runsOf(drag), ['2-3'], 'one drag is one run')

    const multi = resolveSelection(idx, [{ line: 1, endLine: 1 }, { line: 6, endLine: 6 }])
    assert.deepEqual(sorted(multi.coveredLines), [1, 2, 3, 4, 6])
    assert.deepEqual(runsOf(multi), ['1-4', '6'], 'two cursors are two runs')

    const touching = resolveSelection(idx, [{ line: 2, endLine: 2 }, { line: 3, endLine: 3 }])
    assert.deepEqual(runsOf(touching), ['2-3'], 'ranges that touch compose into one passage')
})

test('a selection is its runs, so every equivalent addressing has one signature', () => {
    const ast = parseProgram([
        'def side d do',
        '  loop 2 do',
        '    fw d',
        '    roll 30',
        '  end',
        'end',
        'when 1 do',
        '  side 10',
        'end',
        'as wing do',
        '  fw 5',
        'end',
    ].join('\n'))
    const idx = indexWalkCursor(ast)

    assert.deepEqual(sorted(resolveSelection(idx, 1).coveredLines), [1, 2, 3, 4, 5, 6])
    assert.equal(resolveSelection(idx, 6).signature, resolveSelection(idx, 1).signature)
    assert.deepEqual(sorted(resolveSelection(idx, 2).coveredLines), [2, 3, 4, 5])
    assert.equal(resolveSelection(idx, 5).signature, resolveSelection(idx, 2).signature)
    assert.deepEqual(sorted(resolveSelection(idx, 7).coveredLines), [7, 8, 9])
    assert.equal(resolveSelection(idx, 9).signature, resolveSelection(idx, 7).signature)
    assert.deepEqual(sorted(resolveSelection(idx, 8).coveredLines), [8], 'a call site addresses only itself')
    assert.deepEqual(sorted(resolveSelection(idx, 10).coveredLines), [10, 11, 12])
    assert.equal(resolveSelection(idx, 12).signature, resolveSelection(idx, 10).signature)
    assert.deepEqual(sorted(resolveSelection(idx, 11).coveredLines), [11])
    assert.equal(resolveSelection(idx, 1).hasBindings, false, 'a def header is a block, not a binding')
    assert.equal(resolveSelection(idx, 8).hasBindings, false)
    const law = indexWalkCursor([{ type: 'Law', value: 'affine', meta: {}, children: [], span: { line: 1, endLine: 1 } }])
    assert.equal(resolveSelection(law, 1).hasBindings, true, 'a law line is a binding')

    const nestedBinding = indexWalkCursor(parseProgram([
        'loop 2 do',
        '  let s = 10',
        '  fw s',
        'end',
    ].join('\n')))
    assert.ok(nestedBinding)
    const headerOnly = resolveSelection(nestedBinding, { line: 1, endLine: 1 })
    assert.deepEqual(sorted(headerOnly.coveredLines), [1, 2, 3, 4])
    assert.equal(headerOnly.hasBindings, true, 'selecting a loop header must surface nested bindings inside its covered lines')
})

test('indexes erase programs cleanly while failing closed on syntax errors, meadow fences, and duplicate-line nodes', () => {
    const withErase = indexWalkCursor(parseProgram('fw 10\nerase\nfw 20'))
    assert.ok(withErase)
    assert.deepEqual(sorted(resolveSelection(withErase, 1).coveredLines), [1])
    assert.deepEqual(sorted(resolveSelection(withErase, 2).coveredLines), [2], 'erase is a statement; it just leaves no evidence')
    assert.deepEqual(sorted(resolveSelection(withErase, 3).coveredLines), [3])

    for (const source of [
        'loop 4 do\n  fw 5',
        '###\n```cell\nfw 10\n```\n###',
        '###\nhello\n###\nfw 10',
    ]) {
        assert.equal(indexWalkCursor(parseProgram(source)), null, `expected refusal for:\n${source}`)
    }
    assert.equal(indexWalkCursor([
        { type: 'Call', value: 'fw', meta: {}, children: [], span: { line: 1, endLine: 1 } },
        { type: 'Call', value: 'fw', meta: {}, children: [], span: { line: 1, endLine: 1 } },
    ]), null)
    assert.equal(indexWalkCursor([
        { type: 'Empty', value: '', meta: { meadow: true }, children: [], span: { line: 1, endLine: 1 } },
    ]), null)
})
