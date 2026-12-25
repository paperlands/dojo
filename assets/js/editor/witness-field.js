import {
    readingSource,
    collectSightingSwatches,
    colorSwatchOf,
    formatSightingLabel,
    intervalOf,
    nearestSighting,
    nearestSightingProjected,
    directVisits,
    loopVisits,
    encounterIndex,
    originOf,
    runLabel,
    runPopulation,
    operandsOf,
    relatedVisit,
    visitMovements,
    sightingsAtLine,
    stepEncounter,
    summarizeVisits,
} from '../turtling/witness.js'
import { formatReading, observeVisit, seriesReading, sameReading, singleReading } from './series-reading.js'
import { finiteScalar, isNumericLiteral } from '../turtling/mafs/number.js'
import { familyAt, projectFamily, switchParameter, walkOf } from './parameter-passage.js'
import { bindingPassage, passageInk } from './binding-passage.js'
import { singleMovement } from './movement-reading.js'
import { canAskPlayback } from './playback-evidence.js'
import { readingFigure, readsFacet } from '../turtling/reading_figure.js'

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
    witness != null && witness.experiment?.kind !== 'readings' && Array.isArray(witness.sightings) &&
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
        passage: series?.family ?? scalarPassage(witness, visits, term),
        phase: 'active',
        witness,
        basisDigest: witness.basisDigest,
        line,
        visits,
        term: series?.term ?? term, values,
        output: series ? null : enclosingValues(visits, term),
        visitIndex: series ? series.visitIndex : selected ? visits.indexOf(selected) : null,
        selectedSighting: selected,
        tieSeqs: NONE,
        summary: summarizeVisits(visits, line),
        staleReason: null,
    })
}

function focusSighting(state, sighting, tieSeqs = NONE, direct = false) {
    const index = state.visits.indexOf(sighting)
    if (!direct && index < 0 && sighting.nodeType === 'Loop') {
        const next = loaded({ ...state, selectedSighting: sighting }, state.witness, sighting.line)
        return REPLY(next, [effect('revealLine', { line: next.line })], true)
    }
    const sameSite = index >= 0
    const line = sameSite ? state.line : sighting.line
    const visits = sameSite ? state.visits : sightingsAtLine(state.witness, line)
    const next = Object.freeze({
        ...state,
        ...(direct ? { following: false, followKey: null } : null),
        ...(direct && !sameSite
            ? { watching: false, glance: false, overviewAt: null, family: null, passage: null, walkIndex: null }
            : null),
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
    if (play && !canAskPlayback(witness, play)) return REPLY(state)
    const restoring = !!event.question?.base?.family
    const series = restoring ? familyAt(witness, line, term.from)
        : glance && !term ? familyAt(witness, line, event.head, !play && !rewatch) : null
    if (restoring) {
        if (!series || !event.anchor) return REPLY(state)
        series.visitIndex = series.visits.indexOf(event.anchor)
        if (series.visitIndex < 0) return REPLY(state)
    }
    if (glance && !term && !series) return REPLY(state)
    if (rewatch && series && (series.term.from !== state.term.from || series.term.to !== state.term.to ||
        series.term.label !== state.question?.base.term.label)) return REPLY(state)
    const next = loaded({ ...IDLE, docRevision, selectedSighting: event.anchor }, witness, series?.line ?? line, term, series)
    if (term && !next.values.some(finiteScalar)) return REPLY(state)
    if (glance) {
        const timed = witness.sightings.some(row => row.atMs > 0)
        const overview = next.visits.length > 1 && series?.visitIndex == null
        const attention = Object.freeze({ ...next, glance, timed, watching: rewatch, following: false,
            overviewAt: overview ? event.head : null,
            visitIndex: overview ? null : next.visitIndex, selectedSighting: overview ? null : next.selectedSighting })
        if (play?.phase === 'running' && (!timed || (!overview && !readsFacet(next.visits[0], term))))
            return REPLY(state)
        if (!play || !timed) return REPLY(attention, [], true)
        return play?.caughtUp === false
            ? follow(attention, -1, play.key, play.tMs)
            : follow(attention, encounterIndex(next.visits, play.tMs), play.key, play.tMs)
    }
    return REPLY(Object.freeze({ ...next, question: event.question ?? null,
        watching: event.question?.watching ?? false, following: !!event.following,
        followKey: event.playKey ?? null }), [], true)
}

function follow(state, index, key, tMs) {
    if (state.phase !== 'active' || !state.term) return REPLY(state)
    if (!Number.isInteger(index) || index < -1 || index >= state.visits.length) return REPLY(state)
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
        return REPLY(state)
    return REPLY(Object.freeze({ ...state, following: true, walkIndex: null, followKey, reached, visitIndex: index,
        selectedSighting: selected, tieSeqs: NONE }), [], true)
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
    if (grip?.walk) {
        if (grip.walk !== walkOf(state) || !Number.isInteger(grip.origin)) return REPLY(state)
        if (delta === 0 && (grip.restore || grip.entry)) return chooseVisit(state, grip.visitIndex, state.watching, grip.walkIndex)
        const steps = grip.walk.steps
        const offset = grip.entry && delta > 0 ? delta - 1 : delta
        const at = Math.max(0, Math.min(steps.length - 1, grip.origin + offset))
        return chooseVisit(state, steps[at].index, state.watching, at)
    }
    const origin = grip ? grip.visitIndex : state.visitIndex
    if (delta === 0) return grip ? chooseVisit(state, origin) : REPLY(state)
    const start = origin ?? (delta > 0 ? -1 : count)
    const index = grip ? Math.max(0, Math.min(count - 1, start + delta))
        : (start + delta % count + count) % count
    return chooseVisit(state, index)
}


function chooseVisit(state, index, watching = state.watching, walkIndex = null) {
    if (state.following) return REPLY(state)
    if (index === state.visitIndex && watching === state.watching &&
        walkIndex === (state.walkIndex ?? null) && !state.tieSeqs.length) return REPLY(state, NONE, true)
    const next = Object.freeze({
        ...state,
        visitIndex: index,
        watching,
        walkIndex,
        selectedSighting: state.visits[index] ?? null,
        tieSeqs: NONE,
    })
    return REPLY(next, [], true)
}

function selectVisit(state, event) {
    if (state.phase !== 'active') return REPLY(state, [], false)
    if (!Number.isInteger(event.seq)) return REPLY(state, [], false)
    if (event.witness != null && event.witness !== state.witness) return REPLY(state, [], false)
    if (state.passage && !event.direct) return pickMatches(state, { witness: state.passage.ink, seqs: [event.seq] })
    const all = state.witness?.sightings ?? NONE
    const sighting = all.find(entry => entry.seq === event.seq) ?? null
    if (sighting === null) return REPLY(state, [], false)
    return focusSighting(state, sighting, NONE, event.direct === true)
}

function pickMatches(state, event) {
    if (state.passage) {
        if (state.phase !== 'active' || event.witness !== state.passage.ink || !Array.isArray(event.seqs)) return REPLY(state)
        const indices = [...new Set(event.seqs.flatMap(state.passage.indicesOf))]
        if (!indices.length || indices.includes(undefined)) return REPLY(state)
        const next = indices[(indices.indexOf(state.visitIndex) + 1) % indices.length]
        return chooseVisit(state, next, true)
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
    const witness = state.passage?.ink ?? state.witness
    const near = typeof event.project === 'function'
        ? nearestSightingProjected(witness, event.screenPoint, event.project, {
            ...(Number.isFinite(event.maxDistPx) ? { maxDistPx: event.maxDistPx } : {}),
            ...(Number.isFinite(event.tieEpsPx) ? { tieEpsPx: event.tieEpsPx } : {}),
        })
        : nearestSighting(witness, event.worldPoint, {
            ...(Number.isFinite(event.maxDist) ? { maxDist: event.maxDist } : {}),
        })
    if (near === null || near.matches.length === 0) return REPLY(state, [], false)
    if (state.passage) return pickMatches(state, { witness, seqs: near.matches.map(s => s.seq) })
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
        if (t.discarded || t.from < sample.from || t.to > sample.to || !t.write || !finiteScalar(t.value)) continue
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

function scalarPassage(witness, visits, term) {
    if (!term || !selectedWrite(visits[0], term)) return null
    const bindings = visits.map(row => ({
        row, write: selectedWrite(row, term),
        term: { ...row.nameRange, value: row.scalar },
    }))
    const graph = bindingPassage(witness, bindings)
    if (!graph) return null
    const { members, owns } = graph
    return Object.freeze({ members, owns, ...passageInk(witness, members) })
}

function consequences(state, source, output) {
    if (!source || state.phase !== 'active' || state.family || state.following || state.question?.onTime) return null
    const { witness, visits, term, back } = source
    const index = state.visitIndex
    const row = visits?.[index ?? 0]
    if (!row?.nameRange) return null
    const target = output ? enclosingArgument(row, term) : term
    const passage = source.passage ?? scalarPassage(witness, visits, target)
    if (!passage) return null
    const member = passage.members[index]
    const link = i => ({ line: visits[i].line, index: i, value: visits[i].scalar })
    const moves = member?.moves ?? [...new Set(passage.members.flatMap(m => m.moves))].sort((a, b) => a.seq - b.seq)
    return {
        write: member?.write, moves, back, matches: read => passage.owns(read.write, member),
        links: !back && member ? member.children.map(link) : [],
        prior: !back && member ? member.parents.map(i => ({ ...link(i), prior: true })) : [],
        tests: !back && member ? moves.filter(r => r.condition != null) : null,
        cue: !back && member ? singleMovement(witness, moves, member) : null,
    }
}

function effectReadings(state, highlight, uses) {
    if (!highlight && !uses) return NONE
    const { family, visitIndex } = state
    const overview = visitIndex === null
    const member = family?.members[visitIndex]
    const { term, following } = state
    function matches(read) {
        if (read.discarded) return false
        if (uses) return uses.matches(read)
        if (family) return read.write && family.owns(read.write, member)
        return read.from === term.from && read.to === term.to
    }
    const results = new Map()
    if (family?.rule) {
        for (const m of member ? [member] : family.members) {
            const { row, application } = m
            if (!m.moves.length) continue
            const outer = row.terms?.find(t => t.argument && t.slot === application.slot)
            const key = outer?.from ?? row
            if (!results.has(key)) results.set(key, { line: row.line, values: [] })
            const result = results.get(key)
            result.values.push(application.value)
            if (member && outer && !sameReading(outer.value, application.value)) result.received = outer.value
        }
    }
    const rows = uses?.moves ?? (family || overview ? highlight.moves : [state.selectedSighting])
    for (const row of rows) {
        if (row?.condition != null && !row.termsTruncated) {
            const reads = operandsOf(row).filter(matches)
            if (!reads?.length) continue
            const back = uses?.back
            const key = reads[0].from
            const result = results.get(key)
            if (result && !following) result.values.push(row.condition)
            else results.set(key, { line: row.line, values: [row.condition],
                reads: back ? reads.map(t => ({ ...t, from: back.mapPos(t.from), to: back.mapPos(t.to) })) : reads })
            continue
        }
        if (row.nodeType !== 'Call' || (row.invocation && !family && !uses) || !row.terms || row.termsTruncated) continue
        const slots = new Set()
        const operands = operandsOf(row)
        for (const read of operands) if (matches(read)) slots.add(read.slot)
        for (const arg of row.terms) {
            if (!arg.argument || !slots.has(arg.slot) || (!uses && arg.from === term.from && arg.to === term.to)) continue
            const result = results.get(arg.from)
            if (!result || following) {
                const effect = { line: row.line, from: arg.from, values: [arg.value] }
                if (uses) {
                    const reads = operands.filter(t => t.slot === arg.slot && matches(t))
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
    if (series?.unaligned) return { lens: null, highlight: null }
    const observation = observeVisit(state, series)
    const trial = series?.scrub?.family
    const context = trial ? { ...state, family: trial, selectedSighting: series.scrub.visits[state.visitIndex] } : state
    const view = context?.family ? projectFamily(context, trial && series.scrub.back) : projectRecording(state, observation)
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
    const uses = reading.holding ? null : consequences(state, reading.preview ? series?.scrub : state, output)
    const write = uses?.write
    const highlight = uses && !reading.preview ? { ...view.highlight, moves: uses.moves, ...uses.cue } : view.highlight
    const hideEffects = view.lens.action || (!uses && (output || (reading.preview && !trial) ||
        (reading.old && !state.family) || view.lens.starts))
    const tetherSource = reading.preview ? series?.scrub : state
    const tetherRow = reading.preview ? tetherSource?.visits?.[observation.index] : observation.sighting
    const waitTether = !state.stale && !reading.holding
        ? waitTetherOf(tetherSource?.witness, tetherRow, { term: state.term, interactive: !reading.preview }) : null
    return Object.freeze({
        lens: Object.freeze({ ...view.lens, observation, reading, sharedInput, swatches,
            run: waitTether?.targetName && !runPopulation(state.visits).multi ? null
                : runLabel(state.witness, observation.sighting?.owner),
            waitTether,
            resultSpan: output ? enclosingArgument(state.visits[0], state.term) : state.term,
            samples: compact || reading.preview || reading.old || reading.holding || view.lens.starts ? null : samples,
            evidence: (series?.scrub?.witness ?? state.witness)?.experiment?.root,
            tests: uses?.tests ?? view.lens.tests,
            priorLinks: reading.preview ? null : uses?.prior,
            callLine: write && !reading.preview ? state.line : view.lens.callLine,
            write, links: reading.preview ? null : uses?.links ?? view.lens.links,
            effects: hideEffects ? NONE : effectReadings(context, highlight, uses),
            watchSource: state.watching ? state.witness : null, watching: state.watching, following: state.following }),
        highlight: reading.preview ? null : highlight,
        prior: observation.sighting && view.highlight && remembered ? base.visits[state.visitIndex] : null,
    })
}

function waitTetherOf(witness, sighting, { term, interactive = true } = {}) {
    if (!sighting) return null
    const source = readingSource(witness, sighting, term)
    if (source) {
        const canJump = Boolean(interactive && Number.isInteger(source.seq))
        return Object.freeze({
            kind: source.waitMs == null ? 'source' : 'blocked',
            line: sighting.line,
            targetName: source.name,
            targetLine: source.line,
            targetSeq: source.seq,
            observed: source.observed,
            spark: source.spark,
            startMs: source.startMs,
            wakeMs: source.wakeMs,
            waitMs: source.waitMs,
            interactive: canJump,
            witness: canJump ? witness : null,
        })
    }
    const span = intervalOf(sighting)
    if (span && span.durationMs > 0) {
        return Object.freeze({
            kind: span.kind,
            line: sighting.line,
            startMs: span.startMs,
            wakeMs: span.endMs,
            waitMs: span.durationMs,
            interactive: false,
            witness: null,
        })
    }
    return null
}

function lawReplaced(witness, sighting, address) {
    if (!address || !Array.isArray(witness?.sightings)) return false
    const afterSeq = Number.isInteger(sighting?.seq) ? sighting.seq : -1
    for (const row of witness.sightings) {
        if (!Number.isInteger(row.seq) || row.seq <= afterSeq) continue
        if (row.law?.kind === 'law' && row.law.settled !== false && row.law.address === address) return true
    }
    return false
}

function settlementOf(witness, sighting) {
    const law = sighting?.law
    if (!law) return null
    if (law.kind === 'law') {
        if (law.settled === false) return null
        const replaced = lawReplaced(witness, sighting, law.address ?? null)
        const subjects = law.subjects?.length ? `(${law.subjects.join(', ')})` : ''
        const rhs = finiteScalar(sighting.scalar) ? ` ${law.op ?? '='} ${formatReading(sighting.scalar)}` : ''
        let body
        if (law.feature === 'coordinate' && law.axis && law.subjects?.[0]) {
            body = `${law.subjects[0]}.${law.axis}${rhs}`
        } else if (law.feature === 'facing' && law.subjects?.[0] && law.aim) {
            body = `${law.subjects[0]}.facing = ${law.aim}`
        } else {
            body = `${law.feature}${subjects}${rhs}`
        }
        const status = replaced ? 'replaced' : 'holds'
        return Object.freeze({
            kind: 'law',
            status,
            feature: law.feature,
            ...(law.axis ? { axis: law.axis } : null),
            ...(law.aim ? { aim: law.aim } : null),
            subjects: law.subjects ?? NONE,
            op: law.op ?? '=',
            value: finiteScalar(sighting.scalar) ? sighting.scalar : null,
            text: `${status} · ${body}`,
        })
    }
    if (law.kind === 'binding' && finiteScalar(sighting.scalar)) {
        const valueText = formatReading(sighting.scalar)
        const live = law.live === true
        return Object.freeze({
            kind: 'binding',
            status: live ? 'initial' : 'fixed',
            name: law.name,
            live,
            value: sighting.scalar,
            text: live ? `live · ${law.name} (initially ${valueText})` : `${law.name} = ${valueText}`,
        })
    }
    return null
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
            figure: readingFigure(selected, field.term),
            moves: Object.freeze(moves),
            strokeOnly: !!(field.glance && field.visits.length > 1 && selected?.drew && !scope),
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
        waitTether: stale ? null : waitTetherOf(field.witness, selected),
        settlement: stale ? null : settlementOf(field.witness, selected),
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
    if (type === 'switchParameter') {
        if (field.phase !== 'active' || field.following || !field.watching || !field.family) return REPLY(field)
        const series = switchParameter(field, event.head)
        if (!series) return REPLY(field)
        const next = loaded(field, field.witness, series.family.site.line, null, series)
        const step = walkOf(field)?.steps[field.walkIndex]
        const at = step && walkOf(next)?.steps.findIndex(s => s.move === step.move)
        return REPLY(Object.freeze({ ...next, glance: field.glance, walkIndex: at >= 0 ? at : null }), [], true)
    }
    if (type === 'watch') {
        if (!field.term || field.phase === 'stale' || event.term !== field.term) return REPLY(field)
        if (field.watching) {
            if (field.following || event.head == null || event.head !== field.overviewAt) return clear(field)
            return REPLY(Object.freeze({ ...field, watching: false, visitIndex: null, walkIndex: null, selectedSighting: null, tieSeqs: NONE }), [], true)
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
