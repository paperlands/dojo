import {
    collectSightingSwatches,
    colorSwatchOf,
    formatSightingLabel,
    nearestSighting,
    nearestSightingProjected,
    directVisits,
    loopVisits,
    matchesPlayback,
    encounterIndex,
    originOf,
    readersOf,
    relatedVisit,
    visitMovements,
    sightingsAtLine,
    summarizeVisits,
} from '../turtling/witness.js'
import { observeVisit, seriesReading, sameReading, singleReading } from './series-reading.js'
import { finiteScalar, isNumericLiteral } from '../turtling/mafs/number.js'
import { familyAt, projectFamily } from './parameter-passage.js'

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
    if (target && target.from === term.from && target.to === term.to && finiteScalar(sighting.scalar)) {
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

const loaded = (base, witness, line, term = null, series = null) => {
    const visits = series?.visits ?? loopVisits(witness, line) ?? sightingsAtLine(witness, line)
    const selected = series ? visits[series.visitIndex] ?? null : relatedVisit(visits, base.selectedSighting) ?? visits[0] ?? null
    const values = series?.values ?? readingsOf(visits, line, term)
    return Object.freeze({
        ...base,
        question: null, family: series?.family ?? null, glance: false, overviewAt: null,
        phase: 'active',
        witness,
        basisDigest: witness.basisDigest,
        line,
        visits,
        term: series?.term ?? term, values,
        output: series ? null : enclosingValues(visits, term),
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
        output: sameSite ? state.output : null,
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
    const rewatch = event.type === 'rewatch'
    const glance = rewatch || event.type === 'attend'
    if (rewatch ? !state.watching : glance && state.phase !== 'idle') return REPLY(state)
    const { witness, line, term, play } = event
    const series = glance && !term ? familyAt(witness, line, event.head) : null
    if (glance && !term && !series) return REPLY(state)
    if (rewatch && series && (series.term.from !== state.term.from || series.term.to !== state.term.to ||
        series.term.label !== state.question?.base.term.label)) return REPLY(state)
    const next = loaded({ ...IDLE, docRevision, selectedSighting: event.anchor }, witness, line, term, series)
    if (term && !next.values.some(finiteScalar)) return REPLY(state)
    if (glance) {
        if (play && !matchesPlayback(witness, play)) return REPLY(state)
        const timed = witness.sightings.some(row => row.atMs > 0)
        const overview = next.visits.length > 1
        const attention = Object.freeze({ ...next, glance, timed, watching: rewatch, following: false,
            overviewAt: overview ? event.head : null,
            visitIndex: overview ? null : next.visitIndex, selectedSighting: overview ? null : next.selectedSighting })
        if (play?.phase === 'running' && (!timed || !overview)) return REPLY(state)
        if (!play || !timed) return REPLY(attention, [], true)
        return follow(attention, encounterIndex(next.visits, play.tMs), play.key, play.tMs)
    }
    return REPLY(Object.freeze({ ...next, question: event.question ?? null,
        watching: event.question?.watching ?? false, following: !!event.following,
        followKey: event.playKey ?? null }), [], true)
}

function follow(state, index, key, tMs) {
    if (state.phase !== 'active' || !state.term) return REPLY(state)
    if (!Number.isInteger(index) || index < -1 || index >= state.visits.length) return REPLY(state)
    if (index < 0 && !state.watching && !state.glance) return clear(state)
    const followKey = index >= 0 ? key ?? null : null
    const moves = state.family?.members[index]?.moves
    const reached = moves ? encounterIndex(moves, tMs) + 1 : null
    if (state.following && state.visitIndex === index && state.followKey === followKey && state.reached === reached)
        return REPLY(state)
    return REPLY(Object.freeze({ ...state, following: true, followKey, reached, visitIndex: index,
        selectedSighting: state.visits[index] ?? null, tieSeqs: NONE }), [], true)
}

export function canKeepWatch(state, play) {
    const at = state.selectedSighting?.atMs
    return (state.watching || state.glance) && state.following && play?.phase === 'running' &&
        state.followKey != null && state.followKey === play.key &&
        Number.isFinite(at) && at <= play.tMs && matchesPlayback(state.witness, play)
}

function focusLine(state, event) {
    if (state.phase !== 'active' || !validLine(event.line)) return REPLY(state, [], false)
    if (!state.glance && event.line === state.line && state.term?.from === event.term?.from && state.term?.to === event.term?.to)
        return REPLY(state, [], false)
    const next = loaded(state, state.witness, event.line, event.term)
    if (event.term && !next.values.some(finiteScalar)) return clear(state)
    return REPLY(next, [], true)
}

function showSeries(state, { series, docRevision, visitIndex, question }) {
    const { line, term, values, caller, holding } = series
    const overview = holding && question?.watching && visitIndex === null
    if (!validLine(line) || !term || !values?.length ||
        (!overview && (!Number.isInteger(visitIndex) || visitIndex < 0 || visitIndex >= values.length)) ||
        (holding ? !question : caller?.domain?.length !== values.length)) return REPLY(state)
    return REPLY(Object.freeze({
        ...IDLE, phase: holding ? 'holding' : 'trial',
        docRevision, line, term, values, caller, visitIndex, question,
        watching: question?.watching ?? false,
    }), [], true)
}
function stepVisit(state, event) {
    if (state.following || !['active', 'trial', 'holding'].includes(state.phase)) return REPLY(state)
    const count = state.phase === 'active' ? state.visits.length : state.values.length
    if (!count) return REPLY(state)
    const delta = Number.isInteger(event.delta) ? event.delta : 0
    const grip = event.grip
    if (grip && (grip.term !== state.term || !state.term || grip.visitCount !== count)) return REPLY(state)
    const origin = grip ? grip.visitIndex : state.visitIndex
    if (delta === 0) return grip ? chooseVisit(state, origin) : REPLY(state)
    const start = origin ?? (delta > 0 ? -1 : count)
    const index = grip ? Math.max(0, Math.min(count - 1, start + delta))
        : (start + delta % count + count) % count
    if (grip && index === state.visitIndex) return REPLY(state, [], true)
    return chooseVisit(state, index)
}

function chooseVisit(state, index, watching = state.watching) {
    if (state.following) return REPLY(state)
    const next = Object.freeze({
        ...state,
        visitIndex: index,
        watching,
        selectedSighting: state.visits[index] ?? null,
        tieSeqs: NONE,
    })
    return REPLY(next, [], true)
}

function selectVisit(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    if (!Number.isInteger(event.seq)) return REPLY(state, [], false)
    if (state.family) return pickMatches(state, { witness: state.family.ink, seqs: [event.seq] })
    const all = state.witness?.sightings ?? NONE
    const sighting = all.find(entry => entry.seq === event.seq) ?? null
    if (sighting === null) return REPLY(state, [], false)
    return focusSighting(state, sighting)
}

function pickMatches(state, event) {
    if (state.family) {
        if (event.witness !== state.family.ink || !Array.isArray(event.seqs)) return REPLY(state)
        const indices = [...new Set(event.seqs.map(state.family.indexOf))]
        if (!indices.length || indices.includes(undefined)) return REPLY(state)
        const next = indices[(indices.indexOf(state.visitIndex) + 1) % indices.length]
        return chooseVisit(state, next)
    }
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
    const witness = state.family?.ink ?? state.witness
    const near = typeof event.project === 'function'
        ? nearestSightingProjected(witness, event.screenPoint, event.project, {
            ...(Number.isFinite(event.maxDistPx) ? { maxDistPx: event.maxDistPx } : {}),
            ...(Number.isFinite(event.tieEpsPx) ? { tieEpsPx: event.tieEpsPx } : {}),
        })
        : nearestSighting(witness, event.worldPoint, {
            ...(Number.isFinite(event.maxDist) ? { maxDist: event.maxDist } : {}),
        })
    if (near === null || near.matches.length === 0) return REPLY(state, [], false)
    if (state.family) return pickMatches(state, { witness, seqs: near.matches.map(s => s.seq) })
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
    if (state.glance) return clear(state)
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
        if (t.from < sample.from || t.to > sample.to || !t.write || !finiteScalar(t.value)) continue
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
    return prior?.name === input.name && sameReading(prior.value, input.value) ? input : null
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
    const constant = all.length > 0 && all.every(v => sameReading(v.scalar, row.scalar))
    byLine.set(row.line, constant)
    return constant
}

function enclosingArgument(row, term) {
    if (row?.nodeType !== 'Call' || row.invocation || row.termsTruncated) return null
    const input = row.terms?.find(t => t.from === term.from && t.to === term.to)
    if (!input || input.argument) return null
    return row.terms.find(t => t.argument && t.slot === input.slot &&
        t.from <= term.from && t.to >= term.to)
}

export function enclosingValues(rows, term) {
    if (!rows?.length || !isNumericLiteral(term?.text)) return null
    const values = rows.map(row => enclosingArgument(row, term)?.value)
    return values.every(finiteScalar) ? Object.freeze(values) : null
}

function selectedWrite(sighting, term) {
    if (!sighting?.nameRange || sighting.termsTruncated) return null
    const write = sighting.writes?.[0]
    if (!write) return null
    const selected = span => span.from === term.from && span.to === term.to
    if (selected(sighting.nameRange)) return write
    return sighting.terms?.some(t => t.argument && t.slot === write.slot && selected(t)) ? write : null
}

function directUses(state, source, output) {
    if (!source || state.family || state.following || state.question?.onTime) return null
    const { witness, visits, term, back } = source
    const index = state.visitIndex
    const row = visits?.[index ?? 0]
    if (!row?.nameRange) return null
    const target = output ? enclosingArgument(row, term) : term
    const write = target && selectedWrite(row, target)
    if (!write) return null
    if (index != null) {
        const moves = readersOf(witness, write).filter(r => r.line !== row.line)
        return { write, moves, matches: read => read.write === write, back }
    }
    const writes = new Set(visits.map(r => selectedWrite(r, target)))
    writes.delete(null)
    const matches = read => writes.has(read.write)
    const moves = witness.sightings.filter(r => r.line !== row.line && !r.termsTruncated && r.terms?.some(matches))
    return { matches, moves, back }
}

function effectReadings(state, highlight, uses) {
    if (!highlight && !uses) return NONE
    const { family, visitIndex } = state
    const overview = visitIndex === null
    const member = family?.members[visitIndex]
    const { term, following } = state
    function matches(read) {
        if (uses) return uses.matches(read)
        if (family) return read.write && family.owns(read.write, member)
        return read.from === term.from && read.to === term.to
    }
    const results = new Map()
    const rows = uses?.moves ?? (family || overview ? highlight.moves : [state.selectedSighting])
    for (const row of rows) {
        if (row.nodeType !== 'Call' || (row.invocation && !family && !uses) || !row.terms || row.termsTruncated) continue
        const slots = new Set()
        for (const read of row.terms) if (matches(read)) slots.add(read.slot)
        for (const arg of row.terms) {
            if (!arg.argument || !slots.has(arg.slot) || (!uses && arg.from === term.from && arg.to === term.to)) continue
            const result = results.get(arg.from)
            if (!result || following) {
                const effect = { line: row.line, values: [arg.value] }
                if (uses) {
                    const reads = row.terms.filter(t => t.slot === arg.slot && matches(t))
                    const { back } = uses
                    effect.reads = back ? reads.map(t => ({ ...t, from: back.mapPos(t.from), to: back.mapPos(t.to) })) : reads
                    const turn = state.selectedSighting?.turn
                    if (turn && row.turn?.line === turn.line && row.turn.parent === turn.parent &&
                        row.turn.index !== turn.index) effect.pass = row.turn.index + 1
                }
                results.set(arg.from, effect)
            } else {
                if (uses) delete result.pass
                if (overview || !sameReading(result.values.at(-1), arg.value)) result.values.push(arg.value)
            }
        }
    }
    const effects = [...results.values()]
    if (uses || !overview || family) return effects
    return effects.filter(({ values }) => values.length !== state.values.length ||
        values.some((v, i) => !sameReading(v, state.values[i])))
}

export function projectWitnessView(state, series = null) {
    const observation = observeVisit(state, series)
    const view = state?.family ? projectFamily(state) : projectRecording(state, observation)
    if (!view.lens?.term) return view
    const base = state.question?.base ?? state
    const remembered = series?.ghost === base.values
    const output = state.watching || state.following || state.family || state.phase !== 'active' ? null
        : series?.preview ? series.output : state.output
    const reading = view.lens.starts ? { number: `${view.lens.starts.length} starts` }
        : output ? { ...seriesReading({ values: output, preview: series?.preview }, observation.index), join: '→ ' }
        : observation.reading
    const sharedInput = remembered && !reading.preview
        ? matchingInput(base, state.visitIndex, view.lens.compositeInput) : null
    const swatch = state.caller && colorSwatchOf(observation.value)
    const swatches = swatch ? [{ ...swatch, name: state.term.text }] : view.lens.swatches
    const samples = output ?? series?.values ?? state.values
    const compact = state.visitIndex == null && singleReading(samples)
    const uses = reading.holding ? null : directUses(state, reading.preview ? series?.scrub : state, output)
    const write = uses?.write
    const highlight = write && !reading.preview ? { ...view.highlight, moves: uses.moves } : view.highlight
    const hideEffects = !uses && (output || reading.preview || reading.old || view.lens.starts)
    return Object.freeze({
        lens: Object.freeze({ ...view.lens, observation, reading, sharedInput, swatches,
            resultSpan: output ? enclosingArgument(state.visits[0], state.term) : state.term,
            samples: compact || reading.preview || reading.old || reading.holding || view.lens.starts ? null : samples,
            write,
            effects: hideEffects ? NONE : effectReadings(state, highlight, uses),
            watchSource: state.watching ? state.witness : null, watching: state.watching, following: state.following }),
        highlight: reading.preview ? null : highlight,
        prior: observation.sighting && view.highlight && remembered ? base.visits[state.visitIndex] : null,
    })
}

function projectRecording(state, observation) {
    const field = state ?? IDLE
    if (field.phase === 'trial' || field.phase === 'holding') {
        const { phase, term, line, caller, visitIndex } = field
        const lens = Object.freeze({ phase, line, term, caller, visitIndex, visitCount: observation.count, value: observation.value })
        return Object.freeze({ highlight: null, lens })
    }
    if (field.phase === 'idle' || !field.basisDigest) {
        return Object.freeze({ highlight: null, lens: null })
    }
    const stale = field.phase === 'stale'
    const selected = observation?.sighting
    const turn = selected?.turn
    const rows = field.term ? NONE : turn ? directVisits(field.witness, turn) : selected ? [selected] : []
    const showTurn = turn && (field.line === turn.line || (!field.term && ['fn', 'func'].includes(selected.nodeValue)))
    const scope = showTurn ? turn : selected?.invocation
    const overview = field.glance && observation?.kind === 'overview'
    const moves = overview ? field.visits : scope ? visitMovements(field.witness, scope) : NONE
    const highlight = !stale && (overview || selected)
        ? Object.freeze({
            sighting: selected ?? null,
            moves: Object.freeze(moves),
            strokeOnly: !!(field.glance && selected?.drew && !scope),
            basisDigest: field.basisDigest,
        })
        : null
    const sample = field.term ? resolveSample(selected, field.term) : null
    const compositeInput = stale ? null : compositeInputOf(field.witness, selected, sample)
    const scalarRows = rows.filter(s => finiteScalar(s.scalar))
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
        if (field.watching) {
            if (field.following || event.head == null || event.head !== field.overviewAt) return clear(field)
            return REPLY(Object.freeze({ ...field, watching: false, visitIndex: null, selectedSighting: null, tieSeqs: NONE }), [], true)
        }
        if (field.phase === 'holding') return REPLY(field)
        return REPLY(Object.freeze({ ...field, watching: true }), [], true)
    }
    if (type === 'follow') return follow(field, event.index, event.playKey, event.tMs)
    if (type === 'inspect' || type === 'attend' || type === 'rewatch') return inspect(field, event)
    if (type === 'series') return showSeries(field, event)
    if (type === 'focusLine') return focusLine(field, event)
    if (type === 'focusVisit') {
        if (!field.term || event.term !== field.term || !['active', 'trial'].includes(field.phase) ||
            !Number.isInteger(event.index) || event.index < 0 || event.index >= field.values.length) return REPLY(field)
        return chooseVisit(field, event.index, true)
    }
    if (type === 'stepVisit') return stepVisit(field, event)
    if (type === 'selectVisit') return selectVisit(field, event)
    if (type === 'pickMatches') return pickMatches(field, event)
    if (type === 'pickPoint') return pickPoint(field, event)
    if (type === 'contextChange') return contextChange(field, event)
    if (type === 'clear') return clear(field)
    return REPLY(field, [], false)
}
