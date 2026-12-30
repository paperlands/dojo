import { finiteScalar, isNumericLiteral } from '../turtling/mafs/number.js'
import { isTermValue } from '../turtling/mafs/value.js'
import { formatReading } from './series-reading.js'

const CLOSERS = { '(': ')', '[': ']' }

const sliceDoc = (doc, from, to) =>
    typeof doc.sliceString === 'function' ? doc.sliceString(from, to) : doc.toString().slice(from, to)

export function argumentOf(row, term) {
    if (!term || row?.termsTruncated) return null
    const input = row?.terms?.find(t => !t.discarded && t.from === term.from && t.to === term.to)
    if (!input || input.argument) return input ?? null
    return row.terms.find(t => t.argument && !t.discarded && t.slot === input.slot &&
        t.from <= term.from && t.to >= term.to) ?? null
}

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
    if (line === visits[0]?.turn?.line) return Object.freeze([])
    return Object.freeze(visits.map(s => s.scalar ?? null))
}

export function enclosingArgument(row, term) {
    if (row?.invocation || row?.condition != null) return null
    const arg = argumentOf(row, term)
    return arg && (arg.from !== term.from || arg.to !== term.to) ? arg : null
}

export function enclosingValues(rows, term) {
    if (!rows?.length || !isNumericLiteral(term?.text)) return null
    const values = rows.map(row => enclosingArgument(row, term)?.value)
    return values.every(finiteScalar) ? Object.freeze(values) : null
}

export function echoesArgument({ term, reading, observation }, doc) {
    if (!reading || reading.preview || reading.old || reading.holding) return false
    const whole = argumentOf(observation?.sighting, term)
    if (!whole) return false
    const source = sliceDoc(doc, whole.from, whole.to).replace(/\s/g, '')
    return source === formatReading(whole.value) && (reading.number === source || reading.number === term.text)
}

export function isGroupingAlias(doc, inner, outer) {
    if (!doc || !inner || !outer) return false
    if (outer.from > inner.from || outer.to < inner.to) return false
    if (outer.from === inner.from && outer.to === inner.to) return true
    if (outer.from < 0 || outer.to > doc.length) return false
    const left = sliceDoc(doc, outer.from, inner.from).replace(/\s+/g, '')
    const right = sliceDoc(doc, inner.to, outer.to).replace(/\s+/g, '')
    if (!left.length || left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
        if (CLOSERS[left[i]] !== right[right.length - 1 - i]) return false
    }
    return true
}

export function nextEnclosingTerm(row, term, doc) {
    if (!row || row.termsTruncated || !Array.isArray(row.terms) || !term || !doc) return null
    if (!Number.isInteger(row.line) || row.line < 1 || row.line > doc.lines) return null
    const line = doc.line(row.line)
    if (term.from < line.from || term.to > line.to || term.from >= term.to) return null
    if (typeof term.text === 'string' && sliceDoc(doc, term.from, term.to) !== term.text) return null
    const current = row.terms.find(t => !t.discarded && t.from === term.from && t.to === term.to &&
        t.from >= line.from && t.to <= line.to)
    if (!current) return null
    let best = null
    for (const candidate of row.terms) {
        if (candidate.discarded || candidate.slot !== current.slot) continue
        if (candidate.from < line.from || candidate.to > line.to || candidate.from >= candidate.to) continue
        if (candidate.from > current.from || candidate.to < current.to) continue
        if (candidate.from === current.from && candidate.to === current.to) continue
        if (!isTermValue(candidate.value)) continue
        if ((current.operation && candidate.operation === current.operation) || isGroupingAlias(doc, current, candidate)) continue
        if (!best || candidate.to - candidate.from < best.to - best.from) best = candidate
    }
    if (!best) return null
    const text = sliceDoc(doc, best.from, best.to)
    const reading = formatReading(best.value)
    return Object.freeze({
        from: best.from,
        to: best.to,
        text,
        label: '→ ' + reading,
        title: 'Step into ' + text + ' = ' + reading,
    })
}

export function enclosingTermStep(spec, doc) {
    if (!spec || !doc || spec.stale || spec.watching || !spec.term || !spec.reading) return null
    const { reading, resultSpan, term } = spec
    if (reading.preview || reading.holding || reading.old) return null
    if (resultSpan && (resultSpan.from !== term.from || resultSpan.to !== term.to)) return null
    if (spec.caller || spec.starts || spec.walk) return null
    const row = spec.observation?.sighting ?? null
    if (!row) return null
    return nextEnclosingTerm(row, spec.term, doc)
}
