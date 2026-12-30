import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as parser from '../../../assets/js/turtling/parse.js'
import { sourceAdmission } from '../../../assets/js/turtling/trace_evidence.js'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'

const { parseProgram, reparseProgram, readArguments } = parser
const basis = { docId: 'paper', sourceRev: 1 }

test('argument clipping starts after the command head', () => {
    const [call] = parseProgram('  label a + b # note')
    assert.equal(call.children[0].value, 'a + b')
    assert.deepEqual(readArguments('goto 1 + 2, 3 + 4'), ['goto', '1 + 2', '3 + 4'])
})

test('whole arguments have raw UTF-16 ranges across indentation, astral text and CRLF', () => {
    const src = '\t label "🜁"  10 # note\r\n  goto 1 + 2, 3 + 4'
    const [label, go] = parseProgram(src)
    const ast = parseProgram(src)
    const [currentLabel, currentGo] = ast
    assert.equal(parser.argumentRange(ast, label, 0), null)
    assert.equal(parser.argumentRange(ast, go, 0), null)
    const second = src.indexOf('  goto')
    for (const [call, index, line, col, from, raw] of [
        [currentLabel, 0, 1, 8, 8, '"🜁"'], [currentLabel, 1, 1, 14, 14, '10'],
        [currentGo, 0, 2, 7, second + 7, '1 + 2'], [currentGo, 1, 2, 14, second + 14, '3 + 4'],
    ]) {
        const range = parser.argumentRange(ast, call, index)
        assert.deepEqual(range, { line, col, endCol: col + raw.length, from, to: from + raw.length })
        assert.equal(src.slice(range.from, range.to), call.children[index].value)
        assert.ok(Object.isFrozen(range))
    }
})

test('declaration inputs retain exact source offsets when a statement moves', () => {
    const source = 'let d = A.x +  10\r\nlet line = fw (A.x + d) # drawn'
    const ast = parseProgram(source)
    const admission = sourceAdmission(ast, basis)
    const original = admission.argumentSite(ast[1], 0)
    const edited = '\r\n  ' + source.replace('let line', '\tlet line')
    const next = reparseProgram(edited, source, ast)
    for (const node of next.filter(n => n.type === 'Declaration')) {
        const { from, to } = parser.argumentRange(next, node, 0)
        assert.equal(edited.slice(from, to), node.meta.expr)
        assert.equal(from, edited.indexOf(node.meta.expr))
    }
    assert.equal(source.slice(original.range.from, original.range.to), 'fw (A.x + d)')
    assert.equal(original.range.line, 2)
})

test('adoption moves the editor range without moving an old admitted site', () => {
    const src = 'fw (1 + 2)\r\nloop 1 do\r\n fw (1 + 2)\r\nend\r\nfw 4'
    const ast = parseProgram(src)
    const first = ast[0], second = ast[1].children[0], tail = ast[2]
    const admitted = sourceAdmission(ast, basis)
    const a = admitted.argumentSite(first, 0), b = admitted.argumentSite(second, 0)
    assert.notEqual(a.statementSite, b.statementSite)
    assert.deepEqual(b.slot, ['argument', 0])
    assert.ok(Object.isFrozen(b) && Object.isFrozen(b.slot))
    assert.notEqual(sourceAdmission(ast, basis).argumentSite(second, 0), b)
    const edited = '  fw (1 + 2)\r\n\r\nloop 1 do\r\n fw (1 + 2)\r\nend\r\nfw 4'
    const next = reparseProgram(edited, src, ast)
    assert.equal(next[0], first)
    assert.equal(next[2].children[0], second)
    assert.equal(next[3], tail)
    assert.equal(parser.argumentRange(next, first, 0).col, 5)
    assert.equal(parser.argumentRange(next, second, 0).line, 4)
    assert.equal(parser.argumentRange(next, tail, 0).line, 6)
    assert.equal(parser.argumentRange(ast, first, 0).col, 3)
    assert.equal(admitted.argumentSite(second, 0), b)
    assert.equal(b.range.line, 3)
    assert.equal(src.slice(b.range.from, b.range.to), '(1 + 2)')
})

test('revision ranges agree with a fresh parse through chained edits and reuse', () => {
    const ranges = (ast) => {
        const result = []
        const visit = (node) => {
            if (node.type === 'Call') {
                result.push(node.children.map((_, index) => parser.argumentRange(ast, node, index)))
            }
            node.children.forEach(visit)
        }
        ast.forEach(visit)
        return result
    }
    let source = 'fw 1\rdef step(x) do\r\tfw(x + 2)\rend\rfw 4\rfw 5\r'
    let ast = parseProgram(source)
    const original = ranges(ast)
    const first = ast
    for (const nextSource of [
        source.replace('fw 1\r', 'fw 1\r\r'),
        source.replace('fw 4\r', 'fw 4\r\r'),
        `###\nNotes\n###\n${source}`,
        source.replaceAll('\r', '\r\n'),
    ]) {
        const next = reparseProgram(nextSource, source, ast)
        assert.deepEqual(ranges(next), ranges(parseProgram(nextSource)))
        ast = next
        source = nextSource
    }
    assert.deepEqual(ranges(first), original)
})

test('meadow views keep document offsets but cannot look up sibling sites', () => {
    const src = 'fw 2\r\n###\r\n* Section\r\n```\r\n  fw 5\r\n```\r\n** Child\r\n```\r\n  fw 7\r\n```\r\n###\r\n'
    const ast = parseProgram(src)
    const [parent, child] = parser.phaseCells(ast)
    const bare = parser.stripCells(ast)
    const parentCall = parent.nodes[0], childCall = child.nodes[0]
    for (const [nodes, call] of [[bare, bare[0]], [parent.nodes, parentCall], [child.nodes, childCall], [child.vocabNodes, parentCall]]) {
        const range = parser.argumentRange(nodes, call, 0)
        assert.deepEqual(range, parser.argumentRange(ast, call, 0))
        assert.equal(src.slice(range.from, range.to), call.children[0].value)
        assert.equal(parser.provenanceOf(nodes), undefined)
    }
    assert.equal(parser.argumentRange(parent.nodes, childCall, 0), null)
    assert.equal(parser.argumentRange(child.nodes, parentCall, 0), null)
    assert.equal(parser.argumentRange(child.vocabNodes, childCall, 0), null)
    assert.equal(parser.argumentRange(bare, childCall, 0), null)

    const scheduler = buildWorld({ trace: true, clock: () => 0 })
    const frame = scheduler.hotSwapChild('cell', {
        ...fork('cell', child.code), code: { ast: child.nodes }, source: basis,
    }, { deferStart: true })
    const site = frame.batch.sourceAdmission.argumentSite(childCall, 0)
    assert.equal(site.range.line, 9)
    assert.equal(src.slice(site.range.from, site.range.to), '7')
    assert.equal(frame.batch.sourceAdmission.argumentSite(parentCall, 0), null)
    drive(scheduler)
    const trace = scheduler.readAcceptedTrace(['cell'])
    assert.deepEqual(trace.source, basis)
    assert.equal([...tracePoints(trace)].at(-1).span.line, site.range.line)
})
test('split records and thawed trees do not acquire guessed ranges', () => {
    const ast = parseProgram('loop 1 do\nfw 2\nend fw 3\nlet A = origin')
    const call = ast.find(node => node.type === 'Call')
    assert.equal(call.value, 'fw')
    assert.equal(parser.argumentRange(ast, call, 0), null)
    assert.equal(parser.argumentRange(ast, ast.at(-1), 0), null)
    const thawed = JSON.parse(JSON.stringify(parseProgram('fw 3')))
    assert.equal(parser.argumentRange(thawed, thawed[0], 0), null)
    assert.equal(sourceAdmission(thawed, basis).argumentSite(thawed[0], 0), null)
})
