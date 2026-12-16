import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReaderSelection } from '../../../assets/js/hooks/shell/core-play-cues.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/turtling/walk_cursor.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { makeLiveWalkLampCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { at, buildWorld, fork } from '../laws/harness.mjs'

const half = readFileSync(new URL('../../../scripts/play/rungs/half-again.plang', import.meta.url), 'utf8')
const bar = `def balance a m b do
  let m.position - a.position = b.position - m.position
end
jmp -100
let A
jmp 200
let B
jmp -100
let M
let bar = balance A M B`

function play(code) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const source = { docId: 'paper', sourceRev: 1 }
    const page = { ...fork('host', code), source }
    const host = s.hotSwapChild('host', page)
    s.tick(0)
    assert.deepEqual(s.errors, [])
    const index = indexWalkCursor(page.code.ast)
    const cue = selection => createSeatCueObserver(s, 'host', source, resolveSelection(index, selection))
    const point = name => host.children.get(name)
    return { s, cue, point }
}

function select(...phrases) {
    const line = bar.split('\n')[1], start = bar.indexOf(line)
    const doc = { toString: () => bar, lineAt: () => ({ number: 2, from: start, text: line }) }
    const reader = createReaderSelection(() => ({ state: { doc } }), () => 'paper')
    const ranges = phrases.map(phrase => ({ from: bar.indexOf(phrase), to: bar.indexOf(phrase) + phrase.length }))
    reader.select({ selection: { ranges }, doc })
    return reader.read().selections
}

const span = (a, b, directed = true) => ({ from: [a,0,0], to: [b,0,0], directed })

test('select occurrences in the recipe; illuminate their bound points, never a guessed pair', () => {
    const { cue, point } = play(bar)
    const left = cue(select('m.position - a.position')).read()
    const right = cue(select('b.position - m.position')).read()
    assert.deepEqual(left.spans, [span(-100,0)])
    assert.deepEqual(right.spans, [span(0,100)])
    assert.deepEqual(left.pins, new Set([point('A').id, point('M').id]))
    assert.deepEqual(right.pins, new Set([point('M').id, point('B').id]))
    assert.deepEqual(cue(select('m.position')).read().pins, new Set([point('M').id]))
    assert.deepEqual(cue(select('m.position', 'a.position')).read().spans, [])
    assert.deepEqual(cue(select('=')).read().spans, [...left.spans, ...right.spans])
})

test('the same equality survives either hand and disappears with its admitted body', () => {
    const { s, cue, point } = play(bar)
    const observer = cue(2)
    for (const [handle, x] of [['B', 60], ['M', 10]]) {
        assert.equal(s.requestMotion(point(handle), at(x, 0), s.motionRevision, 'world').kind, 'accept')
        const [left, right] = observer.read().spans
        assert.equal(left.to[0], right.from[0])
        assert.ok(Math.abs(2 * left.to[0] - left.from[0] - right.to[0]) < 1e-9)
        assert.equal(handle === 'B' ? right.to[0] : left.to[0], x)
    }
    s.hotSwapChild('host', { ...fork('host', bar), source: { docId: 'paper', sourceRev: 2 } })
    assert.equal(observer.read(), null)
})

test('two nested equalities read one instant; repeated looking changes neither journey', () => {
    const { s, cue, point } = play(half), control = play(half)
    const observer = cue([7,8])
    const read = () => observer.read({ includeSegments: false })
    const lamp = makeLiveWalkLampCue({ read, reducedMotion: true })
    for (const t of [700,1750,3500,5700]) {
        s.tick(t)
        const revision = s.motionRevision
        const at = name => s.poseAt(point(name), t).position
        const [a, b, m, q] = ['A','B','M','Q'].map(at)
        assert.deepEqual(lamp.spans.map(({ from, to }) => [from, to]), [[a,m],[m,b],[a,q],[q,m]])
        assert.ok(Math.hypot(...q) > 1)
        assert.equal(read(), read())
        assert.equal(lamp.hasStrokes, false)
        assert.deepEqual(lamp.segments, [])
        assert.equal(lamp.gpuState(t), null)
        assert.equal(s.motionRevision, revision)
    }
    s.tick(7000)
    control.s.tick(7000)
    for (const name of ['half','quarter']) {
        const path = s.readScalar(name).value.runs
        assert.ok(path[0].length > 20)
        assert.deepEqual(path, control.s.readScalar(name).value.runs)
    }
})

test('the term, its half and the equality are three readings, not three placements', () => {
    const text = 'let M.position - A.position = (B.position - M.position)/2'
    const { cue } = play(`let A=(0,0)\nlet B=(90,0)\nlet M=(30,0)\n${text}`)
    const read = part => {
        const column = text.indexOf(part)
        return cue({ line: 4, text, column, endColumn: column + part.length }).read().spans
    }
    assert.deepEqual(read('B.position - M.position'), [span(30,90)])
    assert.deepEqual(read('(B.position - M.position)/2'), [span(30,60)])
    assert.deepEqual(read('='), [span(0,30), span(30,60)])
})

function selection(text, part, line = 4) {
    const column = text.indexOf(part)
    assert.notEqual(column, -1)
    return { line, text, column, endColumn: column + part.length }
}

test('nested operations keep their own extents, signs and values through a drag', () => {
    const text = '  let M.position - A.position = 2 * (3 * (B.position - A.position))'
    const { cue, point, s } = play(`let A=(0,0)\nlet B\nlet M\n${text}`)
    const inner = '(B.position - A.position)'
    const middle = '3 * ' + inner
    const outer = '2 * (' + middle + ')'
    const lamps = [inner, middle, outer].map(part => cue(selection(text, part)))
    const scalar = cue(selection(text, '3'))
    for (const x of [30,60]) {
        assert.equal(s.requestMotion(point('B'), at(x,0), s.motionRevision, 'world').kind, 'accept')
        assert.deepEqual(lamps.map(l => l.read().spans), [[span(0,x)], [span(0,3*x)], [span(0,6*x)]])
        assert.deepEqual(scalar.read().spans, [])
        assert.equal(scalar.read().pins.size, 0)
    }
})

test('selection distinguishes the subtrahend from its contribution to the difference', () => {
    const text = 'let M.position-A.position = (B.position-A.position)/3 - (C.position-A.position)/3'
    const { cue } = play(`let A=(0,0)\nlet B=(90,0)\nlet C=(30,0)\nlet M\n${text}`)
    assert.deepEqual(cue(selection(text, '(C.position-A.position)/3',5)).read().spans, [span(0,10)])
    assert.deepEqual(cue(selection(text, text.split('= ')[1],5)).read().spans, [span(0,30),span(0,-10)])
})

test('equal final rows keep distinct intermediate factors and retire with their calls', () => {
    const text = '  let m.position-a.position = (p*(b.position-a.position))/q'
    const page = `def ratio a m b p q do
${text}
end
let A=(0,0)
let B=(30,0)
let M
let N
let one=ratio A M B 1 3
let two=ratio A N B 2 6`
    const { cue, s } = play(page)
    const inner = cue(selection(text, 'p*(b.position-a.position)',2))
    assert.deepEqual(inner.read().spans.map(v => v.to[0]).sort((a,b) => a-b), [30,60])
    s.removeChild('host')
    assert.equal(inner.read(), null)
    assert.equal(s.laws.active().length, 0)
})

const corners = `let A=(0,0)
let B=(100,0)
let C=(30,40)`

function paint(observer) {
    const lamp = makeLiveWalkLampCue({ read: () => observer.read(), reducedMotion: true })
    const lines = []
    lamp.paint({ now: 1000, gpuStrokesActive: true, project: (a,b) => [a.slice(0,2), b.slice(0,2)],
        sink: { strokePolyline: runs => lines.push(...runs) } })
    return lines
}

test('a parallelogram needs no midpoint; both chevrons follow the written subtraction', () => {
    const { cue } = play(`${corners}\nlet D\nlet C.position - D.position = A.position - B.position`)
    const [first, a, second, b] = paint(cue(5))
    assert.deepEqual(first, [[130,40],[30,40]])
    assert.deepEqual(second, [[100,0],[0,0]])
    for (const arrow of [a,b]) assert.ok(arrow[0][0] > arrow[1][0] && arrow[2][0] > arrow[1][0])
})

test('distance has no direction; a sum is not a route', () => {
    const page = `${corners}\nlet D=(30,140)\n`
    const ab = [[0,0],[100,0]], cd = [[30,40],[30,140]]
    assert.deepEqual(paint(play(page + 'let distance(A,B)=100').cue(5)), [ab])
    assert.deepEqual(paint(play(page + 'let distance(A,B)+distance(C,D)=200').cue(5)), [ab,cd])
    assert.deepEqual(paint(play(page + 'let length(A,C,D)=150').cue(5)), [[[0,0],[30,40]],cd])
})
