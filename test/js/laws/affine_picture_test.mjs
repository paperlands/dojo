// A hand's baseline is where a request began, not where the picture stands. A figure that
// reads its points re-derives after every accepted hand step, and a source re-install applies a
// retained action once; neither may judge the relation against that baseline and publish a
// placement over the pose the hand already holds. (id:laws-hand-action-state)
// Run: node --test test/js/laws/affine_picture_test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'

// The figure draws to its inputs, so its question changes with every hand step.
const source = `jmp -100
let A
jmp 200
let B
jmp 0
let M
def midpoint a b m do
  let m.position-a.position=b.position-m.position
  jmpto a
  colour blue
  goto m
  colour red
  goto b
end

let line = midpoint A B M
`

const record = (name, by) => ({ v: 1, inputs: [{ route: { root: 'document', names: [name] },
    action: { kind: 'translation', by } }] })

// A monotonic pump: repeated drive() calls would rewind `now`.
function play(options = {}) {
    const scheduler = buildWorld()
    const host = scheduler.hotSwapChild('host', fork('host', source), options)
    let now = 0
    const pump = (ticks = 40) => {
        for (let i = 0; i < ticks; i++) {
            scheduler.tick(now += 1000)
            for (const frame of scheduler.registry.values()) frame.channel.drain()
        }
    }
    pump()
    const point = (name) => worldOf(host.children.get(name))
    return { scheduler, host, pump, point }
}

const near = (a, b, why) => assert.ok(Math.hypot(...a.map((x, i) => x - b[i])) <= 1e-6,
    `${why}: ${a.map((v) => +v.toFixed(6))} ≠ ${b.map((v) => +v.toFixed(6))}`)
const residual = (A, B, M) => M.map((v, i) => 2 * v - A[i] - B[i])

test('a figure re-deriving after a hand step leaves the accepted pose where the hand put it', () => {
    const p = play()
    assert.deepEqual(p.scheduler.errors, [])
    const before = { A: p.point('A'), B: p.point('B'), M: p.point('M') }
    const M = p.host.children.get('M')
    const target = [before.M[0], before.M[1] + 60, 0]
    assert.equal(p.scheduler.requestMotion(M, { rotation: M.transform.deref().rotation, position: target },
        p.scheduler.motionRevision, 'world').kind, 'accept')

    // The first pump settles the hand; the second re-derives the figure off the hand's own
    // baseline. That second derivation is where the accepted pose used to be overwritten.
    p.pump()
    p.pump()

    const after = { A: p.point('A'), B: p.point('B'), M: p.point('M') }
    assert.deepEqual(p.scheduler.errors, [])
    near(after.M, target, 'the hand’s own answer stands')
    near(residual(after.A, after.B, after.M), [0, 0, 0], '2M = A + B still holds')

    // The island answered together: every participant carries the same displacement.
    const moved = [0, 1, 2].map((i) => after.M[i] - before.M[i])
    near(after.A.map((v, i) => v - before.A[i]), moved, 'A followed the same displacement')
    near(after.B.map((v, i) => v - before.B[i]), moved, 'B followed the same displacement')
})

test('a source re-install applies the retained action instead of discarding it', () => {
    const p = play({ fresh: true, choices: record('M', [0, 60, 0]) })
    assert.deepEqual(p.scheduler.errors, [])
    const A = p.point('A'), B = p.point('B'), M = p.point('M')

    // Where the island settles is the placement's business; that the action reaches it is not.
    assert.ok(M[1] > 0, `the retained translation reaches the picture: ${M.map((v) => +v.toFixed(6))}`)
    near(residual(A, B, M), [0, 0, 0], '2M = A + B holds after the replay')
    assert.ok(p.host.children.get('M').handBase, 'the input stays retained for the next reach')
})

test('without a retained input the first request is answered exactly', () => {
    const p = play()
    const M = p.host.children.get('M')
    const target = [p.point('M')[0], p.point('M')[1] + 45, 0]
    assert.equal(p.scheduler.requestMotion(M, { rotation: M.transform.deref().rotation, position: target },
        p.scheduler.motionRevision, 'world').kind, 'accept')
    p.pump()
    near(p.point('M'), target, 'no second authority, no kick-back')
    near(residual(p.point('A'), p.point('B'), p.point('M')), [0, 0, 0], 'the relation holds')
})

test('the held midpoint spans to A and B, the island it is traded against', () => {
    const p = play()
    const state = pointStateOf(p.host.children.get('M'), p.scheduler)
    const at = worldOf(p.host.children.get('M'))
    const ends = ['A', 'B'].map((name) => [worldOf(p.host.children.get(name)), at])
    assert.deepEqual(state.truth.spokes, ends, 'the island, not the declaring scope origin')
    assert.equal(state.truth.pinned, false, 'naming the spokes does not pin')
})

const circle = readFileSync(new URL('../../../scripts/play/rungs/trace-hand.plang', import.meta.url), 'utf8')
const row = 'let Q.position - A.position = M.position - Q.position'

function editor() {
    const changes = []
    const s = buildWorld({ trace: true, onHandInput: key => changes.push(key) })
    let host
    const frame = name => host.children.get(name)
    const point = name => worldOf(frame(name))
    const enter = (code, options) => {
        host = s.hotSwapChild('host', fork('host', code), options)
        drive(s)
        assert.deepEqual(s.errors, [])
        assert.equal(host.unresolved?.reason, undefined)
        return host
    }
    const drag = (x, y) => assert.equal(s.requestMotion(frame('M'), at(x,y), s.motionRevision).kind, 'accept')
    return { s, frame, point, enter, drag, changes }
}

test('Enter rebuilds from the choice, not the old midpoint seed or pencil', () => {
    const { s, enter, point, drag, changes, frame } = editor()
    const source = circle.replace('let Q\n', 'jmpto 25 0\nlet Q\n')
    const first = enter(source)
    drag(0,50)
    const choices = s.handChoices(first)
    assert.deepEqual(choices.map(c => c.names), [['M']])
    const old = frame('M')
    for (const code of [source + '\n', circle, circle.replace(/let .* = trace .*/g, '')]) {
        const next = enter(code)
        assert.equal(s.registry.has(old.id), false)
        assert.deepEqual(s.handChoices(next), choices)
        assert.equal(s.laws.active().filter(l => l.feature === 'affine').length, 1)
        near(point('M'), [0,50,0], 'same turn')
        near(point('Q'), [0,25,0], 'same response')
    }
    assert.deepEqual(changes, ['host'])
    drag(-50,0)
    near(point('Q'), [-25,0,0], 'the reinstalled law is live')
})

test('no seed: a changed radius and two levels respond to one portable turn', () => {
    const { s, enter, point, drag, changes } = editor()
    const code = circle.replace(row, row + '\nlet P\nlet P.position - A.position = Q.position - P.position')
    const first = enter(code)
    near(point('M'), [50,0,0], 'radius')
    near(point('Q'), [25,0,0], 'half')
    near(point('P'), [12.5,0,0], 'quarter')
    drag(0,50)
    const inputs = s.handChoices(first).map(({names,action}) => ({route:{root:'document',names}, action}))
    const other = editor()
    other.enter(code.replace('= 50', '= 80'), { fresh: true, choices: {v:1, inputs} })
    near(other.point('M'), [0,80,0], 'the new circle interprets the turn')
    near(other.point('Q'), [0,40,0], 'new half')
    near(other.point('P'), [0,20,0], 'new quarter')
    assert.deepEqual(changes, ['host'])
    assert.deepEqual(other.changes, [])
    for (const name of ['rim','half']) assert.deepEqual(other.s.readScalar(name).value.runs, [])
})

test('a free affine hand is not diluted by replay, even when its source needed placement', () => {
    const { s, enter, point, drag, frame } = editor()
    const code = `let A = (0,0)
let M
jmpto 25 0
let Q
${row}`
    enter(code)
    const home = point('M')
    near(home, [10,0,0], 'least change without a hand')
    for (const [x,y] of [[0,50],[60,0]]) {
        drag(x,y)
        for (const suffix of ['\n','\n\n','']) {
            enter(code + suffix)
            near(point('M'), [x,y,0], 'choice')
            near(point('Q'), [x/2,y/2,0], 'respondent')
            near(s.handHome(frame('M')).position, home, 'unadjusted source')
        }
    }
})

test('a prior coordinate interprets the hand once, not again when the bar arrives', () => {
    const { enter, point, drag } = editor()
    const code = circle.replace('let distance(A,M) = 50', '')
    enter(code)
    drag(0,50)
    enter(code + '\n')
    near(point('M'), [0,50,0], 'same displacement')
    near(point('Q'), [0,25,0], 'new response')
})
test('a second anchored radius cannot be discarded to rescue an impossible bar', () => {
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', circle.replace(row, 'let distance(A,Q) = 40\n' + row)))
    drive(s)
    assert.ok(host.unresolved)
    assert.equal(s.laws.active().filter(l => l.feature === 'distance').length, 2)
    assert.equal(s.laws.active().some(l => l.feature === 'affine'), false)
    for (const [name,r] of [['M',50],['Q',40]]) {
        const f = host.children.get(name)
        assert.ok(Math.abs(Math.hypot(...worldOf(f)) - r) < 1e-8)
        assert.ok(!f.plots?.size)
    }
})
