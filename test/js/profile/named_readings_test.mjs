import test from 'node:test'
import assert from 'node:assert/strict'
import { namedReadings } from './named_readings.mjs'
import { discern, differentiate } from './discern.mjs'

const recipe = (id, left, right, op = '==', name = id) => ({ id, left, right, op, name })
const turns = [
    recipe('r1', 1, 3, '!='), recipe('r2', 2, 4, '!='), recipe('r3', 'r1', 'r2', 'and', 'First turn'),
    recipe('r4', 7, 9, '!='), recipe('r5', 8, 10, '!='), recipe('r6', 'r4', 'r5', 'and', 'Second turn'),
    recipe('r7', 'r3', 'r6', '==', 'Both or neither'),
]

function stories() {
    const paths = []
    for (let bits = 0; bits < 16; bits++) {
        const steps = [1, 2, 4, 8].map(mask => bits & mask ? 1 : -1)
        if (steps.reduce((x, y) => x + y) % 4 === 0) paths.push(steps)
    }
    const rows = []
    for (const a of paths) for (const b of paths) {
        let heading = 0
        const visits = [0]
        for (const step of [1, ...a, 1, 1, ...b, 1]) {
            heading += step
            visits.push((heading % 4 + 4) % 4)
        }
        rows.push({ label: String(rows.length), record: { visits }, seen: { dawn: visits[3], dusk: visits[9] },
            answers: { faithful: heading % 8 !== 0, winding: heading / 4 } })
    }
    return rows
}

test('a two-sample reading can become an input to a second and third distinction on replay', () => {
    const stories64 = stories()
    const before = JSON.stringify(stories64)
    const book = namedReadings(turns)
    assert.deepEqual(book.steps('r1'), [1, 3])
    assert.deepEqual(book.steps('r3'), [1, 2, 3, 4])
    assert.deepEqual(book.steps('r7'), [1, 2, 3, 4, 7, 8, 9, 10])
    assert.ok(book.depends('r7', 'r7') && book.depends('r7', 'r2') && !book.depends('r2', 'r7'))
    const reopened = namedReadings(JSON.parse(JSON.stringify(book.recipes)))
    const data = stories64.map(row => reopened.apply(row))
    assert.equal(data.length, 64)
    for (const row of data) assert.equal(row.seen.r7, row.answers.faithful)
    const result = discern(data, ['r7'], 'faithful')
    assert.deepEqual([result.conflicts, result.pairs], [0, 1056])
    assert.equal(discern(data, ['r7'], 'winding').conflicts, 221)
    const asking = stories64.map(row => book.apply(row, { ask: 'r7' }))
    assert.ok(asking.every(row => !('r7' in row.seen) && row.answers.r7 === row.answers.faithful))
    assert.equal(discern(asking, ['r3', 'r6'], 'r7').conflicts, 0)
    assert.equal(JSON.stringify(stories64), before)
})

test('the same turning story needs all six unannounced samples even if the next sample depends on the last', () => {
    const rows = stories().map(({ record, label, answers }) => ({
        label, answers, seen: { ...record.visits },
    }))
    const turning = rows.find(r => r.answers.winding === 3)
    for (const hidden of [2, 3, 4, 8, 9, 10]) {
        const kept = Object.keys(turning.seen).filter(k => Number(k) !== hidden)
        const result = discern(rows, kept, 'faithful')
        assert.deepEqual([result.conflicts, result.pairs], [16, 32])
        const twin = rows.find(r => r.answers.faithful !== turning.answers.faithful &&
            kept.every(k => r.seen[k] === turning.seen[k]))
        assert.ok(twin, 'step ' + hidden)
        assert.notEqual(twin.seen[hidden], turning.seen[hidden])
    }
})
test('a shutter affects only dependent readings and cannot turn absence into a false or equal value', () => {
    const raw = stories(), book = namedReadings(turns)
    const data = raw.map(r => book.apply(r, { hidden: r.seen.dusk === 1 ? [9] : [] }))
    const covered = data.filter(r => r.unavailable.dusk)
    assert.ok(covered.some(r => r.seen.r5 === false))
    for (const row of covered) {
        assert.deepEqual(Object.keys(row.unavailable), ['dusk', 'r4', 'r6', 'r7'])
        for (const key of Object.keys(row.unavailable)) assert.equal(row.seen[key], null)
        assert.equal(typeof row.seen.r3, 'boolean')
    }
    const choice = differentiate(data, [], 'faithful').choices.find(c => c.key === 'r7')
    assert.ok(choice.lost > 0 && choice.separated > 0 && choice.conflicts === 0)
    const missing = book.apply({ ...raw[0], unavailable: { dusk: 'not measured' } }, { ask: 'r7' })
    assert.equal(missing.answers.r7, null)
    assert.match(missing.unavailable.r7, /9/)
    const incomplete = book.apply({ ...raw[0], record: { visits: [0] } })
    assert.equal(incomplete.seen.r7, null)
    assert.match(incomplete.unavailable.r7, /1, 2, 3, 4, 7, 8, 9, 10/)
})

test('labels remain display text; reversed, complementary and derived copies of an ask cannot be evidence', () => {
    const recipes = [recipe('r1', 0, 12, '==', ' __proto__ '), recipe('r2', 12, 0, '==', 'constructor'),
        recipe('r3', 0, 12, '!=', 'faithful'), recipe('r4', 2, 8, '==', 'A < B'),
        recipe('r5', 'r3', 'r4', 'and'), recipe('r6', 'r4', 'r5')]
    const book = namedReadings(recipes)
    recipes[0].left = 11
    assert.equal(book.recipes[0].name, '__proto__')
    assert.deepEqual(book.steps('r1'), [0, 12])
    assert.throws(() => { book.recipes[0].name = 'renamed' })
    assert.throws(() => book.steps('r1').push(9))
    const row = book.apply(stories()[0], { ask: 'r1' })
    assert.equal(row.answers.r1, true)
    assert.deepEqual(Object.keys(row.seen), ['dawn', 'dusk', 'r4'])
    assert.equal(Object.getPrototypeOf(row.seen), Object.prototype)
    for (const { id } of recipes) assert.equal(book.allowed(id, 'r1'), id === 'r4')
    const aliases = namedReadings([...turns, recipe('r8', 'r2', 'r1', 'and'), recipe('r9', 'r6', 'r8', '!=')])
    assert.equal(aliases.allowed('r9', 'r7'), false)
})

test('invalid recipes fail before any row is read; a shared subexpression is not expanded into a tree', () => {
    for (const invalid of [recipe('__proto__', 0, 1), recipe('r1234567890', 0, 1), recipe('r1', 1, 13), recipe('r1', -1, 0), recipe('r1', 2.5, 7),
        recipe('r1', 1, 3, 'and'), recipe('r1', 'r1', 'r1'), recipe('r1', 1, 3, 'eval'), recipe('r1', 1, 3, '==', '  '),
        recipe('r1', 1, 3, '==', 'x'.repeat(65)), { ...turns[0], extra: true }]) {
        assert.throws(() => namedReadings([invalid]))
    }
    assert.throws(() => namedReadings([turns[0], recipe('r2', 'r1', 7)]))
    assert.throws(() => namedReadings([turns[0], turns[0]]))
    assert.throws(() => namedReadings([turns[0], { ...turns[1], name: turns[0].name }]))
    const chain = [turns[0]]
    for (let i = 1; i < 64; i++) chain.push(recipe('r' + (i + 1), 'r' + i, 'r' + i))
    const book = namedReadings(chain)
    assert.deepEqual(book.steps('r64'), [1, 3])
    assert.equal(book.apply(stories()[0]).seen.r64, true)
    assert.throws(() => namedReadings([...chain, recipe('r65', 1, 2)]))
})
