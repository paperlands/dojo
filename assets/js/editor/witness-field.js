import {
    collectSightingSwatches,
    formatSightingLabel,
    nearestSighting,
    nearestSightingProjected,
    sightingsAtLine,
    summarizeLine,
} from '../turtling/witness.js'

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

const loaded = (base, witness, line) => {
    const visits = sightingsAtLine(witness, line)
    const selected = visits.length > 0 ? visits[0] : null
    return Object.freeze({
        ...base,
        phase: 'active',
        witness,
        basisDigest: witness.basisDigest,
        line,
        visits,
        visitIndex: visits.length > 0 ? 0 : null,
        selectedSighting: selected,
        tieSeqs: NONE,
        summary: summarizeLine(witness, line),
        staleReason: null,
    })
}

function focusSighting(state, sighting, tieSeqs = NONE) {
    const visits = sightingsAtLine(state.witness, sighting.line)
    const index = visits.findIndex(entry => entry.seq === sighting.seq)
    const next = Object.freeze({
        ...state,
        line: sighting.line,
        visits,
        visitIndex: index >= 0 ? index : 0,
        selectedSighting: sighting,
        tieSeqs,
        summary: summarizeLine(state.witness, sighting.line),
        staleReason: null,
    })
    return REPLY(next, [effect('revealLine', { line: sighting.line })], true)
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
    const next = loaded({ ...IDLE, docRevision: Number.isInteger(event.docRevision) ? event.docRevision : null }, event.witness, event.line)
    return REPLY(next, [], true)
}

function focusLine(state, event) {
    if (state.phase !== 'active' || !validLine(event.line)) return REPLY(state, [], false)
    if (event.line === state.line) return REPLY(state, [], false)
    const next = loaded(state, state.witness, event.line)
    return REPLY(next, [], true)
}

function stepVisit(state, event) {
    if (state.phase !== 'active' || state.visits.length === 0) return REPLY(state, [], false)
    const delta = Number.isInteger(event.delta) ? event.delta : 0
    if (delta === 0) return REPLY(state, [], false)
    const count = state.visits.length
    const index = ((state.visitIndex ?? 0) + delta % count + count) % count
    const next = Object.freeze({
        ...state,
        visitIndex: index,
        selectedSighting: state.visits[index],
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

export function projectWitnessView(state) {
    const field = state ?? IDLE
    if (field.phase === 'idle' || !field.basisDigest) {
        return Object.freeze({ highlight: null, lens: null })
    }
    const stale = field.phase === 'stale'
    const highlight = !stale && field.selectedSighting
        ? Object.freeze({
            sighting: field.selectedSighting,
            basisDigest: field.basisDigest,
        })
        : null
    const lens = Object.freeze({
        line: field.line,
        visitIndex: field.visitIndex,
        visitCount: field.visits.length,
        label: stale ? '' : formatSightingLabel(field.selectedSighting),
        basisDigest: field.basisDigest,
        liveBasisDigest: stale ? null : field.basisDigest,
        stale,
        minDepth: field.summary?.minDepth ?? null,
        maxDepth: field.summary?.maxDepth ?? null,
        tieCount: field.tieSeqs.length,
        truncated: field.witness?.truncated === true,
        omittedCount: stale ? 0 : (field.selectedSighting?.omittedVars?.length ?? 0),
        swatches: stale ? NONE : collectSightingSwatches(field.selectedSighting),
    })
    return Object.freeze({ highlight, lens })
}

export function stepWitness(state, event) {
    const field = state ?? IDLE
    const type = event?.type
    if (type === 'inspect') return inspect(field, event)
    if (type === 'focusLine') return focusLine(field, event)
    if (type === 'stepVisit') return stepVisit(field, event)
    if (type === 'selectVisit') return selectVisit(field, event)
    if (type === 'pickMatches') return pickMatches(field, event)
    if (type === 'pickPoint') return pickPoint(field, event)
    if (type === 'contextChange') return contextChange(field, event)
    if (type === 'clear') return clear(field)
    return REPLY(field, [], false)
}
