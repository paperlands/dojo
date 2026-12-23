import { evaluateCandidate } from '../turtling/detached_eval.js'
import { termInspection } from './term-focus.js'
import { answer, mapQuestion } from './expression-question.js'
import { sameReading } from './series-reading.js'

export { alignedReadings } from './expression-question.js'

const record = source => evaluateCandidate(source, termInspection).witness ?? null

export function createVisitComparison() {
    let reference = null, captured = null, sincePause = null
    let selected = null, source = null, baseline = null, preview = null, plot = null

    function project() {
        if (!selected) return null
        const values = preview ?? selected.values
        const old = baseline ?? (preview ? selected.values : null)
        const ghost = old && old.some((v, i) => !sameReading(v, values[i])) ? old : null
        return { values, ghost, preview: !!preview, holding: selected.phase === 'holding' }
    }

    function compare() {
        baseline = selected?.question?.baseline ?? null
        if (!baseline && selected && reference && reference !== source) {
            baseline = answer(selected, source, reference, sincePause?.invertedDesc,
                () => captured ??= record(reference) ?? false)?.values ?? null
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
        select(state, doc) {
            const active = !state.family && state.visitIndex != null && (!state.glance || state.watching) &&
                ['active', 'trial', 'holding'].includes(state.phase) && state.values.length
            if (active && selected?.values === state.values) return
            if (!active || !state.question || state.question !== selected?.question) preview = null
            selected = active ? state : null
            source = selected ? doc?.toString() : null
            if (!source) selected = null
            compare()
        },
        get active() { return !!selected },
        edit(field, before, doc, revision, changes, schedule) {
            if (!reference && !selected) return false
            const previous = before?.toString()
            if (reference) {
                if (previous === reference) sincePause = changes?.desc ?? null
                else sincePause = sincePause && changes && sincePause.newLength === changes.length
                    ? sincePause.composeDesc(changes) : null
            }
            const state = field.state
            if (!selected || selected.values !== state.values || previous !== source || state.visitIndex < 0 ||
                state.docRevision + 1 !== revision || !doc || !changes?.desc) return false
            if (before.sliceString && (before.length !== changes.length || !changes.apply(before).eq(doc))) return false
            const next = doc.toString()
            const held = mapQuestion(state, source, next, changes, baseline)
            if (!held) return false
            const { question, term, line } = held
            field.showSeries(held, revision, state.visitIndex, question)
            if (term.text) schedule(() => {
                const current = field.state
                if (current.question !== question || current.phase !== 'holding') return
                const result = answer(current, next, next, null, () => record(next))
                if (!result || field.state !== current) return
                const at = current.visitIndex
                if (result.caller) field.showSeries(result, revision, at, question)
                else field.inspectWitness(result.witness, line, revision, term, result.rows[at], question)
            })
            return true
        },
        preview(candidate, witness, changes = null) {
            const prior = preview
            preview = candidate && selected
                ? answer(selected, source, candidate, changes, () => witness === undefined ? record(candidate) : witness)?.values ?? null
                : null
            plot = project()
            return preview !== prior
        },
        read(state) {
            return selected && selected.values === state.values && state.phase === selected.phase ? plot : null
        },
    }
}
