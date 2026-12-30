import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { pointStateOf, preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { AUTHORED, pointQuery } from '../../../assets/js/turtling/laws/authored.js'
import { handPassage } from '../../../assets/js/turtling/laws/hand.js'

const pair = 'let A\nlet B\n'
const equal = pair + 'let A.x-B.y=0'
const round = readFileSync(new URL('../../../scripts/play/rungs/two-ways-round.plang', import.meta.url), 'utf8')

function near(actual, expected) {
    assert.ok(expected.every((n,i) => Math.abs(actual[i]-n) < 1e-7), `${actual} != ${expected}`)
}

function scene(src) {
    const s = buildWorld({})
    let host
    function settle() {
        drive(s)
        assert.deepEqual(s.errors.map(e => e.message), [])
        assert.equal(host.unresolved, null)
    }
    function seat(source = src) {
        host = s.hotSwapChild('drawing', fork('drawing', source))
        settle()
    }
    seat()
    const frame = name => host.children.get(name)
    const at = name => worldOf(frame(name))
    const state = name => pointStateOf(frame(name), s)
    const rows = () => s.laws.active()
    const choices = () => s.handChoices(host)
    function move(name, position, local = false) {
        const f = frame(name)
        const wish = position ? { ...f.transform.deref(), position } : s.handHome(f)
        const reply = s.requestMotion(f, wish, s.motionRevision, local || !position ? null : 'world',
            position ? { drag: true } : { reset: true })
        assert.equal(reply.kind, 'accept', reply.message)
        settle()
        return at(name)
    }
    return { s, seat, frame, at, state, rows, choices, move }
}

for (const declaration of ['let A.x-B.y=0', 'let B.y-A.x=0', 'let 0=2*B.y-2*A.x',
    'fn gap(a,b) a.x-b.y\nlet gap(A,B)=0', 'def agree p q do\n let p.x-q.y=0\nend\nagree A B']) {
    test('pick the question, not an output: ' + declaration.replaceAll('\n', '; '), () => {
        const { frame, at, state, rows, move, choices } = scene(pair+declaration)
        const [law] = rows()
        assert.equal(state('A').dof, 3)
        assert.equal(state('B').dof, 3)
        const writerId = frame('A').id
        const held = { writerId, worldOf: () => [0,0,0], heldOf: () => true }
        const slice = pointQuery(writerId, rows(), held)
        assert.equal(slice.sets[0].kind, 'plane')
        near(slice.sets[0].normal, [1,0,0])
        near(move('A', [12,7,3], true), [12,7,3])
        near(at('B'), [0,12,0])
        assert.deepEqual(choices().map(c => c.names), [['A']])
        near(move('B', [4,-4,1], true), [4,-4,1])
        near(at('A'), [-4,7,3])
        assert.equal(rows()[0], law)
        const check = AUTHORED.equation.measure
        assert.equal(check(law, { worldOf: id => id === writerId ? [5,0,0] : [0,2,0] }).status, 'violation')
        assert.equal(check(law, { worldOf: id => id === writerId ? [5,0,0] : null }).status, 'cannot-measure')
    })
}

test('a bare external driver retains its direction, including after a second drag', () => {
    const { at, state, move } = scene(pair+'let A.x=B.y')
    assert.equal(state('A').dof, 2)
    near(move('B',[4,8,0]), [4,8,0])
    near(move('A',[11,7,3]), [8,7,3])
    near(at('B'), [4,8,0])
})

test('placement shares the cost before a hand arrives; every later gesture has priority', () => {
    const { at, move } = scene(pair+'let A.x-B.y=8')
    near(at('A'), [4,0,0])
    near(at('B'), [0,-4,0])
    near(move('A',[12,7,0]), [12,7,0])
    near(at('B'), [0,4,0])
})

test('one flat partner axis closes only the transmitted freedom, in either order', () => {
    for (const src of [equal+'\nlet B.y=5', pair+'let B.y=5\nlet A.x-B.y=0']) {
        const { s, frame, at, state, move } = scene(src)
        const a = frame('A')
        assert.equal(preparePointRead(s)(a).dof, 2)
        assert.equal(state('A').locus.kind, 'plane')
        near(move('A',[12,7,3]), [5,7,3])
        near(move('B',[8,-9,0]), [8,5,0])
        near(at('A'), [5,7,3])
    }
})

test('an actual hold changes the offered set, not the declaration', () => {
    const { frame, state, rows, at, move } = scene(equal)
    const [law] = rows()
    const B = frame('B')
    B.heldAttempts = new Set(['test'])
    assert.equal(state('A').dof, 2)
    near(move('A',[12,7,3]), [0,7,3])
    near(at('B'), [0,0,0])
    B.heldAttempts.clear()
    assert.equal(state('A').dof, 3)
    near(move('A',[12,7,3]), [12,7,3])
    near(at('B'), [0,12,0])
    assert.equal(rows()[0], law)
})

test('a shared unknown cannot be eliminated separately from each equation', () => {
    for (const order of [['x','y'], ['y','x']]) {
        const source = pair + order.map(axis => 'let A.'+axis+'-B.y=0').join('\n')
        const { state, rows, move, seat, at } = scene(source)
        assert.equal(state('A').dof, 2)
        assert.equal(state('B').dof, 3)
        near(move('A',[12,4,0],true), [8,8,0])
        near(at('B'), [0,8,0])
        seat()
        assert.equal(rows().length, 2)
        near(move('A',[16,20,0],true), [18,18,0])
        near(at('B'), [0,18,0])
    }
})

test('a stop on the other axis clips only the transmitted part of the hand', () => {
    for (const src of [equal+'\nlet B.y<=5', pair+'let B.y<=5\nlet A.x-B.y=0']) {
        const { at, state, move, seat } = scene(src)
        assert.equal(state('A').locus.max[0], 5)
        near(move('A',[12,7,3],true), [5,7,3])
        near(at('B'), [0,5,0])
        seat(src.replace('<=5','<=3'))
        near(at('A'), [3,7,3])
        near(at('B'), [0,3,0])
    }
})

test('the hand stops only when both partners have spent their room', () => {
    const base = pair+'let C\n', relation = 'let A.x+B.y+C.z=0', limit = 'let B.y>=-2'
    for (const rows of [[relation,limit],[limit,relation]]) {
        const { move, at, seat, state } = scene(base+rows.join('\n'))
        near(move('A',[12,7,0],true), [12,7,0])
        near(at('B'), [0,-2,0])
        near(at('C'), [0,0,-10])
        seat()
        near(at('C'), [0,0,-10])
        seat(base + [limit,'let C.z>=-3',relation].join('\n'))
        assert.equal(state('A').locus.max[0], 5)
        near(at('A'), [5,7,0])
        near(at('B'), [0,-2,0])
        near(at('C'), [0,0,-3])
    }
})

test('releasing the first of three handles does not freeze the last two', () => {
    const { move, at } = scene(equal+'\nlet C\nlet B.y-2*C.z=0')
    near(move('C',[5,1,3]), [5,1,3])
    near(at('B'), [0,6,0])
    near(at('A'), [6,0,0])
    near(move('A',[-20,3,1]), [-20,3,1])
    near(at('C'), [5,1,-10])
})

test('permuting, negating and scaling a balance gives the same least-change lift', () => {
    const rows = ['2*A.x-3*B.y+C.z', 'C.z+2*A.x-3*B.y', '1e-16*(3*B.y-2*A.x-C.z)']
    for (const row of rows) {
        const { move, at } = scene(pair+'let C\nlet '+row+'=0')
        for (const x of [0, 20, -30, 5, 15, -25, 0]) {
            near(move('A',[x,2,3]), [x,2,3])
            near(at('B'), [0,0.6*x,0])
            near(at('C'), [0,0,-0.2*x])
        }
    }
})

test('a coordinate and a midpoint share the same hand question', () => {
    const { move, at } = scene(pair+'let M\nlet M.position-A.position=(B.position-A.position)/2\nlet A.x-B.y=0')
    near(move('M',[5,8,0]), [5,8,0])
    for (const [name,wish] of [['A',[12,7,3]], ['B',[4,-4,1]]]) {
        near(move(name,wish),wish)
        near(at('M'), at('A').map((x,i) => (x + at('B')[i])/2))
        near([at('A')[0]], [at('B')[1]])
    }
})

test('a failed extra stop never publishes a partial response or replaces the old row', () => {
    const s = buildWorld({})
    const host = s.hotSwapChild('drawing', fork('drawing', equal+'\nlet B.y=2\nlet A.x=3'))
    drive(s)
    assert.ok(host.unresolved)
    assert.equal(s.laws.active().length, 2)
    near(worldOf(host.children.get('A')), [2,0,0])
    near(worldOf(host.children.get('B')), [0,2,0])
})
test('a repeated gesture retains the contribution, not the last pose or an action for every follower', () => {
    const { seat, move, at, choices } = scene(equal)
    move('A', [12,7,0], true)
    seat(pair+'let A.x-2*B.y=0')
    near(at('B'), [0,6,0])
    seat()
    move('B', [4,-4,0], true)
    move('A', [1,7,0], true)
    near(choices()[0].action.by, [17,7,0])
    near(choices()[1].action.by, [4,-16,0])
    seat()
    near(at('A'), [1,7,0])
    near(at('B'), [4,1,0])
    move('A', null)
    near(at('A'), [-16,0,0])
    near(at('B'), [4,-16,0])
    assert.deepEqual(choices().map(c => c.names), [['B']])
})

test('cancellation is not absence: a changed ratio reveals the two gestures', () => {
    const { seat, move, at, choices } = scene(equal)
    move('A',[12,0,0],true)
    move('B',[0,0,0],true)
    near(at('A'), [0,0,0])
    assert.equal(choices().length, 2)
    seat(pair+'let A.x-2*B.y=0')
    near(at('A'), [-12,0,0])
    near(at('B'), [0,-6,0])
})

test('a ring and its shadow: one dimension each, but only the shadow has ends', () => {
    const { at, state, move } = scene(round)
    assert.equal(state('A').locus.kind, 'circle')
    const rail = state('B').locus
    assert.equal(rail.kind, 'segment')
    near(rail.from,[100,-60,0])
    near(rail.to,[100,60,0])
    near(move('B',[200,36,0]), [100,36,0])
    near(at('A'), [36,48,0])
    near(move('A',[36,-48,0]), [36,-48,0])
    near(at('B'), [100,36,0])
    near(move('B',[100,-36,0]), [100,-36,0])
    near(at('A'), [-36,-48,0])
    near(move('B',[100,95,0]), [100,60,0])
    near(at('A'), [60,0,0])
    const before = [[100,-36,0],[-36,-48,0]]
    assert.equal(handPassage({ joint: 'curved' }, [{},{}], before, [100,60,0], { drag: true }).kind, 'visits')
    assert.equal(handPassage({ joint: 'curved', locus: state('A').locus }, [{}], [[36,48,0]], [36,-48,0], { drag: true }).kind, 'visits')
})

test('either handle alone reopens the circle with its own action', () => {
    for (const [name, wish] of [['A',[36,-108,0]], ['B',[0,36,0]]]) {
        const { seat, move, at, choices, rows } = scene(round)
        move(name,wish,true)
        assert.deepEqual(choices().map(c => c.names), [[name]])
        seat()
        assert.equal(rows().length, 5)
        near(at('A'), [36,name === 'A' ? -48 : 48,0])
        near(at('B'), [100,36,0])
    }
})
