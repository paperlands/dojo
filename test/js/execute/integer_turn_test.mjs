import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { drainEvents } from '../../../assets/js/turtling/executor.js'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { flowPoseAt, paceMotion, splitFlow } from '../../../assets/js/turtling/flow.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { formatSightingLabel, sightingsAtLine, summarizeLine } from '../../../assets/js/turtling/witness.js'

const deps = () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() })
const run = source => drainEvents(parseProgram(source), deps())
const head = source => run(source).at(-1)
const fibo = sum => `def fibo a b do
  fw 100
  rt a
  fibo b ${sum}
end

fibo 0 1`

test('every Fibonacci edge agrees with the bounded recurrence, not just its final pose', () => {
    const path = sum => run(fibo(sum)).find(e => e.type === 'path').points
    const actual = path('a+b'), bounded = path('mod(a+b, 360)')
    assert.equal(actual.length, 361)
    for (const [i, p] of actual.entries()) assert.deepEqual(p, bounded[i], `vertex ${i}`)
    assert.ok(Math.hypot(...actual.at(-1)) < 1e-8)
})

test('scheduler: projecting an angle does not change the next pair', () => {
    const scheduler = createScheduler(metaRoot(), { createDeps: deps })
    const child = scheduler.hotSwapChild('host', { name: 'main', code: { ast: parseProgram(fibo('a+b')), functions: null } })
    assert.equal(child.error, null)
    assert.equal(child.commandCount, 720)
    assert.ok(Math.hypot(...child.transform.deref().position) < 1e-8)
    const labels = run(fibo('a+b').replace('fw 100', 'label a')).filter(e => e.type === 'label')
    let a = 0n, b = 1n
    assert.equal(labels.length, 360)
    for (const label of labels) {
        assert.equal(label.text, String(a))
        ;[a, b] = [b, a + b]
    }
})

test('degree phase precedes radians on each axis, even before the first unsafe sum', () => {
    for (const command of ['rt', 'lt', 'pitch', 'roll', 'arc 0']) {
        for (const [large, phase] of [['1548008755920', '0'], ['5527939700884757', '77'], ['-14472334024676221', '-301']]) {
            assert.deepEqual(head(`${command} ${large}`).rotation, head(`${command} ${phase}`).rotation)
        }
    }
})

test('a turn keeps its sweep for the clock and its phase for the landing', () => {
    const events = run('turnSpeed 90\nrt 720\nfw 10')
    const flow = events.find(e => e.type === 'flow')
    assert.equal(flow.duration, 8000)
    assert.equal(flow.omegaRad[2], -4 * Math.PI)
    assert.equal(paceMotion(flow, { t0: 0, t1: flow.duration })[0].omegaBody[2], -Math.PI / 2)
    assert.deepEqual(events.at(-1).position, [10, 0, 0])
    const source = 'turnSpeed 14472334024676221\nrt 14472334024676221'
    const step = run(source).find(e => e.type === 'flow')
    const [flight] = paceMotion(step, { t0: 0, t1: step.duration })
    const { remainder } = splitFlow(flight, 250)
    const forward = rotation => rotation.rotateVec(1, 0, 0)
    for (const [time, phase] of [[250, 255.25], [500, 150.5], [750, 45.75], [1000, 301]]) {
        const expected = forward(head('rt ' + phase).rotation)
        for (const part of [flight, remainder]) {
            const actual = forward(flowPoseAt(part, time).rotation)
            assert.ok(Math.hypot(...actual.map((v, i) => v - expected[i])) < 1e-12)
        }
    }
    assert.deepEqual(head(source).rotation, head('rt 301').rotation)
    assert.deepEqual(head('turnSpeed 1e16\nrt 1').rotation, head('rt 1').rotation)
})

test('a cue keeps the authored integer sweep while its endpoint comes from the pose', () => {
    const res = evaluateCandidate('let wide = 14472334024676221\nrt wide', { focus: { line: 1, endLine: 2 } })
    const [turn] = res.cue.turns
    assert.equal(turn.axial.degrees, -14472334024676221n)
    assert.ok(Math.abs(turn.angleRad / (Number(turn.axial.degrees) * Math.PI / 180) - 1) < 1e-12)
    assert.ok(Math.hypot(turn.forward[0] - 0.515038074910054, turn.forward[1] - 0.8571673007021124) < 1e-12)
})

test('inspection and detached replay distinguish adjacent integers that project to the same distance', () => {
    const replay = a => evaluateCandidate('rt a\nfw 1', { env: { vars: { a } }, witness: { terms: true } })
    const a = 14472334024676221n
    const trial = replay(a)
    assert.equal(trial.status, 'ready')
    assert.notEqual(trial.basis.digest, replay(a - 1n).basis.digest)
    assert.deepEqual(trial.terminalPose.position, head('rt 301\nfw 1').position)
    const [row] = sightingsAtLine(trial.witness, 1)
    assert.equal(row.vars.a, a)
    assert.equal(row.scalar, a)
    assert.equal(row.terms[0].value, a)
    assert.equal(formatSightingLabel(row), 'a = ' + a)
    assert.deepEqual(summarizeLine(trial.witness, 1).trajectories[0].values, [a])
})
test('folding a constant, binding it and passing it all preserve the same reading', () => {
    for (const [expression, question, angle] of [
        ['1e16+0.5', 'v+1-1e16', 1],
        ['1e16+0.5', 'mod(1,v)', 1],
        ['1e18+128.5', 'v-1e18', 128],
    ]) {
        const expected = evaluateCandidate('rt ' + angle).terminalPose
        for (const source of [
            `rt ${question.replace('v', '(' + expression + ')')}`,
            `fn v ${expression}\nrt ${question}`,
            `let v = ${expression}\nrt ${question}`,
            `def turn v do\n rt ${question}\nend\nturn ${expression}`,
        ]) assert.deepEqual(evaluateCandidate(source).terminalPose, expected, source)
    }
})

test('display and replay identify a represented integer, not its storage or shortest decimal spelling', () => {
    const source = "fn v 1e18+128.5\nlabel v\nlabel v+0\nlabel 'value [v]'"
    const text = run(source).filter(e => e.type === 'label').map(e => e.text)
    const exact = "1000000000000000128"
    assert.deepEqual(text, [exact, exact, 'value ' + exact])
    const replay = v => evaluateCandidate('rt v', { env: { vars: { v } }, witness: { terms: true } })
    const a = replay(Number(exact)), b = replay(BigInt(exact))
    assert.equal(a.status, 'ready')
    assert.equal(a.basis.digest, b.basis.digest)
    assert.deepEqual(a.witness.sightings[0].vars, b.witness.sightings[0].vars)
    assert.equal(a.witness.sightings[0].scalar, BigInt(exact))
    assert.equal(a.witness.sightings[0].terms[0].value, BigInt(exact))
})
test('a third of a turn interval stays a ratio, including after cuts', () => {
    const source = 'turnSpeed 360000000000000000001\nrt 1080000000000000000003'
    const step = run(source).find(e => e.type === 'flow')
    assert.equal(step.duration, 3000)
    const [flight] = paceMotion(step, { t0: 50, t1: 3050 })
    const { closed, remainder } = splitFlow(flight, 1550)
    const forward = r => r.rotateVec(1, 0, 0)
    for (const [ms, part, angle] of [[1000, closed, 1], [2000, remainder, 2], [3000, remainder, 3]]) {
        const expected = forward(head('rt ' + angle).rotation)
        for (const rotation of [
            flowPoseAt(part, 50 + ms).rotation,
            flowPoseAt(flight, 50 + ms).rotation,
            evaluateCandidate(source, { ageMs: ms }).terminalPose.rotation,
        ]) {
            const actual = forward(rotation)
            assert.ok(Math.hypot(...actual.map((v, i) => v - expected[i])) < 1e-12, `at ${ms}ms: ${actual}`)
        }
    }
})
test('wide values cross folded constants, parameters and measurement without leaking into geometry', () => {
    const events = run(`fn n 8944394323791464+5527939700884757
fn next(x) x+1
label n
label next(n)
rt n
fw n-14472334024676220`)
    assert.deepEqual(events.filter(e => e.type === 'label').map(e => e.text), ['14472334024676221', '14472334024676222'])
    assert.deepEqual(events.at(-1), head('rt 301\nfw 1'))
    assert.deepEqual(head('goto [14472334024676221,0]').position, [14472334024676220, 0, 0])
})
