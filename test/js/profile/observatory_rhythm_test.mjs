import assert from 'node:assert/strict'
import test from 'node:test'
import { followJourney, journeyLines } from '../../../assets/js/turtling/profile/journey.js'
import { isRefusal } from '../../../assets/js/turtling/profile/observatory_model.js'
import { optics, rhythm, sweep } from './observatory_rhythm.mjs'

const triangle = [[[0, 0], [2, 0], [2, 2], [0, 0]]]
const paths = [[], [[[0, 0], [2, 0], [0, 0]]], [[[0, 0], [2, 2], [0, 0]]], triangle]

test('resolution sets the pointer path; service sets the pose history; neither sets the drag path', () => {
    const rows = sweep()
    assert.equal(rows.length, 96)
    for (const row of rows) {
        const { source, samples, ticks, moves, resolved, ink, point } = row
        assert.equal(moves, 3)
        assert.equal(resolved, [1, 2, 2, 3][samples])
        assert.deepEqual(point, [0, 0])
        assert.deepEqual(ink, paths[source === 'pose' ? ticks : samples], JSON.stringify(row))
    }
    const varyingDraws = rows.filter(r => r.source === 'drag' && r.ticks === 3)
    assert.ok(varyingDraws[0].updates < varyingDraws.at(-1).updates)
})

test('a closed excursion reaches the sheet before service, with no movement obligation', () => {
    const { cuts, work, events } = rhythm()
    assert.ok(cuts.every(c => c.point.every(n => n === 0)))
    assert.deepEqual(cuts.map(c => c.pending), [1, 2, null, null, null])
    assert.deepEqual(cuts[2].sheet, triangle)
    assert.deepEqual(cuts[2].scene, cuts[0].scene)
    assert.notDeepEqual(cuts.at(-1).scene, cuts[2].scene)
    assert.equal(work.queued, 0)
    assert.equal(work.batches, 1)
    const deposit = events.find(e => e.stage === 'deposit')
    assert.ok(deposit.seq < events.find(e => e.stage === 'react').seq)
    const path = followJourney(events, deposit.passage)
    assert.deepEqual(path.filter(e => e.stage === 'passage').map(e => e.status), ['pending', 'pending', 'close'])
    const publication = path.find(e => e.stage === 'mark')
    assert.equal(publication.roles.from.passage, deposit.passage)
    assert.equal(path.find(e => e.stage === 'reconcile').mark, publication.mark)
    const report = journeyLines(events, 'rhythm').join('\n')
    assert.match(report, /3 wakes/)
    assert.match(report, /sealed · 4 places/)
})

test('inspection leaves dirty pointer moves alone; demanding the plug state changes the drawing', () => {
    const plain = rhythm({ samples: 0, record: false })
    const { cuts, events } = rhythm({ samples: 0, inspect: 'observatory' })
    assert.deepEqual(cuts, plain.cuts)
    assert.deepEqual(plain.final.sheet, [])
    assert.match(journeyLines(events, 'rhythm').join('\n'), /3 moves · live/)
    assert.equal(events.filter(e => e.stage === 'ambient').length, 0)
    assert.deepEqual(rhythm({ samples: 0, inspect: 'plug', record: false }).final.sheet, triangle)
})

test('a settled cut can still hold an unfinished passage; re-entry separates, retirement detaches', () => {
    const path = [[1, 0], [2, 0], null]
    const late = rhythm({ path, retire: true })
    assert.equal(late.final.pending, 2)
    assert.deepEqual(late.final.sheet, [])
    assert.deepEqual(late.events.filter(e => e.stage === 'passage').map(e => e.status), ['pending', 'pending', 'detach'])
    const early = rhythm({ path, ticks: 3 })
    assert.equal(early.final.pending, null)
    assert.deepEqual(early.final.sheet, [[[0, 0], [1, 0], [2, 0]]])
    for (const ticks of [0, 4, 7, 15]) {
        const returned = rhythm({ path: [...path, [4, 0], [5, 0]], ticks, draws: ticks })
        assert.deepEqual(returned.final.sheet, [...early.final.sheet, [[4, 0], [5, 0]]])
    }
})

test('two coincident camera readings need not carry the same passage', () => {
    const expected = [[], [[100, 200, 100]], [[100, 300, 100]], [[100, 200, 300, 100]]]
    for (const ticks of [0, 1, 2, 3]) {
        const { result, events, targets } = optics(ticks)
        assert.deepEqual(result, optics(ticks, false).result)
        assert.deepEqual(result.paths, [expected[ticks], expected[3]])
        for (const [x, y] of result.readings) assert.equal(x, y)
        const source = events.find(e => e.stage === 'ambient').roles.to.frame
        for (const target of targets) {
            const reading = events.find(e => e.stage === 'readout' && e.roles.about.targets.includes(target))
            assert.ok(reading.roles.from.frames.includes(source))
        }
        const plan = events.filter(e => e.stage === 'passage-plan')
        assert.deepEqual(plan.map(e => e.status), Array(3).fill(['unsupported', 'moving']).flat())
        assert.ok(!plan.some(isRefusal))
        assert.ok(isRefusal({ stage: 'reply', status: 'unsupported' }))
        assert.ok(plan.every(e => e.inputs.includes(source) === (e.target === targets[1])))
    }
})
