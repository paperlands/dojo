import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { cross, discern, differentiate, runs } from './inquiry.mjs'
import { report } from './inquire.mjs'
import * as river from './river_study.mjs'
import * as bells from './bell_study.mjs'
import * as returns from './return_study.mjs'
import * as sun from './other_answer_study.mjs'

test('the same evidence may settle one question but not the next', async () => {
    const rows = []
    for await (const run of runs(river)) rows.push(...river.readings(run))
    assert.equal(rows.length, 9)
    const each = rows.filter(r => r.label.endsWith('/each'))
    assert.equal(discern(each, ['fish'], 'first').conflicts, 4)
    assert.equal(discern(each, ['visits'], 'first').conflicts, 0)
    const joined = discern(rows, ['fish', 'chord'], 'first')
    assert.equal(joined.conflicts, 4)
    assert.deepEqual(joined.additions, ['accepted'])
    const area = discern(rows, ['visits'], 'area')
    assert.equal(area.conflicts, 2)
    assert.deepEqual(area.witness.map(r => r.answer), [-9, 0])
    assert.deepEqual(area.additions, ['chord'])
    assert.equal(discern(rows, ['chord'], 'area').conflicts, 0)
})

test('replay uses retained obligations, not a new execution or the next event', async () => {
    const histories = [...river.experiments()].filter(s => s.service !== 'each' && s.intent === 'place')
        .map(s => river.compare(s).history)
    const stream = Readable.from(histories.map(h => JSON.stringify(h) + '\n'))
    const rows = []
    for await (const run of runs({ check: river.check }, stream)) {
        const offers = run.trials.filter(t => t.target === 'together')
        assert.deepEqual(offers.map(t => t.status), ['no-revision', 'commit'])
        rows.push(...river.readings(run))
    }
    assert.deepEqual(rows.map(r => r.seen.requests), [2, 2, 1])
    assert.equal(discern(rows, ['chord'], 'first').conflicts, 3)
    for (const mutate of [
        h => h.capture.gaps.push('dropped'),
        h => h.capture.events.splice(3, 1),
        h => { h.capture.events.find(e => e.stage === 'publish').obligation = 'unknown' },
        h => { h.cuts[0].time = 1 },
        h => { h.chord[0].splice(1, 0, [63, 0]) },
    ]) {
        const copy = structuredClone(histories[0])
        mutate(copy)
        assert.throws(() => river.check(copy), assert.AssertionError)
    }
})

test('a whole flight and both bell heights omit where the first bell cut the flight', async () => {
    const histories = []
    for await (const run of runs(bells)) histories.push(run.history)
    const rows = []
    const input = Readable.from(histories.map(h => JSON.stringify(h) + '\n'))
    for await (const run of runs({ check: bells.check }, input)) rows.push(...bells.readings(run))
    const given = ['bell', 'heights', 'flight']
    const result = discern(rows, given, 'since')
    assert.equal(rows.length, 18)
    assert.equal(result.conflicts, 5)
    assert.deepEqual(result.additions, ['prior'])
    assert.deepEqual(result.witness.map(r => [r.label, r.answer]), [['0-1/bell2', 2], ['1-0/bell2', 0]])
    assert.deepEqual(discern(rows, given, 'landing').witness.map(r => r.answer), [57, null])
    assert.equal(discern(rows, ['count', 'prior'], 'since').conflicts, 0)
    const quiet = histories.find(h => h.schedule.join() === '1,0')
    const [first, second] = bells.check(quiet)
    assert.deepEqual(first.seen.flight, second.seen.flight)
    assert.deepEqual([first.answers.landing, second.answers.landing], [57, null])
    quiet.cuts[0].shouts.pop()
    assert.throws(() => bells.check(quiet), assert.AssertionError)
})
test('identical requests, marks, point readings and counts can hide a different supplier', async () => {
    const rows = []
    let sample
    for await (const { history, trials } of runs(returns)) {
        const copy = JSON.parse(JSON.stringify(history))
        assert.deepEqual(returns.check(copy), trials)
        rows.push(...trials)
        sample ??= copy
    }
    const given = ['requests', 'points', 'ink', 'work']
    const result = discern(rows, given, 'supplier')
    assert.equal(rows.length, 32)
    assert.equal(result.conflicts, 1)
    assert.deepEqual(result.witness.map(r => r.answer), [2, 4])
    assert.deepEqual(result.additions, ['after'])
    assert.equal(discern(rows, [...given, 'after'], 'supplier').pairs, 0)
    for (const damage of [
        h => h.capture.gaps.push('incomplete'),
        h => { delete h.capture.events.find(e => e.stage === 'queue').roles.scopes },
        h => { h.capture.events.find(e => e.stage === 'queue').roles.about.request = 'absent' },
        h => { h.cuts.find(c => c.action === 'flush').line++ },
    ]) {
        const copy = structuredClone(sample)
        damage(copy)
        assert.throws(() => returns.check(copy), assert.AssertionError)
    }
})
test('an alternate apparatus can bypass queues, omit provenance or retain joint origins without changing the line', () => {
    function replay(from) {
        const events = [
            { stage: 'request', roles: { to: { id: 'a' } } },
            { stage: 'request', roles: { to: { id: 'b' } } },
            { stage: 'reconcile', kind: 'vector', status: 'update', roles: { from: { inputs: from } } },
        ].map((e, i) => ({ ...e, seq: i + 1 }))
        const cuts = [{ action: 'initial', through: 0 }, { action: 'A.x=2', through: 1 },
            { action: 'A.x=3', through: 2 }, { action: 'settled', through: 2, x: 4, sheet: 4 },
            { action: 'flush', through: 3, original: false, line: 4, sheet: 4 }]
        const capture = { total: 3, dropped: 0, gaps: [], events }
        return returns.check({ xs: [2, 3], cuts, capture })[0]
    }
    const rows = [['b'], [], ['a', 'b']].map(replay)
    assert.deepEqual(rows[0].seen.work, [0, 0, 0, 1])
    assert.deepEqual(rows[0].answers, { supplier: 2, last: true, reused: false })
    const origin = discern(rows, ['requests'], 'supplier')
    assert.equal(origin.observations, 1)
    assert.equal(origin.pairs, 0)
    assert.equal(origin.unavailable.length, 2)
    assert.match(report(rows, ['requests'], 'last'), /2 unavailable/)
    assert.equal(discern(rows, ['requests'], 'reused').pairs, 3)
})

test('vary the reading and withhold one witness on the same saved experiment', async () => {
    const history = returns.compare({ xs: [2, 3, 2, 3], after: [1] }).history
    const before = JSON.stringify(history)
    const rows = []
    for await (const run of runs({ check: returns.check }, Readable.from([before]))) {
        rows.push(...returns.origins(run))
        assert.deepEqual(run.history, JSON.parse(before))
    }
    assert.equal(rows.length, 12)
    const read = (lens, omit) => rows.find(r => r.seen.lens === lens && r.seen.omit === omit).answers.reached
    assert.deepEqual(read('direct', 'none'), [])
    assert.deepEqual(read('scoped', 'none'), [2])
    assert.deepEqual(read('writes', 'none'), [1, 2])
    assert.deepEqual(read('writes', 'readout'), [2])
    assert.deepEqual(read('scoped', 'queue'), [])
    assert.deepEqual(discern(rows, ['requests', 'after', 'omit'], 'reached').additions, ['lens'])
})
test('a partial distinction leaves a smaller question, not just a smaller count', () => {
    const rows = [...cross({ a: [0, 1], b: [0, 1], repetition: [0, 1] })].map(({ a, b, repetition }) => ({
        label: [a, b, repetition].join(''),
        seen: { common: a ? { y: 2, x: 1 } : { x: 1, y: 2 }, a, b, repetition },
        answers: { different: a !== b },
    }))
    const before = JSON.stringify(rows)
    const root = differentiate(rows, ['common'], 'different')
    assert.deepEqual(JSON.parse(JSON.stringify(root)), root)
    assert.deepEqual(root.additions, [])
    assert.deepEqual([root.pairs, root.conflicts], [28, 16])
    for (const c of root.choices) {
        assert.equal(root.conflicts, c.conflicts + c.separated + c.lost)
        const { choices, ...step } = differentiate(rows, c.given, root.ask)
        assert.deepEqual(step, discern(rows, c.given, root.ask))
        assert.deepEqual(c.witness, step.witness)
        assert.equal(c.pairs, 12)
        if (c.key === 'repetition') {
            assert.deepEqual(c.additions, [])
            continue
        }
        assert.equal(c.conflicts, 8)
        assert.deepEqual(c.additions, [c.key === 'a' ? 'b' : 'a'])
        const next = choices.find(x => x.key === c.additions[0])
        assert.deepEqual([next.pairs, next.conflicts, next.witness], [4, 0, null])
    }
    assert.equal(JSON.stringify(rows), before)
})

test('identical first cuts can give unequal opportunities for a second distinction', async () => {
    const rows = []
    for await (const run of runs(sun)) rows.push(...sun.readings(run))
    const base = ['letters', 'poses', 'steps']
    const { choices } = differentiate(rows, base, 'faithful')
    const dawn = choices.find(c => c.key === 'dawn'), early = choices.find(c => c.key === 'early')
    for (const c of [dawn, early]) assert.deepEqual([c.conflicts, c.pairs, c.lost], [32, 56, 0])
    assert.deepEqual(dawn.additions, ['dusk'])
    assert.deepEqual(early.additions, [])
    assert.match(report(rows, base, 'faithful', true), /\+ dusk separates the rest · 24 pairs left/)
    const both = [...dawn.given, 'dusk']
    const next = differentiate(rows, both, 'winding')
    assert.deepEqual([next.conflicts, next.pairs], [13, 24])
    assert.match(report(rows, both, 'winding', true), /\+ late separates the rest · no pair left to test/)
})
test('losing a disagreement to missing evidence is not separating it', () => {
    const rows = [null, null, 2, 3].map((value, i) => ({
        label: 'r' + i, seen: { value, unique: i }, answers: { winner: i % 2 },
        unavailable: i === 3 ? { value: 'not observed' } : {},
    }))
    const result = differentiate(rows, [], 'winner')
    const [value, unique] = result.choices
    assert.deepEqual([value.pairs, value.conflicts, value.separated, value.lost], [1, 1, 1, 2])
    assert.deepEqual(value.witness.map(r => r.label), ['r0', 'r1'])
    assert.deepEqual(value.unavailable, [{ label: 'r3', reason: 'not observed' }])
    assert.deepEqual([unique.pairs, unique.separated, unique.lost], [0, 4, 0])
    assert.deepEqual(result.additions, ['unique'])
    assert.match(report(rows, [], 'winner', true), /value · 1 · 1 · 1 · 2 · r0 ≠ r1/)
    assert.throws(() => differentiate([{ ...rows[0], seen: { value: [Infinity] } }], [], 'winner'))
})
test('no pairs is not corroboration; extra evidence must separate all counterexamples', () => {
    const row = (a, b) => ({ label: a + ':' + b, seen: { same: null, a, b }, answers: { different: a !== b } })
    const rows = [row(0, 0), row(1, 0), row(0, 1)]
    assert.match(report(rows, ['a', 'b'], 'different'), /No matching pair/)
    assert.deepEqual(discern(rows, ['same'], 'different').additions, [])
    assert.deepEqual(discern(rows, ['a'], 'different').additions, ['b'])
    assert.throws(() => discern([], [], 'different'))
    assert.throws(() => discern(rows, ['absent'], 'different'))
    assert.throws(() => discern(rows, ['a'], 'absent'))
    assert.throws(() => discern([...rows, row(undefined, 1)], ['a'], 'different'))
})
