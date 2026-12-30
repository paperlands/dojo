import { formatReading as number, inputLabel } from './series-reading.js'
import { echoesArgument, enclosingTermStep, isGroupingAlias } from './term-passage.js'
import { visibleVisit, witnessLines } from './witness-lines.js'

const EMPTY = Object.freeze([])
const digest = value => typeof value === 'string' && value ? value : null
export const seconds = ms => `${Math.round(ms) / 1000}s`
export const intervalText = (start, end) => `${seconds(start)} → ${seconds(end)}`

export function sameInput(a, b) {
    if (a === b) return true
    if (!a || !b) return false
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && Object.is(a[k], b[k]))
}

const expired = spec => spec.stale || (digest(spec.liveBasisDigest) && spec.basisDigest !== spec.liveBasisDigest)

function admitLens(spec) {
    if (!spec) return null
    if (expired(spec)) return { line: spec.line, basisDigest: digest(spec.basisDigest), stale: true, swatches: EMPTY }
    const probe = spec.probe
    if (probe && (expired(probe) || probe.term !== spec.term || probe.basisDigest !== spec.basisDigest))
        return { ...spec, probe: null }
    return spec
}

function summary(spec) {
    if (spec.stale) return spec.basisDigest ? `stale · as of ${spec.basisDigest.slice(0, 8)}` : 'stale'
    if (!(spec.visitCount > 0)) return 'no captured visits' + (spec.filtered ? ' · filtered' : spec.truncated ? ' · cap' : '')
    const parts = [`[${(spec.visitIndex ?? 0) + 1}/${spec.visitCount}]`]
    if (spec.label) parts.push(spec.label)
    if (spec.maxDepth > spec.minDepth) parts.push(`depth ${spec.minDepth}..${spec.maxDepth}`)
    if (spec.tieCount > 1) parts.push(`${spec.tieCount} ties`)
    if (spec.omittedCount > 0) parts.push(`+${spec.omittedCount} omitted`)
    if (spec.filtered) parts.push('filtered')
    if (spec.truncated) parts.push('cap')
    return parts.join(' · ')
}

function note(line, text, focused = false, basisDigest = null) {
    return { line, text, focused, basisDigest, stale: false, visitIndex: null, visitCount: 0, swatches: EMPTY }
}

function echoesLiteral(row, doc) {
    if (!doc || typeof doc.sliceString !== 'function' || !row || typeof row.scalar !== 'number' || !Number.isFinite(row.scalar))
        return false
    for (const term of row.terms ?? []) {
        if (term.discarded || !term.argument || term.value !== row.scalar) continue
        if (!Number.isInteger(term.from) || !Number.isInteger(term.to) ||
            term.from < 0 || term.to > doc.length || term.from >= term.to) continue
        const text = doc.sliceString(term.from, term.to).trim()
        const value = Number(text)
        if (text && Number.isFinite(value) && value === row.scalar) return true
    }
    return false
}

function summaries(spec, compact, doc) {
    if (!spec.basisDigest && !spec.stale) return EMPTY
    const plain = !spec.stale && !spec.omittedCount && !spec.filtered && !spec.swatches?.length && spec.tieCount < 2
    const settlement = plain && spec.visitCount === 1 && spec.settlement?.text
    if (plain && compact && spec.visitCount && (spec.turn || spec.readings?.length)) {
        const rows = spec.term == null && doc
            ? (spec.readings ?? EMPTY).filter(row => !echoesLiteral(row, doc))
            : (spec.readings ?? EMPTY)
        const notes = rows.map(row => {
            const here = row.line === spec.line
            const before = row.previous != null ? number(row.previous) + ' → ' : ''
            return note(row.line, here && settlement || '= ' + before + number(row.scalar), here, spec.basisDigest)
        })
        if (settlement && !notes.some(n => n.focused)) notes.push(note(spec.line, settlement, true, spec.basisDigest))
        return notes
    }
    return [{ ...note(spec.line, settlement || summary(spec), !!settlement, spec.basisDigest),
        stale: !!spec.stale, visitCount: spec.visitCount ?? 0, visitIndex: spec.visitIndex ?? null,
        truncated: !!spec.truncated, omittedCount: spec.omittedCount ?? 0, swatches: spec.swatches ?? EMPTY }]
}

function placeOf(spec, previous, doc) {
    const { term, reading, line } = spec
    if (!term || !reading || spec.watching || spec.following || spec.spans || spec.caller || reading.preview) return null
    if (reading.holding) {
        if (previous?.enclosing && previous.line === line && term.from >= previous.from && term.to <= previous.to)
            return previous
        return null
    }
    if (reading.old) return null
    const { from, to } = spec.resultSpan ?? term
    const continuing = previous?.line === line && from === previous.from && to === previous.to
    const length = doc.line(line).length
    const column = continuing ? Math.max(length, previous.column) : length
    return { line, from, to, column, continuing, enclosing: from !== term.from || to !== term.to }
}

function linksOf(spec) {
    const prior = spec.priorLinks?.filter(link => !spec.samples || link.index !== spec.visitIndex - 1)
    return prior?.length ? [...prior, ...spec.links] : spec.links
}

function groupLinks(links) {
    if (!links?.length) return EMPTY
    const groups = new Map()
    for (const link of links) {
        const key = link.prior ? -link.line : link.line
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(link)
    }
    return [...groups.values()]
}

function contextNotes(spec, shown, beside) {
    const notes = []
    if (beside) notes.push({ ...note(spec.line, beside), side: 2 })
    if (spec.frame && spec.watching) {
        const { line, distance, degrees } = spec.frame
        const residue = []
        if (distance > 1e-9) residue.push('offset ' + number(distance))
        if (degrees > 1e-6) residue.push('net ' + number(degrees) + '°')
        if (residue.length) notes.push(note(line, (spec.reading.preview ? 'trial · ' : '') + residue.join(' · ')))
    }
    if (shown.turn && shown.turn.line !== spec.line) {
        const count = shown.turnCount ? '/' + shown.turnCount : ''
        const owner = !shown.walk && shown.run ? shown.run + ' · ' : ''
        notes.push(note(shown.turn.line, owner + (shown.turn.index + 1) + count))
    }
    return notes
}

function watchTitle(spec, canRoll, samples, interval) {
    const { term, watching, visitIndex, visitCount, walk, truncated, run } = spec
    let title = (watching ? 'Release ' : 'Watch ') + (term.label ?? term.text)
    if (visitIndex == null && visitCount > 1) title += ' · ' + visitCount + (truncated ? '+' : '') + ' visits'
    if (canRoll && walk && visitIndex != null) title += ' · drag or scroll through the turtle’s movements'
    else if (canRoll && (!samples || interval)) title += ' · drag or scroll through visits'
    if (samples && visitIndex != null) title += ' · visit ' + (visitIndex + 1) + '/' + visitCount
    return run ? title + ' · ' + run : title
}

function primaryReading(spec, doc, controls, place, interval, input, lines) {
    const { line, visitIndex, visitCount, term, run, walk, walkIndex, watching, following, reading } = spec
    const canWatch = controls.watch && term && (watching || spec.phase !== 'holding')
    const canRoll = !!(canWatch && controls.roll && visitCount > 1 && !following && !reading.preview && !reading.holding)
    const samples = !(walk && visitIndex != null) && (canRoll || following) && visitCount > 1 &&
        spec.samples?.length === visitCount ? spec.samples : null
    const loopPosition = spec.turn?.line !== line && spec.turnCount === visitCount && spec.turn?.index === visitIndex
    const step = interval ? null : enclosingTermStep(spec, doc)
    const endpoint = lines.endpoint
    const alias = !step && endpoint && endpoint.received == null && term && isGroupingAlias(doc, term, endpoint)
    const effect = !alias && lines.effects.get(line)
    const path = step && endpoint
    const sameStep = path && isGroupingAlias(doc, step, endpoint)
    const destination = sameStep && endpoint.received != null ? '→ ' + number(endpoint.received)
        : path && !sameStep ? effect : null
    const owner = !walk && !(spec.turn && spec.turn.line !== line) && run
    const title = canWatch ? watchTitle(spec, canRoll, samples, interval) : null
    const value = interval ?? reading.refusal ?? reading.number
    const role = interval ? 'interval' : samples ? 'reel' : reading.holding ? 'join' : 'now'
    const parts = [
        ['binding', walk && visitIndex != null && term?.label && (run ? run + ' · ' : '') + term.label + ' = '],
        ['before', reading.old],
        ['join', !interval && reading.join],
        [role, value],
        ['effect', !interval && !path && effect && ' ' + effect],
        ['input', input && ' ' + input],
        ['binding', !step && owner && ' · ' + owner],
    ]
    return {
        line, visitIndex, visitCount, basisDigest: digest(spec.basisDigest), truncated: !!spec.truncated,
        omittedCount: spec.omittedCount ?? 0, swatches: spec.swatches ?? EMPTY, focused: true,
        place, continuing: place?.continuing, resumed: !reading.preview && !spec.probe && spec.action?.flow?.phase === 'down',
        reading, effect, parts, text: input, term: canWatch ? term : null, watching: !!watching, following: !!following,
        title: reading.preview ? 'Preview' : title, label: title && title + ': ' + value,
        tethered: !!spec.waitTether?.targetName,
        run, walk, walkIndex, samples, canRoll, loopPosition, stepRun: step && visitCount > 1 && owner,
        step: destination ? { ...step, title: step.title + ' · result ' + destination } : step,
    }
}

function readingMarks(spec, shown, uses, watch) {
    const marks = new Map()
    const mark = (span, style) => marks.set(span.from + ':' + span.to, { span, style })
    for (const use of uses) mark(use, 'cm-witness-use')
    for (const span of shown.spans ?? EMPTY) mark(span, 'cm-family-read')
    if (watch && spec.term) {
        const style = spec.spans || spec.write ? 'cm-family-read' : 'cm-witness-term'
        mark(spec.term, spec.reading?.holding ? 'cm-witness-term-held'
            : spec.watching ? style + ' cm-witness-watching' : style)
    }
    return [...marks.values()]
}
export function displayWitness(inputSpec, current, doc, controls) {
    const spec = admitLens(inputSpec)
    if (!spec) return current?.kind === 'carry' ? current : null
    if (sameInput(current?.spec, spec)) return current
    const place = placeOf(spec, current?.place, doc)
    if (place && spec.reading.holding) return { kind: 'waiting', place }
    const shown = visibleVisit(spec)
    const borrowed = spec.term?.origin && !spec.watching
    const direct = !spec.probe && !spec.callerHook
    const tether = direct ? spec.waitTether : null
    const scene = {
        kind: 'shown', spec, shown, place, tether,
        arrivals: direct && spec.receipt?.role === 'arrival' ? spec.receipt.arrivals : null,
        flow: (tether?.targetName || tether?.kind === 'wait') && !spec.action?.flow ? { line: tether.line, phase: 'wait' } : null,
    }
    if (borrowed || !spec.reading) {
        scene.notes = borrowed ? EMPTY : summaries(spec, controls.watch, doc)
        scene.marks = borrowed ? EMPTY : readingMarks(spec, shown, EMPTY, controls.watch)
        return scene
    }
    const { reading, line } = spec
    const live = !reading.preview && !spec.probe && !reading.holding
    const links = controls.focusVisit && !reading.preview && !reading.holding ? linksOf(spec) : null
    const lines = witnessLines(spec, links)
    const input = reading.old ? spec.sharedInput : shown.compositeInput
    const text = spec.caller ? `trial · ${inputLabel(spec.caller, spec.visitIndex)}`
        : input && !reading.preview ? `${input.name} = ${number(input.value)}` : ''
    const beside = text && spec.samples && !spec.following && !spec.caller
    const inline = tether?.kind === 'wait' && tether.line === line && echoesArgument(spec, doc)
    const interval = inline ? intervalText(tether.startMs, tether.wakeMs) : null
    if (inline) scene.tether = null
    if (live && spec.action?.flow) scene.flow = spec.action.flow
    scene.caller = live && controls.roll && spec.callerHook
    scene.source = spec.watching && !spec.termsTruncated && live && (spec.supplier ?? input?.origin)
    scene.branch = controls.focusVisit && spec.watching && spec.walkIndex != null && !reading.preview
    scene.groups = groupLinks(links)
    scene.lines = lines
    scene.marks = readingMarks(spec, shown, lines.uses, controls.watch)
    scene.notes = contextNotes(spec, shown, beside && text)
    scene.primary = primaryReading(spec, doc, controls, place, interval, beside ? '' : text, lines)
    if (current?.primary?.watching && current.primary.term === spec.term && !spec.watching)
        scene.primary.continuing = true
    return scene
}
