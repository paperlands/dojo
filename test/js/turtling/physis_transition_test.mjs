import { test } from 'node:test'
import assert from 'node:assert/strict'
import { converseTransition, judgeTransition, transitionLaw } from '../../../assets/js/turtling/laws/transition.js'
import { createFreeRotorSystem, measureRotor } from '../../../assets/js/turtling/dynamics.js'

function wheel(id, inertia, L) {
    const system = createFreeRotorSystem({ inertia: [inertia, inertia, inertia] })
    const phase = measureRotor({ system, knot: { Lb: [0, 0, L] } })
    return { id, phase }
}

const spin = { quantity: 'Ls', exchange: [0, 0, 0] }
const closed = [spin, { quantity: 'H' }]

test('a wheel sheds a ring: keep the wheel, not its constitution, and account for both futures', () => {
    const whole = [wheel(1, 2, 8)]
    const split = transitionLaw({ before: [1], after: [1, 2], balances: closed })
    const parts = [wheel(2, 1, 4), wheel(1, 1, 4)]
    const cut = judgeTransition(split, whole, parts)
    assert.ok(cut.ok)
    assert.deepEqual([cut.retained, cut.born, cut.retired], [[1], [2], []])
    assert.deepEqual(cut.balances.map(b => b.residual), [[0, 0, 0], 0])
    assert.equal(judgeTransition(split, whole, [parts[0], parts[0]]).reason, 'participant-mismatch')
    assert.equal(judgeTransition(split, whole, [parts[0], wheel(3, 1, 4)]).reason, 'participant-mismatch')
    const reunion = converseTransition(split)
    assert.deepEqual(judgeTransition(reunion, parts, whole).retired, [2])
    const unequal = [wheel(1, 1, 6), wheel(2, 1, 2)]
    const lost = judgeTransition(reunion, unequal, whole)
    assert.equal(lost.reason, 'balance-conflict')
    assert.deepEqual(lost.balances.map(b => b.residual), [[0, 0, 0], -4])
    const dissipative = transitionLaw({ before: [1, 2], after: [1], balances: [spin, { quantity: 'H', exchange: -4 }] })
    assert.ok(judgeTransition(dissipative, unequal, whole).ok)
})

const mass = (id, mass) => ({ id, phase: { mass } })

test('equal quantities never imply equal identities; creation and loss need an explicit source or sink', () => {
    const divide = transitionLaw({ before: [1], after: [2, 3], balances: [{ quantity: 'mass' }] })
    const cut = judgeTransition(divide, [mass(1, 2)], [mass(2, 1), mass(3, 1)])
    assert.ok(cut.ok)
    assert.deepEqual([cut.retained, cut.born, cut.retired], [[], [2, 3], [1]])
    const birth = transitionLaw({ before: [], after: [2], balances: [{ quantity: 'mass', exchange: 1 }] })
    assert.ok(judgeTransition(birth, [], [mass(2, 1)]).ok)
    const loss = transitionLaw({ before: [1], after: [], balances: [{ quantity: 'mass' }] })
    assert.equal(judgeTransition(loss, [mass(1, 1)], []).reason, 'balance-conflict')
})

test('order and large common totals cannot hide a small deficit; tolerance is explicit', () => {
    const before = [1, 2, 3]
    const left = [mass(1, 1e20), mass(2, 1), mass(3, -1e20)]
    const right = [mass(1, 1e20), mass(3, -1e20), mass(2, 0)]
    const rule = tolerance => transitionLaw({ before, balances: [{ quantity: 'mass', tolerance }] })
    const verdict = judgeTransition(rule(0), left, right)
    assert.equal(verdict.balances[0].residual, -1)
    assert.equal(verdict.ok, false)
    assert.deepEqual(judgeTransition(rule(0), left.reverse(), right.reverse()), verdict)
    assert.ok(judgeTransition(rule(1), left, right).ok)
})

const row = (Ls, id = 1) => ({ id, phase: { Ls } })

function spinCut(from, to, term) {
    const law = transitionLaw({ before: [1], balances: [{ quantity: 'Ls', ...term }] })
    return judgeTransition(law, [row(from)], [row(to)])
}

test('a vector allowance is a ball: the 3-4-5 discrepancy cannot hide in a rotated room', () => {
    const x = [0, 0, 0]
    for (const tolerance of [4.5, 5]) {
        const term = { ...spin, tolerance }
        for (const delta of [[3, 4, 0], [5, 0, 0]]) {
            const cut = spinCut(x, delta, term)
            assert.equal(cut.ok, tolerance === 5)
            assert.deepEqual(cut.balances[0].residual, delta)
        }
    }
    for (const m of [Number.MIN_VALUE, Number.MAX_VALUE]) {
        assert.equal(spinCut(x, [m, m, 0], { ...spin, tolerance: m }).ok, false)
        assert.ok(spinCut(x, [m, 0, 0], { ...spin, tolerance: m }).ok)
    }
})

test('rotate the whole balance, including its exchange; changing one side alone changes the question', () => {
    const turn = ([x, y, z]) => [z, y, -x]
    const a = [2, 1, 4], b = [5, 1, 6], exchange = [2, 0, 1]
    const first = spinCut(a, b, { exchange, tolerance: 1.5 })
    const rotated = spinCut(turn(a), turn(b), { exchange: turn(exchange), tolerance: 1.5 })
    assert.ok(first.ok && rotated.ok)
    assert.deepEqual(rotated.balances[0].residual, turn(first.balances[0].residual))
    assert.equal(spinCut(turn(a), turn(b), { exchange, tolerance: 1.5 }).ok, false)
    const z = [0, 0, 1]
    assert.ok(spinCut(a, b, { along: z, exchange: 2 }).ok)
    assert.ok(spinCut(turn(a), turn(b), { along: turn(z), exchange: 2 }).ok)
    assert.equal(spinCut(turn(a), turn(b), { along: z, exchange: 2 }).ok, false)
    assert.ok(spinCut(a, b, { along: [0, 0, -4], exchange: -2 }).ok)
    assert.equal(spinCut(a, b, { along: [0, 0, -4], exchange: 2 }).ok, false)
})

test('one directed axis interrogates both sides, projecting the exact difference only once', () => {
    const z = [0, 0, 1], x = [1, 0, 0]
    assert.equal(spinCut(z, x, { along: z }).balances[0].residual, -1)
    assert.equal(spinCut(z, x, { along: x }).balances[0].residual, 1)
    const along = [1, 1, 0]
    const law = transitionLaw({ before: [1], balances: [{ quantity: 'Ls', along }] })
    along[0] = 0
    const result = judgeTransition(law, [row([2 ** 60, 0, 0])], [row([2 ** 60, 1, 0])])
    assert.equal(result.ok, false)
    assert.equal(result.balances[0].residual, 1 / Math.sqrt(2))
    assert.ok(Object.isFrozen(result.balances[0].along))
    for (const axis of [null, [0, 0, 0], [Infinity, 0, 1], [1, 0]]) {
        assert.throws(() => spinCut(z, x, { along: axis }), TypeError)
    }
    assert.throws(() => spinCut(z, x, { along: z, exchange: z }), TypeError)
    assert.equal(judgeTransition(law, [mass(1, 1)], [mass(1, 1)]).reason, 'unmeasured-balance')
})

test('converse swaps the boundary and the sign of exchange, not the retained identities', () => {
    const before = [row([1, 2, 3], 5), row([0, 0, 4], 2), row([0, 0, 0], 9)]
    const after = [row([0, 0, 2], 3), row([1, 2, 3], 9), row([0, 0, 3], 5)]
    const ids = rows => rows.map(x => x.id)
    for (const amount of [0, 1]) {
        const law = transitionLaw({ before: ids(before), after: ids(after), balances: [
            { quantity: 'Ls', along: [0, 0, 1], exchange: amount },
            { quantity: 'Ls', exchange: [0, 0, amount] },
        ] })
        const converse = converseTransition(law)
        assert.deepEqual(converseTransition(converse), law)
        const forward = judgeTransition(law, before, after)
        const reverse = judgeTransition(converse, after, before)
        assert.equal(forward.ok, amount === 1)
        assert.equal(reverse.ok, forward.ok)
        assert.deepEqual(reverse.born, forward.retired)
        assert.deepEqual(reverse.retired, forward.born)
        assert.deepEqual(new Set(reverse.retained), new Set(forward.retained))
        assert.equal(reverse.balances[0].residual + forward.balances[0].residual, 0)
    }
})

test('permuting the readings is not exchanging the bodies: the chosen whole matters', () => {
    const a = wheel(1, 1, 6), b = wheel(2, 1, 2)
    const pair = transitionLaw({ before: [1, 2], balances: closed })
    const single = transitionLaw({ before: [1], balances: closed })
    const exchanged = [wheel(1, 1, 2), wheel(2, 1, 6)]
    assert.ok(judgeTransition(pair, [a, b], [b, a]).ok)
    assert.ok(judgeTransition(pair, [a, b], exchanged).ok)
    assert.ok(judgeTransition(single, [a], [a]).ok)
    assert.equal(judgeTransition(single, [a], [exchanged[0]]).reason, 'balance-conflict')
})

test('a law owns its boundary and exchanges; missing readings are never zeros', () => {
    const ids = [1], exchange = [0, 0, 0]
    const law = transitionLaw({ before: ids, balances: [{ quantity: 'Ls', exchange }] })
    ids[0] = 2
    exchange[0] = 9
    assert.deepEqual(law.before, [1])
    assert.deepEqual(law.balances[0].exchange, [0, 0, 0])
    for (const Ls of [undefined, 0, [0, 0], [0, 0, NaN], [0, 0, Infinity]]) {
        assert.equal(judgeTransition(law, [wheel(1, 1, 0)], [{ id: 1, phase: { Ls } }]).reason, 'unmeasured-balance')
    }
    assert.throws(() => transitionLaw({ before: [1, 1], balances: closed }), TypeError)
    assert.throws(() => transitionLaw({ before: [1], balances: [] }), TypeError)
    assert.throws(() => transitionLaw({ before: [1], balances: [{ quantity: 'H', tolerance: -1 }] }), TypeError)
})
