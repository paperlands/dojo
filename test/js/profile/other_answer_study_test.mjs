import assert from 'node:assert/strict'
import test from 'node:test'
import { differentiate } from './discern.mjs'
import { experiments, challenge, compare, check } from './other_answer_study.mjs'

const recordings = [...experiments()].map(spec => compare(spec))
const rows = recordings.flatMap(run => run.trials)
const given = ['letters', 'poses', 'steps']
const choose = (result, key) => result.choices.find(c => c.key === key)

test('two independent glimpses resolve the endpoint question; neither does alone', () => {
    const first = differentiate(rows, given, 'faithful')
    assert.equal(new Set(rows.map(r => r.label)).size, 16)
    assert.deepEqual([first.pairs, first.conflicts], [120, 64])
    assert.deepEqual(first.additions, [])
    for (const [left, right] of [['dawn', 'dusk'], ['dusk', 'dawn']]) {
        const half = differentiate(rows, choose(first, left).given, first.ask)
        assert.deepEqual([half.pairs, half.conflicts, half.additions], [56, 32, [right]])
        const both = choose(half, right)
        assert.deepEqual([both.pairs, both.conflicts, both.separated, both.lost], [24, 0, 32, 0])
    }
})

test('a new question splits the same family; unique identifiers would erase every comparison', () => {
    const replay = JSON.parse(JSON.stringify(recordings.map(run => run.history))).flatMap(check)
    assert.deepEqual(replay, rows)
    const both = differentiate(replay, [...given, 'dawn', 'dusk'], 'winding')
    assert.deepEqual([both.pairs, both.conflicts], [24, 13])
    const [a, b] = both.witness.map(w => rows.find(row => row.label === w.label))
    assert.equal(a.answers.faithful, b.answers.faithful)
    assert.notEqual(a.answers.winding, b.answers.winding)
    const more = differentiate(replay, [...both.given, 'early'], both.ask)
    assert.deepEqual([more.pairs, more.conflicts], [8, 4])
    assert.equal(choose(more, 'late').pairs, 0)
})

test('an obscured reading must not take credit for removing a conflict', () => {
    const masked = rows.map(r => r.seen.dusk === 1 ? { ...r, unavailable: { dusk: 'shutter closed' } } : r)
    const child = choose(differentiate(masked, [...given, 'dawn'], 'faithful'), 'dusk')
    assert.equal(child.unavailable.length, 8)
    assert.deepEqual([child.conflicts, child.separated, child.lost], [0, 0, 32])
})

test('equal first cuts do not offer equal next moves', () => {
    const first = differentiate(rows, given, 'faithful')
    for (const choice of first.choices) assert.deepEqual([choice.separated, choice.pairs], [32, 56])
    const early = differentiate(rows, [...given, 'early'], 'faithful')
    assert.deepEqual(early.additions, [])
    assert.ok(early.choices.every(next => next.conflicts === 16))
})

test('a comparison can become evidence for another question, then fail on a new story', () => {
    const compareAt = (a, b) => row => ({
        ...row, seen: { ...row.seen, same: row.record.visits[a] === row.record.visits[b] },
    })
    const bit = [...given, 'same']
    const ask = (data, evidence, question = 'faithful') => {
        const { conflicts, pairs } = differentiate(data, evidence, question)
        return [conflicts, pairs]
    }
    assert.deepEqual(ask(rows.map(compareAt(3, 9)), bit), [0, 56])
    assert.deepEqual(ask(rows.map(compareAt(3, 9)), bit, 'winding'), [29, 56])
    const corpus = [...rows, ...compare(challenge).trials]
    assert.deepEqual(ask(corpus.map(compareAt(3, 9)), bit), [8, 64])
    assert.deepEqual(ask(corpus, [...given, 'early', 'dawn', 'late', 'dusk']), [1, 1])
    const revised = corpus.map(compareAt(2, 4))
    const lenses = [...bit, 'dawn', 'dusk']
    assert.deepEqual(ask(revised, lenses), [0, 24])
    assert.ok(revised.slice(0, -1).every(row => ['same', 'dawn', 'dusk'].some(k => row.seen[k] !== revised.at(-1).seen[k])))
})

test('a recording without its supporting writes, settled poses or complete path is not a negative answer', () => {
    for (const change of [r => r.capture.gaps.push('withdrawn'), r => r.sun = -1,
        r => r.path.pop(), r => r.path[3] = r.path[2], r => r.poses[2].reverse(), r => r.letters[1][0]++]) {
        const copy = structuredClone(recordings[0].history)
        change(copy)
        assert.throws(() => check(copy), /Sun study/)
    }
})
