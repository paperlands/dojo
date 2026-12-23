import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deps, drive, fork } from '../laws/harness.mjs'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { parseProgram, phaseCells, reparseProgram } from '../../../assets/js/turtling/parse.js'
import * as evidence from '../../../assets/js/turtling/trace_evidence.js'

const path = ['pen']
const basis = { docId: 'paper', sourceRev: 1 }
const score = 'loop 3 do\nfw (count + 1)\nend'
const rig = (opts = {}, world = {}) => createScheduler(metaRoot(), {
    createDeps: deps, clock: () => 0, channelCapacity: 512,
    execOpts: { strokeMax: 0, breathEvery: 0, traceGeometry: true, traceOccurrences: true, ...opts },
    ...world,
})
const seat = (scheduler, program, options, tweaks = {}) => scheduler.hotSwapChild(path[0], {
    ...fork('same name', program), source: basis, ...tweaks,
}, options)

test('the same accepted site yields three stroke-linked values in one instant', () => {
    const diagnostic = []
    const s = rig({}, { onTraceCut: root => diagnostic.push([root, evidence.readAcceptedOccurrences?.(root)]) })
    const published = []
    s.onAcceptedTrace(path, root => { if (root) published.push([root, evidence.readAcceptedOccurrences?.(root)]) })
    const f = seat(s, score, { deferStart: true })
    const site = f.batch.sourceAdmission.argumentSite(f.seed.ast[0].children[0], 0)
    s.tick(0)
    assert.equal(f.done, true)
    assert.equal(s.lastTickTime, 0)
    const root = s.readAcceptedTrace(path)
    const reading = evidence.readAcceptedOccurrences(root)
    assert.equal(published.at(-1)[0], root)
    assert.equal(published.at(-1)[1], reading)
    assert.deepEqual(diagnostic.at(-1)[1].entries, reading.entries)
    assert.notEqual(diagnostic.at(-1)[1], reading)
    assert.ok(Object.isFrozen(reading) && Object.isFrozen(reading.entries))
    assert.deepEqual(reading.entries.map(({ seq, value, endpointIndex }) => [seq, value, endpointIndex]), [[0, 1, 1], [1, 2, 2], [2, 3, 3]])
    for (const entry of reading.entries) {
        assert.equal(entry.site, site)
        assert.ok(Object.isFrozen(entry))
        const { from, to } = evidence.resolveOccurrenceSegment(root, reading, entry.seq)
        assert.equal(to[0] - from[0], entry.value)
    }
    assert.equal(evidence.resolveOccurrenceSegment(root, diagnostic.at(-1)[1], 0), null)
    assert.equal(evidence.readAcceptedOccurrences({ ...root }), null)
    assert.equal('occurrences' in root, false)
})

test('a retained occurrence survives source adoption, same-name replacement, and retirement without rebinding', () => {
    const src = `###\n\`\`\`\nas child do\n${score}\nend\n\`\`\`\n###`
    const ast = parseProgram(src)
    const [{ nodes }] = phaseCells(ast)
    const s = rig(), childPath = [...path, 'child']
    seat(s, src, { deferStart: true }, { code: { ast: nodes } }); drive(s)
    const oldRoot = s.readAcceptedTrace(childPath), old = evidence.readAcceptedOccurrences(oldRoot)
    const edited = `# heading\n${src}`
    const nextAst = reparseProgram(edited, src, ast)
    const [{ nodes: nextNodes }] = phaseCells(nextAst)
    assert.equal(nodes[0], nextNodes[0])
    seat(s, edited, { fresh: true, deferStart: true }, { code: { ast: nextNodes }, source: { ...basis, sourceRev: 2 } }); drive(s)
    const root = s.readAcceptedTrace(childPath), reading = evidence.readAcceptedOccurrences(root)
    assert.notEqual(root.frameId, oldRoot.frameId)
    assert.equal(old.entries[0].site.source.sourceRev, 1)
    assert.equal(reading.entries[0].site.source.sourceRev, 2)
    assert.equal(reading.entries[0].site.range.line, old.entries[0].site.range.line + 1)
    assert.equal(evidence.resolveOccurrenceSegment(root, old, 0), null)
    s.removeChild(path[0])
    assert.equal(s.readAcceptedTrace(childPath), null)
    assert.equal(evidence.readAcceptedOccurrences(oldRoot), old)
    assert.ok(evidence.resolveOccurrenceSegment(oldRoot, old, 0))
})

test('reading two same-run cuts never re-evaluates a consumed expression', () => {
    let draws = 0
    const s = rig({}, { createDeps: () => {
        const operators = deps()
        operators.mathEvaluator.constants.gauge = () => ++draws
        return operators
    } })
    seat(s, 'fw [gauge]\nwait 1\nfw [gauge]', { deferStart: true })
    s.tick(0)
    const earlyRoot = s.readAcceptedTrace(path), early = evidence.readAcceptedOccurrences(earlyRoot)
    drive(s)
    const root = s.readAcceptedTrace(path), reading = evidence.readAcceptedOccurrences(root)
    assert.equal(root.frameId, earlyRoot.frameId)
    assert.equal(root.runIncarnation, earlyRoot.runIncarnation)
    assert.notEqual(earlyRoot, root)
    assert.deepEqual(early.entries.map(entry => entry.value), [1])
    assert.deepEqual(reading.entries.map(entry => entry.value), [1, 2])
    assert.equal(evidence.resolveOccurrenceSegment(root, early, 0), null)
    assert.equal(evidence.resolveOccurrenceSegment(earlyRoot, { ...early }, 0), null)
    assert.equal(evidence.resolveOccurrenceSegment(earlyRoot, early, 0).to[0], 1)
    assert.equal(evidence.resolveOccurrenceSegment(root, reading, 1).to[0], 3)
    assert.equal(draws, 2)
})

test('only retained instant native fw spans are observed, with separate ceilings', () => {
    const play = (program, options, tweaks, world) => {
        const s = rig(options, world)
        seat(s, program, { deferStart: true }, tweaks); drive(s)
        assert.deepEqual(s.errors, [])
        const root = s.readAcceptedTrace(path)
        return [root, evidence.readAcceptedOccurrences(root)]
    }
    assert.equal(play('fw 5', { traceOccurrences: false })[1], null)
    assert.deepEqual(play('fw 5', { traceGeometry: false }), [null, null])
    assert.deepEqual(play('fw 5', {}, { style: { down: false } })[1].entries, [])
    assert.deepEqual(play('fw 0\nfw\nspeed 1\nfw 5')[1].entries, [])
    assert.deepEqual(play('fw 5', {}, null, { motionAdmission: ({ requested }) => ({ accepted: true, transform: requested }) })[1].entries, [])
    const [refused, refusedReading] = play('fw 5', {}, null, { motionAdmission: () => ({ accepted: false }) })
    assert.equal(refused.pointCount, 0)
    assert.deepEqual(refusedReading.entries, [])
    const [back, negative] = play('fw 2\nfw -1')
    const { from, to } = evidence.resolveOccurrenceSegment(back, negative, 1)
    assert.equal(negative.entries[1].value, -1)
    assert.equal(to[0] - from[0], -1)
    const [overflow, partial] = play(score, { traceMax: 2 })
    assert.equal(overflow.truncatedAtTail, true)
    assert.equal(partial.entries.length, 1)
    assert.equal(partial.dropped, 0)
    const [whole, capped] = play(score, { occurrenceMax: 1 })
    assert.equal(whole.truncatedAtTail, false)
    assert.equal(capped.entries.length, 1)
    assert.equal(capped.dropped, 2)
    assert.equal(capped.truncated, true)
    assert.equal(play(score, { occurrenceMax: 0 })[1].dropped, 3)
    const [long, bounded] = play('loop 70 do\nfw 1\nend')
    assert.equal(long.pointCount, 71)
    assert.equal(bounded.entries.length, 64)
    assert.equal(bounded.dropped, 6)
    assert.equal(evidence.resolveOccurrenceSegment(long, bounded, 63).to[0], 64)
})

test('a breath may park an instrumented private suffix without publishing it', () => {
    let clock = 0, observed = false
    const s = rig({ breathEvery: 1 }, { clock: () => ++clock })
    const f = seat(s, `${score}\nwait 1\nfw 5`, { deferStart: true })
    for (let i = 0; i < 300 && !s.done; i++) {
        s.withSlice(4, () => s.tick(i * 1000))
        const root = s.readAcceptedTrace(path)
        const reading = evidence.readAcceptedOccurrences?.(root)
        if (f.suspension?.kind === 'breath' && f.batch.traceBuilder.pointCount > root.pointCount) {
            observed = true
            assert.equal(root.pointCount, 0)
            assert.deepEqual(reading.entries, [])
        }
        for (const frame of s.registry.values()) frame.channel.drain()
    }
    assert.ok(observed)
    assert.ok(s.done)
    assert.deepEqual(evidence.readAcceptedOccurrences(s.readAcceptedTrace(path)).entries.map(entry => entry.value), [1, 2, 3, 5])
})
