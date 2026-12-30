import assert from 'node:assert/strict'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { applyCheckedSplice, createSourceSnapshot } from '../../../assets/js/turtling/trial_reading.js'

function measure(run) {
    const original = Evaluator.prototype.expression
    const answers = new Set(), evaluators = new Set()
    let paths = 0, visits = 0, inc = 0
    Evaluator.prototype.expression = function (ast, ...args) {
        const value = original.call(this, ast, ...args)
        if (ast.type === 'function') {
            if (ast.value === 'path') {
                evaluators.add(this)
                answers.add(value)
                paths++
            }
            if (ast.value === 'steps') visits += value.values.length
            if (ast.value === 'inc') inc++
        }
        return value
    }
    try {
        const result = run()
        assert.equal(result.status, 'ready', result.reason)
        return { result, inc, answers, work: { paths, evaluators: evaluators.size, answers: answers.size, visits } }
    } finally {
        Evaluator.prototype.expression = original
    }
}

const program = `fn edge(t) (t,t*t)
let rail=path(edge,steps(0..1,1024))
loop 32 do
  rt 1
end
fw 38`

function gesture() {
    const snapshot = createSourceSnapshot(program)
    const from = program.lastIndexOf('38')
    const open = { line: 6, handle: findScrubTargetAt(program, from), whole: true }
    let pending, shown, previous
    const preview = createWalkPreview({
        getAmbients: () => ({ pointer: false, view: false }), clock: () => 0,
        requestFrame(fn) { pending = fn; return 1 }, cancelFrame() { pending = null },
        canPreview: () => true, publish(result) { if (result) shown = result },
    })
    try {
        return [39, 40, 41, 40].map(distance => {
            const { edit } = applyCheckedSplice(snapshot, { from, to: from + 2, expectedText: '38', insert: String(distance) })
            const { result, work, answers } = measure(() => {
                shown = null
                preview.replace(edit, open)
                for (let n = 0; pending; n++) {
                    assert.ok(n < 1000)
                    const step = pending
                    pending = null
                    step()
                }
                return shown
            })
            const segments = result.cue.segments
            assert.equal(segments.length, 1025)
            assert.ok(Math.abs(Math.hypot(...segments[0].to) - distance) < 1e-4)
            const carried = previous ? [...answers].some(value => previous.has(value)) : false
            previous = answers
            return { distance, ...work, carried }
        })
    } finally { preview.clear() }
}

function recording() {
    const modes = { off: false, full: { terms: true }, line1: { lines: [1] }, cap1: { maxSightings: 1 }, readings: { terms: true, readingsOnly: true } }
    let segments
    return Object.entries(modes).map(([mode, witness]) => {
        const { result, work } = measure(() => evaluateCandidate(program, { witness }))
        assert.deepEqual(result.cue.segments, segments ??= result.cue.segments)
        const rows = (result.witness ?? result.readings)?.sightings ?? []
        const omitted = rows.filter(row => row.omittedVars?.includes('rail')).length
        return { mode, rows: rows.length, omitted, ...work }
    })
}

function scalars(shape, n) {
    const bindings = Array.from({ length: n }, (_, i) => {
        const argument = shape === 'chain' && i ? `v${i - 1}` : '0'
        return `let v${i}=inc(${argument})`
    })
    const source = ['fn inc(x) x+1', ...bindings].join('\n')
    function extra(suffix) {
        const run = witness => measure(() => evaluateCandidate(source + suffix, { witness }))
        const off = run(false), on = run(true)
        assert.deepEqual(on.result.cue.segments, off.result.cue.segments)
        assert.equal(on.result.witness.sightings.at(-1).vars[`v${n - 1}`], shape === 'chain' ? n : 1)
        return on.inc - off.inc
    }
    const declarations = extra('')
    return { shape, n, declarations, oneMoreStatement: extra('\nfw 1') - declarations }
}

const moves = gesture(), modes = recording()
const chains = [4, 8, 16, 32].flatMap(n => ['parallel', 'chain'].map(shape => scalars(shape, n)))
console.table(moves)
console.table(modes)
console.table(chains)
for (const row of modes) assert.equal(row.paths, modes[0].paths, row.mode)
assert.equal(moves.at(-1).paths, 0)
assert.deepEqual(moves.map(m => m.carried), [false, true, true, false])
for (const { n, declarations, oneMoreStatement } of chains) {
    assert.ok(declarations <= n * (n + 1) / 2)
    assert.ok(oneMoreStatement <= n)
}
