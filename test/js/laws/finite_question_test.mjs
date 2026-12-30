import test from 'node:test'
import assert from 'node:assert/strict'
import {
    EMPTY, UNCERTAIN, UNRESOLVED, angle, axisBound, cone, line, meet, meetAll, plane, point, points, radialBound, ray, sphere,
} from '../../../assets/js/turtling/laws/meet.js'
import { pointStateOf, preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { walk } from './walk.mjs'

function* permutations(xs) {
    if (!xs.length) yield []
    for (const [i, x] of xs.entries())
        for (const tail of permutations(xs.toSpliced(i, 1))) yield [x, ...tail]
}

function always(sets, expected) {
    for (const order of permutations(sets)) assert.deepEqual(meetAll(order), expected)
}

const origin = [0, 0, 0], z = [0, 0, 1]
const cones = [cone(origin, z, 45), cone([2, 0, 0], z, 45)]
const on = [1, 0, 1], below = [1, 0, -1], off = [5, 5, 0]

test('a necessary finite restriction settles both cones without naming their intersection', () => {
    always(cones, UNRESOLVED)
    always([...cones, point(on)], point(on))
    always([...cones, point(off)], EMPTY)
    always([...cones, points([off, on, below]), axisBound(2, '>=', 0)], point(on))
    always([...cones, points([on, below]), plane(origin, z)], EMPTY)
    always([...cones, points([on, below]), points([off, on])], point(on))
})

test('eliminate a root only on a definite failure; all remaining obligations still matter', () => {
    const unknown = angle(origin, z, 45)
    always([point(on), ...cones, unknown], UNRESOLVED)
    always([point(on), ...cones, UNCERTAIN], UNCERTAIN)
    always([point(off), ...cones, unknown], EMPTY)
    always([points([on, off]), unknown, ...cones], UNRESOLVED)
    always([points([on, off]), UNCERTAIN, ...cones], UNCERTAIN)
    always([point(off), UNCERTAIN, radialBound(origin, '<=', 2)], EMPTY)
    always([point(on), sphere([NaN, 0, 0], 1), ...cones], UNRESOLVED)
    always([point(origin), cone(origin, z, NaN)], UNRESOLVED)
    always([point(on), axisBound(0, '<=', 1), axisBound(0, '>=', 1 + 1e-8)], EMPTY)
    always([point([NaN, 0, 0]), ...cones], UNRESOLVED)
    always([points([on, [Infinity, 0, 0]]), ...cones], UNRESOLVED)
})

test('a nearby third pin cannot make two incompatible pins agree through tolerance', () => {
    const ends = [point(origin), point([1.5e-6, 0, 0])]
    always(ends, EMPTY)
    always([...ends, point([0.75e-6, 0, 0])], UNCERTAIN)
    always([point(origin), point([0.75e-6, 0, 0]), ...ends.slice(0, 1)], point(origin))
})
test('an unrelated shared root cannot vouch for a disputed neighbour', () => {
    const rail = line(origin, [1, 0, 0])
    const roots = [0, 0.75e-6, 0.375e-6].map(d => meet(rail, sphere([5+d, 0, 0], 5-d)))
    always(roots.slice(0, 2), point([10, 0, 0]))
    always(roots, UNCERTAIN)
    const shared = [1.5e-6, 10, 0]
    always([points([origin, shared]), points([[1e-6, 0, 0], shared]), plane(shared, [1, 0, 0])], UNCERTAIN)
})

test('a finite candidate within tolerance of each restriction cannot repair their empty meet', () => {
    const x = [1, 0, 0]
    always([plane(origin, x), plane([1.5e-6, 0, 0], x), point([0.75e-6, 0, 0])], EMPTY)
    always([ray([1+1e-8, 0, 0], x), axisBound(0, '<=', 1), point(x)], EMPTY)
    always([sphere(origin, 1), sphere([2+1.5e-6, 0, 0], 1), point([1+0.75e-6, 0, 0])], EMPTY)
})

test('an explicit witness does not have to survive an approximate reconstruction', () => {
    const paper = plane(origin, z), side = sphere([0, 1, 0], 1)
    const near = sphere([0, 0, 5], 5 + 1e-12)
    always([paper, near, plane(origin, [1, 0, 0]), side, point(origin)], point(origin))
})

test('a nonfinite intermediate distance does not certify exclusion', () => {
    const candidate = point([-1e308, 0, 0]), other = [1e308, 0, 0]
    always([candidate, radialBound(other, '>=', 1)], UNRESOLVED)
    always([candidate, plane(other, [0, 1, 0])], UNRESOLVED)
})

test('a finite question can check different radial centres; unlimited surfaces stay unresolved', () => {
    const guards = [radialBound(origin, '<=', 2), radialBound([2, 0, 0], '<=', 2)]
    always(guards, UNRESOLVED)
    always([...guards, points([on, off, [0, 0, 1]])], point(on))
    always([...guards, point(off)], EMPTY)
    always([...guards, point(on), sphere(origin, 1)], EMPTY)
    always([radialBound(on, '<=', 0), ...cones, guards[0]], point(on))
    always([...cones, radialBound(on, '<=', 0), sphere(on, 0)], point(on))
    always([radialBound(origin, '<=', 1), radialBound(origin, '>=', 1 + 1e-8),
        radialBound(on, '<=', 2), point(z)], EMPTY)
})

test('two radial guards ask the same question of a supplied point and one found by three planes', () => {
    const x = [1, 0, 0], y = [0, 1, 0]
    const planes = [plane(x, x), plane(origin, y), plane(z, z)]
    const left = radialBound(origin, '<=', 2)
    const right = radialBound([2, 0, 0], '<=', 2)
    const outside = radialBound([2, 0, 0], '>=', 2)
    for (const guards of [[left, right], [left, outside]]) {
        const expected = meetAll([point(on), ...guards])
        assert.deepEqual(expected, guards[1] === right ? point(on) : EMPTY)
        always([...planes, ...guards], expected)
    }
    always([EMPTY, left, right], EMPTY)
    always([plane(origin, x), plane(x, x), left, right], EMPTY)
    always([plane(origin, z), left, right], UNRESOLVED)
})

test('a guard can eliminate one end of a chord but cannot erase an unanswered restriction', () => {
    const along = line(origin, [1, 0, 0]), ball = sphere(origin, 1)
    const left = radialBound([-2, 0, 0], '>=', 2), right = radialBound([2, 0, 0], '<=', 2)
    always([along, ball, left, right], point([1, 0, 0]))
    always([along, ball, left, right, UNCERTAIN], UNCERTAIN)
    const beyond = radialBound([2, 0, 0], '>=', 2)
    always([along, ball, left, beyond, UNCERTAIN], EMPTY)
})

test('roundoff in a derived rim cannot prove that it misses a radial bound', () => {
    const a = sphere([0, 1, 0], 1), b = sphere([0, 0, -2], 2)
    const guard = radialBound([0, 2, 0], '>=', 2)
    const rim = meet(a, b)
    assert.equal(meet(point(origin), rim).kind, 'point')
    assert.equal(meet(point(origin), guard).kind, 'point')
    assert.equal(meet(rim, guard), UNCERTAIN)
    always([a, b, guard], UNCERTAIN)
    always([a, b, radialBound([0, 2, 0], '>=', 2 + 1e-7)], EMPTY)
    for (const order of permutations([a, b, guard, cone(on, z, 45)]))
        assert.notEqual(meetAll(order).kind, 'empty')
})

const base = 'let B1 = (0,0,0)\nlet B2 = (0,2,0)\nlet S = (10,10,0)\njmpto 1 1\nlet Q\nlet P'
const rules = ['as B1 do\n let P.tilt = 45\nend', 'as B2 do\n let P.tilt = 45\nend', 'let distance(Q,P) = 0']
const source = order => [base, ...order].join('\n')

test('all subsets of five integer predicates agree with direct enumeration on a finite grid', () => {
    const axis = [-1, 0, 1, 2]
    const grid = axis.flatMap(x => axis.flatMap(y => axis.map(z => [x, y, z])))
    const predicates = [
        [cones[0], ([x, y, z]) => x*x + y*y === z*z],
        [cones[1], ([x, y, z]) => (x-2)**2 + y*y === z*z],
        [axisBound(2, '>=', 1), ([,, z]) => z >= 1],
        [radialBound(origin, '<=', 2), ([x, y, z]) => x*x + y*y + z*z <= 4],
        [radialBound([2, 0, 0], '>=', 2), ([x, y, z]) => (x-2)**2 + y*y + z*z >= 4],
    ]
    for (let mask = 1; mask < 1 << predicates.length; mask++) {
        const rows = predicates.filter((_, i) => mask & 1 << i)
        const valid = grid.filter(p => rows.every(([, accepts]) => accepts(p)))
        const expected = !valid.length ? EMPTY : valid.length === 1 ? point(valid[0]) : points(valid)
        const sets = rows.map(([s]) => s)
        for (let i = 0; i <= sets.length; i++) {
            const query = sets.toSpliced(i, 0, points(grid.toReversed()))
            assert.deepEqual(meetAll(query), expected)
            assert.deepEqual(meetAll(query.reverse()), expected)
        }
    }
})
test('one accepted pose, six untouched laws, one conditional point in all 720 orders', () => {
    const { s, point: get } = walk(source(rules))
    const P = get('P'), active = s.laws.active(), revision = s.motionRevision
    assert.equal(active.length, 6)
    let count = 0
    for (const order of permutations(active)) {
        const read = pointStateOf(P, s, order)
        assert.equal(read.status, 'accepted')
        assert.deepEqual(read.locus, point([1, 1, 0]))
        assert.equal(read.pinned, false)
        count++
    }
    assert.equal(count, 720)
    assert.equal(s.motionRevision, revision)
    assert.deepEqual(s.laws.active(), active)
})

test('a conditional point does not pin a pair; withdrawal removes its only finite support', () => {
    const scene = walk(source(rules))
    const { s, point: get } = scene
    const read = () => preparePointRead(s)(get('P'))
    assert.equal(read().status, 'accepted')
    s.laws.retractScope(get('B1').id)
    s.laws.retractScope(get('B2').id)
    scene.move('P', 4, 3)
    assert.deepEqual(worldOf(get('P')), [5, 4, 0])
    assert.deepEqual(worldOf(get('P')), worldOf(get('Q')))
    assert.deepEqual(read().locus, point(worldOf(get('Q'))))
    const other = walk(source(rules))
    const distance = other.s.laws.active().find(l => l.feature === 'distance')
    other.s.laws.retract(distance.owner)
    const remaining = pointStateOf(other.point('P'), other.s)
    assert.equal(remaining.truth.problem, 'unresolved')
    assert.equal(remaining.locus, null)
})

test('a coincident point cannot authorize two conflicting parallel coordinates', () => {
    const setup = 'let A=(0,0,0)\nlet B=(0,0,0)\nlet Q=(0.00000075,0,0)\njmpto 0.00000075 0\nlet P'
    const clauses = ['let distance(Q,P)=0', 'as A do\n let P.x=0\nend', 'as B do\n let P.x=0.0000015\nend']
    for (const order of permutations(clauses)) {
        const s = buildWorld({ clock: () => 0 })
        const host = s.hotSwapChild('host', fork('host', [setup, ...order].join('\n')))
        drive(s)
        assert.deepEqual(s.errors.map(e => e.kind), ['contradiction'])
        assert.equal(s.laws.active().filter(l => l.feature === 'coordinate').length, 1)
        const d = s.laws.active().find(l => l.feature === 'distance')
        if (d) s.laws.retract(d.owner)
        assert.notEqual(pointStateOf(host.children.get('P'), s).truth.problem, 'empty')
    }
})

test('an impossible reach with Q held is an obstruction in all six source orders, never a global contradiction', () => {
    for (const order of permutations(rules)) {
        const s = buildWorld({ clock: () => 0 })
        const host = s.hotSwapChild('host', fork('host', source(order) + '\nas S do\n let P.distance = 1\nend'))
        drive(s)
        assert.deepEqual(s.errors.map(e => e.kind), ['obstructed'])
        assert.match(s.errors[0].message, /'Q'/)
        assert.equal(s.laws.count(), 6)
        assert.deepEqual(worldOf(host.children.get('P')), [1, 1, 0])
        assert.deepEqual(worldOf(host.children.get('Q')), [1, 1, 0])
    }
})
