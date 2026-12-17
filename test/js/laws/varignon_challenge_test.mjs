import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, drive, fork } from './harness.mjs'
import { checkAffineCombination, checkAffineCounterexample } from '../../../assets/js/turtling/laws/affine_proof.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { captureCut, measureAtCut } from '../../../scripts/play/challenges/check.mjs'
import { playVarignon, startRound, varignonRules } from '../../../scripts/play/challenges/varignon.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/midpoint-parallelogram.plang', import.meta.url), 'utf8')
const movedB = ['B', 8, -95]
const statuses = (reading) => Object.values(reading.midpoints).map(check => check.status)
const positions = (reading) => reading.cut.points.map(point => point.position)

test('a translated impostor fools the closure checker before and after a drag', () => {
    for (const reading of playVarignon({ variant: 'translated', moves: [movedB] })) {
        assert.equal(reading.closure.status, 'holds')
        assert.deepEqual(statuses(reading), Array(4).fill('misses'))
        assert.equal(reading.implication.status, 'derived', 'the theorem holds; this submission does not meet its premises')
        assert.equal(reading.witness, undefined)
    }
    for (const reading of playVarignon({ moves: [movedB, ['C', -130, 45]] })) {
        assert.equal(reading.closure.status, 'holds')
        assert.deepEqual(statuses(reading), Array(4).fill('holds'))
    }
})

test('the same move exposes the weaker rule numerically, and undo restores the starting figure', () => {
    const [start, moved, undone] = playVarignon({ variant: 'frozen', omit: 'M', moves: [movedB, 'undo'] })
    assert.equal(start.closure.status, 'holds')
    assert.equal(moved.motion, 'accept')
    assert.equal(moved.closure.status, 'misses')
    assert.deepEqual(statuses(moved), Array(3).fill('holds'))
    assert.equal(moved.witness, undefined)
    assert.equal(moved.notice, 'tolerance mismatch, not a refutation')
    assert.equal(moved.implication.status, 'not-derived')
    assert.deepEqual(positions(undone), positions(start))
    assert.equal(undone.closure.status, 'holds')
    assert.notEqual(undone.cut.points[0].id, start.cut.points[0].id, 'undo replays into a fresh world')

    const [before, after] = playVarignon({ variant: 'frozen', moves: [movedB] })
    assert.deepEqual(statuses(before), Array(4).fill('holds'))
    assert.equal(after.midpoints.M.status, 'misses')
    assert.equal(after.witness, undefined, 'a failed premise cannot refute the full rule')
})

test('another recipe may supply the same geometry; no solver or recipe matching is needed', () => {
    const arbitrary = 'let A=(0,0)\nlet B=(4,0)\nlet C=(4,4)\nlet D=(0,4)\n' +
        'let M=(2,0)\nlet N=(4,2)\nlet O=(2,4)\nlet Q=(0,2)'
    const round = startRound(arbitrary)
    const revision = round.scheduler.motionRevision
    assert.deepEqual(statuses(round.observe()), Array(4).fill('holds'))
    assert.equal(round.scheduler.motionRevision, revision)
})

const square = { A: [0, 0, 0], B: [4, 0, 0], C: [4, 4, 0], D: [0, 4, 0] }
const exactMids = 'let M=(2,0)\nlet N=(4,2)\nlet O=(2,4)\nlet Q=(0,2)'

test('errors within every premise tolerance cannot refute the exact implication', () => {
    const source = 'let M=(2.00000075,0)\nlet N=(3.99999925,2)\nlet O=(2.00000075,4)\nlet Q=(-0.00000075,2)'
    const [read] = playVarignon({ source, givens: square })
    assert.deepEqual(statuses(read), Array(4).fill('holds'))
    assert.equal(read.closure.status, 'misses')
    assert.equal(read.implication.status, 'derived')
    assert.equal(read.exact.status, 'premise-failed')
    assert.equal(read.witness, undefined)
    assert.equal(read.notice, 'tolerance mismatch, not a refutation')
})

test('an exact witness refutes the reduced claim, but is not an answer to the full claim', () => {
    const source = exactMids.replace('M=(2,0)', 'M=(3,0)')
    const [full] = playVarignon({ source, givens: square })
    assert.deepEqual(full.exact, { status: 'premise-failed', premise: 0 })
    assert.equal(full.witness, undefined)
    const [reduced] = playVarignon({ source, givens: square, omit: 'M' })
    assert.equal(reduced.exact.status, 'refuted')
    assert.equal(reduced.witness, 'exact counterexample')
})

test('exact refutation does not round away a subnormal remainder', () => {
    const ids = Object.fromEntries([...'ABCDMNOQ'].map(name => [name, name]))
    const at = { ...square, M: [2, 0, 0], N: [4, 2, 0], O: [2, 4, 0], Q: [-Number.MIN_VALUE, 2, 0] }
    const check = omit => {
        const { goal, premises } = varignonRules(ids, omit)
        return checkAffineCounterexample(goal, premises.map(p => p.equation), id => at[id])
    }
    assert.deepEqual(check(null), { status: 'premise-failed', premise: 3 })
    assert.deepEqual(check('Q'), { status: 'refuted' })
})

test('a submission may read the given corners but cannot swap in its own namesakes', () => {
    const source = exactMids.replace('(2,0)', '((A.x+B.x)/2,(A.y+B.y)/2)')
    const round = startRound(source, square)
    assert.equal(round.observe().exact.status, 'goal-holds')
    assert.equal(round.move(...movedB).kind, 'fixed-given')

    const local = 'let A=(100,100)\nlet B=(104,100)\nlet C=(104,104)\nlet D=(100,104)\n' +
        'let M=(102,100)\nlet N=(104,102)\nlet O=(102,104)\nlet Q=(100,102)'
    const namesake = startRound(local, square)
    const read = namesake.observe()
    assert.equal(read.closure.status, 'holds')
    assert.deepEqual(statuses(read), Array(4).fill('misses'))
    const host = namesake.scheduler.root.children.get('host')
    assert.notEqual(read.givens.A, host.children.get('A').id)
    assert.deepEqual(read.cut.points.find(p => p.role === 'A').position, square.A)
})

test('a staged read is unknown; an old cut stays historical and cannot be rebound by spelling', () => {
    const round = startRound(source)
    const old = round.observe()
    const saved = positions(old)
    assert.ok(Object.isFrozen(old.cut.points[0].position))
    assert.equal(round.move(...movedB, { stage: false }).kind, 'accept')
    assert.deepEqual(round.observe(), { status: 'unknown', reason: 'the figure has not settled' })
    round.settle()
    assert.notDeepEqual(positions(round.observe()), saved)
    assert.deepEqual(positions(old), saved)
    round.scheduler.hotSwapChild('host', fork('host', source))
    round.settle()
    assert.match(round.observe().reason, /missing, retired, or unresolved/)
})

test('exact cancellation rejects swapped identities and unchanged samples cannot rescue it', () => {
    const cut = startRound(source).observe().cut
    const ids = Object.fromEntries(cut.points.map(p => [p.role, p.id]))
    const { goal, premises } = varignonRules(ids)
    const rows = premises.map(p => p.equation), weights = [1, -1, 1, -1]
    assert.deepEqual(checkAffineCombination(goal, rows, { scale: 2, weights }), { status: 'derived' })
    assert.equal(checkAffineCombination(goal, rows, { scale: 2, weights: [1, NaN, 1, -1] }).status, 'unknown')
    const coincident = Number.MAX_SAFE_INTEGER
    const copiedCut = { ...cut, points: [...cut.points, { ...cut.points[0], id: coincident }] }
    const swapped = bindLaw({ feature: 'affine', endpoints: [ids.M, ids.M, coincident, ids.B], predicate: [1, 1, -1, -1] })
    assert.equal(measureAtCut(copiedCut, swapped).status, 'holds')
    const invalid = checkAffineCombination(goal, [swapped, ...rows.slice(1)], { scale: 2, weights })
    assert.equal(invalid.status, 'not-derived')
    assert.deepEqual(new Map(invalid.uncancelled.map(p => [p.id, p.coefficient])), new Map([[ids.A, '1'], [coincident, '-1']]))
    assert.equal(measureAtCut(cut, swapped).status, 'unknown')
})

test('the same snapshot judge can ask about perimeter instead of midpoint equations', () => {
    for (const [x, y, expected] of [[3, 4, 'holds'], [1.5, Math.sqrt(18), 'holds'], [3, 3, 'misses']]) {
        const s = buildWorld()
        const host = s.hotSwapChild('host', fork('host', `let A=(0,0)\nlet B=(3,0)\nlet C=(${x},${y})`))
        drive(s)
        const cut = captureCut(s, Object.fromEntries(host.children))
        const [a, b, c] = cut.points.map(point => point.id)
        const perimeter = bindLaw({ feature: 'length', endpoints: [a, b, c, a], predicate: 12 })
        assert.equal(measureAtCut(cut, perimeter).status, expected)
    }
})
