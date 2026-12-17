import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, drive, worldOf, at } from './harness.mjs'
import { parseProgram, printAST, collectErrors } from '../../../assets/js/turtling/parse.js'
import { AUTHORED, boundTerm, withPayload } from '../../../assets/js/turtling/laws/authored.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { marksOf, boundsOf, project } from '../../../assets/js/turtling/laws/constraints.js'
import { axisBound, dofOf, meetAll, nearest, plane, sphere, UNRESOLVED } from '../../../assets/js/turtling/laws/meet.js'

function play(source, options = {}) {
    const s = buildWorld({ clock: () => 0, ...options })
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const move = (frame, x, y = 0, z = 0) => {
        const answer = s.requestMotion(frame, { ...at(0), position: [x, y, z] }, s.motionRevision, 'world')
        assert.equal(answer.kind, 'accept', answer.message)
        drive(s)
    }
    return { s, host, move, ...Object.fromEntries(host.children) }
}

test('the declaration operator survives printing; ordinary comparisons stay expressions', () => {
    for (const [token, op] of [['<=', '<='], ['>=', '>='], ['≤', '<='], ['≥', '>=']]) {
        for (const axis of 'xyz') {
            const ast = parseProgram(`let A.${axis} ${token} B.y + 3`)
            assert.equal(ast[0].value, 'coordinate')
            assert.equal(ast[0].meta.op, op)
            assert.equal(printAST(ast), `let A.${axis}${op}B.y + 3`)
            assert.deepEqual(parseProgram(printAST(ast))[0], ast[0])
        }
    }
    assert.equal(parseProgram('let score = A.x <= 2')[0].meta.expr, 'A.x <= 2')
    assert.equal(parseProgram('let "a<b".x>=1')[0].meta.target, '"a<b"')
    for (const lhs of ['A.x<1', 'A.x > 1', 'A.x<=', 'A.x >= x +', 'A.x<=1<=2', '0<=A.x<=2',
        'distance(A,B)<=3', 'A.distance>=3', 'A.position<=(1,2)', 'A.x-B.x<=5', 'n>=5']) {
        const [error] = collectErrors(parseProgram(`let A\nlet ${lhs}`))
        assert.equal(error?.span.line, 2, lhs)
    }
})

test('a bound is a predicate on the original reading, not a projection certificate', () => {
    const row = AUTHORED.coordinate
    for (const [op, inside, outside] of [['<=', -4, 6], ['>=', 6, -4]]) {
        const law = bindLaw({ feature: 'coordinate', axis: 'x', op, endpoints: ['A'], predicate: 1 })
        const term = boundTerm(law)
        assert.ok(Object.isFrozen(term))
        assert.deepEqual(withPayload(term, 3), { ...term, value: 3 })
        const measure = x => row.measure({ ...law, predicate: 999, op: '=' }, { worldOf: () => [x, 0, 0] })
        assert.equal(measure(inside).status, 'valid')
        assert.equal(measure(1).status, 'valid')
        assert.equal(measure(outside).residual, outside - 1)
        assert.equal(measure(NaN).status, 'cannot-measure')
        assert.equal(row.validate({ law, world: [outside, 0, 0] }).ok, false)
        assert.equal(boundTerm({ ...law, expression: { ...term, op: '<' } }), null)
        const extreme = { ...law, expression: withPayload(term, Math.sign(inside) * 1e308) }
        assert.equal(row.measure(extreme, { worldOf: () => [Math.sign(outside) * 1e308, 0, 0] }).status, 'violation')
    }
    const { s, A } = play('let A\nlet A.x <= 3', { admit: ({ requested }) => ({ accepted: true, transform: requested }) })
    assert.equal(s.requestMotion(A, at(4), s.motionRevision).kind, 'refuse')
    assert.deepEqual(worldOf(A), [0, 0, 0])
})

test('a slab is not a rail; each face clips only its own world coordinate', () => {
    const { s, move, A } = play('let A\nlet A.x>=-2\nlet A.x<=4')
    const state = pointStateOf(A, s)
    assert.equal(state.dof, 3)
    assert.deepEqual(state.truth.coordinates, [{ axis: 'x', op: '>=', value: -2 }, { axis: 'x', op: '<=', value: 4 }])
    assert.deepEqual(marksOf(state.locus, state).curves.map(face => [...new Set(face.map(p => p[0]))]), [[-2], [4]])
    move(A, 100, -3, 4)
    assert.deepEqual(worldOf(A), [4, -3, 4])
    move(A, -100, 6, 8)
    assert.deepEqual(worldOf(A), [-2, 6, 8])
    move(A, 1, -5, 9)
    assert.deepEqual(worldOf(A), [1, -5, 9])
})

function* orders(xs) {
    if (!xs.length) yield []
    for (const x of xs) for (const rest of orders(xs.filter(y => y !== x))) yield [x, ...rest]
}

test('all 24 orders of two stops and two planes give the same segment and clamp', () => {
    for (const order of orders(['x>=-5', 'x<=10', 'y=4', 'z=-2'])) {
        const { s, A, move } = play(['let A', ...order.map(cut => `let A.${cut}`)].join('\n'))
        const state = pointStateOf(A, s)
        assert.equal(state.dof, 1)
        assert.deepEqual(state.locus, { kind: 'segment', from: [-5, 4, -2], to: [10, 4, -2] })
        assert.deepEqual(marksOf(state.locus).curves, [[[-5, 4, -2], [10, 4, -2]]])
        for (const x of [-20, -5, 2, 10, 20]) {
            move(A, x, 100, -20)
            assert.deepEqual(worldOf(A), [Math.min(10, Math.max(-5, x)), 4, -2])
            assert.deepEqual(project(state, [x, 100, -20]), worldOf(A))
        }
    }
})

test('products agree with independent axis clamps across 7³ combinations', () => {
    const forms = [[-Infinity, Infinity], [-Infinity, 1], [1, Infinity], [-8, 4], [4, 4], [7, 4], [1, 1, '=']]
    for (const x of forms) for (const y of forms) for (const z of forms) {
        const axes = [x, y, z]
        const sets = axes.flatMap(([lo, hi, op], i) => {
            if (op) return [plane([1, 1, 1], [0, 1, 2].map(k => Number(k === i)))]
            const sides = []
            if (Number.isFinite(lo)) sides.push(axisBound(i, '>=', lo))
            if (Number.isFinite(hi)) sides.push(axisBound(i, '<=', hi))
            return sides
        })
        for (const wish of [[-11, 2, 20], [2, 20, -11], [20, -11, 2]]) {
            const locus = meetAll(sets.reverse())
            if (axes.some(([lo, hi]) => lo > hi)) assert.equal(locus.kind, 'empty')
            else {
                assert.equal(dofOf(locus), axes.filter(([lo, hi]) => lo < hi).length)
                assert.deepEqual(nearest(locus, wish).at, axes.map(([lo, hi], i) => Math.min(hi, Math.max(lo, wish[i]))))
            }
        }
    }
})

test('a slack inequality does not remove an adjustable coordinate from an affine response', () => {
    const { A, C, move } = play('let A\nlet B=(10,0,0)\nlet C\nlet A.x<=3\nlet C.position - A.position = B.position - C.position')
    move(C, 6)
    assert.ok(Math.abs(worldOf(A)[0] - 2) < 1e-9)
    assert.deepEqual(worldOf(C), [6, 0, 0])
})

test('a wall on an affine follower stops only its normal, including a second pull from contact', () => {
    const { B, M, move } = play(`let A=(0,0)
let B
let M
let M.position-A.position=B.position-M.position
let M.x<=10
let M.y>=-4`)
    for (const [wish, end] of [
        [[30, 10, 4], [20, 10, 4]], [[40, 20, -2], [20, 20, -2]],
        [[50, -30, 7], [20, -8, 7]], [[4, -3, 2], [4, -3, 2]],
    ]) {
        move(B, ...wish)
        assert.ok(Math.hypot(...end.map((v, i) => worldOf(B)[i] - v)) < 1e-9)
        assert.ok(Math.hypot(...end.map((v, i) => worldOf(M)[i] - v / 2)) < 1e-9)
    }
})

test('roundoff on a resting face does not cancel sliding on the next one', () => {
    const { B, M, move } = play('let A=(0,0)\nlet B\nlet M\nlet M.position-A.position=B.position-M.position\nlet M.x<=10\nlet M.y<=5')
    move(B, 20 + 2e-11, 0)
    move(B, 20 + 2e-11, 23)
    assert.ok(Math.abs(worldOf(B)[1] - 10) < 1e-9)
    assert.ok(Math.abs(worldOf(M)[1] - 5) < 1e-9)
})

test('a reflected affine follower reverses the direction of its wall', () => {
    const { B, M, move } = play(`let A=(0,0)
let B
let M
let A.position-M.position=B.position-A.position
let M.x>=-5`)
    move(B, 9, -6)
    assert.deepEqual(worldOf(B), [5, -6, 0])
    assert.deepEqual(worldOf(M), [-5, 6, 0])
})

test('a rectangle, a box, and an extreme segment retain their true extents', () => {
    const sides = [axisBound(0, '>=', -2), axisBound(0, '<=', 4), axisBound(1, '>=', -4), axisBound(1, '<=', 4)]
    const rectangle = meetAll([...sides, plane([0, 0, 1], [0, 0, 1])])
    assert.deepEqual(nearest(rectangle, [-5, 8, 20]).at, [-2, 4, 1])
    assert.deepEqual(boundsOf(rectangle, [0, 0, 1]), { center: [1, 0, 1], radius: 5 })
    assert.equal(marksOf(rectangle, { at: [0, 0, 1] }).curves.length, 1)
    const box = meetAll([...sides, axisBound(2, '>=', -1), axisBound(2, '<=', 1)])
    assert.equal(marksOf(box, { at: [0, 0, 0] }).curves.length, 6)
    assert.deepEqual(nearest(box, [1, -5, -30]).at, [1, -4, -1])
    const rail = [plane([0, 0, 0], [0, 1, 0]), plane([0, 0, 0], [0, 0, 1])]
    const big = meetAll([...rail, axisBound(0, '>=', -1e308), axisBound(0, '<=', 1e308)])
    assert.deepEqual(nearest(big, [3, 9, 4]).at, [3, 0, 0])
    const ball = sphere([0, 0, 0], 5)
    assert.equal(meetAll([sides[0], ball]), UNRESOLVED)
    assert.deepEqual(meetAll([sides[0], ...rail, ball]), { kind: 'point', at: [5, 0, 0] })
})

test('limits meet each other exactly; calculated roots keep the geometric tolerance', () => {
    const gap = [axisBound(0, '>=', 1.0000001), axisBound(0, '<=', 1)]
    assert.equal(meetAll([sphere([0, 0, 0], 5), ...gap]).kind, 'empty')
    const chord = play('let A\nlet A.y=7\nlet A.z=0\nlet A.x>=-1\nlet A.x<=1\nlet distance(A,origin)=sqrt(50)')
    assert.deepEqual(chord.s.errors, [])
    const roots = pointStateOf(chord.A, chord.s).locus.at
    assert.deepEqual(roots.map(([x]) => Math.round(x)).sort(), [-1, 1])
    const pin = play('let A=(sqrt(2)*sqrt(2),0,0)\nlet A.x<=2')
    assert.equal(pin.s.laws.count(), 2)
    const circle = play('let A\nlet A.y=0\nlet distance(A,origin)=5\nlet A.x>=3\nlet A.x<=3')
    assert.deepEqual(circle.s.errors, [])
    assert.deepEqual(worldOf(circle.A).map(Math.abs), [3, 0, 4])
    assert.equal(meetAll([gap[0], { kind: 'point', at: [NaN, 0, 0] }]), UNRESOLVED)
})

test('lower, upper and equality have independent owners; only a matching side retires', () => {
    const { s, A, B, move } = play('let A\nlet B\nlet A.x>=B.x\nlet A.x<=B.y+10\nlet A.x>=2\nlet A.x=4')
    assert.equal(s.readouts.size, 1)
    assert.deepEqual(s.laws.active().map(l => [l.expression.op, l.owner.line]), [['>=', 5], ['<=', 4], ['=', 6]])
    move(B, 30, 9)
    assert.deepEqual(s.laws.active().map(l => l.predicate), [2, 19, 4])
    assert.deepEqual(worldOf(A), [4, 0, 0])
    s.removeChild('host')
    assert.equal(s.readouts.size, 0)
    assert.equal(s.laws.count(), 0)
})

test('crossed limits never install, even below pose tolerance; both sites are identified', () => {
    for (const [fixed, limit, start] of [['A.x<=1', 1.0000001, 0], ['A.x=1', 2, 1], ['A=(1,0,0)', 2, 1]]) {
        const lower = `A.x>=${limit}`
        for (const [a, b] of [[fixed, lower], [lower, fixed]]) {
            const { s, host, A } = play(`let A\nlet ${a}\nlet ${b}`)
            assert.equal(s.root._lastAttempt.outcome, 'contradiction')
            assert.equal(host.error.span.line, 3)
            assert.match(host.error.message, /line 2/)
            assert.equal(s.laws.count(), 1)
            assert.deepEqual(worldOf(A), [a === fixed ? start : limit, 0, 0])
        }
    }
    for (const rhs of ['1/0', '[2,3]', 'A.y']) {
        const { s, host } = play(`let A\nlet A.x>=${rhs}`)
        assert.equal(host.error.span.line, 2)
        assert.equal(s.laws.count(), 0)
    }
})

test('a live stop clips the hand, not its retained input; refusal keeps the last accepted law', () => {
    const { s, A, B, host, move } = play('let A\nlet B\nlet A.x>=0\nlet A.x<=B.x+10\nlet A.y=0\nlet A.z=0')
    assert.equal(s.requestMotion(A, at(9), s.motionRevision).kind, 'accept')
    const choices = s.handChoices(host)
    const upper = () => s.laws.active().find(l => l.expression.op === '<=')
    const original = upper()
    for (const [x, expected] of [[-5, 5], [-20, 5], [2, 9], [-10, 0], [0, 9]]) {
        const before = upper()
        move(B, x)
        if (x === -20) assert.equal(upper(), before)
        assert.equal(upper().address, original.address)
        assert.equal(upper().owner, original.owner)
        assert.equal(upper().predicate, x === -20 ? 5 : x + 10)
        assert.deepEqual(worldOf(A), [expected, 0, 0])
        const state = pointStateOf(A, s)
        if (x === -20) {
            assert.equal(state.status, 'previous')
            assert.equal(state.interaction.offered, false)
            assert.equal(state.locus, null)
            assert.deepEqual(state.truth.coordinates.filter(c => c.axis === 'x').map(c => c.value), [0, 5])
            assert.equal(s.requestMotion(A, at(1), s.motionRevision).kind, 'refuse')
        } else {
            assert.equal(state.status, 'accepted')
            assert.equal(state.locus.kind, x === -10 ? 'point' : 'segment')
        }
        assert.deepEqual(s.handChoices(host), choices)
    }
    const next = s.hotSwapChild('host', fork('host', 'let A\nlet A.x>=0\nlet A.y=0\nlet A.z=0'))
    drive(s)
    assert.equal(s.readouts.size, 0)
    const fresh = next.children.get('A')
    assert.notEqual(fresh, A)
    assert.equal(pointStateOf(fresh, s).locus.kind, 'ray')
    move(fresh, 50)
    assert.deepEqual(worldOf(fresh), [50, 0, 0])
})

test('a bead already inside the new window need not construct a clipped sphere to stay put', () => {
    const { s, A, B, move } = play('let B\njmpto 0 5\nlet A\nlet A.x>=B.x-2\nlet A.x<=B.x+2\nlet distance(A,origin)=5')
    assert.equal(s.laws.count(), 3)
    move(B, 1)
    assert.deepEqual(worldOf(A), [0, 5, 0])
    const limits = s.laws.active().filter(l => l.feature === 'coordinate')
    assert.deepEqual(Object.fromEntries(limits.map(l => [l.expression.op, l.predicate])), { '>=': -1, '<=': 3 })
})

test('the bounded mix reads the accepted fraction, never an overshooting request', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/bounded-mix.plang', import.meta.url), 'utf8')
    const { s, hand, tip, move, A, B } = play(source)
    assert.deepEqual(worldOf(tip), [0, 25, 0])
    move(hand, -90)
    assert.deepEqual(worldOf(tip), worldOf(A))
    move(hand, 90)
    assert.deepEqual(worldOf(tip), worldOf(B))
    move(hand, 0)
    move(A, 10, 8)
    assert.deepEqual(worldOf(tip), [20, 20, 0])
    assert.deepEqual(s.errors, [])
})
