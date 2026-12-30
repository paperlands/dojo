import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { termInspection } from '../../../assets/js/editor/term-focus.js'
import { familyAt, projectFamily } from '../../../assets/js/editor/parameter-passage.js'
import { stepLine, witnessLines } from '../../../assets/js/editor/witness-lines.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'

const tree = `def fan depth span do
  fw span
  when depth>0 do
    lt 31
    fan depth-1 span/2
    rt 57
    fan depth-1 span*3/4
    lt 26
  end
  jmp -span
end
fan 1 12`

function inspect(source, slot = 'span') {
    const result = evaluateCandidate(source, termInspection)
    assert.equal(result.status, 'ready')
    const firstArg = source.indexOf(' ', source.lastIndexOf('\n')) + 1
    const series = familyAt(result.witness, source.split('\n').length, slot === 'depth' ? firstArg : source.length)
    const { family, visits } = series
    function view(visitIndex, walkIndex = null) {
        const { lens, highlight } = projectFamily({ ...series, visitIndex, walkIndex, selectedSighting: visits[visitIndex] })
        return { lens, cue: visitCue(highlight) }
    }
    return { family, walk: family.walk, view }
}

test('rename commands, extract a stroke, turn or jump: same readings, same movements, same owners', () => {
    const variants = [
        tree.replace('fw ', 'forward ').replace('lt 31', 'left 31').replace('rt 57', 'right 57').replace('jmp ', 'jump '),
        'def stick x do\n fw x\nend\n' + tree.replace('fw span', 'stick span'),
        'def hinge x do\n when x>0 do\n lt x\n end\nend\n' + tree.replace('lt 31', 'hinge 31'),
        'def home x do\n jmp -x\nend\n' + tree.replace('jmp -span', 'home span'),
    ]
    function signature(source, slot) {
        const { family, walk, view } = inspect(source, slot)
        assert.equal(walk.steps.length, 9)
        assert.equal(family.ink.sightings.length, 3)
        return walk.steps.map(({ index, word, kind, move }, cursor) => {
            const { lens, cue } = view(index, cursor)
            assert.deepEqual(lens.tests.map(t => t.condition), kind === 'draw' ? [] : [index === 0])
            if (kind === 'draw') assert.equal(family.indexOf(move.seq), index)
            return [index, word, kind, move.position, move.endPosition, move.endRotation,
                cue.measure.name, cue.measure.value, lens.callerHook?.target]
        })
    }
    for (const slot of ['span', 'depth']) {
        const original = signature(tree, slot)
        for (const source of variants) assert.deepEqual(signature(source, slot), original)
    }
})

test('no specialized walk can drop the second stroke when a helper draws it', () => {
    const inline = tree.replace('fw span', 'fw span\n  fw span/3\n  jmp -span/3')
    const extracted = 'def pin x do\n fw x/3\n jmp -x/3\nend\n' + tree.replace('fw span', 'fw span\n  pin span')
    function ink(source) {
        const { family, walk, view } = inspect(source)
        assert.equal(walk.retracing, false)
        assert.equal(walk.steps.filter(s => s.kind === 'draw').length, 6)
        assert.equal(family.ink.sightings.length, 6)
        return family.members.map(({ index, moves }) => {
            const { lens, cue } = view(index)
            assert.equal(lens.tests[0].condition, index === 0)
            assert.equal(cue.segments.length, 2)
            for (const row of moves.filter(r => r.drew)) assert.equal(family.indexOf(row.seq), index)
            return cue.segments
        })
    }
    assert.deepEqual(ink(inline), ink(extracted))
})

test('a caller is not a supporting stroke before it draws or after it retracts', () => {
    const bare = tree.replace('  fw span\n', '').replace('  jmp -span\n', '')
    const stroke = '  fw span\n  jmp -span\n'
    for (const source of [bare.replace('  when', stroke + '  when'), bare.replace('\nend', '\n' + stroke + 'end')]) {
        const { walk, family, view } = inspect(source)
        assert.equal(walk.retracing, false)
        assert.equal(family.members[1].caller, 0)
        assert.equal(view(1).lens.route, undefined)
        assert.equal(view(1).lens.tests[0].condition, false)
        assert.equal(family.ink.sightings.length, 3)
    }
})

test('a guard stays with its invocation through a local name, without absorbing helper guards', () => {
    const local = tree.replace('when depth>0', 'fn remaining depth\n  when remaining>0')
    const { walk, view } = inspect(local)
    assert.equal(walk.steps.length, 9)
    for (const i of [0, 1, 2]) {
        const { lens } = view(i)
        assert.deepEqual(lens.tests.map(t => t.condition), [i === 0])
        assert.equal(witnessLines(lens).effects.get(4), i ? 'remaining = 0 · false' : 'remaining = 1 · true')
    }
})

test('one call site holds entry, return and continuation independently of movement direction', () => {
    const { walk, view } = inspect(tree)
    const phases = walk.steps.map(({ index }, cursor) => view(index, cursor).lens.action.flow)
    assert.deepEqual(phases, [
        null, null,
        { line: 5, phase: 'in' }, { line: 5, phase: 'wait' }, { line: 5, phase: 'down' },
        { line: 7, phase: 'in' }, { line: 7, phase: 'wait' }, { line: 7, phase: 'down' },
        null,
    ])
    const child = inspect(tree.replace('fw span', 'lt 1\n  rt 1\n  fw span'))
    const first = child.walk.steps.findIndex(s => s.index === 1)
    assert.equal(child.view(1, first).lens.action.flow.phase, 'in')
    assert.equal(child.view(1, first + 1).lens.action.flow.phase, 'wait')
})
test('a hidden origin is not a shortcut from a child to a later turn', () => {
    const { walk, view } = inspect(tree.replace('rt 57', 'fan 0 9\n    rt 57'))
    assert.equal(walk.steps.length, 9)
    const { lens } = view(1, 3)
    assert.equal(lens.callerHook.value, 12)
    assert.equal(lens.callerHook.target, null)
    assert.equal(lens.action.resume, null)
    assert.equal(lens.action.flow.phase, 'wait')
    assert.equal(view(0, 4).lens.action.flow, null)
    assert.equal(view(2, 6).lens.callerHook.target, 7)
})

test('a loop is not the waiting invocation; both passes keep their own turns and returns', () => {
    const source = tree.replace(/    lt 31[\s\S]*?lt 26/, '    loop 2 do\n      fan depth-1 span/2\n      rt 30\n      lt 30\n    end')
    const { walk, view } = inspect(source)
    assert.deepEqual(walk.steps.map(s => s.word), ['fw', 'fw', 'jmp', 'rt', 'lt', 'fw', 'jmp', 'rt', 'lt', 'jmp'])
    for (const [index, cursor] of [[1, 2], [2, 6]]) {
        const { lens } = view(index, cursor)
        assert.equal(lens.callerHook.target, cursor + 1)
        assert.equal(lens.action.resume, 12)
        assert.equal(lens.callerHook.nextLine, walk.steps[cursor + 1].move.line)
        assert.deepEqual(view(0, cursor + 1).lens.action.flow, { line: lens.callerHook.line, phase: 'down' })
        assert.equal(view(0, cursor + 2).lens.action.flow, null)
    }
})

test('Koch: the last leg closes two calls, but only the outer fork takes the turn', () => {
    const { family, walk, view } = inspect(`def koch n len do
  when n<1 do
    fw len
  end
  when n>0 do
    koch n-1 len/3
    lt 60
    koch n-1 len/3
    rt 120
    koch n-1 len/3
    lt 60
    koch n-1 len/3
  end
end
koch 2 180`)
    assert.equal(walk.steps.length, 31)
    assert.equal(family.ink.sightings.length, 16)
    assert.ok(walk.steps.every(step => step.kind === 'draw' || step.kind === 'turn'))
    assert.equal(view(0).cue.compass.changed, false)
    assert.equal(view(0).cue.compass.outgoing.position, family.members[0].row.returnPose.position)
    for (const i of [0, 6, 14, 22, 6, 0]) {
        const index = walk.steps[i].index
        const { lens, cue } = view(index, i)
        const expected = i === 0 ? 60 : 180
        assert.equal(lens.action.kind, 'draw')
        assert.equal(lens.action.resume, expected)
        assert.equal(lens.callerHook.target, i + 1)
        assert.equal(lens.action.flow.line, lens.callerHook.line)
        assert.equal(cue.glides.length, 0)
        assert.equal(cue.measure.back, false)
        assert.equal(cue.compass.changed, false)
        assert.equal(cue.layers.filter(l => l.kind === 'head-layer').length, 1)
        const next = view(walk.steps[i + 1].index, i + 1)
        assert.deepEqual(next.lens.action.flow, { line: lens.callerHook.line, phase: 'down' })
        assert.deepEqual(next.cue.turns[0].position, cue.compass.outgoing.position)
    }
    assert.equal(view(20, 30).lens.callerHook.target, null)
})

test('Hilbert: silent bases add no steps; a turn can release the caller into a stroke', () => {
    const { family, walk, view } = inspect(`def hill n sign len do
  when n>0 do
    lt sign*90
    hill n-1 -sign len
    fw len
    rt sign*90
    hill n-1 sign len
    fw len
    hill n-1 sign len
    rt sign*90
    fw len
    hill n-1 -sign len
    lt sign*90
  end
end
hill 2 1 50`)
    assert.equal(family.members.length, 21)
    assert.equal(family.ink.sightings.length, 15)
    assert.equal(walk.steps.length, 35)
    assert.equal(view(2).cue, null)
    assert.equal(view(1, 1).lens.action.flow.phase, 'in')
    assert.equal(view(1, 6).lens.action.flow.phase, 'wait')
    const { lens, cue } = view(1, 7)
    assert.equal(lens.action.kind, 'turn')
    assert.equal(lens.callerHook.target, 8)
    assert.equal(cue.turns.length, 1)
    assert.deepEqual(cue.compass.outgoing.position, walk.steps[8].move.position)
    assert.deepEqual(view(0, 8).lens.action.flow, { line: 4, phase: 'down' })
    assert.equal(view(0, 8).lens.action.kind, 'draw')
})

const wave = `def wave n len do
  fw len
  lt 30
  when n>0 do
    wave n-1 len/2
    wave n-1 len/2
  end
end
wave 1 120`

test('a depth question keeps the whole contour without borrowing the length measurement', () => {
    const depth = inspect(wave, 'depth')
    const length = inspect(wave)
    for (const index of [0, 1, 2]) {
        const byDepth = depth.walk.at(index).cue.trail
        const byLength = length.walk.at(index).cue.trail
        assert.equal(byDepth.length, index === 0 ? 3 : 1)
        assert.deepEqual(byDepth.map(move => move.seq), [
            length.family.members[index].moves.find(move => move.drew).seq,
            ...byLength.map(move => move.seq),
        ])
        assert.equal(depth.view(index).cue.segments.length, 0)
        assert.equal(depth.view(index).cue.measure, null)
        assert.equal(length.view(index).cue.segments.length, 1)
    }
})

test('a sibling starts at the exact position and heading its predecessor left', () => {
    const { walk, view } = inspect(wave)
    const { lens, cue } = view(1, 3)
    assert.equal(lens.callerHook.nextLine, 6)
    assert.equal(lens.callerHook.target, 4)
    assert.equal(cue.compass.changed, true)
    assert.deepEqual(cue.compass.outgoing, view(2).cue.compass.incoming)
    assert.deepEqual(view(2, 4).lens.action.flow, { line: 6, phase: 'in' })
    assert.equal(walk.steps[4].index, 2)
    assert.equal(view(2, 5).lens.callerHook.target, null)
})

test('a unary spiral hands down its pose; unwinding creates no imaginary movement', () => {
    const { family, walk, view } = inspect(`def spiral n len do
  fw len
  rt 75
  when n>0 do
    spiral n-1 len*3/4
  end
end
spiral 3 100`)
    assert.equal(walk.steps.length, 8)
    assert.equal(family.ink.sightings.length, 4)
    assert.equal(view(0).cue.compass.changed, true)
    assert.equal(view(0).cue.compass.outgoing.position, family.members[0].row.returnPose.position)
    for (const i of [2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2]) {
        const { lens, cue } = view(walk.steps[i].index, i)
        assert.equal(lens.action.flow.phase, i % 2 ? 'wait' : 'in')
        assert.equal(lens.callerHook.target, null)
        assert.equal(lens.action.resume, null)
        assert.equal(cue.glides.length, 0)
    }
})

test('the held question owns the space; the borrowed visit owns the answers and gutter', () => {
    const { view } = inspect(tree)
    const held = { ...view(null).lens, effects: [{ line: 2, values: [12, 6, 9] }] }
    for (const index of [1, 0, 2, 1]) {
        const preview = { ...held, probe: view(index).lens }
        const { effects, reserve } = witnessLines(preview)
        assert.equal(effects.get(3), index ? 'depth = 0 · false' : 'depth = 1 · true')
        assert.equal(reserve.get(2), '→ 12 · 6 · 9')
        assert.equal(stepLine(preview), index ? null : 12)
    }
    assert.equal(held.visitIndex, null)
    assert.equal(stepLine(held), null)
    assert.equal(witnessLines(held).effects.get(2), '→ 12 · 6 · 9')
})
