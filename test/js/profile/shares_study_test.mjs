import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { discern, runs } from './inquiry.mjs'
import { quantities } from './quantities.mjs'
import * as wheels from './shares_study.mjs'

const sample = wheels.compare('centre')

test('named measurements survive a terminal round trip without positions or live reevaluation', () => {
    const cli = fileURLToPath(new URL('./observe.mjs', import.meta.url))
    const run = (input, ...args) => execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
    const source = 'let A\nlet third=A.x/3\nfn first A.x\nlet kept=first'
    const saved = run('jmpto 9 7\n' + source, '--stdin', '--json', '--measure=third,kept', '--move=A:1,0', '--move=A:3,0')
    const { measurements, moves } = JSON.parse(saved)
    assert.deepEqual(measurements.map(m => m.values.third), ['3', '1/3', '1'])
    assert.deepEqual(measurements.map(m => m.values.kept), ['9', '9', '9'])
    assert.equal(measurements[1].from, moves[0].last)
    assert.ok(measurements[1].through < moves[1].first)
    assert.match(run(saved, '--load=-'), /move1 @ 500 ms · third = 1\/3   kept = 9/)
})
test('the same number can be recomputed, retained, or stipulated', () => {
    const rows = sample.trials
    const byName = name => rows.find(row => row.label === 'centre/' + name)
    assert.equal(byName('a').seen.now, '1/3')
    assert.deepEqual(byName('spin').seen, { before: '1', now: '1', inputs: 3, work: [['evaluate', false]] })
    assert.deepEqual(byName('remembered').seen, byName('fixed').seen)
    const result = discern(rows, ['before', 'now', 'inputs', 'work'], 'otherStart')
    assert.deepEqual(result.witness.map(r => r.answer), ['-1/3', '1'])
    assert.deepEqual(result.additions, [])
})

test('withholding topology costs only questions that use it; unknown is not zero', () => {
    const history = structuredClone(sample.history)
    history.east.nodes = null
    const rows = wheels.check(history)
    assert.equal(discern(rows, ['inputs'], 'otherStart').unavailable.length, rows.length)
    const answer = discern(rows, ['now'], 'otherStart')
    assert.equal(answer.unavailable.length, 0)
    assert.ok(answer.conflicts > 0)
    assert.ok(!answer.additions.includes('inputs'))
    assert.equal(wheels.shares({ history })[0].answers.branches, 2)
    const [a, b] = sample.trials.slice(-2)
    const missing = { ...b, seen: { ...b.seen, inputs: null }, unavailable: { inputs: 'unknown' } }
    assert.ok(!discern([a, missing], ['now'], 'otherStart').additions.includes('inputs'))
})

test('one retained experiment gives several readings without executing the score', async () => {
    const lines = [...wheels.experiments()].map(place => JSON.stringify(wheels.compare(place).history) + '\n')
    const summaries = []
    for await (const run of runs({ check: wheels.check }, Readable.from(lines))) {
        const before = JSON.stringify(run.history)
        summaries.push(...wheels.shares(run))
        const splits = wheels.splits(run)
        assert.equal(JSON.stringify(run.history), before)
        if (run.history.place === 'outside') {
            assert.equal(discern(splits, ['parts'], 'retired').unavailable.length, 1)
            continue
        }
        for (const row of splits) assert.equal(row.answers.canRejoin, row.answers.difference === 0)
    }
    assert.deepEqual(summaries.map(r => r.answers.branches), [2, 2, 2, 1, 0, 1])
    assert.deepEqual(summaries.map(r => r.seen.spin), summaries.map(() => '1'))
    const together = discern(summaries, ['left', 'right'], 'together')
    assert.deepEqual(together.witness.map(w => [w.label, w.answer]), [['centre', false], ['near', true]])
    assert.deepEqual(summaries[0].seen.triple, ['1/3', '1/3', '1/3'])
    assert.equal(summaries.at(-1).answers.intact, true)
})

test('momentum and energy constrain the parts but do not select an identity', () => {
    const rows = wheels.splits(sample)
    assert.equal(rows.length, 4)
    const ids = discern(rows, ['triple', 'parts', 'balanced'], 'retired')
    assert.deepEqual(ids.witness.map(w => w.answer), [[], [1]])
    assert.equal(ids.conflicts, 2)
    assert.deepEqual(ids.additions, ['participants'])
    const { intact, alternatives } = wheels.possibilities(sample.history.east.after)
    assert.deepEqual(intact.balances.map(b => b.ok), [true, false])
    for (const { verdict, reunion, difference } of alternatives) {
        assert.ok(verdict.ok)
        assert.deepEqual(reunion.balances.map(b => b.ok), [true, false])
        assert.ok(Math.abs(reunion.balances[1].residual + difference*difference/2) < 1e-12)
    }
})

test('keep exact quantities and refuse broken evidence rather than rounding or guessing', () => {
    const readScalar = key => key === 'huge' ? { kind: 'value', value: 2n ** 80n } : { kind: 'missing' }
    assert.deepEqual(quantities({ readScalar }, ['huge']), { huge: '1208925819614629174706176' })
    assert.throws(() => quantities({ readScalar }, ['gone']), /gone: missing/)
    for (const corrupt of [
        h => { h.east.after.norm2 = '0.3333333333333333' },
        h => { h.east.after.ways = '1' },
        h => { h.east.after.gap = '0' },
        h => { h.east.after.both = '1' },
        h => { h.west.after.remembered = '1' },
        h => { h.east.capture.events.pop() },
        h => { h.west.capture.events.find(e => e.stage === 'reply').status = 'rejected' },
    ]) {
        const history = structuredClone(sample.history)
        corrupt(history)
        assert.throws(() => wheels.check(history), assert.AssertionError)
    }
})
