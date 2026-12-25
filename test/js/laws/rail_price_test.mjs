import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { dot, sub } from '../../../assets/js/turtling/laws/vec3.js'
import { project } from './projection_ref.mjs'

const x = u => [u, 0, 0]
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`)
const bar = (a, b, r) => bindLaw({ feature: 'distance', endpoints: [a, b], predicate: r })
const cut = (axis, op, n) => bindLaw({ feature: 'coordinate', endpoints: ['B'], axis, op, predicate: n })

function arms(pairs, span = 8, cuts = []) {
    const positions = new Map([['A', x(0)], ['B', x(span)]])
    const laws = pairs.flatMap(([r, s, u = r], i) => {
        positions.set(i, x(u))
        return [bar('A', i, r), bar(i, 'B', s)]
    }).concat(cuts)
    const movable = new Set(positions.keys())
    movable.delete('A')
    const view = project('B', laws, { positions, movable })
    return { view, rail: view.rail(), laws, positions }
}

function movement(base, pose, skip) {
    let cost = 0
    for (const [id, p] of pose) {
        if (id === skip) continue
        const d = sub(p, base.get(id))
        cost += dot(d, d)
    }
    return cost
}

test('the same authored linkage has the same reach from either end, not the same price', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/which-end.plang', import.meta.url), 'utf8')
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    assert.deepEqual(s.errors, [])
    const [a, b, j] = ['A', 'B', 'J'].map(id => host.children.get(id).id)
    const positions = new Map(Array.from(host.children.values(), f => [f.id, worldOf(f)]))
    const revision = s.motionRevision
    const laws = s.laws.active()
    const forward = project(b, laws, { positions, movable: new Set([b, j]) })
    const reverse = project(a, laws, { positions, movable: new Set([a, j]) })
    assert.deepEqual(forward.reach(a), reverse.reach(b))
    assert.equal(forward.rail().cost(2), 0)
    assert.equal(reverse.rail().cost(2), 36)
    const { choices } = forward.rail().choose(4, 2.5)
    assert.equal(choices.length, 2)
    close(choices[0].t, 2)
    close(choices[1].t, 4)
    for (const choice of choices) {
        close(choice.total, 10)
        close(movement(positions, choice.positions, b), choice.bends)
    }
    const [back] = reverse.rail().choose(4, 2.5).choices
    close(back.t, 4.986138078405412)
    close(back.positions.get(a)[0], 8 - back.t)
    assert.equal(s.motionRevision, revision)
    assert.deepEqual(Array.from(host.children.values(), f => worldOf(f)), [...positions.values()])
})

test('two equal minima are not a license to average them', () => {
    const { rail } = arms([[5, 3]])
    for (let t = 2; t <= 8; t += 0.125) {
        const loss = rail.cost(t) + 2.5 * (t - 4) ** 2
        close(loss - 10, 2.5 * (t - 2) * (t - 4) ** 2 / t)
    }
    assert.equal(rail.choose(3.99, 2.5).choices[0].t, 2)
    assert.ok(rail.choose(4.01, 2.5).choices[0].t > 4)
    assert.ok(rail.cost(3) + 2.5 > 10)
    const ends = arms([[2, 1, 1]]).rail.choose(2, 0.2)
    assert.deepEqual(ends.choices.map(c => c.t), [1, 3])
})

test('parallel prices add at the same tip; its penalty enters only once', () => {
    const first = arms([[3, 4]]).rail, second = arms([[1, 6]]).rail
    const { rail } = arms([[3, 4], [1, 6]], 7)
    assert.deepEqual([rail.min, rail.max], [5, 7])
    for (const t of [5, 6, 7]) close(rail.cost(t), first.cost(t) + second.cost(t))
    assert.equal(rail.cost(4), null)
    const [choice] = rail.choose(6, 3).choices
    close(choice.penalty, 3 * (choice.t - 6) ** 2)
    close(6 * (choice.t - 6), 4 + 56 / choice.t ** 2)
    const twins = arms([[3, 4], [3, 4]]).rail
    close(twins.cost(5), 2 * first.cost(5))
})

test('a price does not determine an elbow orientation', () => {
    const { view, positions, rail } = arms([[5, 3]])
    for (const p of [[4, 3, 0], [4, -3, 0], [4, 0, 3], [4, 0, -3]]) {
        const answer = view.at(x(4)).lift(new Map([[0, p]]))
        assert.deepEqual(answer.positions.get(0), p)
        assert.equal(movement(positions, answer.positions, 'B'), rail.cost(4))
    }
})

test('coincidence opens a whole sphere; the limiting price is not its price', () => {
    for (const u of [1, -1]) {
        const { rail } = arms([[1, 1, u]], 2)
        assert.equal(rail.cost(0), 0)
        close(rail.cost(1e-10), 2)
        const [choice] = rail.choose(0.5, 1).choices
        assert.equal(choice.t, 0)
        assert.deepEqual(choice.positions.get(0), x(u))
        close(choice.total, 0.25)
    }
    assert.equal(arms([[0, 2]]).rail.choose(5, 2).choices[0].t, 2)
})

test('the rail obeys original cuts, signed axes, and frozen references', () => {
    const { rail, positions } = arms([[5, 3]], 8, [cut('x', '>=', 3), cut('x', '<=', 4)])
    positions.get(0)[0] = 7
    assert.equal(rail.cost(2), null)
    assert.equal(rail.cost(4), 10)
    assert.equal(rail.choose(8, 1).choices[0].t, 4)
    assert.equal(arms([[5, 3]], 8, [cut('z', '=', 1)]).rail.kind, 'unresolved')
    const positionsY = new Map([['A', [7, 9, 2]], ['B', [7, 1, 2]], [0, [7, 4, 2]]])
    const turned = project('B', [bar('B', 0, 3), bar(0, 'A', 5)], { positions: positionsY, movable: new Set([0, 'B']) })
    assert.equal(turned.rail().cost(4), 10)
    assert.deepEqual(turned.rail().choose(3, 2.5).choices[0].positions.get('B'), [7, 7, 2])
})

test('a bent reference can quote a distance but cannot use the axial minimiser', () => {
    const bars = [bar('A', 'J', 1), bar('J', 'B', 1)]
    const positions = new Map([['A', x(0)], ['J', [0.5, 0.5, 0]], ['B', x(1)]])
    const movable = new Set(['J', 'B'])
    const view = project('B', bars, { positions, movable })
    const rail = view.rail()
    assert.equal(rail.circles, 1)
    assert.equal(rail.choose(1, 2).kind, 'unresolved')
    const costs = [-1, 1].map(y => movement(positions,
        view.at(x(1)).lift(new Map([['J', [0.5, y, 0]]])).positions, 'B'))
    close(costs[0] - costs[1], Math.sqrt(3))
    close(rail.quote(1).bends, Math.min(...costs))
    close(rail.quote(0).bends, (1 - Math.SQRT1_2) ** 2)
})

test('a deeper chain has a reach but no independent elbow price', () => {
    const positions = new Map([['A', x(0)], ['B', x(1)]])
    const movable = new Set(['J', 'K', 'B'])
    positions.set('J', x(1))
    positions.set('K', x(2))
    const chain = project('B', [bar('A', 'J', 1), bar('J', 'K', 1), bar('K', 'B', 1)], { positions, movable })
    assert.deepEqual(chain.reach('A'), { min: 0, max: 3 })
    assert.equal(chain.rail().kind, 'unresolved')
})

test('equal first-pull prices from either end do not imply equal second pulls', () => {
    function fan(name) {
        const url = new URL(`../../../scripts/play/rungs/${name}-fan.plang`, import.meta.url)
        const s = buildWorld()
        const host = s.hotSwapChild('host', fork('host', readFileSync(url, 'utf8')))
        drive(s)
        assert.deepEqual(s.errors, [])
        const initial = new Map(Array.from(host.children.values(), f => [f.id, worldOf(f)]))
        const [a, b] = ['A', 'B'].map(id => host.children.get(id).id)
        function rail(positions, anchor = a, tip = b) {
            const movable = new Set(positions.keys())
            movable.delete(anchor)
            return project(tip, s.laws.active(), { positions, movable }).rail()
        }
        for (const [profile, moments] of [[rail(initial), [258, 17, 781]], [rail(initial, b, a), [236, 16, 660]]]) {
            assert.deepEqual([profile.min, profile.max, profile.circles], [9, 11, 0])
            assert.deepEqual([profile.c, profile.m, profile.n], moments)
        }
        const start = rail(initial)
        const next = start.quote(10)
        close(next.bends, 9.9)
        const bent = rail(next.positions)
        close(bent.quote(10).bends, 0)
        close(start.quote(9).bends, 164 / 9)
        const final = bent.quote(9)
        close(movement(next.positions, final.positions, b), final.bends)
        close(movement(initial, final.positions, b), start.cost(9))
        return [bent.circles, final.bends]
    }
    const [n, p] = fan('first'), [m, q] = fan('second')
    assert.deepEqual([n, m], [3, 2])
    close(p, 3.0436217815610775)
    close(q, 3.00780998777974)
})

test('a turn around the rail preserves every quote but not the returned elbow', () => {
    const { view, laws } = arms([[5, 3]])
    const pictures = [3, -3].map(z => {
        const positions = view.at(x(4)).lift(new Map([[0, [4, 0, z]]])).positions
        return project('B', laws, { positions, movable: new Set([0, 'B']) }).rail()
    })
    for (const t of [2, 3, 4, 5, 6, 7, 8]) {
        const [a, b] = pictures.map(p => p.quote(t))
        assert.equal(a.kind, 'quote')
        assert.equal(b.kind, 'quote')
        close(a.bends, b.bends)
        close(a.positions.get(0)[2], -b.positions.get(0)[2])
        if (t > 2 && t < 8) assert.ok(a.positions.get(0)[2] > 0)
    }
})

test('a request, an arithmetic reduction and a recoverable answer have separate limits', () => {
    const q = arms([[5, 3]]).rail
    for (const t of [NaN, Infinity, 1, 9]) assert.equal(q.quote(t).kind, 'unresolved')
    for (const w of [NaN, Infinity, 0, -2]) assert.equal(q.choose(4, w).kind, 'unresolved')
    const huge = arms([[5e140, 3e140]], 8e140)
    assert.equal(huge.rail.kind, 'unresolved')
    const collapsed = arms([[1, 1]], 0)
    assert.equal(collapsed.rail.kind, 'unresolved')
    const tiny = arms([[5e-7, 3e-7]], 8e-7).rail
    assert.ok(Number.isFinite(tiny.cost(4e-7)))
    assert.equal(tiny.quote(4e-7).kind, 'unresolved')
})

test('screen extremal and interior choices against full physical lifts', () => {
    let seed = 431
    const pick = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
    for (let i = 0; i < 100; i++) {
        const span = 2 + pick(18)
        const pairs = Array.from({ length: 1 + pick(6) }, () => {
            const r = 1 + pick(span - 1)
            return [r, span - r]
        })
        const { rail, positions, view, laws } = arms(pairs, span)
        const weight = (1 + pick(100)) / 20, wish = pick(100) * span / 100
        const answer = rail.choose(wish, weight)
        assert.equal(answer.kind, 'priced')
        for (const choice of answer.choices) {
            for (const law of laws) {
                assert.equal(AUTHORED.distance.measure(law, { worldOf: id => choice.positions.get(id) }).status, 'valid')
            }
            for (let j = 0; j <= 16; j++) {
                const t = rail.min + j * (rail.max - rail.min) / 16
                const lift = view.at(x(t)).lift()
                const actual = movement(positions, lift.positions, 'B')
                close(actual, rail.cost(t))
                assert.ok(choice.total <= actual + weight * (t - wish) ** 2 + 1e-8)
            }
        }
    }
})
