import { test } from 'node:test'
import assert from 'node:assert/strict'
import { check, compare, experiments, journey } from './conservation/experiment.mjs'

test('a proposed override masks the old cycle reading only for its own question', () => {
    const { history, trials } = compare({ order: 'BCE', after: 1, fault: 'C' })
    assert.deepEqual(trials.map(t => [t.candidate, t.accept]), [['B', true], ['C', true], ['E', false]])
    assert.deepEqual(history.cuts[2].pins[1], {
        name: 'C', wanted: [4, 3, 0], committed: [4, 3, 0], actual: [12, 0, 0],
    })
    assert.equal(trials[2].forgetWrong, true)
    assert.deepEqual(check(JSON.parse(JSON.stringify(history))), trials)
})

test('every order distinguishes forgetting the last target from missing an outside write', () => {
    let histories = 0
    for (const spec of experiments()) {
        const { order, fault, after = 1 } = spec
        const { trials } = compare(spec)
        const next = trials[after]
        assert.equal(next.accept, !fault || fault === order[after])
        assert.equal(next.forgetWrong, fault === order[after - 1])
        assert.equal(next.blindWrong, !next.accept && fault !== order[after - 1])
        histories++
    }
    assert.equal(histories, 54)
})

test('missing evidence, swapped obligations and fabricated success are rejected', () => {
    assert.throws(() => check(journey({ capacity: 4 })), /incomplete history/)
    const h = journey({ fault: 'D' })
    for (const mutate of [
        ({ capture }) => capture.events.splice(3, 1),
        ({ capture }) => { capture.events.find(e => e.stage === 'propose').obligation = 'other' },
        ({ capture }) => { capture.events.find(e => e.status === 'obstructed').status = 'commit' },
        ({ cuts }) => { cuts[1].pins[3].actual = [9, 3, 0] },
    ]) {
        const copy = structuredClone(h)
        mutate(copy)
        assert.throws(() => check(copy), assert.AssertionError)
    }
})
