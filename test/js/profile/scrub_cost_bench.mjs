import assert from 'node:assert/strict'
import { getHeapStatistics } from 'node:v8'
import { PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { createVisitComparison, scrubWitness } from '../../../assets/js/editor/visit-comparison.js'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { applyCheckedSplice, createSourceSnapshot } from '../../../assets/js/turtling/trial_reading.js'

const now = () => performance.now()
const allocated = () => getHeapStatistics().total_allocated_bytes
const round = n => Number(n.toFixed(2))
const quantile = (xs, q) => round(xs.toSorted((a, b) => a - b)[Math.floor(xs.length * q)])

function gesture(turns, mode) {
    const source = `fn angle\nloop ${turns} do\n  fw 1\n  rt angle\n  fn angle angle+38\nend`
    const snapshot = createSourceSnapshot(source)
    const state = EditorState.create({ doc: source })
    const from = source.indexOf('+38') + 1, to = from + 2
    const open = { line: 5, handle: findScrubTargetAt(source, from), whole: true }
    const comparison = createVisitComparison()
    const field = createWitnessField({ comparison, viewOf: () => ({ state }) })
    createTermFocus().rest(field, { doc: state.doc, head: to, context: { line: 5 } }, 1)
    comparison.select(field.state, state.doc, true)
    let pending, shown, reused
    const preview = createWalkPreview({
        getAmbients: () => mode === 'alone' ? {} : { pointer: false, view: false },
        requestFrame(fn) { pending = fn; return 1 },
        cancelFrame() { pending = null },
        clock: now, canPreview: () => true,
        publish(result, edit) {
            if (!result) return
            assert.equal(result.status, 'ready')
            assert.equal(result.cue.segments.length, turns)
            const witness = mode === 'replay' ? undefined : scrubWitness(result)
            const changes = state.changes(edit.change)
            assert.ok(comparison.preview(edit.toSnapshot.source, witness, changes, edit.change))
            field.refresh()
            const series = comparison.read(field.state)
            assert.equal(series.values.at(-1), turns * Number(edit.change.insert))
            reused = series.scrub.witness === (result.witness ?? result.readings)
            assert.equal(reused, mode !== 'replay')
            if (shown && shown !== edit) assert.equal(result.readings?.experiment.kind, 'readings')
            shown = edit
        },
    })

    return {
        sample(angle) {
            const { edit } = applyCheckedSplice(snapshot, { from, to, expectedText: '38', insert: String(angle) })
            const before = allocated(), start = now()
            let longest = 0, slices = 0
            preview.replace(edit, open, termInspection.witness)
            while (pending) {
                const advance = pending
                pending = null
                const t = now()
                advance()
                longest = Math.max(longest, now() - t)
                assert.ok(++slices < 1000)
            }
            assert.equal(shown, edit)
            const end = now()
            return { start, end, ms: end - start, longest, slices, mb: (allocated() - before) / 1e6, reused }
        },
        dispose() {
            preview.clear()
            field.dispose()
        },
    }
}

const collections = []
const observer = new PerformanceObserver(list => collections.push(...list.getEntries()))
observer.observe({ entryTypes: ['gc'] })
const results = []
for (const turns of [40, 125, 250, 500]) {
    const cases = ['alone', 'mounted', 'replay'].map(mode => ({ mode, run: gesture(turns, mode), samples: [] }))
    for (let i = 0; i < 30; i++) {
        cases.push(cases.shift())
        for (const { run, samples } of cases) {
            const sample = run.sample(41 + i)
            if (i >= 6) samples.push(sample)
        }
    }
    await setImmediate()
    await setImmediate()
    for (const { run, mode, samples } of cases) {
        const pauses = collections.filter(gc => samples.some(s => gc.startTime >= s.start && gc.startTime < s.end))
        run.dispose()
        const times = samples.map(s => s.ms)
        results.push({
            turns, mode, reused: samples.filter(s => s.reused).length,
            medianMs: quantile(times, .5), p90Ms: quantile(times, .9),
            longestTaskP90Ms: quantile(samples.map(s => s.longest), .9),
            slices: quantile(samples.map(s => s.slices), .5),
            gcMsPerSample: round(pauses.reduce((ms, gc) => ms + gc.duration, 0) / samples.length),
            allocatedMB: Number.isFinite(samples[0].mb) ? quantile(samples.map(s => s.mb), .5) : 'n/a',
        })
    }
}
observer.disconnect()
console.table(results)
