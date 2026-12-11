import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeLiveWalkLampCue } from '../../../assets/js/turtling/play_cue_paint.js'

const selectionA = [{ from: [0, 0, 0], to: [10, 0, 0] }]
const selectionB = [{ from: [0, 0, 0], to: [99, 0, 0] }]
const admission = Object.freeze({ docId: 'exhale-study', sourceRev: 1 })

const readingWith = (segments) => (includeSegments = false) => ({
    version: segments === selectionA ? 1 : 2,
    hasStrokes: true,
    segments: includeSegments === true ? segments : [],
    turns: [], glides: [], heads: [],
    sourceAdmission: admission,
    frameId: null,
    matchMask: null,
})

test('a same-admission GPU cursor move defers the exhale segments and reads none', () => {
    const reads = []
    const read = (includeSegments = false) => {
        reads.push(includeSegments === true)
        return readingWith(selectionA)(includeSegments)
    }
    const cue = makeLiveWalkLampCue({ read, startedAt: 0 })
    const before = reads.filter(Boolean).length

    const snap = cue.snapshotForExhale(1000, { includeSegments: false })

    assert.equal(snap.segments, null, 'the snapshot carries no CPU segments')
    assert.equal(reads.filter(Boolean).length, before, 'no eager segment read while the GPU paints the exhale')
    assert.deepEqual(snap.readSegments(), selectionA, 'the deferred read is bound to THIS cue admission')
    assert.equal(reads.filter(Boolean).length, before + 1, 'and it reads only when asked')
})

test('when the GPU scene cannot paint, the deferred read paints the EXHALING selection, never the new one', () => {
    const olderReads = []
    const readA = (includeSegments = false) => {
        olderReads.push(includeSegments === true)
        return readingWith(selectionA)(includeSegments)
    }
    const older = makeLiveWalkLampCue({ read: readA, startedAt: 0 })
    const snap = older.snapshotForExhale(1000, { includeSegments: false })
    assert.equal(snap.segments, null)

    const reads = []
    const readB = (includeSegments = false) => {
        reads.push(includeSegments === true)
        return readingWith(selectionB)(includeSegments)
    }
    const newer = makeLiveWalkLampCue({ read: readB, startedAt: 1000, exhaling: snap })

    const xs = []
    const collect = value => {
        if (Array.isArray(value)) { value.forEach(collect); return }
        if (typeof value === 'number' && Number.isFinite(value)) xs.push(value)
    }
    const sink = { strokePolyline: pts => collect(pts), fillDisc() {}, fillPoly() {} }
    newer.paint({ project: (from, to) => [from.slice(0, 2), to.slice(0, 2)], view: {}, sink, now: 1050, gpuStrokesActive: true, gpuExhaleStrokes: false })

    assert.equal(xs.length > 0, true, 'the fallback still paints strokes when the GPU misses the frame')
    assert.equal(Math.max(...xs), 10, 'the exhale paints selection A, not the new selection B (x = 99)')
    assert.equal(reads.includes(true), false, 'the new admission is never re-read to reconstruct the exhale')
    assert.equal(olderReads.filter(Boolean).length, 1, 'the exhale segments are extracted once for the whole fade')

    newer.paint({ project: (from, to) => [from.slice(0, 2), to.slice(0, 2)], view: {}, sink, now: 1066, gpuStrokesActive: true, gpuExhaleStrokes: false })
    assert.equal(olderReads.filter(Boolean).length, 1, 'a later frame of the same fade does not re-extract segments')
})
