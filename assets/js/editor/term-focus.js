import { evaluateCandidate } from '../turtling/detached_eval.js'
import { encounterIndex, loopVisits, matchesPlayback, sightingsAtLine } from '../turtling/witness.js'
import { functionTrial, trialSite } from './function-trial.js'
import { canKeepWatch, resolveSample } from './witness-field.js'

export const termInspection = Object.freeze({ witnessOnly: true, witness: Object.freeze({ maxSightings: 4096, terms: true }) })

function atCaret(row, line, head) {
    if (!row || row.line !== line.number || row.termsTruncated) return null
    const samples = row.terms ?? []
    const name = row.nameRange
    if (name && head >= name.from && head <= name.to && Number.isFinite(row.scalar)) return name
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

function canRead(play) {
    return play?.authorized === true && play.alone !== false && play.caughtUp !== false &&
        (play.phase === 'paused' ? play.canScrub : play.phase === 'running' || play.phase === 'finished')
}

export function followPlay(field, play) {
    const { watching, following, phase, witness, visits } = field.state
    if (phase !== 'active' || (!watching && !following)) return
    if (!watching && play?.phase !== 'paused') return field.clear()
    if (!following && (!play || play.admittedSource !== witness.experiment?.source)) return
    if (play?.caughtUp === false && canKeepWatch(field.state, play)) return
    const index = canRead(play) && matchesPlayback(witness, play) ? encounterIndex(visits, play.tMs) : -1
    if (!following || field.state.visitIndex !== index || (index >= 0 && field.state.followKey !== play.key))
        return field.follow(index, play)
}

export function createTermFocus() {
    const recordings = new WeakMap()
    function record(doc, revision) {
        const cached = recordings.get(doc)
        if (cached?.revision === revision) return cached
        const result = evaluateCandidate(doc.toString(), termInspection)
        const entry = { revision, witness: result.status === 'ready' ? result.witness : null }
        recordings.set(doc, entry)
        return entry
    }

    return function focus(field, doc, selection, revision, play = null) {
        const { from, to, head } = selection
        const line = doc.lineAt(head)
        const { phase, term: prior, witness, selectedSighting, visitIndex, caller, watching, following } = field.state
        if (watching) return
        const active = phase === 'active'
        const inside = prior && field.state.docRevision === revision && phase !== 'stale' &&
            from >= prior.from && to <= prior.to
        const paused = play?.phase === 'paused' && canRead(play) && typeof play.admittedSource === 'string'
        if (paused && from === to && !trialSite(line)) {
            if (!line.text.trim() || doc.toString() !== play.admittedSource) return field.clear()
            const w = record(doc, revision).witness
            if (!matchesPlayback(w, play)) return field.clear()
            const rows = following && field.state.line === line.number && witness === w
                ? field.state.visits : sightingsAtLine(w, line.number)
            const index = encounterIndex(rows, play.tMs)
            const part = atCaret(rows[index], line, head)
            if (!part) return field.clear()
            if (following && prior?.from === part.from && prior.to === part.to) return field.follow(index, play)
            const term = Object.freeze({ from: part.from, to: part.to, text: doc.sliceString(part.from, part.to) })
            return field.inspectWitness(w, line.number, revision, term, rows[index], null, play)
        }
        if (inside && (from === to || (!paused && from === prior.from && to === prior.to))) return
        const cached = recordings.get(doc)
        if (cached && (from === to || cached.line !== line.number)) cached.anchor = null
        if (from === to) {
            if (active && !prior) return field.focusLine(line.number)
            return field.clear()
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
        if (active && !paused && !following) {
            field.focusLine(line.number, term)
            if (field.state.phase === 'idle')
                recordings.set(doc, { revision, witness, line: line.number, anchor: selectedSighting })
            return
        }
        const recorded = record(doc, revision)
        if (!recorded.witness) return field.clear()
        let anchor = recorded.anchor ?? null
        const linked = paused && matchesPlayback(recorded.witness, play)
        if (linked) {
            const rows = sightingsAtLine(recorded.witness, line.number)
            anchor = rows[encounterIndex(rows, play.tMs)]
            if (!resolveSample(anchor, term)) return field.clear()
        }
        if (!field.inspectWitness(recorded.witness, line.number, revision, term, anchor, null, linked ? play : null)) field.clear()
    }
}
