import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { add, len, sub } from '../../../assets/js/turtling/laws/vec3.js'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { project } from './projection_ref.mjs'

const row = (feature, endpoints, predicate, axis, op) =>
    bindLaw({ feature, endpoints, predicate, axis, op, scope: 9, frame: 9 })
const bar = (a, b, r) => row('distance', [a, b], r)
const cut = (id, axis, n, op = '=') => row('coordinate', [id], n, axis, op)
const context = (points, movable = Object.keys(points)) => ({ positions: new Map(Object.entries(points)), movable: new Set(movable) })
const origin = [0, 0, 0]
const rail = [bar('A', 'B', 40), cut('A', 'x', 40), cut('A', 'y', 20)]
const start = { A: [40, 20, 0], B: [0, 20, 0] }

function witness(laws, answer) {
    assert.equal(answer.kind, 'witness', JSON.stringify(answer))
    for (const law of laws) {
        const ctx = { worldOf: id => answer.positions.get(id) }
        assert.equal(AUTHORED[law.feature].measure(law, ctx).status, 'valid')
    }
    return answer.positions
}

test('one request, two lifts; branch choice belongs to the reader', () => {
    const space = project('B', rail, context(start))
    const inside = space.at([40, 20, 1])
    assert.equal(inside.locus('A').kind, 'points')
    for (const z of [41, -39]) {
        const a = [40, 20, z]
        const pair = witness(rail, inside.lift(new Map([['A', a]])))
        assert.deepEqual(pair.get('B'), [40, 20, 1])
        assert.deepEqual(pair.get('A'), a)
    }
    const wall = space.at([80, 20, 1])
    assert.deepEqual(witness(rail, wall.lift()).get('A'), [40, 20, 1])
    assert.equal(space.at([81, 20, 1]).kind, 'unresolved')
})

test('the cylinder is a projection, not a sphere and not all of space', () => {
    const free = project('B', rail, context(start))
    const fixed = project('B', rail, context(start, ['B']))
    for (const z of [-100, 0, 100]) for (let x = -50; x <= 50; x += 5) for (let y = -50; y <= 50; y += 5) {
        const p = [40 + x, 20 + y, z]
        for (const [space, expected] of [[free, x*x + y*y <= 1600], [fixed, x*x + y*y + z*z === 1600]]) {
            const fibre = space.at(p)
            if (expected) assert.deepEqual(witness(rail, fibre.lift()).get('B'), p)
            else assert.equal(fibre.kind, 'unresolved')
        }
    }
})

test('same laws, different permissions; zero distance still admits translation', () => {
    const q = [bar('B', 'A', 0), cut('A', 'x', 4)]
    const points = { A: origin, B: origin }
    const free = project('A', q, context(points))
    const held = project('A', q, context(points, ['A']))
    assert.equal(held.arrowFirst().kind, 'unresolved')
    assert.equal(held.at([4, 0, 0]).kind, 'unresolved')
    assert.equal(free.at(origin).kind, 'unresolved')
    const pair = witness(q, free.arrowFirst())
    assert.deepEqual(pair.get('B'), [4, 0, 0])
    assert.deepEqual(pair.get('A'), pair.get('B'))
    const still = project('B', [q[0]], context(points, []))
    assert.equal(still.at([1e-10, 0, 0]).kind, 'unresolved')
})

test('a shared centre joins the fibres without enumerating their product', () => {
    const positions = new Map([['B', origin]])
    const laws = []
    for (let i = 0; i < 64; i++) {
        positions.set(i, [0, 0, i % 2 ? -1 : 1])
        laws.push(bar(i, 'B', 5), cut(i, 'x', 3), cut(i, 'y', 0))
    }
    const star = project('B', laws, { positions, movable: new Set(positions.keys()) })
    const section = star.at(origin)
    const result = witness(laws, section.lift())
    for (let i = 0; i < 64; i++) {
        assert.equal(section.locus(i).at.length, 2)
        assert.deepEqual(result.get(i), [3, 0, i % 2 ? -4 : 4])
    }
    const changed = witness(laws, section.lift(new Map([[1, [3, 0, 4]]])))
    assert.deepEqual(changed.get(1), [3, 0, 4])
    assert.deepEqual(changed.get(3), [3, 0, -4])
})

test('separate edge answers cannot borrow two different centres', () => {
    const laws = [bar('A', 'B', 1), bar('B', 'C', 1)]
    const outer = { A: origin, B: [1, 0, 0], C: [3, 0, 0] }
    for (const [i, name] of ['A', 'C'].entries()) {
        const local = context({ B: outer.B, [name]: outer[name] }, ['B'])
        witness([laws[i]], project('B', [laws[i]], local).arrowFirst())
    }
    const together = project('B', laws, context(outer, ['B']))
    assert.equal(together.arrowFirst().kind, 'unresolved')
    assert.equal(together.at(outer.B).kind, 'unresolved')
})

test('a greedy miss does not refute a joint lift', () => {
    const laws = [bar('A', 'B', 5), bar('B', 'C', 5)]
    const star = project('B', laws, context({ A: [-3, 0, 0], B: origin, C: [3, 0, 0] }, ['B']))
    assert.equal(star.arrowFirst().kind, 'unresolved')
    for (const y of [-4, 4]) witness(laws, star.at([0, y, 0]).lift())
    const selected = witness(laws, star.near([0, 1, 0]).lift())
    assert.deepEqual(selected.get('B'), [0, 4, 0])
})

test('a box shadow admits the corner, but no partner can complete it', () => {
    const space = project('B', rail, context(start))
    assert.equal(space.at([80, 60, 0]).kind, 'unresolved')
    const corrected = witness(rail, space.near([100, 60, 0]).lift())
    const scale = 40 / Math.hypot(60, 40)
    assert.ok(len(sub(corrected.get('B'), [40 + 60 * scale, 20 + 40 * scale, 0])) < 1e-9)
    const pair = witness(rail, space.near([90, 20, 0]).lift())
    assert.deepEqual(pair.get('B'), [80, 20, 0])
    assert.deepEqual(pair.get('A'), [40, 20, 0])
})

test('one moving slider narrows the centre without holding the slider still', () => {
    const laws = [bar('A', 'B', 5), cut('A', 'x', 0, '<='), cut('B', 'x', 3, '>=')]
    const start = context({ A: [0, 0, 0], B: [0, 5, 0] })
    const space = project('B', laws, start)
    const proposal = space.near([10, 0, 0])
    assert.deepEqual(witness(laws, proposal.lift()).get('B'), [5, 0, 0])
    const pair = witness(laws, space.arrowFirst())
    assert.deepEqual(pair.get('B'), [3, 5, 0])
    assert.deepEqual(pair.get('A'), [0, 1, 0])
    const other = witness(laws, project('A', laws, start).arrowFirst())
    assert.deepEqual(other.get('A'), origin)
    assert.deepEqual(other.get('B'), [3, 4, 0])
})

test('join branch origins {4, 8} and {4, 6} before committing either choice', () => {
    const laws = [bar('A', 'B', 2), bar('A', 'C', 1), cut('A', 'x', 0, '>='), cut('A', 'x', 10, '<='),
        cut('B', 'x', 6), cut('C', 'x', 5), ...['A', 'B', 'C'].flatMap(id => [cut(id, 'y', 0), cut(id, 'z', 0)])]
    for (const rows of [laws, laws.toReversed()]) {
        const star = project('A', rows, context({ A: [7, 0, 0], B: [6, 0, 0], C: [5, 0, 0] }))
        assert.equal(star.arrowFirst().reason, 'incompatible arrows')
        assert.deepEqual(witness(rows, star.near().lift()).get('A'), [4, 0, 0])
    }
})

test('at tangency a box foot can witness what an uncertain reduction cannot name', () => {
    const laws = [bar('A', 'B', 5), cut('A', 'x', 0)]
    const space = project('A', laws, context({ A: [0, 0, 5], B: [5, 0, 0] }, ['A']))
    assert.deepEqual(witness(laws, space.near().lift()).get('A'), origin)
})

test('a second partner does not erase a tangent or fill a hole', () => {
    const bars = [bar('A', 'B', 5), bar('A', 'C', 5)]
    const held = context({ A: [0, 0, 5], B: [5, 0, 0], C: [5, 0, 0] }, ['A'])
    const tangent = [...bars, cut('A', 'x', 0)]
    assert.deepEqual(witness(tangent, project('A', tangent, held).near().lift()).get('A'), origin)
    const holes = [...bars, ...['B', 'C'].flatMap(id => [cut(id, 'z', 0),
        ...['x', 'y'].flatMap(axis => [cut(id, axis, 0, '>='), cut(id, axis, 1, '<=')])])]
    const view = project('A', holes, context({ A: origin, B: origin, C: origin }))
    const result = witness(holes, view.near().lift())
    assert.ok(Math.abs(len(result.get('A')) - (5 - Math.SQRT2)) < 1e-9)
})

test('inside the hole, use the farthest corner rather than the closest one', () => {
    const laws = [bar('A', 'B', 2), cut('B', 'z', 0),
        ...['x', 'y'].flatMap(axis => [cut('B', axis, 0, '>='), cut('B', axis, 1, '<=')])]
    const space = project('A', laws, context({ A: origin, B: origin }))
    assert.equal(space.at(origin).kind, 'unresolved')
    const result = witness(laws, space.near().lift())
    assert.ok(Math.abs(len(result.get('A')) - (2 - Math.SQRT2)) < 1e-9)
})

test('coordinate residuals are measured, but holds are exact', () => {
    const laws = [bar('A', 'B', 5), cut('A', 'x', 0)]
    const ctx = context({ A: origin, B: [5, 0, 0] })
    const free = project('A', laws, ctx)
    const p = [5e-7, 0, 0]
    assert.deepEqual(witness(laws, free.at(p).lift()).get('A'), p)
    assert.equal(free.at([1.1e-6, 0, 0]).kind, 'unresolved')
    ctx.movable.delete('A')
    assert.equal(project('A', laws, ctx).at(p).kind, 'unresolved')
    const inverted = [laws[0], cut('A', 'x', 0, '>='), cut('A', 'x', -5e-7, '<=')]
    assert.deepEqual(witness(inverted, project('A', inverted, ctx).arrowFirst()), ctx.positions)
})

test('a closed snapshot borrows neither caller arrays nor a previous answer', () => {
    const positions = context({ A: [...start.A], B: [...start.B] }, ['A'])
    const laws = rail.map(l => ({ ...l }))
    const space = project('B', laws, positions)
    const b = [...start.B]
    const section = space.at(b)
    b[0] = 100
    positions.positions.get('B')[0] = 200
    positions.movable.add('B')
    laws[0].feature = 'unknown'
    laws.pop()
    section.locus('A').at[0] = -1
    section.lift().positions.get('B')[0] = -2
    assert.deepEqual(witness(rail, section.lift()).get('B'), start.B)
    assert.equal(space.at([40, 20, 1]).kind, 'unresolved')
    assert.equal(section.lift(new Map([['A', [0, NaN, 0]]])).kind, 'unresolved')
    assert.equal(space.at([1, 2, Infinity]).kind, 'unresolved')
})

test('large world coordinates cannot turn a rounded-away length into a witness', () => {
    const p = [1e20, 0, 0]
    const ctx = context({ A: p, B: p })
    const laws = [bar('A', 'B', 1), cut('A', 'x', 1e20)]
    const space = project('A', laws, ctx)
    assert.equal(space.arrowFirst().kind, 'unresolved')
    const section = space.at(p)
    assert.equal(section.lift().kind, 'unresolved')
    const up = [1e20, 1, 0]
    assert.deepEqual(witness(laws, section.lift(new Map([['B', up]]))).get('B'), up)
})

test('do not truncate the supplied question to fit a method', () => {
    const ctx = context(start)
    for (const extra of [bar('A', 'A', 0), bar('A', 'C', 5), bar('B', 'A', 30),
        row('position', ['A'], origin), cut('A', 'xyz', 8), cut('C', 'x', 8),
        bar('A', { value: origin }, 5), { ...rail[0], expression: null }]) {
        assert.equal(project('B', [...rail, extra], ctx).kind, 'unresolved')
    }
    assert.equal(project('B', rail, { positions: ctx.positions }).kind, 'unresolved')
    assert.equal(project('B', rail, context({ ...start, C: origin })).kind, 'unresolved')
    assert.equal(project('B', [...rail, bar('B', 'C', 1), bar('C', 'A', 4)], context({ ...start, C: origin })).kind, 'unresolved')
})

test('one valid pose is stronger evidence than an empty ideal reduction', () => {
    const laws = [bar('A', 'B', 5), cut('A', 'x', 0), cut('B', 'x', 5 + 1.5e-6)]
    const ctx = context({ A: [0.75e-6, 0, 0], B: [5 + 0.75e-6, 0, 0] })
    assert.deepEqual(witness(laws, project('A', laws, ctx).arrowFirst()), ctx.positions)
    const cold = context({ A: origin, B: [5, 0, 0] })
    assert.equal(project('A', laws, cold).arrowFirst().kind, 'unresolved')
})

test('all six-coordinate masks agree with an independent squared-length budget', () => {
    for (let mask = 0; mask < 64; mask++) {
        const cuts = []
        for (const [j, name] of ['A', 'B'].entries()) for (const [i, value] of [3, 4, 0].entries()) {
            if (mask & (1 << (3 * j + i))) cuts.push(cut(name, 'xyz'[i], j * value))
        }
        const shared = (mask & (mask >> 3)) & 7
        const used = (shared & 1 ? 9 : 0) + (shared & 2 ? 16 : 0)
        for (const r of [0, 2, 3, 4, 5, 6]) {
            const laws = [bar('A', 'B', r), ...cuts]
            const expected = used === r*r || (used < r*r && shared !== 7)
            for (const root of ['A', 'B']) {
                const answer = project(root, laws, context({ A: origin, B: [3, 4, 0] })).arrowFirst()
                assert.equal(answer.kind === 'witness', expected, JSON.stringify({ root, mask, r }))
                if (expected) witness(laws, answer)
            }
        }
    }
})

test('nearest free centre matches the distance interval of a bounded partner', () => {
    let seed = 53
    const pick = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
    for (const scale of [1, 0.1, 1e6]) for (let trial = 0; trial < 500; trial++) {
        const vector = n => [0, 1, 2].map(() => (pick(n) - n / 2) * scale)
        const A = vector(16), B = vector(16), r = len(sub(A, B))
        const ranges = B.map(x => [x - pick(5) * scale, x + pick(5) * scale])
        const laws = [bar('A', 'B', r), ...ranges.flatMap(([lo, hi], i) => [
            cut('B', 'xyz'[i], lo, '>='), cut('B', 'xyz'[i], hi, '<=')])]
        const space = project('A', laws, context({ A, B }))
        witness(laws, space.at(A).lift())
        const wish = vector(40)
        const min = Math.hypot(...ranges.map(([lo, hi], i) => Math.max(lo - wish[i], wish[i] - hi, 0)))
        const max = Math.hypot(...ranges.map(([lo, hi], i) => Math.max(wish[i] - lo, hi - wish[i])))
        const expected = Math.max(0, min - r, r - max)
        const centre = witness(laws, space.near(wish).lift()).get('A')
        assert.ok(Math.abs(len(sub(centre, wish)) - expected) < 1e-6, `scale=${scale}, trial=${trial}`)
    }
})

test('do not polish a legal bend into a nearby nominal one on each lift', () => {
    const points = { A: origin, J: [3.0000004, 0, 0], B: [3.0000004, 4, 0] }
    const laws = [bar('A', 'J', 3), bar('J', 'B', 4)]
    const ctx = context(points, ['J', 'B'])
    const section = project('B', laws, ctx).at(points.B)
    assert.deepEqual(witness(laws, section.lift()), ctx.positions)
    const opposite = section.lift(new Map([['J', [-1, 4, 0]]]))
    assert.notDeepEqual(witness(laws, opposite), ctx.positions)
    assert.deepEqual(witness(laws, section.lift()), ctx.positions)
})

function chain(lengths, order = lengths.map((_, i) => i)) {
    const laws = lengths.map((r, i) => bar(i, i + 1, r))
    const positions = new Map([...order, lengths.length].map(i => [i, origin]))
    const movable = new Set(positions.keys())
    movable.delete(0)
    return { laws, view: project(lengths.length, laws, { positions, movable }) }
}

test('the same reach need not be the same pencil: recover every private joint', () => {
    for (const lengths of [[3, 4], [1, 2, 4], [1, 1, 1, 4]]) {
        const { laws, view } = chain(lengths)
        assert.deepEqual(view.reach(0), { min: 1, max: 7 })
        assert.equal(view.at(origin).kind, 'unresolved')
        for (const x of [1, 4, 7]) {
            const recovered = witness(laws, view.at([x, 0, 0]).lift())
            assert.equal(recovered.size, lengths.length + 1)
            assert.deepEqual(recovered.get(0), origin)
        }
        assert.deepEqual(witness(laws, view.near([8, 0, 0]).lift()).get(lengths.length), [7, 0, 0])
    }
})

test('two authored paths intersect at the ends, not at the elbows', () => {
    const text = readFileSync(new URL('../../../scripts/play/rungs/two-roads.plang', import.meta.url), 'utf8')
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', text))
    drive(s)
    assert.deepEqual(s.errors, [])
    const [a, b, j, k] = ['A', 'B', 'J', 'K'].map(n => host.children.get(n).id)
    const positions = new Map(Array.from(host.children.values(), f => [f.id, worldOf(f)]))
    const laws = s.laws.active()
    const view = project(b, laws, { positions, movable: new Set([b, j, k]) })
    assert.deepEqual(view.reach(a), { min: 5, max: 7 })
    assert.equal(view.at([4, 0, 0]).kind, 'unresolved')
    assert.deepEqual(witness(laws, view.near([4, 0, 0]).lift()).get(b), [5, 0, 0])
    const section = view.at([6, 0, 0])
    for (const z of [-1, 1]) {
        const pose = witness(laws, section.lift(new Map([[j, [0, 0, z]], [k, [0, 0, -z]]])))
        assert.equal(Math.sign(pose.get(j)[2]), z)
        assert.equal(Math.sign(pose.get(k)[2]), -z)
        assert.deepEqual(pose.get(b), [6, 0, 0])
    }
    assert.deepEqual(worldOf(host.children.get('B')), [7, 0, 0])
})

test('an absolute cut, hold or declared boundary cannot vanish inside a length', () => {
    const laws = [bar('A', 'J', 1), bar('J', 'B', 1)]
    const points = { A: [1, 0, 0], J: origin, B: [2, 0, 0] }
    const mobile = context(points, ['B', 'J'])
    assert.equal(project('B', laws, context(points, ['B'])).kind, 'unresolved')
    assert.equal(project('B', [...laws, cut('J', 'x', 0)], mobile).kind, 'unresolved')
    assert.equal(project('B', laws, { ...mobile, boundary: new Set(['J']) }).kind, 'unresolved')
    const view = project('B', laws, mobile)
    const section = view.at(points.B)
    assert.equal(section.lift(new Map([['J', [0, NaN, 0]]])).kind, 'unresolved')
    assert.equal(witness(laws, section.lift()).get('J')[0], 1.5)
})

test('a residual non-star is not a bag of independently solvable paths', () => {
    const laws = [bar('A', 'B', 1), bar('B', 'C', 1), bar('B', 'D', 1)]
    const ctx = context({ A: origin, B: origin, C: origin, D: origin })
    assert.equal(project('A', laws, ctx).kind, 'unresolved')
    witness(laws, project('B', laws, ctx).at(origin).lift())
})

test('two private elbows project to bands on a plane; recover both after choosing the common tip', () => {
    const laws = [cut('A','z',0), bar('A','J',4.5), bar('J','B',0.5), bar('A','K',4.5), bar('K','C',0.5)]
    const start = { A: [3,0,0], B: origin, C: [6,0,0], J: [0,1,0], K: [6,1,0] }
    const view = project('A', laws, context(start, ['A','J','K']))
    const pose = witness(laws, view.near().lift())
    const [x,y,z] = pose.get('A')
    assert.ok(Math.hypot(x-3, y-Math.sqrt(7), z) < 1e-8)
    assert.deepEqual(pose.get('B'), origin)
    assert.deepEqual(pose.get('C'), [6,0,0])
})

test('two shells meet on a boundary circle; neither radial foot alone works', () => {
    const { view, laws } = chain([1.5, 0.5, 1.5, 0.5], [1, 3, 2, 0])
    const between = [0.5, 0, 0]
    const pair = witness(laws, view.at([1, 0, 0]).lift(new Map([[2, between]])))
    assert.ok(Math.abs(len(sub(pair.get(2), between)) - Math.sqrt(3) / 2) < 1e-9)
})

test('the same joint can be the question instead of the answer', () => {
    const laws = [bar('A', 'J', 1.5), bar('J', 'X', 0.5), bar('X', 'K', 0.5), bar('K', 'B', 1.5)]
    const p = [0.5, 0, 0]
    const ctx = context({ A: origin, J: origin, X: p, K: origin, B: [1, 0, 0] }, ['J', 'X', 'K'])
    const view = project('X', laws, ctx)
    assert.deepEqual(view.reach('A'), { min: 1, max: 2 })
    assert.deepEqual(view.reach('B'), view.reach('A'))
    const pair = witness(laws, view.near().lift())
    assert.ok(Math.abs(len(sub(pair.get('X'), p)) - Math.sqrt(3) / 2) < 1e-9)
})

test('translation carries the bend without manufacturing a new preference', () => {
    const points = { A: origin, J: [0, 3, 0], B: [4, 3, 0] }
    const laws = [bar('A', 'J', 3), bar('J', 'B', 4), cut('A', 'x', 2)]
    const ctx = context(points)
    const view = project('A', laws, ctx)
    const moved = witness(laws, view.arrowFirst())
    for (const [id, p] of ctx.positions) assert.deepEqual(moved.get(id), add(p, [2, 0, 0]))
    assert.deepEqual(witness(laws, view.arrowFirst()), moved)
})

test('an empty nominal overlap of two paths is not an engine contradiction', () => {
    const laws = [bar('A', 'J', 1.5), bar('B', 'J', 0.5), bar('A', 'K', 0.499999), bar('K', 'B', 0.499999)]
    const d = 0.9999995
    const ctx = context({ A: origin, B: [d, 0, 0], J: [1.5, 0, 0], K: [d / 2, 0, 0] }, ['B', 'J', 'K'])
    for (const law of laws) {
        assert.equal(AUTHORED.distance.measure(law, { worldOf: id => ctx.positions.get(id) }).status, 'valid')
    }
    assert.equal(project('B', laws, ctx).kind, 'unresolved')
})

test('folds, tangencies and elimination order agree with the polygon inequality', () => {
    let seed = 1701
    const pick = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
    const cases = [[0, 0], [1, 1], [5, 5, 1, 1], [3, 0, 0, 0], [0, 1, 3, 7, 2]]
    for (let i = 0; i < 120; i++) cases.push(Array.from({ length: 2 + pick(9) }, () => pick(8)))
    for (const lengths of cases) {
        const max = lengths.reduce((a, b) => a + b)
        const min = Math.max(0, 2 * Math.max(...lengths) - max)
        const ids = lengths.map((_, i) => i)
        for (const order of [ids, ids.toReversed(), ids.toSorted((a, b) => (a % 2) - (b % 2))]) {
            const { laws, view } = chain(lengths, order)
            assert.deepEqual(view.reach(0), { min, max })
            for (const x of [min, (min + max) / 2, max]) {
                const w = witness(laws, view.at([x, 0, 0]).lift())
                assert.deepEqual(w.get(lengths.length), [x, 0, 0])
            }
        }
    }
})

test('world rows from a real reach; an edit can preserve the arrow without publishing', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', 'let A\nlet B\nlet a=10\nlet m=A.x\nlet distance(A,B)=30\nlet distance(B,A)=40\nlet A.x=40\nlet A.y=2'))
    drive(s)
    const a = host.children.get('A'), b = host.children.get('B')
    const laws = s.laws.active(), before = [worldOf(a), worldOf(b), s.motionRevision, s.laws.version]
    assert.deepEqual(laws.map(l => l.owner.line).sort(), [6, 7, 8])
    for (let i = 0; i < 36; i++) {
        const angle = i * Math.PI / 18
        const d = [40 * Math.cos(angle), 40 * Math.sin(angle), 0]
        const positions = new Map([[a.id, start.A], [b.id, add(start.A, d)]])
        const space = project(a.id, laws, { positions, movable: new Set(positions.keys()) })
        const result = witness(laws, space.arrowFirst())
        assert.deepEqual(result.get(a.id), [40, 2, 0])
        assert.ok(len(sub(sub(result.get(b.id), result.get(a.id)), d)) < 1e-9)
    }
    assert.deepEqual([worldOf(a), worldOf(b), s.motionRevision, s.laws.version], before)
})
