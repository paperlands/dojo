import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { compareCaptures } from '../../../assets/js/turtling/profile/observatory_diff.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { walk } from '../laws/walk.mjs'
import { complete } from './inquiry.mjs'

const score = `let A
let B
let bias=10
as gate do
 fn read(p) p.x+bias
end
let answer=gate.read(B)
let twice=answer*2`

function pass(record) {
    const { s, host, point, move } = walk(score)
    const probe = record && startObservatory({ scheduler: s })
    const answers = [], windows = []
    try {
        const parser = point('gate').deps.mathParser
        for (const x of [1, 2, 3, 4]) {
            if (x === 2) parser.defineFunction('spare(p)', 'p.x')
            if (x === 4) parser.defineFunction('read(p)', 'p.x+bias+1')
            const before = probe && probe.read().total
            move('A', x, 0)
            answers.push(['answer', 'twice'].map(key => s.readouts.value(s.bindings.readoutId(host, key))))
            if (probe) windows.push('#' + (before + 1) + '..' + probe.read().total)
        }
        const capture = probe && { ...probe.read(), world: inventory({ scheduler: s }) }
        return { answers, capture, windows }
    } finally {
        if (probe) probe.stop()
    }
}

test('the same work can have different reasons, even with identical retained suppliers', () => {
    const { answers, capture, windows } = pass(true)
    assert.deepEqual(answers, pass(false).answers)
    assert.deepEqual(answers, [[10,20], [10,20], [10,20], [11,22]])
    const reads = complete(capture).filter(e => e.stage === 'readout')
    assert.deepEqual(reads.map(e => e.selection), [
        'fallback', 'fallback', 'revision', 'downstream',
        'fallback', 'fallback', 'revision', 'downstream',
    ])
    const [left, right] = windows
    const diff = compareCaptures(capture, capture, left, right)
    assert.equal(diff.changes, 0)
    assert.equal(diff.roles, null)
    assert.equal(diff.selection.before.selection, 'fallback')
    assert.equal(diff.selection.after.selection, 'revision')
    assert.match(inspectCapture(capture, 'diff ' + left + ' ' + right), /Selection differs in matching work/)
    assert.match(inspectCapture(capture, 'why answer'), /evaluate = · fallback ×2/)
    assert.match(inspectCapture(capture, 'hot'), /r\d+ d\d+ +4 +3 +2 /)
    const old = structuredClone(capture)
    for (const e of old.events) delete e.selection
    assert.doesNotMatch(inspectCapture(old, 'diff ' + left + ' ' + right), /Selection differs/)
    assert.match(inspectCapture(old, 'hot'), /r\d+ d\d+ +4 +3 +— /)
})

test('a join reachable from the changed frame is not charged to its fallback branch', t => {
    const { s, host, move } = walk(score + '\nlet square=A.x*A.x\nlet joined=twice+square')
    const probe = startObservatory({ scheduler: s })
    t.after(() => probe.stop())
    const id = key => s.bindings.readoutId(host, key)
    move('A', 2, 0)
    const before = probe.read().total
    move('A', -2, 0)
    const work = complete(probe.read()).slice(before).filter(e => e.stage === 'readout')
    assert.ok(work.every(e => e.changed === false))
    assert.deepEqual(Object.fromEntries(work.map(e => [e.node, e.selection])), {
        [id('square')]: 'frame', [id('joined')]: 'downstream',
        [id('answer')]: 'fallback', [id('twice')]: 'fallback',
    })
    assert.equal(s.readouts.value(id('joined')), 24)
})

test('a binding change addresses the alias before it rewires its supplier', t => {
    const { s, host, point, move } = walk('let B\nlet C\nlet alias=B\nlet answer=alias.x\nlet twice=answer*2')
    move('B', 7, 0)
    move('C', 9, 0)
    const probe = startObservatory({ scheduler: s })
    t.after(() => probe.stop())
    assert.ok(s.bindings.bindStatic(host, 'alias', point('C')))
    const work = complete(probe.read()).filter(e => e.stage === 'readout')
    assert.deepEqual(work.map(e => e.selection), ['binding', 'downstream'])
    assert.deepEqual(work[0].frames, ['f' + point('C').id + ':1'])
    assert.equal(s.readouts.value(s.bindings.readoutId(host, 'twice')), 18)
})
