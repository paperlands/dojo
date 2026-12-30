import assert from 'node:assert/strict'
import { getHeapStatistics } from 'node:v8'
import { EditorState } from '../../../priv/static/vendor/cm6.js'
import { createTermFocus, termInspection } from '../../../assets/js/editor/term-focus.js'
import { createVisitComparison, scrubWitness } from '../../../assets/js/editor/visit-comparison.js'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createWitnessField } from '../../../assets/js/hooks/shell/witness-field-bind.js'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { applyCheckedSplice, createSourceSnapshot } from '../../../assets/js/turtling/trial_reading.js'

const now = () => performance.now()
const allocated = () => getHeapStatistics().total_allocated_bytes

export function gesture(turns, mode, clock = now) {
    const source = `fn angle\nloop ${turns} do\n  fw 1\n  rt angle\n  fn angle angle+38\nend`
    const snapshot = createSourceSnapshot(source)
    const state = EditorState.create({ doc: source })
    const from = source.indexOf('+38') + 1, to = from + 2
    const open = { line: 5, handle: findScrubTargetAt(source, from), whole: true }
    const comparison = createVisitComparison()
    const field = createWitnessField({ comparison, viewOf: () => ({ state }) })
    createTermFocus().rest(field, { doc: state.doc, head: to, context: { line: 5 } }, 1)
    comparison.select(field.state, state.doc, true)
    let pending, shown, reused, first
    const preview = createWalkPreview({
        getAmbients: () => mode === 'alone' ? {} : { pointer: false, view: false },
        requestFrame(fn) { pending = fn; return 1 },
        cancelFrame() { pending = null },
        clock, canPreview: () => true,
        publish(result, edit) {
            if (!result) return
            assert.equal(result.status, 'ready')
            assert.equal(result.cue.segments.length, turns)
            if (shown === edit) return
            const witness = mode === 'replay' ? undefined : scrubWitness(result)
            const changes = state.changes(edit.change)
            assert.ok(comparison.preview(edit.toSnapshot.source, witness, changes, edit.change))
            field.refresh()
            const series = comparison.read(field.state)
            assert.equal(series.values.at(-1), turns * Number(edit.change.insert))
            reused = series.scrub.witness === (result.witness ?? result.readings)
            assert.equal(reused, mode !== 'replay')
            first ??= edit.toSnapshot.source
            if (first !== edit.toSnapshot.source) assert.equal(result.readings?.experiment.kind, 'readings')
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
