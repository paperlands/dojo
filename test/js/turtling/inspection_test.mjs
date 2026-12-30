import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { nearestSightingProjected, originOf, readersOf, sightingEpoch, visitMovements } from '../../../assets/js/turtling/witness.js'
import { visitCue } from '../../../assets/js/turtling/visit_cue.js'
import { termInspection } from '../../../assets/js/editor/term-focus.js'
import { alignedReadings } from '../../../assets/js/editor/visit-comparison.js'
import { projectWitnessView, stepWitness } from '../../../assets/js/editor/witness-field.js'

function capture(source, options = {}) {
    const result = evaluateCandidate(source, { ...termInspection, ...options })
    assert.equal(result.status, 'ready', result.reason ?? result.error)
    return result.witness
}

test('a turn keeps the signed sweep of the live guide, even when its start and end coincide', () => {
    for (const source of [
        'rt 0\nrt 10440\nlt 450\nroll 90\npitch 45\narc 0 90 90',
        'turnSpeed 127\nloop 10 do\n rt 33\nend',
    ]) {
        const { cue, witness } = evaluateCandidate(source, { ...termInspection, witnessOnly: false })
        const moves = witness.sightings.filter(row => row.sweep)
        const view = visitCue({ moves })
        assert.equal(view.turns.length, cue.turns.length)
        assert.deepEqual(view.heads, [])
        for (const [i, live] of cue.turns.entries()) {
            const seen = view.turns[i]
            assert.ok(Object.isFrozen(moves[i].sweep.omegaRad))
            assert.ok(Math.abs(seen.angleRad - live.angleRad) < 1e-10)
            assert.equal(seen.rollOnly, live.rollOnly)
            for (const key of ['position', 'axis', 'start', 'tangent', 'end', 'forward', 'up'])
                assert.ok(seen[key].every((v, j) => Math.abs(v - live[key][j]) < 1e-10), key)
        }
    }
})
test('a visit retains each part of a path, including the approach with the pen lifted', () => {
    const [row] = capture('path (2,0,0) (3,0,0) (3,5,0)').sightings
    const cue = visitCue({ sighting: row, moves: [] })
    assert.deepEqual(cue.glides.map(s => [s.from, s.to]), [[[0,0,0], [2,0,0]]])
    assert.deepEqual(cue.segments.map(s => [s.from, s.to]), [
        [[2,0,0], [3,0,0]], [[3,0,0], [3,5,0]],
    ])
    assert.equal(sightingEpoch(row).epoch.knots.length, 4)
})

test('a projected pick follows retained bends, never the chord across a missing projection', () => {
    const w = capture('arc (100/pi) 180')
    const project = ([x,y]) => ({ x, y })
    const radius = 100 / Math.PI
    const pick = (p, view = project) => nearestSightingProjected(w, p, view, { maxDistPx: 0.001 })
    assert.equal(pick([0, radius]), null)
    assert.deepEqual(pick([radius, radius]).matches, w.sightings)
    assert.equal(pick([0, radius], p => p[0] > 0.001 ? null : project(p)), null)
    const mid = sightingEpoch(w.sightings[0]).epoch.sample(0.5).position
    assert.ok(Math.hypot(mid[0] - radius, mid[1] - radius) < 1e-8)
})

function select(witness, line, text) {
    const from = witness.experiment.source.lastIndexOf(text)
    const term = { from, to: from + text.length, text }
    return stepWitness(null, { type: 'inspect', witness, line, term }).state
}

test('asking who read a write does not build the movement hierarchy', () => {
    const original = capture('fn q 1\nloop 2 do\n fw 1\n rt q+q\n fn q q+1\nend')
    let spatial = 0, terms = 0
    const sightings = original.sightings.map(row => new Proxy(row, {
        get(target, key) {
            if (['position', 'endPosition', 'sweep', 'context'].includes(key)) spatial++
            if (key === 'terms') terms++
            return target[key]
        },
    }))
    const witness = { ...original, sightings }
    const [seed, , move, turn, update] = sightings
    const write = seed.writes[0]
    assert.equal(originOf(witness, write), seed)
    assert.equal(terms, 0)
    const readers = readersOf(witness, write)
    assert.deepEqual(readers, [turn, update])
    assert.ok(Object.isFrozen(readers))
    const first = terms
    assert.equal(readersOf(witness, write), readers)
    assert.equal(terms, first)
    assert.equal(spatial, 0)
    assert.deepEqual(visitMovements(witness, move.turn), [move, turn])
    assert.ok(spatial > 0)
})

test('the latest actual definition wins even when two writes have equal values', () => {
    const source = 'fn a 2\nfn a 2\nfw a\nfw a+1'
    const w = capture(source)
    const [first, last, bare, expression] = w.sightings
    assert.notEqual(first.writes[0], last.writes[0])
    for (const read of [bare, expression]) {
        assert.equal(originOf(w, read.terms[0].write), last)
        assert.ok(Object.isFrozen(read.terms[0].write))
        assert.equal(originOf(capture(source), read.terms[0].write), null)
    }
    assert.equal(expression.terms.at(-1).write, undefined, 'a sum is not a read of a single name')
    const filtered = capture(source, { witness: { terms: true, lines: [3] } })
    assert.equal(originOf(filtered, filtered.sightings[0].terms[0].write), null)
})

test('a recurrence reads the prior occurrence, not its own write or a same-turn neighbour', () => {
    const w = capture('fn q 1\nloop 2 do\n fn q q+1\n fw q\nend')
    const [seed, , a, step1, b, step2] = w.sightings
    for (const [read, writer] of [[a, seed], [step1, a], [b, a], [step2, b]]) {
        assert.equal(originOf(w, read.terms[0].write), writer)
    }
    const field = select(w, 4, 'q')
    assert.equal(projectWitnessView(field).lens.supplier, a)
    const next = stepWitness(field, { type: 'stepVisit', delta: 1 }).state
    assert.equal(projectWitnessView(next).lens.supplier, b)
    const stale = stepWitness(next, { type: 'contextChange', context: { basisDigest: 'different' } })
    assert.equal(projectWitnessView(stale.state).lens.supplier, null)
})

test('argument slots keep the same reads when a second argument is added', () => {
    const source = 'def pair n m do\n fw n+m\nend\nloop 2 do\n pair count+1 count+1\nend'
    const w = capture(source)
    const calls = w.sightings.filter(row => row.invocation)
    assert.equal(calls.length, 2)
    for (const [i, call] of calls.entries()) {
        const body = w.sightings.find(row => row.context === call.invocation)
        assert.equal(call.owner, body.owner)
        assert.equal(call.scalar, null)
        const args = call.terms.filter(t => source.slice(t.from, t.to) === 'count+1')
        assert.deepEqual(args.map(t => [t.slot, t.value]), [[0, i + 1], [1, i + 1]])
        assert.notEqual(args[0].from, args[1].from)
        for (const [slot, read] of body.terms.slice(0, 2).entries()) {
            assert.equal(read.write.slot, slot)
            assert.equal(originOf(w, read.write), call)
        }
    }
    assert.deepEqual(select(w, 5, 'count+1').values, [1, 2])
})

test('identical spellings can resolve through different evaluator paths; never infer from the name', () => {
    const source = 'fn a 5\ndef step a do\n fw a\n fw a+1\nend\nstep 2'
    const w = capture(source)
    const [definition, , call, direct, nested] = w.sightings
    assert.equal(originOf(w, direct.terms[0].write), call)
    assert.equal(originOf(w, nested.terms[0].write), definition)
    assert.equal(nested.endPosition[0], evaluateCandidate(source).terminalPose.position[0])
})

test('launch, inherited definition and enclosing turn are independent relations', () => {
    const w = capture('fn x 7\nloop 2 do\n as A do\n  fw x\n end\nend')
    const moves = w.sightings.filter(row => row.nodeValue === 'fw')
    const launches = w.sightings.filter(row => row.launch)
    assert.equal(moves.length, 2)
    assert.notEqual(moves[0].owner, moves[1].owner)
    for (const [i, child] of moves.entries()) {
        assert.equal(child.owner.name, 'A')
        assert.equal(child.context, null)
        assert.equal(originOf(w, child.owner.launchedBy), launches[i])
        assert.equal(originOf(w, child.terms[0].write), w.sightings[0])
        assert.equal(launches[i].owner, w.experiment.root)
        assert.deepEqual(visitMovements(w, launches[i].turn), [])
    }
    const { lens } = projectWitnessView(select(w, 4, 'x'))
    assert.equal(lens.launchedBy, launches[0])
    assert.equal(lens.supplier, w.sightings[0])
})

test('a trial includes inherited clock inputs, not only source and pose', () => {
    const run = env => evaluateCandidate('fw count', { env, witness: true })
    const a = run({ loopCounter: 1 }), b = run({ loopCounter: 2 }), c = run({ loopCounter: 1, birthtime: 1 })
    assert.deepEqual([a, b].map(r => r.terminalPose.position[0]), [1, 2])
    assert.equal(new Set([a, b, c].map(r => r.basis.digest)).size, 3)
    assert.equal(run({}).basis.digest, run({ loopCounter: 0, birthtime: 0 }).basis.digest)
})

test('a matching row shape cannot smuggle another text, basis or time cut into a comparison', () => {
    const source = 'fw 2', target = 'fw 3'
    const state = select(capture(source), 1, '2')
    const compare = w => alignedReadings(state, source, target, w)
    assert.deepEqual(compare(capture(target)).values, [3])
    for (const w of [capture('fw 4'), capture(target, { env: {} }), capture(target, { ageMs: 0 }),
        capture(target, { allowSideEffects: true }), capture(target, { witness: true })]) {
        assert.equal(compare(w), null)
    }
    const child = 'as A do\n fw 2\nend'
    assert.equal(alignedReadings(select(capture(child), 2, '2'), child, child, capture(child)), null)
})

test('term budget is distinct from dropped statements and preserves the root result', () => {
    const expr = Array(40).fill('1').join('+')
    const w = capture('fw ' + expr)
    assert.equal(w.truncated, false)
    assert.equal(w.sightings[0].termsTruncated, true)
    assert.ok(w.sightings[0].terms.length <= 65)
    const { lens } = projectWitnessView(select(w, 1, expr))
    assert.equal(lens.termsTruncated, true)
    assert.equal(lens.value, 40)
})

test('inspection skips presentation, not execution limits or refusal', () => {
    const source = 'loop 3 do\n fw count+1\nend'
    const full = evaluateCandidate(source, { witness: termInspection.witness })
    const lean = evaluateCandidate(source, termInspection)
    assert.deepEqual(lean.witness, full.witness)
    assert.equal(lean.basis.digest, full.basis.digest)
    assert.ok(!('epochs' in lean) && !('cue' in lean))
    for (const caps of [{ traceMax: 1 }, { maxCommands: 1 }, { maxTicks: 0 }]) {
        const a = evaluateCandidate(source, { caps, witness: termInspection.witness })
        const b = evaluateCandidate(source, { caps, ...termInspection })
        assert.notEqual(a.status, 'ready')
        assert.deepEqual(b, a)
    }
})
