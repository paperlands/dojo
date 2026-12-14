import {
    collectSightingSwatches,
    colorSwatchOf,
    formatSightingLabel,
    nearestSighting,
    nearestSightingProjected,
    directVisits,
    loopVisits,
    matchesPlayback,
    originOf,
    relatedVisit,
    visitMovements,
    sightingsAtLine,
    summarizeVisits,
} from '../turtling/witness.js'
import { seriesReading } from './series-reading.js'

const NONE = Object.freeze([])

const IDLE = Object.freeze({
    phase: 'idle',
    witness: null,
    basisDigest: null,
    docRevision: null,
    line: null,
    visits: NONE,
    visitIndex: null,
    selectedSighting: null,
    term: null,
    values: NONE,
    tieSeqs: NONE,
    summary: null,
    staleReason: null,
})

const REPLY = (state, effects = [], consumed = false) => Object.freeze({
    state,
    effects: Object.freeze(effects),
    consumed,
})

const effect = (type, extra = null) => Object.freeze(extra == null ? { type } : { ...extra, type })

export const initialWitnessField = () => IDLE

const validWitness = witness =>
    witness != null && Array.isArray(witness.sightings) &&
    typeof witness.basisDigest === 'string' && witness.basisDigest.length > 0

const validLine = line => Number.isSafeInteger(line) && line >= 1

export function resolveSample(sighting, term) {
    if (!sighting || !term) return null
    const read = sighting.terms?.find(t => t.from === term.from && t.to === term.to)
    if (read) return { role: 'read', slot: read.slot, from: read.from, to: read.to, value: read.value, write: read.write ?? null }
    const target = sighting.nameRange
    if (target && target.from === term.from && target.to === term.to && Number.isFinite(sighting.scalar)) {
        return {
            role: 'write',
            name: target.name,
            from: target.from,
            to: target.to,
            value: sighting.scalar,
            previous: sighting.previous,
            write: null,
        }
    }
    return null
}

export function readingsOf(visits, line, term) {
    if (term) return Object.freeze(visits.map(s => resolveSample(s, term)?.value ?? null))
    if (line === visits[0]?.turn?.line) return NONE
    return Object.freeze(visits.map(s => s.scalar ?? null))
}

const loaded = (base, witness, line, term = null) => {
    const visits = loopVisits(witness, line) ?? sightingsAtLine(witness, line)
    const selected = relatedVisit(visits, base.selectedSighting) ?? visits[0] ?? null
    const values = readingsOf(visits, line, term)
    return Object.freeze({
        ...base,
        question: null,
        phase: 'active',
        witness,
        basisDigest: witness.basisDigest,
        line,
        visits,
        term, values,
        visitIndex: selected ? visits.indexOf(selected) : null,
        selectedSighting: selected,
        tieSeqs: NONE,
        summary: summarizeVisits(visits, line),
        staleReason: null,
    })
}

function focusSighting(state, sighting, tieSeqs = NONE) {
    const index = state.visits.indexOf(sighting)
    if (index < 0 && sighting.nodeType === 'Loop') {
        const next = loaded({ ...state, selectedSighting: sighting }, state.witness, sighting.line)
        return REPLY(next, [effect('revealLine', { line: next.line })], true)
    }
    const sameSite = index >= 0
    const line = sameSite ? state.line : sighting.line
    const visits = sameSite ? state.visits : sightingsAtLine(state.witness, line)
    const next = Object.freeze({
        ...state,
        line,
        visits,
        term: sameSite ? state.term : null,
        question: sameSite ? state.question : null,
        values: sameSite ? state.values : readingsOf(visits, sighting.line, null),
        visitIndex: sameSite ? index : visits.indexOf(sighting),
        selectedSighting: sighting,
        tieSeqs,
        summary: sameSite ? state.summary : summarizeVisits(visits, line),
        staleReason: null,
    })
    return REPLY(next, sameSite && state.term ? [] : [effect('revealLine', { line })], true)
}

function cycleMatches(state, matches) {
    const at = state.selectedSighting == null
        ? -1
        : matches.findIndex(entry => entry.seq === state.selectedSighting.seq)
    const sighting = matches[(at + 1) % matches.length]
    const tieSeqs = Object.freeze(matches.map(entry => entry.seq))
    return focusSighting(state, sighting, tieSeqs)
}

function inspect(state, event) {
    if (!validWitness(event.witness)) return REPLY(state, [], false)
    if (!validLine(event.line)) return REPLY(state, [], false)
    const docRevision = Number.isInteger(event.docRevision) ? event.docRevision : null
    const next = loaded({ ...IDLE, docRevision, selectedSighting: event.anchor }, event.witness, event.line, event.term)
    if (event.term && !next.values.some(Number.isFinite)) return REPLY(state, [], false)
    return REPLY(Object.freeze({ ...next, question: event.question ?? null,
        watching: event.question?.watching ?? false, following: !!event.following,
        followKey: event.playKey ?? null }), [], true)
}

export function canKeepWatch(state, play) {
    const at = state.selectedSighting?.atMs
    return state.watching && state.following && play?.phase === 'running' &&
        state.followKey != null && state.followKey === play.key &&
        Number.isFinite(at) && at <= play.tMs && matchesPlayback(state.witness, play)
}

function focusLine(state, event) {
    if (state.phase !== 'active' || !validLine(event.line)) return REPLY(state, [], false)
    if (event.line === state.line && state.term?.from === event.term?.from && state.term?.to === event.term?.to)
        return REPLY(state, [], false)
    const next = loaded(state, state.witness, event.line, event.term)
    if (event.term && !next.values.some(Number.isFinite)) return clear(state)
    return REPLY(next, [], true)
}

function showSeries(state, { series, docRevision, visitIndex, question }) {
    const { line, term, values, caller, holding } = series
    if (!validLine(line) || !term || !values?.length || !Number.isInteger(visitIndex) ||
        visitIndex < 0 || visitIndex >= values.length ||
        (holding ? !question : caller?.domain?.length !== values.length)) return REPLY(state)
    return REPLY(Object.freeze({
        ...IDLE, phase: holding ? 'holding' : 'trial',
        docRevision, line, term, values, caller, visitIndex, question,
        watching: question?.watching ?? false,
    }), [], true)
}
function stepVisit(state, event) {
    if (!['active', 'trial', 'holding'].includes(state.phase)) return REPLY(state)
    const count = state.phase === 'active' ? state.visits.length : state.values.length
    if (!count) return REPLY(state)
    const delta = Number.isInteger(event.delta) ? event.delta : 0
    if (delta === 0) return REPLY(state, [], false)
    const index = ((state.visitIndex ?? 0) + delta % count + count) % count
    const next = Object.freeze({
        ...state,
        visitIndex: index,
        selectedSighting: state.visits[index] ?? null,
        tieSeqs: NONE,
    })
    return REPLY(next, [], true)
}

function selectVisit(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    if (!Number.isInteger(event.seq)) return REPLY(state, [], false)
    const all = state.witness?.sightings ?? NONE
    const sighting = all.find(entry => entry.seq === event.seq) ?? null
    if (sighting === null) return REPLY(state, [], false)
    return focusSighting(state, sighting)
}

function pickMatches(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    if (event.witness !== state.witness) return REPLY(state, [], false)
    if (!Array.isArray(event.seqs) || event.seqs.length === 0) return REPLY(state, [], false)
    const bySeq = new Map()
    for (const entry of state.witness.sightings) bySeq.set(entry.seq, entry)
    const seen = new Set()
    const matches = []
    for (const seq of event.seqs) {
        if (!Number.isInteger(seq) || seen.has(seq)) return REPLY(state, [], false)
        const sighting = bySeq.get(seq)
        if (!sighting) return REPLY(state, [], false)
        seen.add(seq)
        matches.push(sighting)
    }
    return cycleMatches(state, matches)
}

function pickPoint(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    const near = typeof event.project === 'function'
        ? nearestSightingProjected(state.witness, event.screenPoint, event.project, {
            ...(Number.isFinite(event.maxDistPx) ? { maxDistPx: event.maxDistPx } : {}),
            ...(Number.isFinite(event.tieEpsPx) ? { tieEpsPx: event.tieEpsPx } : {}),
        })
        : nearestSighting(state.witness, event.worldPoint, {
            ...(Number.isFinite(event.maxDist) ? { maxDist: event.maxDist } : {}),
        })
    if (near === null || near.matches.length === 0) return REPLY(state, [], false)
    return cycleMatches(state, near.matches)
}

function contextChange(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    const context = event.context ?? {}
    let reason = null
    if (Number.isInteger(context.docRevision) && state.docRevision !== null && context.docRevision !== state.docRevision) {
        reason = 'doc-changed'
    } else if ('basisDigest' in context && context.basisDigest !== undefined && context.basisDigest !== state.basisDigest) {
        reason = 'basis-drifted'
    }
    if (reason === null) return REPLY(state, [], false)
    const next = Object.freeze({ ...state, phase: 'stale', staleReason: reason })
    return REPLY(next, [], true)
}

function clear(state) {
    if (state.phase === 'idle') return REPLY(state, [], false)
    return REPLY(IDLE, [], true)
}

function compositeInputOf(witness, selected, sample) {
    if (sample?.role !== 'read' || sample.write || !selected || selected.termsTruncated || !Array.isArray(selected.terms)) {
        return null
    }
    let single = null
    for (const t of selected.terms) {
        if (t.from < sample.from || t.to > sample.to || !t.write || !Number.isFinite(t.value)) continue
        if (single === null) single = t
        else if (single.write !== t.write) return null
    }
    if (!single || typeof single.write.name !== 'string') return null
    const origin = originOf(witness, single.write)
    return origin ? Object.freeze({ name: single.write.name, value: single.value, origin }) : null
}

function matchingInput(base, index, input) {
    if (!input || !base?.term) return null
    const row = base.visits[index]
    const prior = compositeInputOf(base.witness, row, resolveSample(row, base.term))
    return prior?.name === input.name && prior.value === input.value ? input : null
}

const constantWaitCache = new WeakMap()

function isConstantUnselectedWait(witness, row, focusedLine) {
    if (row.nodeValue !== 'wait' || row.line === focusedLine) return false
    const trial = witness?.experiment
    if (!witness || witness.truncated || witness.filtered > 0) return false
    if (trial?.kind !== 'detached' || !trial.standalone || trial.ageMs !== null || trial.extent !== 'finished') return false
    let byLine = constantWaitCache.get(witness)
    if (!byLine) {
        byLine = new Map()
        constantWaitCache.set(witness, byLine)
    }
    if (byLine.has(row.line)) return byLine.get(row.line)
    const all = sightingsAtLine(witness, row.line)
    const constant = all.length > 0 && all.every(v => v.scalar === row.scalar)
    byLine.set(row.line, constant)
    return constant
}

export function projectWitnessView(state, series = null) {
    const view = projectRecording(state)
    if (!view.lens?.term) return view
    const base = state.question?.base ?? state
    const remembered = series?.ghost === base.values
    const reading = state.following && !state.selectedSighting
        ? { number: '…', holding: true }
        : seriesReading(series ?? state, state.visitIndex)
    const sharedInput = remembered && !reading.preview
        ? matchingInput(base, state.visitIndex, view.lens.compositeInput) : null
    const swatch = state.caller && colorSwatchOf((series ?? state).values[state.visitIndex])
    const swatches = swatch ? [{ ...swatch, name: state.term.text }] : view.lens.swatches
    return Object.freeze({
        lens: Object.freeze({ ...view.lens, reading, sharedInput, swatches,
            watching: state.watching, following: state.following }),
        highlight: reading.preview ? null : view.highlight,
        prior: view.highlight && remembered ? base.visits[state.visitIndex] : null,
    })
}

function projectRecording(state) {
    const field = state ?? IDLE
    if (field.phase === 'trial' || field.phase === 'holding') {
        const { phase, term, line, caller, visitIndex, values } = field
        const lens = Object.freeze({ phase, line, term, caller, visitIndex, value: values[visitIndex] })
        return Object.freeze({ highlight: null, lens })
    }
    if (field.phase === 'idle' || !field.basisDigest) {
        return Object.freeze({ highlight: null, lens: null })
    }
    const stale = field.phase === 'stale'
    const selected = stale ? null : field.selectedSighting
    const turn = selected?.turn
    const rows = field.term ? NONE : turn ? directVisits(field.witness, turn) : selected ? [selected] : []
    const showTurn = turn && (field.line === turn.line || (!field.term && ['fn', 'func'].includes(selected.nodeValue)))
    const scope = showTurn ? turn : selected?.invocation
    const moves = scope ? visitMovements(field.witness, scope) : NONE
    const highlight = !stale && field.selectedSighting
        ? Object.freeze({
            sighting: field.selectedSighting,
            moves: Object.freeze(moves),
            basisDigest: field.basisDigest,
        })
        : null
    const sample = field.term ? resolveSample(selected, field.term) : null
    const compositeInput = stale ? null : compositeInputOf(field.witness, selected, sample)
    const scalarRows = rows.filter(s => Number.isFinite(s.scalar))
    const visibleReadings = scalarRows.length > 1
        ? scalarRows.filter(s => !isConstantUnselectedWait(field.witness, s, field.line))
        : scalarRows
    const lens = Object.freeze({
        line: field.line,
        visitIndex: field.visitIndex,
        visitCount: field.visits.length,
        label: stale ? '' : formatSightingLabel(field.selectedSighting),
        readings: Object.freeze(visibleReadings.length > 0 ? visibleReadings : scalarRows),
        turn: turn ?? null,
        turnCount: turn && !turn.parent && !field.witness.truncated && !field.witness.filtered
            ? loopVisits(field.witness, turn.line)?.length : null,
        term: stale ? null : field.term,
        value: stale ? null : field.values?.[field.visitIndex] ?? null,
        previous: stale ? null : (sample?.role === 'write' ? sample.previous : null),
        supplier: originOf(field.witness, sample?.write),
        compositeInput,
        launchedBy: originOf(field.witness, selected?.owner?.launchedBy),
        termsTruncated: selected?.termsTruncated === true,
        basisDigest: field.basisDigest,
        liveBasisDigest: stale ? null : field.basisDigest,
        stale,
        minDepth: field.summary?.minDepth ?? null,
        maxDepth: field.summary?.maxDepth ?? null,
        tieCount: field.tieSeqs.length,
        truncated: field.witness?.truncated === true,
        filtered: field.witness?.filtered > 0,
        omittedCount: stale ? 0 : (field.selectedSighting?.omittedVars?.length ?? 0),
        swatches: stale ? NONE : collectSightingSwatches(field.selectedSighting),
    })
    return Object.freeze({ highlight, lens })
}

export function stepWitness(state, event) {
    const field = state ?? IDLE
    const type = event?.type
    if (type === 'watch') {
        if (!field.term || field.phase === 'stale' || event.term !== field.term) return REPLY(field)
        if (field.watching) return clear(field)
        if (field.phase === 'holding') return REPLY(field)
        return REPLY(Object.freeze({ ...field, watching: true }), [], true)
    }
    if (type === 'follow') {
        if (field.phase !== 'active' || !field.term) return REPLY(field)
        const index = event.index
        if (!Number.isInteger(index) || index < -1 || index >= field.visits.length) return REPLY(field)
        const followKey = index >= 0 ? event.playKey ?? null : null
        if (field.following && field.visitIndex === index && field.followKey === followKey) return REPLY(field)
        if (index < 0 && !field.watching) return clear(field)
        return REPLY(Object.freeze({ ...field, following: true, followKey, visitIndex: index,
            selectedSighting: field.visits[index] ?? null, tieSeqs: NONE }), [], true)
    }
    if (type === 'inspect') return inspect(field, event)
    if (type === 'series') return showSeries(field, event)
    if (type === 'focusLine') return focusLine(field, event)
    if (type === 'stepVisit') return stepVisit(field, event)
    if (type === 'selectVisit') return selectVisit(field, event)
    if (type === 'pickMatches') return pickMatches(field, event)
    if (type === 'pickPoint') return pickPoint(field, event)
    if (type === 'contextChange') return contextChange(field, event)
    if (type === 'clear') return clear(field)
    return REPLY(field, [], false)
}
