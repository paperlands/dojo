import {
    nearestSighting, nearestSightingProjected, loopVisits, encounterIndex, relatedVisit,
    sightingsAtLine, expressionVisits, stepEncounter, summarizeVisits, witnessCapped,
} from '../turtling/witness.js'
import { isTermValue } from '../turtling/mafs/value.js'
import { familyAt, switchParameter, walkOf } from './parameter-passage.js'
import { scalarPassage } from './binding-passage.js'
import { enclosingValues, readingsOf } from './term-passage.js'
import { canAskPlayback } from './playback-evidence.js'
import { gripPosition } from './visit-motion.js'

export { projectWitnessView } from './witness-projection.js'
export { enclosingValues, readingsOf, resolveSample } from './term-passage.js'
const NONE = Object.freeze([])

function position(visits, visitIndex, { walkIndex = null, tieSeqs = NONE, play = null } = {}) {
    return {
        visitIndex, selectedSighting: visits[visitIndex] ?? null, walkIndex, tieSeqs,
        following: play !== null, followKey: play?.key ?? null, reached: play?.reached ?? null,
    }
}

const IDLE = Object.freeze({
    ...position(NONE, null),
    watching: false,
    phase: 'idle',
    witness: null,
    basisDigest: null,
    docRevision: null,
    line: null,
    visits: NONE,
    term: null,
    values: NONE,
    summary: null,
    staleReason: null,
})

const decline = state => Object.freeze({ state, effects: NONE, consumed: false })
const accept = (state, effects = NONE) => Object.freeze({
    state: Object.freeze(state), effects: Object.freeze(effects), consumed: true,
})

export const initialWitnessField = () => IDLE

const validWitness = witness =>
    witness != null && witness.experiment?.kind !== 'readings' && Array.isArray(witness.sightings) &&
    typeof witness.basisDigest === 'string' && witness.basisDigest.length > 0

const validLine = line => Number.isSafeInteger(line) && line >= 1

function loaded({ witness, docRevision }, line, { term = null, series, rows, anchor, tieSeqs, play } = {}) {
    const visits = rows ?? series?.visits ?? (term ? expressionVisits(witness, line)
        : loopVisits(witness, line) ?? sightingsAtLine(witness, line))
    const index = series ? series.visitIndex
        : visits.length ? visits.indexOf(relatedVisit(visits, anchor) ?? visits[0]) : null
    const values = series?.values ?? readingsOf(visits, line, term)
    return {
        ...IDLE, docRevision,
        question: null, family: series?.family ?? null, glance: false, overviewAt: null,
        passage: series?.family ?? scalarPassage(witness, visits, term),
        phase: 'active',
        witness,
        basisDigest: witness.basisDigest,
        line,
        visits,
        term: series?.term ?? term, values,
        output: series ? null : enclosingValues(visits, term),
        ...position(visits, index, { tieSeqs, play }),
        summary: summarizeVisits(visits, line),
    }
}

function focusSighting(state, sighting, tieSeqs = NONE, direct = false) {
    if (state.following && !direct) return decline(state)
    const index = state.selectedSighting === sighting ? state.visitIndex : state.visits.indexOf(sighting)
    const line = index >= 0 ? state.line : sighting.line
    const next = index >= 0
        ? { ...state, ...position(state.visits, index, { tieSeqs }) }
        : loaded(state, line, { anchor: sighting, tieSeqs, rows: direct ? sightingsAtLine(state.witness, line) : null })
    return accept(next, next.term ? NONE : [Object.freeze({ type: 'revealLine', line })])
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
    if (!validWitness(event.witness)) return decline(state)
    if (!validLine(event.line)) return decline(state)
    const docRevision = Number.isInteger(event.docRevision) ? event.docRevision : null
    const rewatch = event.type === 'rewatch'
    const glance = rewatch || event.type === 'attend'
    if (rewatch ? !state.watching : glance && state.phase !== 'idle') return decline(state)
    const { witness, line, term, play } = event
    if (play && !canAskPlayback(witness, play)) return decline(state)
    const restoring = !!event.question?.base?.family
    let series = restoring ? familyAt(witness, line, term.from)
        : glance && !term ? familyAt(witness, line, event.head, !play && !rewatch) : null
    if (restoring) {
        if (!series || !event.anchor) return decline(state)
        const visitIndex = series.visits.indexOf(event.anchor)
        if (visitIndex < 0) return decline(state)
        series = { ...series, visitIndex }
    }
    if (glance && !term && !series) return decline(state)
    if (rewatch && series && (series.term.from !== state.term.from || series.term.to !== state.term.to ||
        series.term.label !== state.question?.base.term.label)) return decline(state)
    const next = loaded({ witness, docRevision }, series?.line ?? line, {
        term, series, anchor: event.anchor, play: event.following ? { key: event.playKey } : null,
    })
    if (term && !next.values.some(isTermValue)) return decline(state)
    if (glance) {
        const timed = witness.sightings.some(row => row.atMs > 0)
        const overview = next.visits.length > 1 && series?.visitIndex == null
        const attention = Object.freeze({
            ...next, glance, timed, watching: rewatch, rested: event.rested === true,
            ...(overview ? { ...position(next.visits, null), overviewAt: event.head } : null),
        })
        if (play?.phase === 'running' && !timed)
            return decline(state)
        if (!play || !timed) return accept(attention)
        return play?.caughtUp === false
            ? follow(attention, -1, play.key, play.tMs)
            : follow(attention, encounterIndex(next.visits, play.tMs), play.key, play.tMs)
    }
    if (!event.question) return accept(next)
    return accept({ ...next, question: event.question, watching: !!event.question.watching })
}

function follow(state, index, key, tMs) {
    if (state.phase !== 'active' || !state.term) return decline(state)
    if (!Number.isInteger(index) || index < -1 || index >= state.visits.length) return decline(state)
    if (index < 0 && !state.watching && !state.glance) return clear(state)
    const followKey = key ?? null
    const selected = state.visits[index] ?? null
    const moves = state.family?.members[index]?.moves
    let reached = moves ? encounterIndex(moves, tMs) + 1 : null
    if (reached > 0 && selected?.atMs === tMs) {
        const next = stepEncounter(state.visits, index, 1)
        if (next?.sameInstant) {
            const limitSeq = state.visits[next.index]?.seq
            if (Number.isInteger(limitSeq)) {
                while (reached > 0 && moves[reached - 1].atMs === tMs &&
                    Number.isInteger(moves[reached - 1].seq) && moves[reached - 1].seq >= limitSeq) {
                    reached--
                }
            }
        }
    }
    if (state.following && state.visitIndex === index && state.followKey === followKey && state.reached === reached)
        return decline(state)
    const play = { key: followKey, reached }
    return accept({ ...state, ...position(state.visits, index, { play }) })
}

function focusLine(state, event) {
    if (state.phase !== 'active' || !validLine(event.line)) return decline(state)
    if (!state.glance && event.line === state.line && state.term?.from === event.term?.from && state.term?.to === event.term?.to)
        return decline(state)
    const next = loaded(state, event.line, { term: event.term, anchor: state.selectedSighting })
    if (event.term && !next.values.some(isTermValue)) return clear(state)
    return accept(next)
}

function showSeries(state, { series, docRevision, visitIndex, question }) {
    const { line, term, values, caller, holding } = series
    const overview = holding && question?.watching && visitIndex === null
    if (!validLine(line) || !term || !values?.length ||
        (!overview && (!Number.isInteger(visitIndex) || visitIndex < 0 || visitIndex >= values.length)) ||
        (holding ? !question : caller?.domain?.length !== values.length)) return decline(state)
    return accept({
        ...IDLE, phase: holding ? 'holding' : 'trial',
        docRevision, line, term, values, caller, question, ...position(NONE, visitIndex),
        watching: question?.watching ?? false,
        checking: series.checking === true,
    })
}

function stepVisit(state, event) {
    if (state.following || !['active', 'trial', 'holding'].includes(state.phase)) return decline(state)
    const count = state.phase === 'active' ? state.visits.length : state.values.length
    if (!count) return decline(state)
    const delta = Number.isInteger(event.delta) ? event.delta : 0
    const grip = event.grip
    if (grip) {
        if (!state.term || grip.term !== state.term || grip.visitCount !== count) return decline(state)
        if (grip.walk && (grip.walk !== walkOf(state) || !Number.isInteger(grip.origin))) return decline(state)
        const { visitIndex, walkIndex } = gripPosition(grip, delta)
        return chooseVisit(state, visitIndex, state.watching, walkIndex)
    }
    if (!delta) return decline(state)
    const start = state.visitIndex ?? (delta > 0 ? -1 : count)
    return chooseVisit(state, (start + delta % count + count) % count)
}

function chooseVisit(state, index, watching = state.watching, walkIndex = null) {
    if (state.following) return decline(state)
    if (index === state.visitIndex && watching === state.watching &&
        walkIndex === (state.walkIndex ?? null) && !state.tieSeqs.length) return accept(state)
    return accept({ ...state, watching, ...position(state.visits, index, { walkIndex }) })
}

function selectVisit(state, event) {
    if (state.phase !== 'active') return decline(state)
    if (!Number.isInteger(event.seq)) return decline(state)
    if (event.witness != null && event.witness !== state.witness) return decline(state)
    if (state.passage && !event.direct) return pickMatches(state, { witness: state.passage.ink, seqs: [event.seq] })
    const all = state.witness?.sightings ?? NONE
    const sighting = all.find(entry => entry.seq === event.seq) ?? null
    if (sighting === null) return decline(state)
    return focusSighting(state, sighting, NONE, event.direct === true)
}

function pickMatches(state, event) {
    if (state.passage) {
        if (state.phase !== 'active' || event.witness !== state.passage.ink || !Array.isArray(event.seqs)) return decline(state)
        const indices = [...new Set(event.seqs.flatMap(state.passage.indicesOf))]
        if (!indices.length || indices.includes(undefined)) return decline(state)
        const next = indices[(indices.indexOf(state.visitIndex) + 1) % indices.length]
        return chooseVisit(state, next, true)
    }
    if (state.phase !== 'active') return decline(state)
    if (event.witness !== state.witness) return decline(state)
    if (!Array.isArray(event.seqs) || event.seqs.length === 0) return decline(state)
    const bySeq = new Map()
    for (const entry of state.witness.sightings) bySeq.set(entry.seq, entry)
    const seen = new Set()
    const matches = []
    for (const seq of event.seqs) {
        if (!Number.isInteger(seq) || seen.has(seq)) return decline(state)
        const sighting = bySeq.get(seq)
        if (!sighting) return decline(state)
        seen.add(seq)
        matches.push(sighting)
    }
    return cycleMatches(state, matches)
}

function pickPoint(state, event) {
    if (state.phase !== 'active') return decline(state)
    const witness = state.passage?.ink ?? state.witness
    const near = typeof event.project === 'function'
        ? nearestSightingProjected(witness, event.screenPoint, event.project, {
            projectSegment: event.projectSegment,
            ...(Number.isFinite(event.maxDistPx) ? { maxDistPx: event.maxDistPx } : {}),
            ...(Number.isFinite(event.tieEpsPx) ? { tieEpsPx: event.tieEpsPx } : {}),
        })
        : nearestSighting(witness, event.worldPoint, {
            ...(Number.isFinite(event.maxDist) ? { maxDist: event.maxDist } : {}),
        })
    if (near === null || near.matches.length === 0) return decline(state)
    if (state.passage) return pickMatches(state, { witness, seqs: near.matches.map(s => s.seq) })
    return cycleMatches(state, near.matches)
}

function contextChange(state, event) {
    if (state.phase !== 'active') return decline(state)
    const context = event.context ?? {}
    let reason = null
    if (Number.isInteger(context.docRevision) && state.docRevision !== null && context.docRevision !== state.docRevision) {
        reason = 'doc-changed'
    } else if ('basisDigest' in context && context.basisDigest !== undefined && context.basisDigest !== state.basisDigest) {
        reason = 'basis-drifted'
    }
    if (reason === null) return decline(state)
    if (state.glance) return clear(state)
    return accept({
        ...IDLE, phase: 'stale', staleReason: reason, line: state.line,
        docRevision: state.docRevision, basisDigest: state.basisDigest,
        truncated: witnessCapped(state.witness), filtered: state.witness.filtered > 0,
    })
}

function clear(state) {
    if (state.phase === 'idle') return decline(state)
    return accept(IDLE)
}

export function stepWitness(state, event) {
    const field = state ?? IDLE
    const type = event?.type
    if (type === 'switchParameter') {
        if (field.phase !== 'active' || field.following || !field.watching || !field.family) return decline(field)
        const series = switchParameter(field, event.head)
        if (!series) return decline(field)
        const next = loaded(field, series.family.site.line, { series })
        const step = walkOf(field)?.steps[field.walkIndex]
        const at = step && walkOf(next)?.steps.findIndex(s => s.move === step.move)
        return accept({
            ...next, watching: true, glance: field.glance, timed: field.timed, walkIndex: at >= 0 ? at : null,
        })
    }
    if (type === 'watch') {
        if (!field.term || event.term !== field.term) return decline(field)
        if (field.watching) {
            const { head } = event
            if (field.following || head == null || field.phase !== 'active') return clear(field)
            const inside = field.glance && head >= field.term.from && head <= field.term.to
            if (!inside && head !== field.overviewAt) return clear(field)
            return chooseVisit(field, field.overviewAt == null ? field.visitIndex : null, false)
        }
        if (field.phase === 'holding') return decline(field)
        return accept({ ...field, watching: true })
    }
    if (type === 'follow') return follow(field, event.index, event.playKey, event.tMs)
    if (type === 'inspect' || type === 'attend' || type === 'rewatch') return inspect(field, event)
    if (type === 'series') return showSeries(field, event)
    if (type === 'focusLine') return focusLine(field, event)
    if (type === 'focusVisit') {
        if (!field.term || event.term !== field.term || !['active', 'trial'].includes(field.phase) ||
            !Number.isInteger(event.index) || event.index < 0 || event.index >= field.values.length) return decline(field)
        return chooseVisit(field, event.index, true)
    }
    if (type === 'stepVisit') return stepVisit(field, event)
    if (type === 'selectVisit') return selectVisit(field, event)
    if (type === 'pickMatches') return pickMatches(field, event)
    if (type === 'pickPoint') return pickPoint(field, event)
    if (type === 'contextChange') return contextChange(field, event)
    if (type === 'clear') return clear(field)
    return decline(field)
}
