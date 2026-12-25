import { evaluateCandidate } from '../turtling/detached_eval.js'
import { finiteScalar, isNumericLiteral } from '../turtling/mafs/number.js'
import { encounterIndex, loopVisits, sightingsAtLine } from '../turtling/witness.js'
import { readsFacet } from '../turtling/reading_figure.js'
import { functionTrial, trialSite } from './function-trial.js'
import { ruleInlet } from './rule-passage.js'
import { canAdoptPlayback, canAskPlayback, pausedTie, playbackEligible, playbackEvidence } from './playback-evidence.js'
import { resolveSample } from './witness-field.js'
import { answer, mapQuestion } from './expression-question.js'

export const termInspection = Object.freeze({ witnessOnly: true, witness: Object.freeze({ maxSightings: 4096, terms: true }) })

export function keepsAttention(state) {
    if (!['active', 'trial', 'holding'].includes(state.phase)) return false
    return state.watching || (!state.glance && state.visitIndex != null && state.visitIndex >= 0)
}
export function recordTerms(source) {
    const result = evaluateCandidate(source, { ...termInspection, caps: { maxAgeMs: Number.MAX_SAFE_INTEGER } })
    return result.status === 'ready' ? result.witness : null
}

function atCaret(row, line, head) {
    if (!row || row.line !== line.number || row.termsTruncated) return null
    const samples = row.terms ?? []
    const name = row.nameRange
    if (name && head >= name.from && head <= name.to && finiteScalar(row.scalar)) return name
    let part = null
    for (const t of samples) {
        if (head < t.from || head > t.to) continue
        if (head === part?.from && head === t.to) continue
        if (!part || (head === t.from && head === part.to) || t.to - t.from < part.to - part.from) part = t
    }
    if (part) return part
    const first = line.from + line.text.search(/\S/)
    if (head < first || head > first + row.nodeValue?.length) return null
    for (const t of samples) {
        if (part && t.slot !== part.slot) return null
        if (!part || t.to - t.from > part.to - part.from) part = t
    }
    return part
}

export function watchTarget(witness, current, doc, selection, site = null) {
    if (!witness || !current || !selection) return null
    const { head, from, to } = selection
    const line = doc.lineAt(head)
    if (from < line.from || to > line.to || to - from > 256) return null
    const row = sightingsAtLine(witness, line.number)[0]
    if (!row || row.termsTruncated) return null
    const part = from === to ? atCaret(row, line, head) : selection
    if (!part || (part.from === current.from && part.to === current.to)) return null
    const sample = resolveSample(row, part)
    if (!sample || (from === to && !sample.write && sample.role !== 'write')) return null
    if (site && sample.write?.site === site) return null
    const text = doc.sliceString(part.from, part.to)
    if (!text || isNumericLiteral(text)) return null
    return { line: line.number, from: part.from, to: part.to, text }
}
export function followPlay(field, play) {
    const { watching, following, phase, witness, visits, glance, timed } = field.state
    if (phase !== 'active' || (!watching && !following && !glance)) return
    const live = glance && timed && (play?.phase === 'running' || (following && play?.phase === 'finished'))
    if (!watching && !live && play?.phase !== 'paused') return field.clear()
    if (!following && (!play || play.admittedSource !== witness.experiment?.source)) {
        if (!watching) return field.clear()
        return
    }
    if (!following && glance && (!timed || !['paused', 'running'].includes(play.phase))) return
    const evidence = playbackEvidence(field.state, play)
    if (evidence.held) return
    const confirmed = evidence.adopt
    if (!watching && !confirmed) return field.clear()
    const nextKey = confirmed ? play?.key ?? null : null
    const preferred = confirmed ? pausedTie(field.state, play) : null
    const index = confirmed ? encounterIndex(visits, play.tMs, preferred) : -1
    if (field.state.family || !following || field.state.visitIndex !== index ||
        field.state.followKey !== nextKey)
        return field.follow(index, confirmed ? play : null)
}

const reusable = witness => witness.experiment.kind === 'detached' && witness.experiment.standalone

export function createTermFocus() {
    const recordings = new WeakMap()
    function record(doc, revision) {
        const cached = recordings.get(doc)
        if (cached?.revision === revision) return cached
        const entry = { revision, witness: recordTerms(doc.toString()) }
        recordings.set(doc, entry)
        return entry
    }

    focus.cached = (doc, revision) => recordings.get(doc)?.revision === revision

    focus.binding = (field, doc, revision, handle, baseline) => {
        if (!doc || baseline.experiment?.source !== doc.toString()) return null
        const witness = reusable(baseline) ? baseline : record(doc, revision).witness
        if (!witness || witness.truncated || witness.filtered) return null
        const row = sightingsAtLine(witness, handle.handleLine)[0]
        if (!row?.nameRange || row.termsTruncated) return null
        const part = row.terms?.find(t => t.argument && t.from <= handle.handleFrom && t.to >= handle.handleTo)
        if (!part) return null
        const { from, to } = part
        const term = Object.freeze({ from, to, text: doc.sliceString(from, to) })
        return field.attend(witness, row.line, handle.handleTo, revision, term) ? term : null
    }

    focus.edit = (field, before, doc, revision, changes, schedule, evidence = null) => {
        const state = field.state
        if (!state.term || !before || !doc || !changes?.desc || state.docRevision + 1 !== revision) return false
        if (!keepsAttention(state)) return false
        if (before.sliceString && (before.length !== changes.length || !changes.apply(before).eq(doc))) return false
        const source = before.toString(), next = doc.toString()
        const held = mapQuestion(state, source, next, changes, evidence?.baseline)
        if (!held) return false
        const { question, term, line } = held
        const at = state.visitIndex < 0 ? null : state.visitIndex
        const preview = evidence?.witness
        if (at != null && preview?.experiment?.source === next) {
            const witness = reusable(preview) ? preview : record(doc, revision).witness
            const result = answer(state, source, next, changes, () => witness)
            if (result?.rows) {
                recordings.set(doc, { revision, witness })
                return field.inspectWitness(witness, line, revision, term, result.rows[at], question)
            }
        }
        field.showSeries(held, revision, at, question)
        if (term.text) schedule(() => {
            const current = field.state
            if (current.question !== question || current.phase !== 'holding') return
            const fresh = current.caller ? null : record(doc, revision).witness
            const index = current.visitIndex
            const family = question.base.family
            const result = index != null && answer(current, next, next, null, () => fresh)
            if (field.state !== current) return
            if (result?.caller) field.showSeries(result, revision, index, question)
            else if (result) field.inspectWitness(fresh, line, revision, term, result.rows[index], question)
            else if (current.watching && fresh) field.rewatch(fresh, line, revision, term, family)
        })
        return true
    }
    focus.rest = (field, site, revision, play = null) => {
        const { doc, head, context } = site
        if (play && (play.admittedSource !== doc.toString() || !doc.line(context.line).text.trim() || !playbackEligible(play))) return false
        const witness = record(doc, revision).witness
        if (!witness) return false
        if (play && !canAskPlayback(witness, play)) return false
        const row = sightingsAtLine(witness, context.line)[0]
        const command = context.kind === 'statement' && site.form?.slots.length === 1
        if (!command && ruleInlet(row, head))
            return field.attend(witness, context.line, head, revision, null, play)
        if (row?.invocation || site.form?.id === 'def' || trialSite(doc.line(context.line)))
            return field.attend(witness, context.line, head, revision, null, play)
        if (!row || row.termsTruncated) return false
        const line = doc.line(context.line)
        const part = row.terms?.find(t => t.argument && t.to === head) ?? atCaret(row, line, head)
        if (!part) return false
        if (!command && part.write?.site) return field.attend(witness, context.line, head, revision, null, play)
        const { from, to } = part
        const text = doc.sliceString(from, to)
        if (!command && part.argument && !row.nameRange && isNumericLiteral(text)) return false
        return field.attend(witness, context.line, head, revision, Object.freeze({ from, to, text }), play)
    }
    return focus

    function focus(field, doc, selection, revision, play = null) {
        const { from, to, head } = selection
        const line = doc.lineAt(head)
        const { phase, term: prior, witness, selectedSighting, visitIndex, caller, watching, following } = field.state
        if (watching) {
            if (!following && from === to && field.state.family && field.state.docRevision === revision &&
                line.number === field.state.family.site.line) field.switchParameter(head)
            return
        }
        const active = phase === 'active'
        const inside = prior && !field.state.glance && field.state.docRevision === revision && phase !== 'stale' &&
            from >= prior.from && to <= prior.to
        const pausedShape = play?.phase === 'paused' && typeof play.admittedSource === 'string' &&
            doc.toString() === play.admittedSource && line.text.trim().length > 0 && playbackEligible(play)
        const pausedWitness = pausedShape ? record(doc, revision).witness : null
        const paused = pausedWitness != null && canAdoptPlayback(pausedWitness, play)
        if (paused && from === to && !trialSite(line)) {
            const w = pausedWitness
            const sameRows = following && !field.state.family && field.state.line === line.number && witness === w
            const rows = sameRows ? field.state.visits : sightingsAtLine(w, line.number)
            const preferred = pausedTie(field.state, play, sameRows)
            const index = encounterIndex(rows, play.tMs, preferred)
            const part = atCaret(rows[index], line, head)
            if (!part) {
                field.clear()
                if (rows[index]?.nodeType === 'Define') return field.attend(w, line.number, head, revision, null, play)
                return
            }
            if (following && prior?.from === part.from && prior.to === part.to) return field.follow(index, play)
            const term = Object.freeze({ from: part.from, to: part.to, text: doc.sliceString(part.from, part.to) })
            return field.inspectWitness(w, line.number, revision, term, rows[index], null, play)
        }
        if (inside && (from === to || (!paused && from === prior.from && to === prior.to))) return
        const cached = recordings.get(doc)
        if (cached && (from === to || cached.line !== line.number)) cached.anchor = null
        if (from === to) {
            if (active && !prior) return field.focusLine(line.number)
            const leaving = active && !following && field.state.docRevision === revision && field.state.line !== line.number
            return field.clear({ exhale: leaving })
        }
        if (from < line.from || to > line.to || to - from > 256) return field.clear()
        const raw = doc.sliceString(from, to), text = raw.trim()
        if (!text) return field.clear()
        if (!line.text.slice(0, from - line.from).trim()) {
            if (text !== 'loop') return field.clear()
            const w = record(doc, revision).witness
            if (!w || !loopVisits(w, line.number)?.length) return field.clear()
            return field.inspectWitness(w, line.number, revision)
        }
        const start = from + raw.indexOf(text)
        const term = Object.freeze({ from: start, to: start + text.length, text })
        const retain = caller && field.state.line === line.number && field.state.docRevision === revision
        const trial = functionTrial(line, term, retain ? { caller } : null)
        if (trial) return field.showSeries(trial, revision, retain ? visitIndex : 0)
        if (inside && !resolveSample(selectedSighting, term)) return
        if (trialSite(line)) return field.clear()
        if (play) {
            const w = record(doc, revision).witness
            if (w && readsFacet(sightingsAtLine(w, line.number)[0], term) && w.sightings.some(row => row.atMs > 0)) {
                if (!canAskPlayback(w, play)) return field.clear()
                if (play.phase === 'running') {
                    if (active) field.clear()
                    return field.attend(w, line.number, head, revision, term, play)
                }
            }
        }
        if (active && !paused && !following) {
            field.focusLine(line.number, term)
            if (field.state.phase === 'idle')
                recordings.set(doc, { revision, witness, line: line.number, anchor: selectedSighting })
            return
        }
        const recorded = record(doc, revision)
        if (!recorded.witness) return field.clear()
        let anchor = recorded.anchor ?? null
        if (paused) {
            const rows = sightingsAtLine(recorded.witness, line.number)
            anchor = rows[encounterIndex(rows, play.tMs)]
            if (!resolveSample(anchor, term)) return field.clear()
        }
        if (!field.inspectWitness(recorded.witness, line.number, revision, term, anchor, null, paused ? play : null)) field.clear()
    }
}
