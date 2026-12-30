import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, fork, settleThrough, worldOf } from '../laws/harness.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'

const score = readFileSync(new URL('../../../scripts/play/rungs/one-pull.plang', import.meta.url), 'utf8')

function settle(s, time) {
    let result = settleThrough(s, time)
    for (let i = 0; i < 8 && !result.settled; i++) result = settleThrough(s, time)
    assert.deepEqual(result.errors, [])
    assert.ok(result.settled)
}

const pathOf = (s, ...names) => s.readPlace(['host', ...names], 'path').value.runs[0]

function pull(record) {
    const letters = []
    const s = buildWorld({ clock: () => 0, capacity: 1, breathEvery: 0, trace: true,
        onShout(_, topic, value) { if (topic === 'land') letters.push(value) },
    })
    const host = s.hotSwapChild('host', fork('host', score))
    settle(s, 0)
    const boat = host.children.get('boat')
    const evaluator = host.deps.mathEvaluator
    const compute = evaluator.compute
    const recorder = record && startObservatory({ scheduler: s })
    let points = 0
    evaluator.compute = function (tree, ...args) {
        if (tree.type === 'point') points++
        return compute.call(this, tree, ...args)
    }
    try {
        const before = s.readouts.stats().recomputes
        assert.equal(s.requestMotion(boat, at(15), s.motionRevision).kind, 'accept')
        settle(s, 1000)
        const sweeps = s.readouts.stats().recomputes - before
        assert.ok(sweeps > 0)
        assert.ok(points <= 6 * sweeps, `${points} point reads in ${sweeps} sweeps; only five hull points and one gauge tip can move`)
        assert.deepEqual(letters, [-120,-105,-90,-75,-60,-45,-30,-15])
        assert.deepEqual(worldOf(boat), [0,0,0])
        if (recorder) {
            const { events, gaps } = recorder.read()
            assert.deepEqual(gaps, [])
            const hull = host.children.get('hull')
            const gates = events.filter(e => e.stage === 'gate' && e.frame === hull.id)
            assert.equal(gates.length, letters.length * 5)
            assert.ok(events.some(e => e.stage === 'readout' && e.work === 'same-question'))
        }
        return { points, sweeps, hull: pathOf(s, 'hull'), berth: pathOf(s, 'lock', 'berth'),
            pen: pathOf(s, 'pen'), post: pathOf(s, 'post') }
    } finally {
        evaluator.compute = compute
        if (recorder) recorder.stop()
    }
}

test('one pull leaves the fixed scenery alone without skipping a hull vertex or a landing', () => {
    const run = pull(false)
    assert.deepEqual(pull(true), run)
    assert.deepEqual(run.hull.map(p => p[0]), [-8,-4,4,8,-8])
    assert.deepEqual(run.berth.map(p => p[0]), [-15,-15,5,5])
    assert.deepEqual(run.pen.map(p => p[0]), [-120,-120,-105,-90,-75,-60,-45,-30,-15])
    assert.deepEqual(run.post, [[0,-12,0],[0,18,0]])
})

test('a name expanded into a literal can change; a completed capture of it need not', () => {
    const s = buildWorld({ clock: () => 0, trace: true, breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', `fn side 1
fn fixed side
let bird
let k = side
let ruler = path (-3,0) (side,1) (fixed,2) (k,3) (bird.x,4) (6/2,5)
wait 1
fn side 5`))
    const xs = () => pathOf(s, 'ruler').map(p => p[0])
    settle(s, 0)
    assert.deepEqual(xs(), [-3,1,1,1,0,3])
    assert.equal(s.requestMotion(host.children.get('bird'), at(7), s.motionRevision, 'world').kind, 'accept')
    settle(s, 0)
    assert.deepEqual(xs(), [-3,1,1,1,7,3])
    settle(s, 1000)
    assert.deepEqual(xs(), [-3,5,1,5,7,3])
})

test('holding a draw is different from holding a point that used a draw', () => {
    const s = buildWorld({ clock: () => 0, trace: true, breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', `let bird
let roll = random
let ruler = path (0,0) (bird.x+random,1) (bird.x+roll,2)
wait 1`), { deferStart: true })
    let draws = 0
    host.deps.mathEvaluator.constants.random = () => ++draws / 4
    settle(s, 0)
    const xs = () => pathOf(s, 'ruler').map(p => p[0])
    assert.deepEqual(xs(), [0,0.5,0.25])
    assert.equal(s.requestMotion(host.children.get('bird'), at(4), s.motionRevision, 'world').kind, 'accept')
    settle(s, 0)
    assert.deepEqual(xs(), [0,0.5,4.25])
    assert.equal(draws, 2)
})
