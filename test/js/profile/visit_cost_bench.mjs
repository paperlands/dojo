import assert from 'node:assert/strict'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { projectWitnessView } from '../../../assets/js/editor/witness-field.js'
import { termInspection } from '../../../assets/js/editor/term-focus.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { visitAxis, visitLayout } from '../../../assets/js/nerve/visit-rail.js'

const median = samples => Number(samples.slice(2).sort((a, b) => a - b)[4].toFixed(2))
const results = []
for (const n of [100, 1000, 4000]) {
    const source = `loop ${n} do\n fw count+1\nend`
    const field = createWitnessField()
    const visits = { read: () => field.state, stepVisit: field.stepVisit }
    const capture = [], full = [], open = [], step = [], plot = []
    const complete = { witness: termInspection.witness }
    function measure(opts, series) {
        const start = performance.now()
        const result = evaluateCandidate(source, opts)
        series.push(performance.now() - start)
        assert.equal(result.status, 'ready')
        assert.equal(result.witness.sightings.length, n + 1)
        return result.witness
    }
    let moves = 0, samples = 0
    for (let trial = 0; trial < 11; trial++) {
        if (trial % 2) measure(complete, full)
        measure(termInspection, capture)
        if (!(trial % 2)) measure(complete, full)
    }
    for (let trial = 0; trial < 11; trial++) {
        const { witness } = evaluateCandidate(source, termInspection)
        const loaded = performance.now()
        field.inspectWitness(witness, 1, trial)
        const ready = performance.now()
        assert.equal(field.state.visits.length, n)
        for (let i = 0; i < 1000; i++) {
            field.stepVisit(1)
            moves += projectWitnessView(field.state).highlight.moves.length
        }
        const end = performance.now()
        field.focusLine(2)
        const chart = performance.now()
        for (let i = 0; i < 100; i++) {
            field.stepVisit(1)
            samples += visitLayout(visitAxis(visits), null).path.length
        }
        plot.push(performance.now() - chart)
        open.push(ready - loaded)
        step.push(end - ready)
    }
    assert.equal(moves, 11000)
    assert.ok(samples > 0)
    results.push({ turns: n, fullMs: median(full), captureMs: median(capture), openMs: median(open),
        step1000Ms: median(step), stepAndPlot100Ms: median(plot) })
    field.dispose()
}
console.table(results)
