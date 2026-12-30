import { expressionVisits, sightingsAtLine } from '../turtling/witness.js'
import { finiteScalar } from '../turtling/mafs/number.js'
import { readingsOf, resolveSample } from './term-passage.js'
import { functionTrial } from './function-trial.js'
import { familyAt } from './parameter-passage.js'
import { sameAddress, sameOwner, uniqueAddresses } from './trial-receipt.js'

function mappedTerm(term, changes, source, watching = false) {
    let crossed = false
    changes.iterChangedRanges((from, to) => {
        if (from < term.from && to > term.from || from < term.to && to > term.to) crossed = true
    })
    if (crossed) return null
    let from = changes.mapPos(term.from, -1), to = changes.mapPos(term.to, 1)
    if (watching && term.text) {
        const start = changes.mapPos(term.from, 1), end = changes.mapPos(term.to, -1)
        if (source.slice(start, end) === term.text) {
            if (/\s$/.test(source.slice(from, start))) from = start
            if (/^\s/.test(source.slice(end, to))) to = end
        }
    }
    const text = source.slice(from, to)
    if (text.includes('\n') || text.length > 256) return null
    return Object.freeze({ from, to, text })
}

function lineAt(source, pos) {
    const from = source.lastIndexOf('\n', pos - 1) + 1
    const end = source.indexOf('\n', pos)
    return { from, number: source.slice(0, pos).split('\n').length, text: source.slice(from, end < 0 ? source.length : end) }
}

function correspondence(source, other, changes) {
    if (!changes) return line => line
    const starts = [0]
    for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
    const lines = new Map()
    return line => {
        if (lines.has(line)) return lines.get(line)
        const start = starts[line - 1]
        if (start == null || start >= source.length) return null
        const token = start + source.slice(start).search(/\S/)
        let removed = false
        changes.iterChangedRanges((from, to) => {
            if (from <= token && token < to) removed = true
        })
        if (removed) return null
        const next = changes.mapPos(token, 1)
        const target = lineAt(other, next)
        const mapped = target.from + target.text.search(/\S/) === next ? target.number : null
        lines.set(line, mapped)
        return mapped
    }
}

export function scrubWitness({ witness, readings }) {
    const evidence = witness ?? readings
    if (evidence?.experiment?.standalone || evidence?.experiment?.ambientIndependent) return evidence
}

function eligible(recording, source, term, candidate = false) {
    const trial = recording?.experiment
    const kind = trial?.kind
    const accepted = kind === 'detached' || (candidate && kind === 'readings')
    return accepted && !recording.truncated && !recording.filtered && trial.source === source &&
        (trial.standalone || (candidate && trial.ambientIndependent === true)) && trial.ageMs === null &&
        trial.extent === 'finished' && (!term || trial.terms)
}

export function alignedReadings(state, source, other, witness, changes = null, mapped = state.term, { allowChild = false } = {}) {
    const { line, visits, term } = state
    if (!eligible(witness, other, term, true) || !eligible(state.witness, source, term)) return null
    if ((state.witness.experiment.choicesKey ?? '') !== (witness.experiment.choicesKey ?? '')) return null
    if (!state.values.length || !state.values.every(finiteScalar) || (term && !mapped)) return null
    const map = correspondence(source, other, changes)
    const target = map(line)
    if (!target) return null
    if (state.family?.rule) return null
    const series = state.family && familyAt(witness, target, mapped.from)
    if (state.family && (!series || series.term.label !== term.label ||
        series.term.from !== mapped.from || series.term.to !== mapped.to ||
        map(state.family.site.line) !== series.family.site.line)) return null
    const rows = series ? series.visits : term ? expressionVisits(witness, target) : sightingsAtLine(witness, target)
    if (rows.length !== visits.length || !uniqueAddresses(witness, rows) || !uniqueAddresses(state.witness, visits)) return null
    const samples = !series && term ? [] : null
    for (let i = 0; i < rows.length; i++) {
        const sameActor = allowChild
            ? sameOwner(state.witness, witness, visits[i].owner, rows[i].owner, map)
            : rows[i].owner === witness.experiment.root && visits[i].owner === state.witness.experiment.root
        if (!sameActor) return null
        if (term && (rows[i].termsTruncated || visits[i].termsTruncated)) return null
        if ((!series && rows[i].line !== target) || !sameAddress(visits[i], rows[i], map)) return null
        if (series) {
            const a = state.family.members[i], b = series.family.members[i]
            if (a.write.slot !== b.write.slot || a.parents.length !== b.parents.length ||
                a.parents.some((index, j) => index !== b.parents[j])) return null
        } else if (term) {
            const a = resolveSample(visits[i], term)
            const b = resolveSample(rows[i], mapped)
            if (!a || !b || a.role !== b.role || a.slot !== b.slot || a.name !== b.name) return null
            samples.push(b.value)
        }
    }
    const values = series?.values ?? (samples ? Object.freeze(samples) : readingsOf(rows, target, mapped))
    return values.every(finiteScalar) ? { rows, values, family: series?.family, map } : null
}

export function mapQuestion(state, source, other, changes, baseline) {
    if (!state.term || changes?.length !== source.length || changes.newLength !== other.length) return null
    const term = mappedTerm(state.term, changes, other, state.watching)
    if (!term) return null
    const prior = state.question
    if (!prior && !state.caller && !eligible(state.witness, source, true)) return null
    const question = Object.freeze({
        watching: state.watching,
        onTime: state.watching && (state.following || prior?.onTime === true),
        base: prior?.base ?? state,
        source: prior?.source ?? source,
        baseline: prior?.baseline ?? baseline ?? state.values,
        changes: prior ? prior.changes.composeDesc(changes) : changes.desc,
    })
    return {
        question, term, line: lineAt(other, term.from).number,
        caller: state.caller, holding: true,
        values: Object.freeze(Array(question.baseline.length).fill(null)),
    }
}

export function answer(state, source, other, changes, record, opts = undefined) {
    const base = state.question?.base ?? state
    const original = state.question?.source ?? source
    const term = changes && state.term ? mappedTerm(state.term, changes, other, state.watching) : state.term
    if (state.term && !term?.text) return null
    if (base.caller) return functionTrial(lineAt(other, term.from), term, { caller: base.caller })
    const map = state.question?.changes
    const combined = map && changes ? map.composeDesc(changes) : map ?? changes
    const witness = record()
    const aligned = alignedReadings(base, original, other, witness, combined, term, opts)
    return aligned && { ...aligned, witness, term }
}
