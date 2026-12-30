import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'
import { converseTransition, judgeTransition, transitionLaw } from '../../../assets/js/turtling/laws/transition.js'
import { createFreeRotorSystem, measureRotor } from '../../../assets/js/turtling/dynamics.js'

const source = readFileSync(new URL('../../../scripts/play/rungs/three-shares.plang', import.meta.url), 'utf8')
const names = ['A', 'B', 'C']
const rotor = createFreeRotorSystem({ inertia: [1, 1, 1] })
const wheels = shares => shares.map((z, i) => ({
    id: i + 1, phase: measureRotor({ knot: { Lb: [0, 0, z] }, system: rotor }),
}))
const closed = transitionLaw({ before: [1, 2, 3], balances: [
    { quantity: 'Ls', exchange: [0, 0, 0], tolerance: 1e-12 }, { quantity: 'H', tolerance: 1e-12 },
] })
const judge = shares => judgeTransition(closed, wheels([1, 0, 0]), wheels(shares))
const bar = (w, name) => (w.runs(name)[0].at(-1)[0] + 45) / 135
const shares = w => ['a', 'b', 'c'].map(name => Number(w.read(name).value))
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} != ${y}`)

test('erase every bar: the opening energy remains a witness, not a constraint', () => {
    const bare = source.split('color silver')[0]
    const w = instrument(bare.replace('let distance(hand,O) = 90', ''))
    const values = () => ['spin', 'opening', 'energy', 'change'].map(name => String(w.read(name).value))
    assert.deepEqual(values(), ['1', '1/2', '1/2', '0'])
    w.move({ hand: [0, 40] })
    assert.deepEqual(values(), ['1', '1/2', '1/6', '-1/3'])
    assert.equal(judge(shares(w)).reason, 'balance-conflict')
    w.move({ hand: [90, 40] })
    assert.deepEqual(values(), ['1', '1/2', '1/2', '0'])
    assert.ok(judge(shares(w)).ok)
})

test('one split must satisfy both signs; changing the selected share changes the answer', () => {
    const bare = source.split('color silver')[0].replace('let distance(hand,O) = 90', '')
    const w = instrument(bare + '\nlet second = canShare(b)')
    for (const [x, ways, both, second] of [
        [0, 2, 0, 0], [60, 2, 1, 0], [90, 1, 1, 1], [135, 0, 0, 0], [-90, 1, 0, 1], [0, 2, 0, 0],
    ]) {
        w.move({ hand: [x, 40] })
        assert.deepEqual(['ways', 'both', 'second'].map(k => w.read(k).value), [ways, both, second])
    }
})
test('three signed altitudes on the rim agree with two independent rotor balances', () => {
    const w = instrument(source)
    for (let i = 0; i <= 24; i++) {
        const t = i * Math.PI / 12
        w.move({ hand: [90 * Math.cos(t), 40 + 90 * Math.sin(t)] })
        const q = shares(w)
        for (const [j, name] of names.entries()) {
            near(bar(w, 'share' + name), q[j])
            const [[x, y], [u, v]] = w.runs('normal' + name)[0]
            const [[a, b], [c, d]] = w.runs('side' + name)[0]
            near(x, w.place('hand')[0])
            near(y, w.place('hand')[1])
            near((u - a) * (d - b) - (v - b) * (c - a), 0)
            near((u - x) * (c - a) + (v - y) * (d - b), 0)
            near(Math.hypot(u - x, v - y), 135 * Math.abs(q[j]))
        }
        near(bar(w, 'total'), w.read('spin').value)
        near(bar(w, 'squares'), 2 * w.read('energy').value)
        near(w.read('change').value, 0)
        assert.equal(w.read('ways').value, 1)
        assert.equal(w.read('both').value, Number(q[0] >= -1e-12))
        assert.ok(judge(q).ok)
        if (i === 12) q.forEach((x, j) => near(x, [-1 / 3, 2 / 3, 2 / 3][j]))
    }
})

test('every pair can be still, but their three still photographs do not compose', () => {
    const w = instrument(source)
    for (const [i, hand] of [[90, 40], [-45, 40 + 45 * Math.sqrt(3)], [-45, 40 - 45 * Math.sqrt(3)]].entries()) {
        w.move({ hand })
        const q = shares(w)
        q.forEach((x, j) => near(x, i === j ? 1 : 0))
        assert.ok(judge(q).ok)
    }
    assert.equal(judge([0, 0, 0]).reason, 'balance-conflict')
})

test('release only the radius: the sum survives everywhere but the energy no longer does', () => {
    const w = instrument(source.replace('let distance(hand,O) = 90', ''))
    for (const hand of [[0, 40], [0, -5], [120, 40]]) {
        w.move({ hand })
        const r = Math.hypot(hand[0], hand[1] - 40) / 90
        const squares = (1 + 2 * r * r) / 3
        near(w.read('spin').value, 1)
        near(w.read('energy').value, squares / 2)
        near(bar(w, 'total'), 1)
        near(bar(w, 'squares'), squares)
        const [spin, energy] = judge(shares(w)).balances
        assert.ok(spin.ok && !energy.ok)
        near(energy.residual, (squares - 1) / 2)
        near(energy.residual, w.read('change').value)
    }
})

test('split one wheel: two lifts above the same interior point, one at the rim, none outside', () => {
    const w = instrument(source.replace('let distance(hand,O) = 90', ''))
    const half = createFreeRotorSystem({ inertia: [0.5, 0.5, 0.5] })
    const part = (id, z) => ({ id, phase: measureRotor({ knot: { Lb: [0, 0, z] }, system: half }) })
    const split = transitionLaw({ before: closed.before, after: [1, 2, 3, 4], balances: closed.balances })
    const lift = ([a, b, c], d) => [part(1, (a + d) / 2), ...wheels([a, b, c]).slice(1), part(4, (a - d) / 2)]
    const initial = wheels([1, 0, 0])
    const admit = (q, d) => judgeTransition(split, initial, lift(q, d))
    for (const hand of [[0, 40], [60, 40], [-30, 80], [90, 40], [-90, 40], [120, 40], [0, 40]]) {
        w.move({ hand })
        const q = shares(w)
        const ways = Number(w.read('ways').value)
        const d = Number(w.read('gap').value)
        if (!ways) {
            assert.ok(admit(q, 0).balances[1].residual > 0)
            assert.equal(w.read('both').value, 0)
            continue
        }
        assert.equal(ways, d === 0 ? 1 : 2)
        const plus = lift(q, d), minus = lift(q, -d)
        assert.ok(judgeTransition(split, initial, plus).ok)
        assert.ok(judgeTransition(split, initial, minus).ok)
        const nonnegative = row => row.phase.Ls[2] >= 0
        const together = [plus, minus].some(parts => nonnegative(parts[0]) && nonnegative(parts[3]))
        assert.equal(w.read('both').value, Number(together))
        near(plus[0].phase.Ls[2] + plus[3].phase.Ls[2], q[0])
        near(minus[0].phase.Ls[2] + minus[3].phase.Ls[2], q[0])
        near(plus[0].phase.Ls[2] - minus[0].phase.Ls[2], d)
        const reunion = judgeTransition(converseTransition(split), plus, wheels(q))
        assert.equal(reunion.ok, d === 0)
        near(reunion.balances[1].residual, -d * d / 2)
    }
})
