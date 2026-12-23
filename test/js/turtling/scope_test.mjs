import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { caretAt } from '../../../assets/js/editor/caret.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { scopeBefore } from '../../../assets/js/turtling/scope.js'
import { buildCompletions, buildBranchCompletions, collectDocScope } from '../../../assets/js/turtling/vocabulary.js'

const atEnd = source => scopeBefore(source, source.split('\n').length)
const names = rows => rows.map(row => row.name)
const item = (source, name, options) => buildCompletions(source, source.length, options).find(row => row.label === name)

test('count belongs to the nearest loop body, not every block or an observed first value', () => {
    const outer = 'loop 6 do\n'
    const expression = '  fw mod(co'
    for (const body of ['', '  when true do\n', '  loop 3 do\n', '  loop 3 do\n  end\n']) {
        const source = outer + body + expression
        const options = { witness: { sightings: [{ line: source.split('\n').length, vars: { count: 0 } }] } }
        const rows = buildCompletions(source, source.length, options).filter(row => row.label === 'count')
        assert.equal(rows.length, 1)
        assert.equal(rows[0].snippet, 'count')
        assert.match(rows[0].detail, /0, 1, 2/)
        assert.equal(rows[0].readout, null)
    }
    for (const before of ['', 'when true do\n', 'loop  do\n', outer + 'end\n', outer + 'def move do\n']) {
        assert.equal(item(before + expression, 'count'), undefined, before)
    }
    assert.equal(item('def move count do\n' + outer + expression, 'count').detail, 'parameter')
})
test('a valid head binds in its body without asking the unwritten suffix for permission', () => {
    const source = 'def petal len do\n  let amount = 2\n  fw l'
    assert.equal(parseProgram(source)[0].type, 'Error')
    const expected = atEnd(source)
    assert.deepEqual(names(expected.locals), ['len', 'amount'])
    assert.deepEqual(expected.enclosingParams, ['len'])
    assert.equal(item(source, 'len').readout, null)
    for (const tail of ['\nend', '\n  when  do', '\nend\nend', '\n  let next = 30']) {
        assert.deepEqual(scopeBefore(source + tail, 3), expected)
    }
    const after = atEnd(source + '\nend\n')
    assert.deepEqual(after.locals, [])
    assert.deepEqual(names(after.defs), ['petal'])
    assert.deepEqual(collectDocScope(source + '\nend', 4).enclosingParams, ['len'])
})

test('a malformed opener cannot steal an end or leave an ambient behind', () => {
    for (const head of ['loop  do', 'when  do', 'as  do', 'def  do', 'loop p in  do', 'def foo 2 do']) {
        const doc = 'as moon do\n  ' + head + '\n    fw 1\nend\nfw m'
        assert.equal(atEnd(doc).self, null, head)
        const site = caretAt(cm.EditorState.create({ doc, selection: { anchor: doc.length } }))
        assert.equal(site.prefix.scope.being, null, head)
    }
})

test('the introduction point is a body boundary, except for the inline function expression', () => {
    const witness = { sightings: [{ line: 1, vars: { speed: 48 } }] }
    assert.equal(item('let amount = am', 'amount'), undefined)
    assert.equal(item('let amount = 4\nlet amount = am', 'amount').kind, 'local')
    for (const header of ['fn wave(speed) ', 'func wave[speed] ', 'def wave speed do\n  fw ']) {
        const speed = item('let speed = 48\n' + header + 'spe', 'speed', { witness })
        assert.equal(speed.detail, 'parameter')
        assert.equal(speed.readout, null)
    }
    const nested = "loop p in ink do\n  when 'ping' msg do\n    fw "
    assert.deepEqual(names(scopeBefore(nested, 1).locals), [])
    assert.deepEqual(names(scopeBefore(nested, 2).locals), ['p'])
    assert.deepEqual(names(atEnd(nested).locals), ['p', 'msg'])
    assert.deepEqual(names(atEnd(nested + '\n  end\n').locals), ['p'])
    assert.deepEqual(names(atEnd(nested + '\n  end\nend\n').locals), [])
})

test('a future shout is a topic, not an introduction of the speaker or its locals', () => {
    const source = "when  do\nend\nas crier do\n let secret = 9\n shout 'bell' 3"
    const scope = scopeBefore(source, 1)
    assert.deepEqual(scope.shouts, ["'bell'"])
    assert.deepEqual(scope.locals, [])
    assert.deepEqual(scope.beings, [])
    assert.ok(buildBranchCompletions(source, 5).items.some(row => row.label === "'bell'"))
    assert.deepEqual(atEnd("shout 'now'").shouts, [])
})

const cell = body => '```\n' + body + '\n```\n'
const open = '```\npe'

test('inherit spelling, not a value or template; no sibling leakage, even with repeated titles', () => {
    const definitions = cell("def petal size do\nend\nlet secret = 4\nshout 'private' 5")
    const chapter = '###\n* A\n' + definitions
    const descendant = chapter + '** B\n' + open
    const hint = item(descendant, 'petal')
    assert.equal(hint.role, 'spelling')
    assert.equal(hint.snippet, 'petal')
    assert.equal(hint.readout, null)
    assert.deepEqual(atEnd(descendant).shouts, [])
    assert.deepEqual(atEnd(descendant).locals, [])
    assert.equal(item(chapter + open, 'petal'), undefined)
    assert.equal(item(chapter + '* A\n** B\n' + open, 'petal'), undefined)
    assert.equal(item('fw 1\n' + descendant, 'petal'), undefined)
    assert.equal(item('def petal do\nend\n###\n' + open, 'petal').role, 'spelling')
    const unfinished = '###\n' + cell('as moon do\n  def petal len do') + '* Child\n' + open
    assert.deepEqual(atEnd(unfinished).enclosingParams, [])
    assert.equal(atEnd(unfinished).self, null)
    assert.equal(item(unfinished, 'petal'), undefined)
})

test('a cell interrupts unfinished frames but does not erase the surrounding program', () => {
    const intro = 'let saved = 4\ndef kept do\nend\ndef outer size do\n  as moon do\n    let hidden = 1\n'
    const fence = '###\nground\n' + cell('def inner do\nend') + '###\n'
    const resumed = atEnd(intro + fence + 'fw ')
    assert.deepEqual(names(resumed.defs), ['kept'])
    assert.deepEqual(names(resumed.locals), ['saved'])
    assert.equal(resumed.self, null)
    assert.deepEqual(resumed.enclosingParams, [])
    const prose = atEnd(intro + '###\nground\n###\nfw ')
    assert.equal(prose.self, 'moon')
    assert.deepEqual(prose.enclosingParams, ['size'])
})

test('cold positions share parser facts, never flattened source or a stale offset', () => {
    const src = 'def star n do\n' + '  fw n\n'.repeat(200) + 'end\n'
    let state = cm.EditorState.create({ doc: src })
    let reads = 0
    const flat = {
        lines: state.doc.lines,
        line(n) { reads++; return state.doc.line(n) },
        toString() { assert.fail('flattened the program') },
    }
    for (let n = 2; n < 200; n += 11) {
        assert.deepEqual(scopeBefore(flat, n).enclosingParams, ['n'])
    }
    assert.equal(reads, flat.lines)
    const old = state.doc
    assert.deepEqual(scopeBefore(old, 100).enclosingParams, ['n'])
    state = state.update({ changes: [{ from: 9, to: 10, insert: 'steps' }, { from: old.line(90).from, insert: '  let j = 4\n' }] }).state
    const doc = state.doc
    assert.deepEqual(scopeBefore(doc, 100), scopeBefore(doc.toString(), 100))
    assert.deepEqual(scopeBefore(doc, 100).enclosingParams, ['steps'])
    assert.deepEqual(names(scopeBefore(doc, 100).locals), ['steps', 'j'])
    assert.deepEqual(scopeBefore(old, 100).enclosingParams, ['n'])
})
