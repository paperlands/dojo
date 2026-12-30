import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { stateOf, project } from '../../../assets/js/turtling/laws/constraints.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { createGesture } from '../../../assets/js/turtling/laws/gesture.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { sphere, point, plane, UNCERTAIN, EMPTY } from '../../../assets/js/turtling/laws/meet.js'

const near = (a, b, eps = 1e-6) => assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) <= eps, `${a} != ${b}`)

function chord(at, extra = []) {
    return [
        { feature: 'distance', other: [10, 0, 5], radius: 5, set: sphere([10, 0, 5], 5) },
        { feature: 'coordinate', axis: 1, value: 0, set: plane([0, 0, 0], [0, 1, 0]) },
        { feature: 'coordinate', axis: 2, value: 5, set: plane([0, 0, 5], [0, 0, 1]) },
        ...extra,
    ].map(c => ({ ...c }))
}

test('two feasible points have no continuous freedom but truth names both choices and keeps the previous branch', () => {
    const left = [5, 0, 5]
    const right = [15, 0, 5]
    const midpoint = [10, 0, 5]
    const a = stateOf({ at: left, constraints: chord(left) })
    assert.equal(a.dof, 0)
    assert.equal(a.locus.kind, 'points')
    assert.deepEqual(a.locus.at, [left, right])
    assert.deepEqual(a.truth.choices, [left, right])
    assert.deepEqual(a.interaction.choices, [left, right])
    assert.equal(a.interaction.movable, 'choice', 'no continuous freedom still offers a discrete choice')
    assert.equal(a.interaction.offered, true)
    assert.equal(a.truth.problem, undefined)

    const reversed = stateOf({ at: right, constraints: chord(right).reverse() })
    assert.deepEqual(reversed.locus.at, [left, right], 'root order is canonical, independent of constraint order')
    assert.deepEqual(reversed.truth.choices, [left, right])
    assert.deepEqual(project(a, midpoint), left, 'with a previous position, a tie keeps that branch')
    assert.deepEqual(project(reversed, midpoint), right, 'the same tie keeps the other previous branch')
    assert.deepEqual(project(a, midpoint, { keep: null }), right, 'without previous position, tie is deterministic')
    assert.deepEqual(project(reversed, left), left, 'a strictly closer branch is a deliberate crossing')
})

test('point truth distinguishes numerically uncertain and impossible meets from a determined point', () => {
    const uncertain = stateOf({ at: [3, 4, 0], constraints: [{ feature: 'tilt', set: UNCERTAIN }] })
    assert.equal(uncertain.status, 'previous')
    assert.equal(uncertain.tag, 'unresolved')
    assert.equal(uncertain.dof, null)
    assert.equal(uncertain.locus, null)
    assert.equal(uncertain.truth.locus, null)
    assert.equal(uncertain.truth.problem, 'uncertain')
    assert.equal(uncertain.refusal?.kind, 'uncertain')
    assert.equal(uncertain.interaction.offered, false)
    assert.equal(uncertain.interaction.movable, 'none')
    assert.deepEqual(uncertain.interaction.choices, [])

    const empty = stateOf({ at: [3, 4, 0], constraints: [{ feature: 'tilt', set: EMPTY }] })
    assert.equal(empty.status, 'unresolved')
    assert.equal(empty.truth.problem, 'empty')
    assert.equal(empty.refusal?.kind, 'empty')
    assert.equal(empty.interaction.offered, false)

    const determined = stateOf({ at: [3, 4, 0], constraints: [{ feature: 'tilt', set: point([3, 4, 0]) }] })
    assert.equal(determined.status, 'accepted')
    assert.equal(determined.tag, 'free')
    assert.equal(determined.dof, 0)
    assert.equal(determined.locus.kind, 'point')
    assert.deepEqual(determined.locus.at, [3, 4, 0])
    assert.equal(determined.truth.locus.kind, 'point')
    assert.equal('problem' in determined.truth, false)
    assert.equal(determined.truth.choices, undefined)
    assert.equal(determined.interaction.movable, 'none')
    assert.equal(determined.interaction.offered, true)
})

test('gesture refuses an uncertain locus and claims a determined point honestly', () => {
    const frame = () => ({
        id: 1, name: 'A', isPlace: true, done: true, generator: null, actorState: null,
        error: null, unresolved: null, parent: { declared: new Set(['A']) },
        transform: { deref: () => ({ rotation: SE3.identity().rotation, position: [3, 4, 0] }) },
    })
    const rig = state => {
        const a = frame(), order = []
        const gesture = createGesture({
            candidates: () => [{ name: a.name, frame: a }],
            anchorOf: f => f.transform.deref(),
            birthOf: () => SE3.identity(),
            registered: () => true,
            canTouch: () => state.interaction.offered,
            locusOf: () => state.locus,
            requestMotion: () => ({ kind: 'accept' }),
            revision: () => 0,
            wake: () => {},
            project: () => ({ x: 0, y: 0 }),
            rayAt: () => ({ origin: [0, 0, 5], direction: [0, 0, -1] }),
            facing: () => [0, 0, -1],
            slop: 0,
            capture: () => { order.push('capture'); return () => order.push('close') },
            release: () => order.push('release'),
            setControls: () => {},
            controlsEnabled: () => true,
            onReadout: () => {},
        })
        return { gesture, order }
    }
    const uncertain = rig(stateOf({ at: [3, 4, 0], constraints: [{ feature: 'tilt', set: UNCERTAIN }] }))
    assert.equal(uncertain.gesture.pointerDown({ pointerId: 1, x: 0, y: 0 }).claimed, false)
    assert.deepEqual(uncertain.order, [], 'an uncertain locus never captures or mutates')

    const determined = rig(stateOf({ at: [3, 4, 0], constraints: [{ feature: 'tilt', set: point([3, 4, 0]) }] }))
    assert.equal(determined.gesture.pointerDown({ pointerId: 1, x: 0, y: 0 }).claimed, true)
    assert.deepEqual(determined.order, ['capture'])
    determined.gesture.pointerCancel({ pointerId: 1 })
    assert.deepEqual(determined.order, ['capture', 'release', 'close'])
})

test('a vanishing and returning branch restores choices without inventing a bridge in accepted history', () => {
    const s = buildWorld({ clock: () => 0, trace: true })
    const h = s.hotSwapChild('host', fork('host', `jmpto -2 0
let B
jmpto -1 7 0
let A
let A.y=7
let A.z=0
let A.x>=B.x
let distance(A,origin)=sqrt(50)
let trail=trace A`))
    drive(s)
    const A = h.children.get('A'), B = h.children.get('B')
    const state = () => pointStateOf(A, s)
    const trail = () => s.readScalar('trail').value.runs
    const advance = () => { for (let i = 0; i < 3; i++) s.tick(s.lastTickTime + 1) }
    const roots = () => state().truth.choices
    const assertVisitsOnly = runs => {
        for (const run of runs) assert.equal(run.length, 1, 'a discrete move is a visit, never an interpolated bridge')
    }

    near(worldOf(A), [-1, 7, 0], 1e-5)
    assert.equal(state().interaction.movable, 'choice')
    assert.equal(roots().length, 2)
    assert.deepEqual(trail(), [])

    assert.equal(s.requestMotion(B, at(-0.5, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    advance()
    near(worldOf(A), [1, 7, 0], 1e-5)
    assert.equal(state().locus.kind, 'point')
    assert.equal(state().truth.choices, undefined, 'one determined answer is not a choice')
    assert.equal(state().interaction.movable, 'none')
    assert.equal(trail().length, 2)
    assertVisitsOnly(trail())

    assert.equal(s.requestMotion(B, at(-2, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    advance()
    near(worldOf(A), [1, 7, 0], 1e-5)
    assert.equal(state().interaction.movable, 'choice')
    assert.equal(roots().length, 2, 'the vanished branch returns to the possible set')
    assert.equal(trail().length, 2, 'reappearance alone rewrites no accepted history')

    assert.equal(s.requestMotion(A, at(-1, 7, 0), s.motionRevision, 'world', { drag: true }).kind, 'accept')
    near(worldOf(A), [-1, 7, 0], 1e-5)
    assert.equal(trail().length, 3)
    assertVisitsOnly(trail())
    assert.deepEqual(s.errors, [])
})
