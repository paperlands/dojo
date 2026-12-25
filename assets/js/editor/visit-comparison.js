import { keepsAttention, recordTerms } from './term-focus.js'
import { answer } from './expression-question.js'
import { sameReading } from './series-reading.js'
import { enclosingValues } from './witness-field.js'

export { alignedReadings, scrubWitness } from './expression-question.js'

export function createVisitComparison() {
    let reference = null, captured = null, sincePause = null
    let selected = null, source = null, baseline = null, preview = null, plot = null

    function project() {
        if (!selected) return null
        if (preview?.unaligned) return preview
        const values = preview?.values ?? selected.values
        const old = baseline ?? (preview ? selected.values : null)
        const changed = old?.findIndex((v, i) => !sameReading(v, values[i])) ?? -1
        const ghost = changed < 0 ? null : old
        const firstDifference = ghost && !preview && selected.phase === 'active' && selected.term &&
            !selected.following && values.length > 1 ? changed : null
        return Object.freeze({ values, ghost, firstDifference, output: preview?.output,
            preview: !!preview, scrub: preview?.scrub, holding: selected.phase === 'holding' })
    }

    function compare() {
        baseline = selected?.question?.baseline ?? null
        if (!baseline && selected && keepsAttention(selected) && reference && reference !== source) {
            baseline = answer(selected, source, reference, sincePause?.invertedDesc,
                () => captured ??= recordTerms(reference) ?? false)?.values ?? null
        }
        plot = project()
    }

    return {
        reference(doc) {
            const text = doc?.toString() ?? null
            if (reference === text) return
            reference = text
            captured = sincePause = null
            const previous = baseline
            compare()
            return baseline !== previous
        },
        select(state, doc, scrubbing = false) {
            const active = (!state.family || (state.watching && !state.following && state.visitIndex != null)) &&
                state.values.length &&
                (keepsAttention(state) || (scrubbing && state.phase === 'active'))
            if (active && selected?.values === state.values && selected.watching === state.watching) {
                const followChanged = selected.following !== state.following
                selected = state
                if (followChanged) plot = project()
                return
            }
            if (!active || !state.question || state.question !== selected?.question) preview = null
            selected = active ? state : null
            source = selected ? doc?.toString() : null
            if (!source) selected = null
            compare()
        },
        get active() { return !!selected },
        advance(before, changes) {
            if (!reference && !selected) return null
            const previous = before?.toString()
            if (reference) {
                if (previous === reference) sincePause = changes?.desc ?? null
                else sincePause = sincePause && changes && sincePause.newLength === changes.length
                    ? sincePause.composeDesc(changes) : null
            }
            return selected && previous === source ? { baseline, witness: preview?.scrub?.witness } : null
        },
        preview(candidate, witness, changes = null, scrub = null) {
            const prior = preview
            const result = candidate && selected
                ? answer(selected, source, candidate, changes, () => witness === undefined ? recordTerms(candidate) : witness)
                : null
            const operand = scrub && selected?.term && selected.term.from === scrub.from && selected.term.to === scrub.to
            preview = result ? {
                values: result.values,
                output: operand ? enclosingValues(result.rows, result.term) : null,
                scrub: scrub && result.rows ? { witness: result.witness, visits: result.rows,
                    term: result.term, family: result.family, back: changes?.invertedDesc } : null,
            } : candidate && selected?.family && scrub
                ? { unaligned: true, holding: true, preview: true, values: selected.values } : null
            plot = project()
            return preview !== prior
        },
        read(state) {
            return selected && selected.values === state.values && state.phase === selected.phase ? plot : null
        },
    }
}
