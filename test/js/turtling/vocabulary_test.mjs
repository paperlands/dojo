import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { classifyCursor, collectDocScope, buildCompletions, buildBranchCompletions, spliceCompletionCandidate } from '../../../assets/js/turtling/vocabulary.js'
import { COMMAND_SPECS } from '../../../assets/js/turtling/commands.js'
import { branchSlotAt, canonicalCommandName } from '../../../assets/js/turtling/forms.js'
import { SCALAR_BUILTINS } from '../../../assets/js/turtling/mafs/tower.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { ALL_TRAY_INKS, PAINT_BOX, mixOklab } from '../../../assets/js/turtling/color_ink.js'

const at = (text, offset) => classifyCursor(text, offset)
const end = (text) => text.length
const find = (items, label) => items.find((item) => item.label === label)
const labels = (items) => new Set(items.map((item) => item.label))
const canonicalOf = (spec) => canonicalCommandName(spec)

describe('classifyCursor', () => {
    test('plain code: expression after a command head, statement at line start', () => {
        const doc = 'fw 20\nrt 90'
        const expression = at(doc, doc.indexOf('fw ') + 3)
        assert.equal(expression.kind, 'expression')
        assert.equal(expression.command, 'fw')
        assert.equal(expression.line, 1)
        assert.equal(expression.col, 3)
        assert.equal(expression.from, 3)
        assert.equal(expression.to, 3)
        assert.equal(expression.prefix, '')

        const statement = at(doc, doc.indexOf('\n') + 1)
        assert.equal(statement.kind, 'statement')
        assert.equal(statement.inBlock, false)
        assert.equal(statement.command, 'rt')
    })

    test('statement after do, expression inside a block', () => {
        const doc = 'loop 2 do\n  fw \nend'
        const inside = at(doc, doc.indexOf('fw ') + 3)
        assert.equal(inside.kind, 'expression')
        assert.equal(inside.inBlock, true)
        assert.equal(inside.indent, 2)

        const oneLine = at('loop 2 do ', end('loop 2 do '))
        assert.equal(oneLine.kind, 'statement')
        assert.equal(oneLine.inBlock, true)

        const typed = at('loop 4 do f', end('loop 4 do f'))
        assert.equal(typed.kind, 'statement')
        assert.equal(typed.prefix, 'f')
        assert.equal(typed.from, 'loop 4 do f'.lastIndexOf('f'))
        assert.equal(typed.inBlock, true)

        const close = at(doc, doc.lastIndexOf('end'))
        assert.equal(close.kind, 'statement')
        assert.equal(close.inBlock, true)
    })

    test('facet after an identifier dot', () => {
        const doc = 'let A\nfw A.pos'
        const facet = at(doc, end(doc))
        assert.equal(facet.kind, 'facet')
        assert.equal(facet.subject, 'A')
        assert.equal(facet.prefix, 'pos')
        assert.equal(facet.from, doc.lastIndexOf('.') + 1)
        assert.equal(facet.to, end(doc))

        const empty = at('fw A.', end('fw A.'))
        assert.equal(empty.kind, 'facet')
        assert.equal(empty.prefix, '')
    })

    test('meadow prose, headlines, fences, and margin comments are inert', () => {
        const doc = '###\n* Chapter\nprose here\n###\n# note\nfw 10'
        const cell = '###\n```\nfw 10\n```\n###'
        assert.equal(at(cell, cell.indexOf('```') + 1).kind, 'inert')
        assert.equal(at(cell, cell.indexOf('fw 10') + 3).kind, 'expression')
        assert.equal(at(doc, doc.indexOf('prose') + 2).kind, 'inert')
        assert.equal(at(doc, doc.indexOf('Chapter') + 2).kind, 'inert')
        assert.equal(at(doc, doc.indexOf('# note') + 2).kind, 'inert')
        assert.equal(at(doc, doc.indexOf('###') + 1).kind, 'inert')
        assert.equal(at(doc, doc.indexOf('fw 10') + 3).kind, 'expression')
    })

    test('inBlock resets at explicit and implicit cell boundaries and ignores stray leading end', () => {
        const closed = ['###', '```', 'def a do', '```', '```', ''].join('\n')
        assert.equal(at(closed, end(closed)).inBlock, false)

        const implicit = ['###', '```', 'def a do', '###', ''].join('\n')
        assert.equal(at(implicit, end(implicit)).inBlock, false)

        const stray = 'end\nloop 3 do\n  '
        assert.equal(at(stray, end(stray)).inBlock, true)
    })

    test('strings are inert, interpolation is expression scope', () => {
        const quoted = "label 'hi' 10"
        assert.equal(at(quoted, quoted.indexOf('hi') + 1).kind, 'inert')

        const interpolated = "label '[A.x]' 10"
        const facet = at(interpolated, interpolated.indexOf('A.x') + 3)
        assert.equal(facet.kind, 'facet')
        assert.equal(facet.subject, 'A')
        assert.equal(facet.prefix, 'x')
        assert.equal(facet.inInterpolation, true)

        const expression = at("label '[fw 20]' 10", "label '[fw 20]' 10".indexOf('fw ') + 3)
        assert.equal(expression.kind, 'expression')
        assert.equal(expression.inInterpolation, true)
        assert.equal(expression.command, 'label')
    })

    test('color and let heads', () => {
        const color = at('color ', end('color '))
        assert.equal(color.kind, 'expression')
        assert.equal(color.command, 'color')

        const naming = at('let speed', end('let speed'))
        assert.equal(naming.kind, 'statement')
        assert.equal(naming.command, 'let')

        const value = at('let speed = ', end('let speed = '))
        assert.equal(value.kind, 'expression')
    })

    test('def and as naming headers stay statement scope instead of triggering math expressions', () => {
        const defName = at('def petal do\n  \nend', 9)
        assert.equal(defName.kind, 'statement')
        assert.equal(defName.command, 'def')

        const defParam = at('def petal size do\n  \nend', 14)
        assert.equal(defParam.kind, 'statement')
        assert.equal(defParam.command, 'def')

        const asName = at('as sky do\n  \nend', 6)
        assert.equal(asName.kind, 'statement')
        assert.equal(asName.command, 'as')
    })
})

describe('collectDocScope', () => {
    const doc = [
        'def petal size do',
        '  fw size',
        'end',
        'fn wave(t) (sin(t) * 20)',
        'let speed = 48',
        'let A',
        'as sky do',
        '  fw 1',
        'end',
    ].join('\n')

    test('collects defs, fns, locals, and beings', () => {
        const scope = collectDocScope(doc, 9)
        assert.deepEqual(scope.defs, [{ name: 'petal', params: ['size'], line: 1 }])
        assert.deepEqual(scope.fns, [{ name: 'wave', params: ['t'], line: 4 }])
        assert.deepEqual(scope.locals, [
            { name: 'speed', line: 5, source: '48' },
            { name: 'A', line: 6, source: null },
        ])
        assert.deepEqual(scope.beings, ['A', 'sky'])
        assert.ok(Object.isFrozen(scope))
        assert.ok(Object.isFrozen(scope.defs))
    })

    test('include enclosing def params on the header and in the body with innermost precedence', () => {
        const header = collectDocScope(doc, 1)
        assert.ok(header.locals.some((row) => row.name === 'size' && row.source === 'param'))
        assert.deepEqual(header.enclosingParams, ['size'])
        const body = collectDocScope(doc, 2)
        assert.ok(body.locals.some((row) => row.name === 'size' && row.source === 'param'))
        assert.deepEqual(body.enclosingParams, ['size'])

        const nested = [
            'def garden size angle do',
            '  def petal n size do',
            '    fw ',
            '  end',
            'end',
        ].join('\n')
        assert.deepEqual(collectDocScope(nested, 3).enclosingParams, ['n', 'size', 'angle'])
    })

    test('half-typed active lines do not blind scope', () => {
        for (const tail of ['fw (', 'fw s', 'a']) {
            const partial = `let speed = 48\n${tail}`
            const scope = collectDocScope(partial, 2)
            assert.deepEqual(scope.locals, [{ name: 'speed', line: 1, source: '48' }])
        }
    })
})

describe('buildBranchCompletions', () => {
    test('optional header branches invite first and offer values only in the extra gap', () => {
        const branch = (before, opts) => buildBranchCompletions(before + ' do\n  \nend', before.length, opts)
        const labels = result => result.items.map(item => item.label)
        const invitation = before => branchSlotAt(before + ' do', before.length).slot.invite
        assert.equal(invitation('def petal'), 'add a property')
        assert.equal(branch('def petal'), null)
        assert.deepEqual(labels(branch('def petal s')), ['step', 'size'])
        assert.deepEqual(labels(branch('def petal siz')), ['size'])
        assert.equal(branch('def petal size'), null)
        assert.deepEqual(labels(branch('def petal ')), ['len', 'angle', 'step', 'size', 'n'])
        assert.deepEqual(labels(branch('def petal angle len ')), ['step', 'size', 'n'])
        assert.equal(invitation('as moon'), 'draw on a sheet')
        const live = () => [{ name: 'moon' }, { name: 'sky' }, { name: 'sky' }]
        assert.deepEqual(labels(branch('as moon ', { getBeings: live })), ['sky', 'world'])
        assert.deepEqual(labels(branch('as moon s', { getBeings: live })), ['sky'])
        assert.equal(branch('as moon sky', { getBeings: live }), null)
        assert.equal(invitation('when "ping"'), 'name the message')
        assert.deepEqual(labels(branch('when "ping" ')), ['msg'])
        assert.deepEqual(labels(branch('when "ping" m')), ['msg'])
        assert.equal(branch('when "ping" msg'), null)
        assert.equal(branch('when x > 2 '), null)
        assert.equal(buildBranchCompletions('def petal do', 10), null)
    })
    test('loop offers count, forever, until, when, and elevates matching enclosing def count param', () => {
        const plain = buildBranchCompletions('loop  do\n  \nend', 5)
        assert.ok(plain)
        assert.deepEqual(plain.items.map((item) => item.label), ['5', 'forever', 'until', 'when'])

        const inDef = 'def star n size do\n  loop  do\n    \n  end\nend'
        const offset = inDef.indexOf('loop  do') + 5
        const scoped = buildBranchCompletions(inDef, offset)
        assert.equal(scoped.items[0].label, 'n')
    })

    test('let offers fresh being, value, being laws, and relation', () => {
        const fresh = buildBranchCompletions('let ', 4)
        assert.deepEqual(
            fresh.items.map((item) => item.label),
            ['A', 'size =', 'A.distance =', 'A.position =', 'distance(A, B) ='],
        )
        assert.equal(find(fresh.items, 'A.position =').previewText, 'A.position = (10, 20)')

        const withA = buildBranchCompletions('let A\nlet ', 10)
        assert.deepEqual(
            withA.items.map((item) => item.label),
            ['B', 'size =', 'A.distance =', 'A.position =', 'distance(A, B) ='],
        )

        const pair = 'let sun\nlet needle\nlet '
        const { items } = buildBranchCompletions(pair, pair.length)
        const aim = find(items, 'needle.facing =')
        assert.equal(aim.previewText, 'needle.facing = sun')
        assert.equal(aim.applySpec.snippet, 'needle.facing = ${1:sun}${}')
        assert.equal(find(items, 'tilt(needle, sun) =').previewText, 'tilt(needle, sun) = 60')
    })

    test('when offers condition, shout event, being proximity, and ambient pointer', () => {
        const doc = 'let A\nwhen  do\n  \nend'
        const offset = doc.indexOf('when  do') + 5
        const branch = buildBranchCompletions(doc, offset, { ambients: [{ name: 'pointer', present: true }] })
        assert.deepEqual(
            branch.items.map((item) => item.label),
            ['pointer.present', 'A.distance < 50', "'hello'"],
        )
    })

    test('when distinguishes thresholds from predicates and reports only witnessed truth', () => {
        const doc = "let size = 40\nlet active = 3 > 5\nlet text = 'go >'\nwhen  do\n  \nend"
        const at = doc.indexOf('when ') + 5
        const getWitness = source => evaluateCandidate(source, { witness: true, witnessOnly: true }).witness
        const branch = buildBranchCompletions(doc, at, { getWitness })
        assert.deepEqual(branch.items.map(item => item.label), ['active', 'size > 10', "'hello'"])
        assert.equal(branch.items[0].readout, '= false')
        assert.equal(branch.items[1].readout, '= true')
        assert.equal(branch.items[1].applySpec.selectFrom, 7)
        const unplayed = buildBranchCompletions(doc, at)
        assert.equal(unplayed.items[1].readout, null)

        const exactDoc = 'let size = 10 + 1/2^100\nwhen  do\n  \nend'
        const exactAt = exactDoc.indexOf('when ') + 5
        const exactBranch = buildBranchCompletions(exactDoc, exactAt, { getWitness })
        assert.equal(find(exactBranch.items, 'size > 10').readout, '= true')
    })

    test('when collects literal shouts across siblings, not comments, duplicates or computed topics', () => {
        const doc = [
            'as ear do', '  when  do', '  end', 'end',
            'as crier do', "  shout 'jump' 40", '  shout "jump" 20', '  shout topic',
            "  # shout 'ghost'", '  shout "turn right"', 'end',
        ].join('\n')
        const branch = buildBranchCompletions(doc, doc.indexOf('when ') + 5)
        assert.deepEqual(branch.items.map(item => item.label), ['"jump"', '"turn right"'])
        const body = "when 'jump' height do\n  fw hei\nend\nfw hei"
        assert.ok(find(buildCompletions(body, body.indexOf('hei\n') + 3), 'height'))
        assert.ok(!find(buildCompletions(body, body.length), 'height'))
    })

    test('color offers live unquoted color words and continuous verbs return null', () => {
        const color = buildBranchCompletions('color ', 6)
        assert.ok(color)
        const first = PAINT_BOX[0].name
        assert.ok(find(color.items, first))
        assert.equal(find(color.items, first).kind, 'color')
        assert.equal(buildBranchCompletions('fw ', 3), null)
    })
})

describe('buildCompletions', () => {
    test('Move forms take precedence when prefixes collide', () => {
        const items = buildCompletions('f', 1)
        assert.equal(items[0].label, 'fw')
        assert.ok(items.findIndex((item) => item.label === 'fw') < items.findIndex((item) => item.label === 'fn'))
    })

    test('verb parity with COMMAND_SPECS', () => {
        const items = buildCompletions('', 0)
        const found = labels(items)
        for (const spec of COMMAND_SPECS) {
            const canonical = canonicalOf(spec)
            assert.ok(found.has(canonical), canonical)
            for (const name of spec.names) {
                if (name !== canonical) assert.equal(found.has(name), false, name)
            }
        }
    })

    test('an example names exactly the fields its snippet can visit', () => {
        for (const source of ['', 'fw ', 'color ']) {
            for (const item of buildCompletions(source, source.length)) {
                if (!item.arguments || !item.applySpec?.snippet) continue
                assert.equal(item.arguments.length, item.applySpec.snippet.match(/\$\{\d+:/g)?.length, item.label)
            }
        }
        const forms = buildCompletions('', 0)
        assert.deepEqual(find(forms, 'fw').arguments, ['distance'])
        assert.deepEqual(find(forms, 'arc').arguments, ['radius', 'angle °'])
        assert.deepEqual(find(forms, 'wait').arguments, ['seconds'])
        assert.equal(find(forms, 'hide').arguments, undefined)
        const calls = buildCompletions('fw ', 3)
        assert.deepEqual(find(calls, 'sin').arguments, ['angle °'])
        assert.deepEqual(find(calls, 'mod').arguments, ['dividend', 'divisor'])
    })
    test('math parity with SCALAR_BUILTINS and constants', () => {
        const items = buildCompletions('fw ', 3)
        const found = labels(items)
        for (const builtin of SCALAR_BUILTINS) assert.ok(found.has(builtin.name), builtin.name)
        assert.ok(found.has('pi'))
        assert.ok(found.has('e'))
        assert.ok(found.has('random'))
    })

    test('trace defaults to a fresh point, then prefers an authored point or pointer', () => {
        const flat = find(buildCompletions('', 0), 'trace')
        assert.equal(flat.section, 'Control')
        assert.equal(flat.previewText, 'let A\ntrace A')
        assert.equal(flat.snippet, 'let ${1:A}\ntrace ${2:A}${}')

        const blank = 'let ink = '
        const fallback = find(buildCompletions(blank, end(blank)), 'trace')
        assert.equal(fallback.snippet, 'trace ${1:world}${}')
        assert.equal(fallback.previewText, 'trace world')

        for (const source of ['let A\nlet ink = ', 'let A = (0,0)\nlet ink = ']) {
            const item = find(buildCompletions(source, end(source)), 'trace')
            assert.equal(item.snippet, 'trace ${1:A}${}', source)
            assert.equal(item.previewText, 'trace A', source)
        }

        const pointer = find(buildCompletions(blank, end(blank), { ambients: [{ name: 'pointer', present: true }] }), 'trace')
        assert.equal(pointer.snippet, 'trace ${1:pointer}${}')
        assert.equal(pointer.previewText, 'trace pointer')

        const statement = find(buildCompletions('let A = (0,0)\n', end('let A = (0,0)\n')), 'trace')
        assert.equal(statement.snippet, 'trace ${1:A}${}')
        assert.equal(statement.previewText, 'trace A')

        assert.equal(find(buildCompletions('fw ', 3), 'trace'), undefined)
    })

    test('only canonical verbs are offered with Deck seeds and icons', () => {
        const items = buildCompletions('', 0)
        assert.equal(find(items, 'fw').section, 'Move')
        assert.equal(find(items, 'fw').icon, 'fw')
        assert.equal(find(items, 'rt').section, 'Turn')
        assert.equal(find(items, 'lt').section, 'Turn')
        assert.equal(find(items, 'dive').section, 'Turn')
        assert.equal(find(items, 'bold').section, 'Style')
        assert.equal(find(items, 'wait').section, 'Control')
        assert.equal(find(items, 'rt').previewText, 'rt 30')
        assert.equal(find(items, 'color').previewText, "color 'red'")
        for (const alias of ['fd', 'forward', 'right', 'left', 'beColour', 'colour', 'jump', 'jumpto', 'turnspeed', 'pitch', 'hd']) {
            assert.equal(find(items, alias), undefined, alias)
        }
    })

    test('structural keywords emit autofilled non-branching frames, open branching frames, and contextual end', () => {
        const flat = labels(buildCompletions('', 0))
        for (const word of ['loop', 'def', 'as', 'let', 'fn', 'when', 'end']) assert.ok(flat.has(word), word)
        assert.equal(flat.has('for'), false, 'for is retired from completion')
        assert.equal(flat.has('draw'), false)
        const open = buildCompletions('loop 2 do\n  ', end('loop 2 do\n  '))
        assert.equal(find(open, 'end').boost, 35)
        const flatItems = buildCompletions('', 0)
        assert.equal(find(flatItems, 'end').boost, -30)
        assert.equal(find(flatItems, 'loop').snippet, 'loop  do\n  \nend')
        assert.equal(find(flatItems, 'loop').opensSlot, true)
        assert.equal(find(flatItems, 'color').opensSlot, true)
        assert.equal(find(flatItems, 'let').opensSlot, true)
        assert.equal(find(flatItems, 'def').snippet, 'def ${1:name} do\n  \nend')
        assert.equal(find(flatItems, 'draw'), undefined)
        assert.equal(find(flatItems, 'goto').snippet, 'goto ${1:0} ${2:0}${}')
        assert.equal(find(flatItems, 'when').previewText, 'when 2>1 do\n  \nend')
    })

    test('adding properties changes the next command suggestions, previews and editable defaults together', () => {
        const before = 'def petal len angle n do\n  '
        const items = buildCompletions(before + '\nend', before.length, { readouts: false })
        for (const [label, param] of [['fw', 'len'], ['jmp', 'len'], ['rt', 'angle'], ['lt', 'angle']]) {
            const item = find(items, label)
            assert.equal(item.param, param)
            assert.equal(item.readout, null)
            assert.equal(item.previewText, label + ' ' + param)
            assert.equal(item.applySpec.text, item.previewText)
            assert.equal(item.snippet, label + ' ${1:' + param + '}${}')
        }
        assert.equal(find(items, 'goto').snippet, 'goto ${1:0} ${2:0}${}')
        assert.equal(find(items, 'loop').opensSlot, true)
        const outside = before + '\nend\n'
        assert.equal(find(buildCompletions(outside, outside.length), 'fw').previewText, 'fw 50')
        const inner = before + 'def leaf step do\n    '
        assert.equal(find(buildCompletions(inner, inner.length), 'fw').previewText, 'fw step')
    })

    test('witness locals carry live readouts at the exact caret line only', () => {
        const doc = 'let speed = 48\nlet A\nfw '
        const witness = { sightings: [{ line: 3, endLine: 3, seq: 1, vars: { speed: 48, A: 2 } }] }
        const items = buildCompletions(doc, end(doc), { witness })
        const speed = find(items, 'speed')
        assert.equal(speed.section, 'Here now')
        assert.equal(speed.readout, '= 48')
        assert.ok(speed.boost >= 40)
        assert.equal(find(items, 'A').readout, '= 2')
        const staleLine = buildCompletions(doc, end(doc), {
            witness: { sightings: [{ line: 1, endLine: 1, seq: 1, vars: { speed: 48, secret: 9 } }] },
        })
        assert.equal(find(staleLine, 'speed').readout, null)
        assert.equal(find(staleLine, 'secret'), undefined)
        const runtime = buildCompletions('fw ', 3, { witness: { sightings: [{ line: 1, endLine: 1, seq: 1, vars: { pulse: 7 } }] } })
        assert.equal(find(runtime, 'pulse').section, 'Here now')
        assert.equal(find(runtime, 'pulse').readout, '= 7')
        const supplied = at('fw ', 3)
        assert.ok(find(buildCompletions('fw ', 3, { context: supplied }), 'sin'))
    })

    test('opt-in empty-line witness joins exact dynamic environment without leaking across defs or beings', () => {
        const blank = (source, line) => source.split('\n').map((row, i) => i + 1 === line ? '' : row).join('\n')
        const observeLine = (source, line) => evaluateCandidate(blank(source, line), {
            witness: { lines: [line], empty: true }, witnessOnly: true,
        }).witness

        const namesake = 'let len = 20\ndef petal len do\n  fw len\nend\nfw \npetal 7'
        const atOuter = namesake.indexOf('fw \n') + 3
        const outerItems = buildCompletions(namesake, atOuter, { witness: observeLine(namesake, 5) })
        assert.equal(find(outerItems, 'len').readout, '= 20')

        const secretDef = 'let len = 20\ndef petal secret do\n  fw secret\nend\nfw \npetal 7'
        const atSecretOuter = secretDef.indexOf('fw \n') + 3
        const secretOuter = buildCompletions(secretDef, atSecretOuter, { witness: observeLine(secretDef, 5) })
        assert.equal(find(secretOuter, 'len').readout, '= 20')
        assert.equal(find(secretOuter, 'secret'), undefined)

        const beingDoc = 'as bird do\n  let secret = 42\n  fw secret\nend\nfw '
        const afterBeing = buildCompletions(beingDoc, end(beingDoc), { witness: observeLine(beingDoc, 5) })
        assert.equal(find(afterBeing, 'secret'), undefined)
        const inBeingDoc = 'as bird do\n  let secret = 42\n  fw \nend'
        const inBeing = buildCompletions(inBeingDoc, inBeingDoc.indexOf('fw \n') + 3, { witness: observeLine(inBeingDoc, 3) })
        assert.equal(find(inBeing, 'secret').readout, '= 42')

        const multiCall = 'def petal len do\n  let step = 10\n  fw \nend\npetal 7\npetal 13'
        const atBody = multiCall.indexOf('fw \n') + 3
        const multiItems = buildCompletions(multiCall, atBody, { witness: observeLine(multiCall, 3) })
        assert.equal(find(multiItems, 'step').readout, '= 10')
        assert.equal(find(multiItems, 'len').readout, null)

        const sameCall = 'def petal len do\n  fw \nend\npetal 7\npetal 7'
        const sameItems = buildCompletions(sameCall, sameCall.indexOf('fw \n') + 3, { witness: observeLine(sameCall, 2) })
        assert.equal(find(sameItems, 'len').readout, '= 7')

        const uncalled = 'let len = 20\ndef petal len do\n  fw \nend'
        const uncalledItems = buildCompletions(uncalled, uncalled.indexOf('fw \n') + 3, { witness: observeLine(uncalled, 3) })
        assert.equal(find(uncalledItems, 'len').readout, null)

        const untaken = 'let len = 20\nwhen 0 do\n  fw \nend'
        const untakenItems = buildCompletions(untaken, untaken.indexOf('fw \n') + 3, { witness: observeLine(untaken, 3) })
        assert.equal(find(untakenItems, 'len').readout, null)

        const fnShadow = 'let x = 99\nfn f(x) x + '
        const fnItems = buildCompletions(fnShadow, end(fnShadow), { witness: observeLine(fnShadow, 2) })
        assert.equal(find(fnItems, 'x').readout, null)

        const truncated = buildCompletions('let x = 5\nfw ', 13, {
            witness: { truncated: true, sightings: [{ line: 2, seq: 0, vars: { x: 5 } }] },
        })
        assert.equal(find(truncated, 'x').readout, null)

        const normal = evaluateCandidate('let a = 1\n\nfw a', { witness: true, witnessOnly: true }).witness
        assert.deepEqual(normal.sightings.map(s => [s.seq, s.line, s.nodeType]), [
            [0, 1, 'Declaration'], [1, 3, 'Call'],
        ])
    })

    test('math defaults evaluate to live readouts with autofilled preview tabstops', () => {
        const items = buildCompletions('fw ', 3)
        assert.equal(find(items, 'sin').readout, '→ 0.5')
        assert.equal(find(items, 'sin').snippet, 'sin(${1:30})${}')
        assert.equal(find(items, 'sin').previewText, 'sin(30)')
        assert.equal(find(items, 'atan2').snippet, 'atan2(${1:10}, ${2:10})${}')
        assert.equal(find(items, 'atan2').readout, '→ 45')
        assert.equal(find(items, 'round').readout, '→ 4')
        assert.equal(find(items, 'mod').snippet, 'mod(${1:10}, ${2:3})${}')
        assert.equal(find(items, 'mod').readout, '→ 1')
        assert.equal(find(items, 'pi').readout, '→ 3.1416')
        assert.equal(find(items, 'random').readout, null)
    })

    test('pass a drawing by name without inserting a call or its arguments', () => {
        const prefix = 'def frame picture do\n  picture 30\nend\ndef petal size do\n  fw size\nend\n'
        const offer = line => find(buildCompletions(prefix + line, end(prefix + line)), 'petal')
        for (const line of ['frame pe', 'let copy = frame pe']) {
            assert.equal(offer(line).snippet, 'petal')
            assert.equal(offer(line).detail, 'pass drawing')
        }
        assert.equal(offer('fw pe'), undefined)
        assert.equal(offer('frame 2*pe'), undefined)
    })
    test('a path visit offers the place and stroke start only inside its loop', () => {
        const doc = 'loop p in ink do\n  jmpto p.\nend\nfw '
        const items = buildCompletions(doc,doc.indexOf('p.')+2)
        assert.deepEqual(labels(items),new Set(['x','y','z','start']))
        assert.equal(find(buildCompletions(doc,end(doc)), 'p'),undefined)
    })
    test('user defs and fns surface with autofilled preview tabstops and living previews', () => {
        const doc = [
            'def petal size angle do',
            '  fw size',
            '  rt angle',
            'end',
            'fn wave(t) (sin(t) * 20)',
            'petal',
        ].join('\n')
        const defs = buildCompletions(doc, end(doc))
        const petal = find(defs, 'petal')
        assert.equal(petal.section, 'Defined')
        assert.deepEqual(petal.arguments, ['size', 'angle'])
        assert.equal(petal.snippet, 'petal ${1:50} ${2:30}${}')
        assert.equal(petal.previewText, 'petal 50 30')

        const exprDoc = 'fn wave(t) (sin(t) * 20)\nfw '
        const fns = buildCompletions(exprDoc, end(exprDoc))
        const wave = find(fns, 'wave')
        assert.equal(wave.section, 'Defined')
        assert.deepEqual(wave.arguments, ['t'])
        assert.equal(wave.snippet, 'wave(${1:20})${}')
        assert.match(wave.readout, /^→ /)
        assert.ok(Number.isFinite(Number(wave.readout.slice(2))))
        const zeroDoc = 'fn distance 10\nfw '
        const zero = find(buildCompletions(zeroDoc, end(zeroDoc)), 'distance')
        assert.equal(zero.snippet, 'distance')
        assert.equal(zero.readout, '→ 10')
    })

    test('color words and facets', () => {
        const colors = buildCompletions('color ', end('color '))
        for (const word of ALL_TRAY_INKS.map((ink) => ink.name)) {
            assert.equal(find(colors, word).kind, 'color')
        }
        const facetsDoc = 'let A\nfw A.'
        const facets = buildCompletions(facetsDoc, end(facetsDoc))
        for (const facet of ['position', 'heading', 'distance', 'path', 'time']) assert.ok(find(facets, facet), facet)
        assert.equal(facets[0].label, 'position')
        assert.equal(facets[1].label, 'heading')
        assert.equal(facets[2].label, 'path')
        assert.ok(find(facets, 'position').boost > find(facets, 'bearing').boost)
    })

    test('color vocabulary shares canonical tray inks and projects live swatches on witnessed locals and color builtins', () => {
        const [warm, cool] = [PAINT_BOX[15].name, PAINT_BOX[24].name]
        const duskHex = mixOklab(warm, cool, 0.5)
        const doc = `let dusk = mix(${warm}, ${cool}, 0.5)\ncolor `
        const witness = { sightings: [{ line: 2, vars: { dusk: duskHex, side: 40 } }] }
        const items = buildCompletions(doc, end(doc), { witness })

        for (const word of ['indigo', 'navy', 'invisible', 'random']) {
            const item = find(items, word)
            assert.equal(item?.kind, 'color', word)
            assert.ok(item?.swatch, `${word} carries swatch metadata`)
        }

        const dusk = find(items, 'dusk')
        assert.equal(dusk?.swatch?.hex, duskHex)
        assert.ok(dusk.boost > find(items, warm).boost, 'witnessed color local ranks above raw ink words inside color')
        assert.equal(find(items, 'side')?.swatch, null)

        const mix = find(items, 'mix')
        assert.ok(mix?.swatch?.hex?.startsWith('#'), 'mix builtin carries a live preview swatch')
    })

    test('golden invariant: every canonical statement template evaluates', () => {
        const items = buildCompletions('', 0)
        for (const spec of COMMAND_SPECS) {
            const name = canonicalOf(spec)
            const item = find(items, name)
            assert.ok(item, name)
            const source = name === 'stop' ? `loop 2 do\n  ${item.previewText}\nend` : item.previewText
            const result = evaluateCandidate(source, { allowSideEffects: true })
            assert.equal(result.status, 'ready', `${name}: ${result.reason ?? ''}`)
        }
    })

    test('golden invariant: every structural template evaluates', () => {
        for (const item of buildCompletions('', 0).filter((entry) => entry.kind === 'keyword')) {
            const source = item.label === 'end' ? `loop 1 do\n${item.previewText}` : item.previewText
            const result = evaluateCandidate(source, { allowSideEffects: true })
            assert.equal(result.status, 'ready', `${item.label}: ${result.reason ?? ''}`)
        }
    })

    test('golden invariant: every math default evaluates through fw', () => {
        const items = buildCompletions('fw ', 3)
        for (const builtin of SCALAR_BUILTINS) {
            const item = find(items, builtin.name)
            const result = evaluateCandidate(`fw ${item.previewText}`)
            assert.equal(result.status, 'ready', `${builtin.name}: ${result.reason ?? ''}`)
        }
    })
    test('block-opening do keywords classify as block-open and stay out of expression completions', () => {
        for (const line of ['def name do', 'loop 5 do', 'when x > 0 do', 'as sky do', 'for 5 do']) {
            const ctx = at(line, end(line))
            assert.equal(ctx.kind, 'block-open', line)
            assert.equal(ctx.prefix, 'do', line)
            assert.deepEqual(buildCompletions(line, end(line)), [])
        }
        assert.equal(at('loop 5 do ', end('loop 5 do ')).kind, 'statement')
        assert.equal(at('def name(', end('def name(')).kind, 'statement')
        assert.equal(at('def name(a, ', end('def name(a, ')).kind, 'statement')
        assert.equal(at('fn sq(s', end('fn sq(s')).kind, 'statement')
    })

    test('inline fn signature parameters surface in Here now on the active line', () => {
        const doc = 'fn sq(s) s'
        const ctx = at(doc, end(doc))
        assert.equal(ctx.kind, 'expression')
        const items = buildCompletions(doc, end(doc))
        const param = find(items, 's')
        assert.equal(param?.section, 'Here now')
        assert.equal(param?.detail, 'parameter')
    })
})

describe('spliceCompletionCandidate', () => {
    test('inline tail when the preview extends the typed prefix', () => {
        const doc = 'fw'
        const context = at(doc, end(doc))
        const item = find(buildCompletions('', 0), 'fw')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.candidateDoc, 'fw 50')
        assert.deepEqual(result.ghostAnchor, { from: 2, to: 2 })
        assert.equal(result.ghostText, ' 50')
        assert.deepEqual(result.focus, { line: 1, endLine: 1 })
    })

    test('replacement when the preview does not extend the typed prefix', () => {
        const doc = 'fd'
        const context = at(doc, end(doc))
        const item = find(buildCompletions('', 0), 'fw')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.candidateDoc, 'fw 50')
        assert.deepEqual(result.ghostAnchor, { from: 0, to: 2 })
        assert.equal(result.ghostText, 'fw 50')
    })

    test('multi-line previews preserve indent and report the whole focus', () => {
        const doc = '  loop'
        const context = at(doc, end(doc))
        const item = find(buildCompletions('', 0), 'loop')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.candidateDoc, '  loop 5 do\n    \n  end')
        assert.equal(result.focus.line, 1)
        assert.equal(result.focus.endLine, 3)
        assert.ok(result.ghostText.startsWith(' 5 do'))
    })

    test('mid-expression balancing closes the active line only', () => {
        const doc = 'fw (20 + '
        const context = at(doc, end(doc))
        const item = find(buildCompletions('fw ', 3), 'sin')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.candidateDoc, 'fw (20 + sin(30))')
        assert.equal(result.ghostAnchor.from, end(doc))
        assert.equal(result.ghostText, 'sin(30)')
        assert.equal(result.mentionsRandom, false)
    })

    test('interpolation balancing closes the active line', () => {
        const doc = "label '["
        const context = at(doc, end(doc))
        assert.equal(context.inInterpolation, true)
        const item = find(buildCompletions('fw ', 3), 'sin')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.candidateDoc, "label '[sin(30)]'")
        assert.equal(evaluateCandidate(result.candidateDoc).status, 'ready')
    })

    test('random is marked and snippet markers are stripped', () => {
        const doc = 'fw '
        const context = at(doc, end(doc))
        const item = find(buildCompletions('fw ', 3), 'random')
        const result = spliceCompletionCandidate(doc, context, item)
        assert.equal(result.mentionsRandom, true)
        assert.ok(!result.previewText.includes('${'))
    })
})
