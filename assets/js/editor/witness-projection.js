import {
    readingSource, collectSightingSwatches, colorSwatchOf, formatSightingLabel, intervalOf,
    directVisits, loopVisits, originOf, runLabel, runPopulation, operandsOf, visitMovements, sightingsAtLine,
    witnessClosed, witnessCapped,
} from '../turtling/witness.js'
import { finiteScalar } from '../turtling/mafs/number.js'
import { readingFigure } from '../turtling/reading_figure.js'
import { formatReading, observeVisit, seriesReading, sameReading, singleReading } from './series-reading.js'
import { argumentOf, enclosingArgument, resolveSample } from './term-passage.js'
import { guardOf, scalarOverview, scalarPassage, singleSupplier } from './binding-passage.js'
import { projectFamily } from './parameter-passage.js'
import { resolveTrialReceipt } from './trial-receipt.js'
import { movementReading, singleMovement } from './movement-reading.js'

const NONE = Object.freeze([])

function compositeInputOf(witness, selected, sample) {
    if (sample?.role !== 'read' || sample.write || !selected || selected.termsTruncated || !Array.isArray(selected.terms)) {
        return null
    }
    const single = singleSupplier(selected.terms.filter(t => !t.discarded && t.from >= sample.from &&
        t.to <= sample.to && t.write))
    if (!single) return null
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
    if (!witnessClosed(witness)) return false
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

function consequences(state, source, output) {
    if (!source || state.phase !== 'active' || state.family || state.following || state.question?.onTime) return null
    const { witness, visits, term, back } = source
    const index = state.visitIndex
    const row = visits?.[index ?? 0]
    if (!row?.nameRange) return null
    const target = output ? enclosingArgument(row, term) : term
    if (back && index === null && !source.passage) {
        const overview = scalarOverview(witness, visits, target)
        if (overview) return { ...overview, back }
    }
    const passage = source.passage ?? scalarPassage(witness, visits, target)
    if (!passage) return null
    const member = passage.members[index]
    const link = i => ({ line: visits[i].line, index: i, value: visits[i].scalar })
    const moves = member?.moves ?? [...new Set(passage.members.flatMap(m => m.moves))].sort((a, b) => a.seq - b.seq)
    return {
        write: member?.write, moves, back, consumes: (member ?? passage).consumes,
        links: !back && member ? member.children.map(link) : [],
        prior: !back && member ? member.parents.map(i => ({ ...link(i), prior: true })) : [],
        tests: !back && member ? moves.filter(r => r.condition != null).map(row => guardOf(row, member)) : null,
        cue: !back && member ? singleMovement(witness, moves, member) : null,
    }
}

function effectReadings(state, source, highlight, uses) {
    if (!highlight && !uses) return NONE
    const { family, visits } = source
    const { visitIndex, term, following } = state
    const overview = visitIndex === null
    const member = family?.members[visitIndex]
    const matches = (member ?? family ?? uses)?.consumes ??
        (read => !read.discarded && read.from === term.from && read.to === term.to)
    const results = new Map()
    if (family?.rule) {
        for (const m of member ? [member] : family.members) {
            const { row, application } = m
            if (!m.moves.length) continue
            const outer = row.terms?.find(t => t.argument && t.slot === application.slot)
            const key = outer?.from ?? row
            if (!results.has(key)) results.set(key, {
                line: row.line, from: application.site?.from, to: application.site?.to, values: [],
            })
            const result = results.get(key)
            result.values.push(application.value)
            if (member && outer && !sameReading(outer.value, application.value)) result.received = outer.value
        }
    }
    const rows = uses?.moves ?? (family || overview ? highlight.moves : [visits[visitIndex]])
    for (const row of rows) {
        if (!row.terms || row.termsTruncated || (row.invocation && !family && !uses)) continue
        const reads = operandsOf(row).filter(matches)
        if (!reads.length) continue
        const guard = row.condition != null
        for (const arg of row.terms) {
            if (!arg.argument || arg.discarded) continue
            if (!guard && !uses && arg.from === term.from && arg.to === term.to) continue
            const inputs = reads.filter(read => read.slot === arg.slot)
            if (!inputs.length) continue
            const value = guard ? row.condition : arg.value
            const prior = !following && results.get(arg.from)
            if (prior) {
                delete prior.pass
                if (guard || overview || !sameReading(prior.values.at(-1), value)) prior.values.push(value)
                continue
            }
            const effect = { line: row.line, values: [value] }
            if (!guard) {
                effect.from = arg.from
                effect.to = arg.to
                const turn = uses && visits[visitIndex]?.turn
                if (turn && row.turn?.line === turn.line && row.turn.parent === turn.parent &&
                    row.turn.index !== turn.index) effect.pass = row.turn.index + 1
            }
            if (uses || guard) {
                const back = uses?.back
                effect.reads = back ? inputs.map(t => ({ ...t, from: back.mapPos(t.from), to: back.mapPos(t.to) })) : inputs
            }
            results.set(arg.from, effect)
        }
    }
    const effects = [...results.values()]
    if (family || uses || !overview) return effects
    return effects.filter(({ values }) => values.length !== state.values.length ||
        values.some((v, i) => !sameReading(v, state.values[i])))
}

function trialReceipt(state, scrub, afterRow) {
    const { selectedSighting: beforeRow, term } = state
    if (!scrub?.change || !beforeRow || !afterRow) return null
    const { change, map, back } = scrub
    const atHand = change.from >= term.from && change.to <= term.to
    return resolveTrialReceipt({
        baseline: state.witness, trial: scrub.witness, scrub: change, map, back,
        watched: atHand ? null : { beforeRow, afterRow, beforeTerm: term, afterTerm: scrub.term },
    })
}

export function projectWitnessView(state, series = null) {
    const observation = observeVisit(state, series)
    if (!observation) {
        const lens = state?.phase === 'stale' ? Object.freeze({
            line: state.line, basisDigest: state.basisDigest, stale: true, liveBasisDigest: null,
            label: '', term: null, supplier: null, readings: NONE, swatches: NONE, omittedCount: 0,
            truncated: state.truncated, filtered: state.filtered,
        }) : null
        return Object.freeze({ lens, highlight: null })
    }
    const { kind, index, term, line, count, sighting } = observation
    const recorded = kind === 'recorded' || kind === 'overview'
    const preview = kind === 'preview'
    const scrub = preview ? series.scrub : null
    const source = recorded ? state : scrub
    const row = source?.visits[index]
    const view = source?.family ? projectFamily(state, scrub)
        : recorded ? projectRecording(state, observation)
        : { lens: { phase: state.phase, caller: state.caller, basisDigest: state.basisDigest,
            line, term, visitIndex: index, visitCount: count }, highlight: null }
    if (!term) return view
    const { lens } = view
    const base = state.question?.base ?? state
    const remembered = recorded && series?.ghost === base.values
    const output = state.watching || state.following || state.family ? null
        : preview ? series.output : state.output
    const reading = lens.starts ? { number: `${lens.starts.length} starts` }
        : output ? { ...seriesReading({ values: output, preview }, index), join: '→ ' }
        : observation.reading
    const sharedInput = remembered ? matchingInput(base, index, lens.compositeInput) : null
    const swatch = state.caller && colorSwatchOf(observation.value)
    const swatches = swatch ? [{ ...swatch, name: term.text }] : lens.swatches
    const samples = output ?? series?.values ?? state.values
    const compact = index == null && singleReading(samples)
    const uses = consequences(state, source, output)
    const write = uses?.write
    const highlight = uses && recorded ? { ...view.highlight, moves: uses.moves, ...uses.cue } : view.highlight
    const trace = uses || (source?.family ? !lens.starts : recorded && !output && !reading.old)
    const effects = trace && !lens.action ? effectReadings(state, source, highlight, uses) : NONE
    const waitTether = row ? waitTetherOf(source.witness, row, { term: source.term, interactive: !preview }) : null
    const receipt = trialReceipt(state, scrub, row)
    const shownReading = receipt?.role === 'watched' ? Object.freeze({ ...reading, old: '', join: '' }) : reading
    return Object.freeze({
        lens: Object.freeze({
            ...lens, observation, value: observation.value, reading: shownReading, sharedInput, swatches,
            run: waitTether?.targetName && !runPopulation(state.visits).multi ? null : runLabel(state.witness, sighting?.owner),
            waitTether, receipt, effects, write,
            resultSpan: output ? enclosingArgument(state.visits[0], term) : term,
            samples: compact || preview || reading.old || reading.holding || lens.starts ? null : samples,
            tests: uses?.tests ?? lens.tests,
            priorLinks: preview ? null : uses?.prior,
            callLine: write && recorded ? line : lens.callLine,
            links: preview ? null : uses?.links ?? lens.links,
            watchSource: state.watching && recorded ? state.witness : null,
            watching: state.watching, following: state.following,
        }),
        highlight: preview ? null : highlight,
        trialMovement: scrub && state.watching && !state.following && !state.question?.onTime && !scrub.family
            ? watchedMovement(scrub, series.values, index) : null,
        prior: sighting && view.highlight && remembered ? base.visits[index] : null,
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

function watchedMovement({ term, visits }, values, index) {
    const move = visits[index ?? 0]
    if (!move || move.displaced || !move.position || !move.endPosition) return null
    const input = argumentOf(move, term)
    if (!input || input.slot !== 0) return null
    if (index == null && !visits.every((row, i) => sameReading(values[i], values[0]) &&
        sameReading(argumentOf(row, term)?.value, input.value))) return null
    const result = movementReading(move)
    if (!result?.measure) return null
    const value = values[index ?? 0]
    if (finiteScalar(value) && !sameReading(value, input.value)) result.measure.input = formatReading(value)
    return result
}
function projectRecording(field, observation) {
    const selected = observation.sighting
    const turn = selected?.turn
    const rows = field.term ? NONE : turn ? directVisits(field.witness, turn) : selected ? [selected] : []
    const showTurn = turn && (field.line === turn.line || (!field.term && ['fn', 'func'].includes(selected.nodeValue)))
    const scope = showTurn ? turn : selected?.invocation
    const overview = field.glance && observation.kind === 'overview'
    const moves = overview ? field.visits : scope ? visitMovements(field.witness, scope) : NONE
    const highlight = overview || selected
        ? Object.freeze({
            sighting: selected ?? null,
            ...(field.watching && watchedMovement(field, field.values, field.visitIndex)),
            figure: readingFigure(selected, field.term),
            moves: Object.freeze(moves),
            strokeOnly: !!(field.glance && field.visits.length > 1 && selected?.drew && !scope),
            basisDigest: field.basisDigest,
        })
        : null
    const sample = field.term ? resolveSample(selected, field.term) : null
    const compositeInput = compositeInputOf(field.witness, selected, sample)
    const scalarRows = rows.filter(s => finiteScalar(s.scalar))
    const visibleReadings = scalarRows.length > 1
        ? scalarRows.filter(s => !isConstantUnselectedWait(field.witness, s, field.line))
        : scalarRows
    const lens = Object.freeze({
        line: field.line,
        visitIndex: field.visitIndex,
        visitCount: field.visits.length,
        label: field.term ? '' : formatSightingLabel(selected),
        readings: Object.freeze(visibleReadings.length > 0 ? visibleReadings : scalarRows),
        turn: turn ?? null,
        turnCount: turn && !turn.parent && witnessClosed(field.witness)
            ? loopVisits(field.witness, turn.line)?.length : null,
        term: field.term,
        previous: sample?.role === 'write' ? sample.previous : null,
        supplier: originOf(field.witness, sample?.write),
        compositeInput,
        launchedBy: originOf(field.witness, selected?.owner?.launchedBy),
        waitTether: field.term ? null : waitTetherOf(field.witness, selected),
        settlement: field.term ? null : settlementOf(field.witness, selected),
        termsTruncated: selected?.termsTruncated === true,
        basisDigest: field.basisDigest,
        liveBasisDigest: field.basisDigest,
        stale: false,
        minDepth: field.summary?.minDepth ?? null,
        maxDepth: field.summary?.maxDepth ?? null,
        tieCount: field.tieSeqs.length,
        truncated: witnessCapped(field.witness),
        filtered: field.witness?.filtered > 0,
        omittedCount: selected?.omittedVars?.length ?? 0,
        swatches: collectSightingSwatches(selected),
    })
    return Object.freeze({ highlight, lens })
}
