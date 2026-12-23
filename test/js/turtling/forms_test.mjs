import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
    FORMS,
    FORM_LIST,
    FORM_BY_ID,
    LAW_ATTRS,
    canonicalCommandName,
    formOf,
    previewTextOf,
    insertionOf,
    preludeBindingNames,
    openSlotAt,
    branchSlotAt,
    blockHeaderJumpAt,
    blockOpenAt,
    applyControlWrap,
    scrubSpecForCommand,
    pickMatchingParam,
} from '../../../assets/js/turtling/forms.js'
import { COMMAND_SPECS } from '../../../assets/js/turtling/commands.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

describe('forms canonical lexicon', () => {
    test('covers every COMMAND_SPECS entry under its canonical name and freezes data', () => {
        assert.ok(Object.isFrozen(FORMS))
        assert.ok(Object.isFrozen(FORM_LIST))
        assert.ok(Object.isFrozen(FORM_BY_ID))
        assert.deepEqual(LAW_ATTRS, ['distance', 'position', 'x', 'y', 'z', 'tilt', 'bearing'])

        for (const spec of COMMAND_SPECS) {
            const canonical = canonicalCommandName(spec)
            const form = formOf(canonical)
            assert.ok(form, `missing form for ${canonical}`)
            for (const alias of spec.names) {
                assert.equal(formOf(alias), form, `alias ${alias} should resolve to ${canonical}`)
            }
        }
    })

    test('every canonical preview evaluates ready in detached_eval', () => {
        for (const form of FORM_LIST) {
            const preview = previewTextOf(form)
            const source = form.id === 'stop'
                ? `loop 2 do\n  ${preview}\nend`
                : form.id === 'end'
                    ? `loop 1 do\n${preview}`
                    : preview
            const result = evaluateCandidate(source, { allowSideEffects: true })
            assert.equal(result.status, 'ready', `${form.id}: ${result.reason ?? ''}`)
        }
    })

    test('the trace card asks for a point and leaves the optional receiver to the editor', () => {
        const form = formOf('trace')
        assert.ok(form)
        assert.equal(form.deck, true)
        assert.equal(form.icon, 'trace')
        assert.equal(form.slots[1].deck, false)
        assert.equal(form.section, 'Control')
        assert.deepEqual(form.slots.map((slot) => slot.name), ['point', 'frame'])
        assert.equal(form.slots[1].optional, true)
        assert.equal(form.prelude, 'let {point}')
        assert.equal(previewTextOf(form), 'let A\ntrace A')
        assert.deepEqual(insertionOf('trace'), {
            text: 'let A\ntrace A',
            cursorOffset: 13,
            opensSlot: false,
            snippet: 'let ${1:A}\ntrace ${2:A}${}',
        })
        assert.deepEqual(preludeBindingNames(form), ['A'])
        assert.equal(previewTextOf(form, ['B'], { prelude: false }), 'trace B')
        assert.deepEqual(insertionOf('trace', 0, { values: ['B'], prelude: false }), {
            text: 'trace B',
            cursorOffset: 7,
            opensSlot: false,
            snippet: 'trace ${1:B}${}',
        })
    test('give a law uses the same prelude and statement template machinery', () => {
        const form = formOf('let')
        assert.equal(form.prelude, 'let {name}')
        assert.equal(form.statement, 'let {name}.{attr}{eq}{number}')
        assert.equal(previewTextOf(form), 'let A\nlet A.distance=50')
        assert.equal(previewTextOf(form, ['B', 'x', '=', 0]), 'let B\nlet B.x=0')
        assert.deepEqual(preludeBindingNames(form, ['B', 'x', '=', 0]), ['B'])
        assert.deepEqual(insertionOf('let', 0, { values: ['A', 'distance', '=', 50] }), {
            text: 'let A\nlet A.distance=50',
            cursorOffset: 23,
            opensSlot: false,
            snippet: 'let ${1:A}\nlet ${2:A}.${3:distance}${4:=}${5:50}${}',
        })
        assert.deepEqual(insertionOf('let', 0, { values: ['A', 'distance', '=', 50], prelude: false }), {
            text: 'let A.distance=50',
            cursorOffset: 17,
            opensSlot: false,
            snippet: 'let ${1:A}.${2:distance}${3:=}${4:50}${}',
        })
        assert.deepEqual(insertionOf('let'), { text: 'let ', cursorOffset: 4, opensSlot: true, snippet: null })
    })
    })

    test('insertionOf autofills previewed args with tabstops while keeping branching forms open', () => {
        assert.deepEqual(insertionOf('fw'), {
            text: 'fw 50',
            cursorOffset: 5,
            opensSlot: false,
            snippet: 'fw ${1:50}${}',
        })
        assert.equal(formOf('arc').slots[0].name, 'radius')
        assert.deepEqual(insertionOf('arc'), {
            text: 'arc 50 90',
            cursorOffset: 9,
            opensSlot: false,
            snippet: 'arc ${1:50} ${2:90}${}',
        })
        assert.deepEqual(insertionOf('label'), {
            text: "label 'Hello' 10",
            cursorOffset: 16,
            opensSlot: false,
            snippet: "label ${1:'Hello'} ${2:10}${}",
        })
        assert.deepEqual(insertionOf('hide'), { text: 'hide', cursorOffset: 4, opensSlot: false, snippet: null })
        assert.deepEqual(insertionOf('erase'), { text: 'erase', cursorOffset: 5, opensSlot: false, snippet: null })
        assert.deepEqual(insertionOf('color'), { text: 'color ', cursorOffset: 6, opensSlot: true, snippet: null })
        assert.deepEqual(insertionOf('let'), { text: 'let ', cursorOffset: 4, opensSlot: true, snippet: null })
        assert.deepEqual(insertionOf('loop', 0), {
            text: 'loop  do\n  \nend',
            cursorOffset: 5,
            opensSlot: true,
            snippet: null,
        })
        assert.deepEqual(insertionOf('loop', 2), {
            text: 'loop  do\n    \n  end',
            cursorOffset: 5,
            opensSlot: true,
            snippet: null,
        })
        assert.deepEqual(insertionOf('when', 0), {
            text: 'when  do\n  \nend',
            cursorOffset: 5,
            opensSlot: true,
            snippet: null,
        })
        assert.deepEqual(insertionOf('def', 0), {
            text: 'def name do\n  \nend',
            cursorOffset: 14,
            opensSlot: false,
            snippet: 'def ${1:name} do\n  \nend',
        })
        assert.deepEqual(insertionOf('as', 2), {
            text: 'as name do\n    \n  end',
            cursorOffset: 15,
            opensSlot: false,
            snippet: 'as ${1:name} do\n  \nend',
        })
    })
})

describe('openSlotAt', () => {
    test('detects single, multi-slot, quoted, inline-do, and block-header slots', () => {
        const fw = openSlotAt('fw ', 3)
        assert.equal(fw.command, 'fw')
        assert.equal(fw.argIndex, 0)
        assert.equal(fw.isLastSlot, true)
        assert.equal(fw.inBlockHeader, false)
        assert.equal(fw.optional, false)
        assert.equal(fw.isBranching, false)

        const goto1 = openSlotAt('goto 10 ', 8)
        assert.equal(goto1.command, 'goto')
        assert.equal(goto1.argIndex, 1)
        assert.equal(goto1.isLastSlot, true)

        assert.equal(openSlotAt('goto [10, 20] ', 14), null)
        assert.equal(openSlotAt('goto A.position ', 16), null)

        const label2 = openSlotAt("label 'Hello world' ", 20)
        assert.equal(label2.command, 'label')
        assert.equal(label2.argIndex, 1)
        assert.equal(label2.isLastSlot, true)

        const loopHeader = openSlotAt('loop  do\n  \nend', 5)
        assert.equal(loopHeader.command, 'loop')
        assert.equal(loopHeader.argIndex, 0)
        assert.equal(loopHeader.inBlockHeader, true)
        assert.equal(loopHeader.isLastSlot, true)
        assert.equal(loopHeader.isBranching, true)

        const inline = openSlotAt('loop 5 do fw ', 13)
        assert.equal(inline.command, 'fw')
        assert.equal(inline.inline, true)

        assert.equal(openSlotAt('fw 50', 5), null)
        assert.equal(openSlotAt('hide ', 5), null)
    })

    test('detects optional variadic def params, as target, when event binding, and let continuations', () => {
        const defP1 = openSlotAt('def petal do\n  \nend', 9)
        assert.equal(defP1.command, 'def')
        assert.equal(defP1.optional, true)
        assert.equal(defP1.needsLeadingSpace, true)
        assert.deepEqual(defP1.filled, ['petal'])

        const defP2 = openSlotAt('def petal size do\n  \nend', 14)
        assert.equal(defP2.optional, true)
        assert.equal(defP2.needsLeadingSpace, true)
        assert.deepEqual(defP2.filled, ['petal', 'size'])

        const defSpaced = openSlotAt('def petal  do\n  \nend', 10)
        assert.equal(defSpaced.optional, true)
        assert.equal(defSpaced.needsLeadingSpace, false)

        const asTarget = openSlotAt('as bob  do\n  \nend', 7)
        assert.equal(asTarget.command, 'as')
        assert.equal(asTarget.optional, true)
        assert.equal(asTarget.needsLeadingSpace, false)

        const asDone = openSlotAt('as bob A do\n  \nend', 8)
        assert.equal(asDone, null)

        const whenEvent = openSlotAt("when 'hi' do\n  \nend", 9)
        assert.equal(whenEvent.command, 'when')
        assert.equal(whenEvent.optional, true)
        assert.equal(whenEvent.needsLeadingSpace, true)

        assert.equal(openSlotAt('when 2 > 1 do\n  \nend', 10), null)

        const letHole = openSlotAt('let ', 4)
        assert.equal(letHole.command, 'let')
        assert.equal(letHole.optional, false)
        assert.equal(letHole.isBranching, true)

        const letBeing = openSlotAt('let A', 5)
        assert.equal(letBeing.command, 'let')
        assert.equal(letBeing.optional, true)
        assert.equal(letBeing.needsLeadingSpace, true)

        const letScalar = openSlotAt('let size', 8)
        assert.equal(letScalar.command, 'let')
        assert.equal(letScalar.optional, true)
        assert.equal(letScalar.needsLeadingSpace, true)
    })

    test('branchSlotAt identifies discrete branching holes and partial prefixes while staying quiet on continuous verbs', () => {
        const loopEmpty = branchSlotAt('loop  do\n  \nend', 5)
        assert.equal(loopEmpty.command, 'loop')
        assert.equal(loopEmpty.prefix, '')
        assert.equal(loopEmpty.from, 5)
        assert.equal(loopEmpty.to, 5)

        const loopPref = branchSlotAt('loop f do\n  \nend', 6)
        assert.equal(loopPref.command, 'loop')
        assert.equal(loopPref.prefix, 'f')
        assert.equal(loopPref.from, 5)
        assert.equal(loopPref.to, 6)

        assert.equal(branchSlotAt('let ', 4).command, 'let')
        assert.equal(branchSlotAt('when  do\n  \nend', 5).command, 'when')
        assert.equal(branchSlotAt('color ', 6).command, 'color')
        assert.equal(branchSlotAt('color g', 7).prefix, 'g')
        assert.equal(branchSlotAt('fw ', 3), null)
        assert.equal(branchSlotAt('rt ', 3), null)
    })
})

describe('blockHeaderJumpAt', () => {
    test('jumps into empty indented body, pads short body, trims excess header space, or inserts body before end', () => {
        const empty = 'loop 8 do\n  \nend'
        const j1 = blockHeaderJumpAt(empty, 6)
        assert.equal(j1.kind, 'jump')
        assert.equal(j1.targetOffset, 12)
        assert.equal(j1.bodyEmpty, true)
        assert.equal(j1.trim, null)

        const tight = 'loop 8 do\nend'
        const j2 = blockHeaderJumpAt(tight, 6)
        assert.equal(j2.kind, 'insert-body')
        assert.equal(j2.insert, '\n  ')
        assert.equal(j2.bodyEmpty, true)

        const populated = 'loop 8 do\n  fw 50\nend'
        const j3 = blockHeaderJumpAt(populated, 6)
        assert.equal(j3.kind, 'insert-body')
        assert.equal(j3.at, 9)
        assert.equal(j3.insert, '\n  ')
        assert.equal(j3.targetOffset, 12)
        assert.equal(j3.bodyEmpty, true)

        const spaced = 'def petal  do\n  \nend'
        const j4 = blockHeaderJumpAt(spaced, 10)
        assert.equal(j4.kind, 'jump')
        assert.deepEqual(j4.trim, { from: 9, to: 10 })
        assert.equal(j4.targetOffset, 15)

        const retyped = blockHeaderJumpAt('def petal do do\n  \nend', 12)
        assert.deepEqual(retyped.trim, { from: 9, to: 12 })
        assert.equal(retyped.targetOffset, 15)
        assert.equal(blockHeaderJumpAt('def undo\n  \nend', 6), null)
        assert.equal(blockHeaderJumpAt('def undo do\n  \nend', 8).trim, null)
        assert.equal(blockHeaderJumpAt('loop  do\n  \nend', 5), null)
    })
})

describe('applyControlWrap', () => {
    test('wraps highlighted lines cleanly and preserves indentation and def callTail', () => {
        const doc = 'fw 50\nrt 30'
        const loop = applyControlWrap(doc, { from: 0, to: doc.length }, 'loop', ['5'])
        assert.equal(loop.insert, 'loop 5 do\n  fw 50\n  rt 30\nend')
        assert.equal(loop.hasBody, true)

        const def = applyControlWrap(doc, { from: 0, to: doc.length }, 'def', ['step'])
        assert.equal(def.insert, 'def step do\n  fw 50\n  rt 30\nend\nstep')
    })

    test('the control deck fills the available line and never cuts a command at the caret', () => {
        for (const [source, expected, line] of [
            ['|', 'loop 5 do\n  |\nend', 0],
            ['loop 3 do\n  |  \nend', 'loop 3 do\n  loop 5 do\n    |\n  end\nend', 1],
            ['fw |100', 'fw 100\nloop 5 do\n  |\nend', 1],
        ]) {
            const doc = source.replace('|', '')
            const at = source.indexOf('|')
            const wrap = applyControlWrap(doc, { from: at, to: at }, 'loop')
            assert.equal(doc.slice(0, wrap.from) + wrap.insert + doc.slice(wrap.to), expected.replace('|', ''))
            assert.equal(wrap.cursorOffset, expected.indexOf('|'))
            assert.equal(wrap.flashFromLine, line)
            assert.equal(wrap.flashToLine, line + 2)
        }
    })
    test('inserts clean empty frame when selection is empty', () => {
        const doc = 'fw 50'
        const empty = applyControlWrap(doc, { from: 5, to: 5 }, 'loop', ['5'])
        assert.equal(empty.insert, '\nloop 5 do\n  \nend')
        assert.equal(empty.hasBody, false)
        assert.equal(empty.cursorOffset, 5 + '\nloop 5 do\n  '.length)
    })

    test('scrubSpecForCommand derives specs from canonical slot kinds', () => {
        assert.equal(scrubSpecForCommand('dive').halfSpan, 90)
        assert.equal(scrubSpecForCommand('pitch').halfSpan, 90)
        assert.equal(scrubSpecForCommand('fw').halfSpan, 100)
        assert.equal(scrubSpecForCommand('wait').step, 0.1)
        assert.equal(scrubSpecForCommand('pensize'), null)
    })
})

describe('blockOpenAt and pickMatchingParam', () => {
    test('openSlotAt stays quiet on freehand wrap commands without do and on let being with trailing space', () => {
        assert.equal(openSlotAt('def ', 4), null)
        assert.equal(openSlotAt('loop ', 5), null)
        assert.equal(openSlotAt('when ', 5), null)
        assert.equal(openSlotAt('as ', 3), null)
        assert.equal(openSlotAt('let A ', 6), null)
        assert.equal(openSlotAt('let size ', 9).needsLeadingSpace, false)
        const tracePoint = openSlotAt('trace ', 6)
        assert.equal(tracePoint.command, 'trace')
        assert.equal(tracePoint.argIndex, 0)
        assert.equal(tracePoint.slot.name, 'point')
        assert.equal(tracePoint.optional, false)

        const traceFrame = openSlotAt('trace world ', 12)
        assert.equal(traceFrame.command, 'trace')
        assert.equal(traceFrame.argIndex, 1)
        assert.equal(traceFrame.slot.name, 'frame')
        assert.equal(traceFrame.optional, true)
    })

    test('blockOpenAt pairs unclosed do headers, respects nesting, jumps on closed blocks, and ignores inline do', () => {
        const unclosed = blockOpenAt('def name do', 11)
        assert.equal(unclosed.kind, 'pair-end')
        assert.equal(unclosed.insert, '\n  \nend')
        assert.equal(unclosed.cursorOffset, 14)
        assert.equal(unclosed.ghostText, ' … end')

        const nestedDoc = 'loop 4 do\n  def step do\nend'
        const nested = blockOpenAt(nestedDoc, nestedDoc.indexOf('def step do') + 'def step do'.length)
        assert.equal(nested.kind, 'pair-end')
        assert.equal(nested.insert, '\n    \n  end')

        const closed = blockOpenAt('def name do\n  \nend', 11)
        assert.equal(closed.kind, 'jump')
        assert.equal(closed.targetOffset, 14)
        assert.equal(closed.bodyEmpty, true)

        const closedTight = blockOpenAt('def name do\nend', 11)
        assert.equal(closedTight.kind, 'insert-body')
        assert.equal(closedTight.insert, '\n  ')

        assert.equal(blockOpenAt('loop 5 do ', 10), null)
        assert.equal(blockOpenAt('def   do', 8), null)
    })

    test('pickMatchingParam matches semantic affinities without wildcarding a single param onto unrelated kinds', () => {
        assert.equal(pickMatchingParam('length', ['size']), 'size')
        assert.equal(pickMatchingParam('angle', ['angle']), 'angle')
        assert.equal(pickMatchingParam('count', ['n']), 'n')
        assert.equal(pickMatchingParam('angle', ['size']), null)
        assert.equal(pickMatchingParam('count', ['size']), null)
        assert.equal(pickMatchingParam('length', ['x']), null)
        assert.equal(pickMatchingParam('angle', ['x']), null)
    })
})
