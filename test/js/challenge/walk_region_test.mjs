import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { reparseProgram } from '../../../assets/js/turtling/parse.js'
import { selectWalkRegion } from './walk_region.mjs'

const seat = 'study', path = [seat]
const source = sourceRev => ({ docId: 'walk-study', sourceRev })
const place = (s, text, rev) => s.hotSwapChild(seat, { ...fork(seat, text), source: source(rev) }, { deferStart: true })
const rig = (opts = {}) => buildWorld({ trace: true, clock: () => 0, breathEvery: 0, ...opts })
const owned = (frame, rev) => ({ frameId: frame.id, runIncarnation: frame.runIncarnation, source: source(rev) })
const region = (line, endLine = line) => ({ line, endLine })
const horizontal = (a, b) => ({ from: [a, 0, 0], to: [b, 0, 0] })

test('missing owner fields and non-integer point counts fail closed', () => {
    const { root, owner } = demo('fw 1')
    const noOwner = { ...root, source: {}, frameId: undefined, runIncarnation: undefined }
    assert.equal(selectWalkRegion(noOwner, { source: {} }, region(1)).reason, 'owner-mismatch')
    for (const pointCount of [NaN, -1, 1.5, '2', undefined]) {
        assert.equal(selectWalkRegion({ ...root, pointCount }, owner, region(1)).reason, 'point-limit')
    }
})

function demo(text, options) {
    const s = rig(options), f = place(s, text, 1)
    drive(s)
    return { root: s.readAcceptedTrace(path), owner: owned(f, 1) }
}

test('a line owns the incoming segment, not the next move or the seed of a pen break', () => {
    const { root, owner } = demo('fw 1\njmp 5\nfw 2\nerase')
    const read = (line, endLine) => selectWalkRegion(root, owner, region(line, endLine))
    assert.deepEqual(read(1).segments, [horizontal(0, 1)])
    assert.deepEqual(read(2).segments, [])
    assert.deepEqual(read(3).segments, [horizontal(6, 8)])
    assert.deepEqual(read(4).segments, [])
    const result = read(1, 4)
    assert.deepEqual(result.segments, [horizontal(0, 1), horizontal(6, 8)])
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.segments))
    assert.ok(result.segments.every(edge => [edge, edge.from, edge.to].every(Object.isFrozen)))
})

test('an explicit block contains attributed body strokes but a caller line cannot claim a definition', () => {
    const { root, owner } = demo('def side d do\n fw d\nend\nside 3\nside 4\nloop 2 do\n fw 2\nend')
    const read = (line, endLine) => selectWalkRegion(root, owner, region(line, endLine)).segments
    const body = [horizontal(0, 3), horizontal(3, 7)]
    assert.deepEqual(read(1, 3), body)
    assert.deepEqual(read(2), body)
    assert.deepEqual(read(4), [])
    assert.deepEqual(read(5), [])
    assert.deepEqual(read(6), [])
    assert.deepEqual(read(6, 8), [horizontal(7, 9), horizontal(9, 11)])
})

test('a named child keeps its own attributed support in scheduler embedding coordinates', () => {
    const s = rig(), f = place(s, 'jmp 10\nas child do\n fw 2\nend', 1)
    drive(s)
    const child = f.children.get('child'), childRoot = s.readAcceptedTrace([...path, 'child'])
    assert.deepEqual(selectWalkRegion(s.readAcceptedTrace(path), owned(f, 1), region(2, 4)).segments, [])
    assert.deepEqual(selectWalkRegion(childRoot, owned(child, 1), region(2, 4)), {
        status: 'ready', basis: 'scheduler-embedding', segments: [horizontal(10, 12)],
    })
    assert.equal(selectWalkRegion(childRoot, owned(f, 1), region(2, 4)).reason, 'owner-mismatch')
})

test('an external definition without admitted source spans cannot manufacture an empty region', () => {
    const s = rig(), spec = fork(seat, 'foreign 2')
    spec.source = source(1)
    spec.code.functions.foreign = { parameters: ['n'], body: fork(seat, 'fw n').code.ast }
    const frame = s.hotSwapChild(seat, spec, { deferStart: true })
    drive(s)
    assert.equal(s.errors.length, 0)
    assert.deepEqual(selectWalkRegion(s.readAcceptedTrace(path), owned(frame, 1), region(1)), {
        status: 'unavailable', reason: 'unattributed-walk',
    })
})

test('a retired root is historical and cannot address the current incarnation or source', () => {
    const s = rig(), f = place(s, 'fw 3', 1)
    const earlier = owned(f, 1)
    drive(s)
    const old = s.readAcceptedTrace(path)
    const replacement = place(s, '# leading line\nfw 9', 2), newer = owned(replacement, 2)
    drive(s)
    const updated = s.readAcceptedTrace(path)
    assert.deepEqual(selectWalkRegion(old, earlier, region(1)).segments, [horizontal(0, 3)])
    assert.deepEqual(selectWalkRegion(updated, newer, region(2)).segments, [horizontal(0, 9)])
    for (const [root, owner] of [[old, newer], [updated, earlier], [updated, { ...newer, source: source(1) }]]) {
        assert.deepEqual(selectWalkRegion(root, owner, region(1)), { status: 'unavailable', reason: 'owner-mismatch' })
    }
})

test('reusing an admitted run after a whitespace edit does not authorize the new document', () => {
    const s = rig(), text = 'fw 3', spec = fork(seat, text)
    const f = s.hotSwapChild(seat, { ...spec, source: source(1) }, { deferStart: true })
    drive(s)
    const root = s.readAcceptedTrace(path)
    const ast = reparseProgram('  fw 3', text, spec.code.ast)
    assert.equal(ast[0], spec.code.ast[0])
    const retained = s.hotSwapChild(seat, { ...spec, code: { ...spec.code, ast }, source: source(2) }, { deferStart: true })
    assert.equal(retained, f)
    assert.equal(s.readAcceptedTrace(path), root)
    assert.deepEqual(selectWalkRegion(root, owned(f, 1), region(1)).segments, [horizontal(0, 3)])
    assert.deepEqual(selectWalkRegion(root, owned(f, 2), region(1)), { status: 'unavailable', reason: 'owner-mismatch' })
})

test('no incomplete or oversized trace masquerades as an empty region', () => {
    const s = rig(), f = place(s, 'fw 1\nwait 1\nfw 2', 1)
    s.tick(0)
    assert.equal(selectWalkRegion(s.readAcceptedTrace(path), owned(f, 1), region(1)).status, 'unavailable')
    const short = demo('fw 1\nfw 2', { traceMax: 2 })
    assert.equal(selectWalkRegion(short.root, short.owner, region(1)).status, 'unavailable')
    const long = demo('loop 70 do\n fw 1\nend')
    assert.deepEqual(selectWalkRegion(long.root, long.owner, region(2), { maxPoints: 64 }), { status: 'unavailable', reason: 'point-limit' })
    const crosses = selectWalkRegion(long.root, long.owner, region(2), { maxPoints: 71 })
    assert.equal(crosses.segments.length, 70)
    assert.deepEqual(crosses.segments[63], horizontal(63, 64))
    assert.equal(selectWalkRegion(long.root, long.owner, region(3, 2)).status, 'unavailable')
})

test('executionTruncated runs refuse region selection honestly', () => {
    const src = [
        'def deep n do',
        '  fw 1',
        '  deep n + 1',
        'end',
        'deep 1',
    ].join('\n')
    const { root, owner } = demo(src, { maxRecurseDepth: 4 })
    assert.equal(root?.executionTruncated, true)
    assert.deepEqual(selectWalkRegion(root, owner, region(2)), {
        status: 'unavailable', reason: 'execution-truncated',
    })
})
