import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReaderSelection } from '../../../assets/js/hooks/shell/core-play-cues.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/turtling/walk_cursor.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { makeRelationLayer, makeStrokeLayer } from '../../../assets/js/turtling/cue_primitives.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'
import { createClearance } from '../../../assets/js/turtling/clearance.js'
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

test('an affine caller relation survives live factor reweight and clears on removal', () => {
    const page = `def divide a m b k do
  let m.position-a.position = k*(b.position-a.position)
end
def rig a m b q do
  divide a m b q
end
let A=(0,0)
jmp 30
let B
let C
jmpto 10 0
let M
let figure = rig A M B (C.x/90)`
    const { s, cue, point } = play(page)
    const def = cue(5), call = cue(13)
    const ends = observer => observer.read().spans.map(span => span.to[0])
    const nearX = (observer, x) => ends(observer).forEach(end => assert.ok(Math.abs(end - x) < 1e-6))
    nearX(def, 10); nearX(call, 10)
    for (const [name, x, expected] of [['C', 180, 20], ['B', 60, 120]]) {
        assert.equal(s.requestMotion(point(name), at(x, 0), s.motionRevision, 'world').kind, 'accept')
        for (let n = 0; n < 6; n++) s.tick(s.lastTickTime + 1)
        nearX(def, expected); nearX(call, expected)
    }
    s.removeChild('host')
    assert.equal(def.read(), null)
    assert.equal(call.read(), null)
    assert.equal(s.laws.active().length, 0)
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

test('a standing coordinate projects the current pin; a ratio leaves the rest of its interval visible', () => {
    const { cue, point, s } = play('jmpto 40 70\nlet A\nlet A.x = 40')
    const lamp = cue(3)
    for (const y of [70, -50]) {
        assert.equal(s.requestMotion(point('A'), at(40,y), s.motionRevision, 'world').kind, 'accept')
        assert.deepEqual(lamp.read().guides, [{ from: [40,y,0], to: [40,0,0] }])
        assert.deepEqual(lamp.read().spans, [span(0,40)])
    }
    const text = 'let M.position - A.position = (B.position - M.position)/2'
    const bar = play(`let A=(0,0)\nlet B=(90,0)\nlet M=(30,0)\n${text}`)
    const half = bar.cue(selection(text, '(B.position - M.position)/2'))
    assert.deepEqual(half.read().guides, [{ from: [60,0,0], to: [90,0,0] }])
    assert.deepEqual(half.read().spans, [span(30,60)])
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

const pinAdmission = sourceRev => ({ docId: 'pin-lamp', sourceRev })
const pinData = (ids, sourceAdmission, extra = {}) => ({ version: 1, provenance: sourceAdmission, matchMask: null,
    hasStrokes: false, segments: [], segmentsOverflow: false, turns: [], glides: [], heads: [],
    pins: new Set(ids), sourceAdmission, frameId: null, ...extra })
const pinCue = (ids, { sourceAdmission = pinAdmission(1), startedAt = 0, reducedMotion = false, exhaling = null } = {}) =>
    makeLiveWalkLampCue({ read: () => pinData(ids, sourceAdmission), sourceAdmission, startedAt, reducedMotion, exhaling })
const levelsAt = (cues, now) => {
    const levels = new Map()
    for (const cue of [].concat(cues)) cue.lightPins?.(levels, now)
    return levels
}
const near = (levels, id, value) => assert.ok(Math.abs((levels.get(id) ?? NaN) - value) < 1e-9, `${id}: ${levels.get(id)} != ${value}`)
const flatProject = (a, b) => [[a[0], a[1]], [b[0], b[1]]]
const trimSpan = (from = [0, 0], to = [100, 0], directed = false) => ({ from, to, directed })
const trimPins = (...pins) => {
    const clearance = createClearance()
    for (const pin of pins) clearance.reserveCircle({ ...pin, kind: 'pin' })
    return clearance
}
const paintRelation = (spans, { trimPins = true, clearance = null } = {}) => {
    const layer = makeRelationLayer({ spans, envelope: kindleEnvelope(0, { reducedMotion: true }), tone: 'hearth', trimPins })
    const runs = []
    layer.paint({ now: 0, project: flatProject, clearance, sink: { strokePolyline: lines => runs.push(...lines) } })
    return runs
}

test('lamp timeline keeps shared pins lit, fades departures, kindles arrivals and merges max', () => {
    const admission = pinAdmission(1), A = 1, M = 2, B = 3, C = 4
    const first = pinCue([A, M], { sourceAdmission: admission, startedAt: 0 })
    const snap = first.snapshotForExhale(1000)
    assert.equal('pins' in snap, false)
    const second = pinCue([M, B], { sourceAdmission: admission, startedAt: 1000, exhaling: snap })
    const start = levelsAt(second, 1000)
    near(start, M, 1); near(start, A, 1); near(start, B, 0.18)
    const rise = levelsAt(second, 1040)
    assert.ok(rise.get(A) > 0 && rise.get(A) < 1 && rise.get(B) > 0.18 && rise.get(B) < 1)
    const snap2 = second.snapshotForExhale(1040)
    assert.equal(snap2.pinLevels.has(A), false)
    const third = pinCue([M, C], { sourceAdmission: admission, startedAt: 1040, exhaling: snap2 })
    const rapid = levelsAt(third, 1040)
    near(rapid, M, 1); near(rapid, B, rise.get(B)); near(rapid, C, 0.18)
    assert.equal(rapid.has(A), false)
    const settled = levelsAt(second, 1250)
    assert.equal(settled.has(A), false); near(settled, B, 1)
    const dim = pinCue([M, B], { sourceAdmission: admission, startedAt: 1000 })
    const merged = levelsAt([dim, first], 1000)
    near(merged, M, 1); near(merged, A, 1); near(merged, B, 0.18)
})

test('lamp clips old pins on mismatch or null read while read-free clear fades and reduced motion is immediate', () => {
    const adm1 = pinAdmission(1), adm2 = pinAdmission(2), A = 1, M = 2, B = 3
    const first = pinCue([A, M], { sourceAdmission: adm1, startedAt: 0 })
    const snap = first.snapshotForExhale(1000)
    const clear = makeLiveWalkLampCue({ startedAt: 1000, exhaling: snap })
    near(levelsAt(clear, 1000), A, 1)
    const half = levelsAt(clear, 1110)
    assert.ok(half.get(A) > 0 && half.get(A) < 1 && levelsAt(clear, 1250).size === 0)
    const mismatch = pinCue([M, B], { sourceAdmission: adm2, startedAt: 1000, exhaling: snap })
    const m0 = levelsAt(mismatch, 1000)
    assert.equal(m0.has(A), false); near(m0, M, 0.18); near(m0, B, 0.18)
    const reduced = pinCue([M, B], { sourceAdmission: adm1, startedAt: 1000, reducedMotion: true, exhaling: snap })
    const r0 = levelsAt(reduced, 1000)
    assert.equal(r0.has(A), false); near(r0, M, 1); near(r0, B, 1)
    let open = true
    const live = makeLiveWalkLampCue({ read: () => open ? pinData([B], adm1) : null,
        sourceAdmission: adm1, startedAt: 1000, exhaling: snap })
    assert.ok(levelsAt(live, 1010).has(A))
    open = false
    assert.equal(levelsAt(live, 1050).size, 0)
})

test('a relation borrows the path lamp, retaining its own direction and the reader’s voice', () => {
    const segment = span(0,100)
    const envelope = kindleEnvelope(0, { reducedMotion: true })
    for (const light of [false,true]) for (const tone of ['hearth','peer']) {
        const calls = []
        const env = { now: 0, project: flatProject, palette: { light, sun: '#ef9824', moon: '#fce8d4' },
            sink: { strokePolyline: (lines,bands) => calls.push({ lines,bands }) } }
        makeStrokeLayer({ segments: [segment], tone, envelope }).paint(env)
        makeRelationLayer({ spans: [segment], tone, envelope }).paint(env)
        const [path, relation] = calls
        assert.deepEqual(relation.bands, path.bands)
        assert.deepEqual(relation.lines[0], path.lines[0])
        assert.equal(relation.lines.length, 2)
        assert.equal(path.lines.length, 1)
    }
})

test('live relation layers clip coincident endpoints only and refresh under cached views', () => {
    const span = trimSpan([0, 0], [100, 0], true)
    const edges = trimPins({ x: 0, y: 0, r: 9 }, { x: 100, y: 0, r: 18 })
    const clipped = paintRelation([span], { clearance: edges })
    assert.deepEqual(clipped[0], [[10, 0], [81, 0]])
    assert.deepEqual(clipped[1][1], [45.5, 0])
    for (const clearance of [trimPins({ x: 2, y: 0, r: 18 }), trimPins({ x: 0, y: 0, r: 0 }), null])
        assert.deepEqual(paintRelation([span], { clearance })[0], [[0, 0], [100, 0]])
    assert.equal(paintRelation([trimSpan([0, 0], [30, 0], true)],
        { clearance: trimPins({ x: 0, y: 0, r: 20 }, { x: 30, y: 0, r: 20 }) }).length, 0)
    assert.deepEqual(paintRelation([span], { trimPins: false, clearance: edges })[0], [[0, 0], [100, 0]])
    const admission = pinAdmission(1), data = pinData([1], admission, { spans: [span] })
    const live = makeLiveWalkLampCue({ read: () => data, startedAt: 0, reducedMotion: true })
    const matrix = Object.freeze(Array.from({ length: 16 }, (_, i) => i % 5 === 0 ? 1 : 0))
    const view = { status: 'ready', width: 100, height: 100, dpr: 1, worldToView: matrix, projection: matrix }
    let projects = 0
    const paintLive = clearance => {
        const out = []
        live.paint({ now: 0, view, clearance,
            project: (a, b) => { projects++; return flatProject(a, b) },
            sink: { strokePolyline: lines => out.push(...lines) } })
        return out
    }
    assert.deepEqual(paintLive(edges)[0], [[10, 0], [81, 0]])
    assert.deepEqual(paintLive(trimPins({ x: 0, y: 0, r: 20 }, { x: 100, y: 0, r: 18 }))[0], [[21, 0], [81, 0]])
    assert.equal(projects, 1, 'same view identity reuses cached projection while trim refreshes')
})
