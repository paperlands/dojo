import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Readable } from 'node:stream'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { discern, runs } from './inquiry.mjs'
import * as authority from './authority_study.mjs'

test('a supplier switch separates the next coefficient but not the effect of moving the gate', async () => {
    const rows = [], lines = []
    for await (const { history, trials } of runs(authority)) {
        lines.push(JSON.stringify(history) + '\n')
        rows.push(...trials)
        const { coefficient, origin } = history.spec
        const [row] = trials
        assert.deepEqual(row.seen.values, [17, 17, 17, 17, 17])
        assert.equal(row.seen.switched, coefficient === 'inside')
        assert.equal(row.answers.next, coefficient === 'inside' ? 98 : 17)
        assert.equal(row.answers.step, origin === 'relative' ? -3 : 0)
    }
    const replay = []
    for await (const { trials } of runs({ check: authority.check }, Readable.from(lines))) replay.push(...trials)
    assert.deepEqual(replay, rows)
    const given = ['values', 'suppliers', 'work']
    const first = discern(replay, given, 'next')
    assert.deepEqual([first.pairs, first.conflicts], [3, 2])
    const refined = [...given, 'switched']
    assert.equal(discern(replay, refined, 'next').conflicts, 0)
    assert.equal(discern(replay, refined, 'step').conflicts, 1)
})

test('why reports an equal-result shift only across comparable observations of the selected definition', () => {
    const history = structuredClone(authority.compare({ coefficient: 'inside', origin: 'relative' }).history)
    const { capture, id, cuts } = history
    const report = () => inspectCapture(capture, 'why answer')
    assert.match(report(), /Input shift +#\d+ → #\d+ · same result · removed r\d+ · added r\d+/)
    assert.doesNotMatch(inspectCapture(capture, 'why moved'), /Input shift/)
    const last = i => capture.events.slice(0, cuts[i]).findLast(e => e.stage === 'readout' && e.node === id)
    const shift = last(4)
    const original = structuredClone(shift)
    for (const change of [
        { definition: original.definition + 1 },
        { changed: true },
        { dependencies: ['…'] },
        { frames: [...original.frames].reverse(), dependencies: last(3).dependencies },
    ]) {
        Object.assign(shift, original, change)
        assert.doesNotMatch(report(), /Input shift/)
    }
    Object.assign(shift, original)
    capture.gaps.push('missing events')
    assert.doesNotMatch(report(), /Input shift/)
    assert.throws(() => authority.check(history), assert.AssertionError)
})
