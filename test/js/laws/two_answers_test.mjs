import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'

const rung = readFileSync(new URL('../../../scripts/play/rungs/two-answers.plang', import.meta.url), 'utf8')
const upper = [0,80,0], lower = [0,-80,0]
const centers = 'let A=(-60,0)\nlet B=(60,0)'
const coordinates = 'let A\nlet A.x=-60\nlet A.y=0\nlet A.z=0\nlet B\nlet B.x=60\nlet B.y=0\nlet B.z=0'

function play(source, ceiling) {
    const s = buildWorld({ clock: () => 0, trace: true })
    const recipe = fork('host', source)
    if (ceiling) {
        const last = recipe.code.ast.filter(n => n.type === 'Law' && n.value === 'distance').at(-1)
        last.meta.movers = ceiling
        last.meta.reachPolicy = 'balanced'
    }
    const host = s.hotSwapChild('host', recipe)
    drive(s, { maxTicks: 300 })
    const point = name => host.children.get(name)
    const move = y => s.requestMotion(point('P'), at(0,y), s.motionRevision, 'world', { drag: true }).kind
    const state = () => pointStateOf(point('P'), s)
    const pos = name => worldOf(point(name))
    assert.deepEqual(pos('A'), [-60,0,0])
    assert.deepEqual(pos('B'), [60,0,0])
    return { s, host, move, state, pos }
}

test('two answers: the hand changes branch, keeps a tie, and never draws the missing bridge', () => {
    const { s, host, state, move, pos } = play(rung)
    assert.deepEqual(s.errors, [])
    assert.equal(host.unresolved, null)
    assert.deepEqual(state().truth.choices, [lower,upper])
    assert.deepEqual(pos('P'), upper)
    for (const [wish, expected] of [[0,upper],[-1,lower],[0,lower],[1,upper]]) {
        assert.equal(move(wish), 'accept')
        assert.deepEqual(pos('P'), expected)
    }
    assert.deepEqual(s.readScalar('ink').value.runs, [[upper],[lower],[upper]])
})

test('two anchored distances and one plane install in all six orders, without seeding an answer', () => {
    for (const [fixed, left, right] of [
        [centers, 'A', 'B'],
        [coordinates, 'A', 'B'],
        [centers, 'A', '[60,0]'],
        [centers, '[-60,0]', '[60,0]'],
        [centers, '(-60,0)', '(60,0)'],
    ]) {
        for (const [a,b] of [[left,right],[right,left]]) for (const index of [0,1,2,3]) {
            const rules = [`let distance(P,${a})=100`, `let distance(${b},P)=100`]
            if (index !== 3) rules.splice(index, 0, 'let P.z=0')
            const { s, host, state, pos } = play([fixed,'let P',...rules].join('\n'))
            assert.deepEqual(s.errors, [])
            assert.equal(host.unresolved, null, rules.join('; '))
            assert.deepEqual(pos('P'), index === 3 ? [0,0,80] : upper)
            assert.equal(state().locus.kind, index === 3 ? 'circle' : 'points')
            if (index !== 3) assert.deepEqual(state().truth.choices, [lower,upper])
        }
    }
})

test('one radius takes the drawing from two choices to contact to a contradiction', () => {
    const touching = play(rung.replace('r = 100', 'r = 60'))
    assert.equal(touching.host.unresolved, null)
    assert.deepEqual(touching.s.errors, [])
    assert.equal(touching.state().locus.kind, 'point')
    assert.equal(touching.state().interaction.movable, 'none')
    assert.deepEqual(touching.pos('P'), [0,0,0])
    const apart = play(rung.replace('r = 100', 'r = 50'))
    assert.equal(apart.host.error?.kind, 'contradiction')
    assert.deepEqual(apart.pos('P'), [-10,0,0])
})

test('no common answer is a contradiction; the prior distance and pose survive', () => {
    for (const fixed of [centers, coordinates]) {
        const { s, host, state, pos } = play(fixed + '\nlet P\nlet P.z=0\nlet distance(A,P)=50\nlet distance(B,P)=50')
        assert.equal(host.error?.kind, 'contradiction')
        assert.deepEqual(pos('P'), [-10,0,0])
        assert.equal(state().status, 'previous')
        assert.equal(state().interaction.offered, false)
        assert.equal(state().truth.distances.length, 1)
        assert.equal(state().truth.distances[0].radius, 50)
        assert.equal(s.laws.active().filter(l => l.feature === 'distance').length, 1)
    }
})

test('a geometric solution does not grant permission to move an excluded participant', () => {
    for (const ceiling of [[], ['B']]) {
        const { s, host, pos } = play(centers + '\nlet P\nlet P.z=0\nlet distance(P,A)=100\nlet distance(P,B)=100', ceiling)
        assert.ok(host.unresolved)
        assert.equal(s.laws.active().filter(l => l.feature === 'distance').length, 1)
        assert.deepEqual(pos('P'), [40,0,0])
    }
})
