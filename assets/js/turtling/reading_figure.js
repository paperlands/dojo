import { projected } from './mafs/number.js'
import { isVec3, sameVec3 } from './vec3.js'

const origin = Object.freeze([0, 0, 0])
const axes = ['x', 'y', 'z']
const foot = (axis, value) => origin.map((_, i) => i === axis ? value : 0)

export function projection(position, facet) {
    const axis = axes.indexOf(facet)
    const to = foot(axis, position[axis])
    return { from: position, to }
}

function sampleAt(row, term) {
    if (!term || !row?.terms || row.termsTruncated) return null
    return row.terms.find(t => t.from === term.from && t.to === term.to && !t.discarded)
}

const hasFacet = (terms, span) => terms.some(t => t.facet && !t.discarded &&
    t.slot === span.slot && span.from <= t.from && t.to <= span.to)

export function readsFacet(row, term) {
    const selected = sampleAt(row, term)
    return !!selected && hasFacet(row.terms, selected)
}

export function readingFigure(row, term) {
    const selected = sampleAt(row, term)
    const terms = row?.terms
    if (!selected?.facet && !selected?.operation) return null
    const sources = [], guides = []
    function read(t) {
        if (!t || t.discarded || t.slot !== selected.slot) return null
        const value = projected(t.value)
        if (!Number.isFinite(value)) return null
        if (t.operation) {
            const { op, left, right } = t.operation
            const a = read(terms[left]), b = read(terms[right])
            if (!a || !b) return null
            if (a.scalar && b.scalar) return { scalar: true, value }
            if (op === '*' || op === '/') {
                const base = b.scalar ? a : op === '*' && a.scalar ? b : null
                if (!base?.span) return null
                const { from, to, directed } = base.span
                const scale = b.scalar ? b.value : a.value
                const factor = op === '/' ? 1 / scale : scale
                if (!Number.isFinite(factor)) return null
                const tip = to.map((v, i) => from[i] + (v - from[i]) * factor)
                if (!isVec3(tip)) return null
                if (factor > 0 && factor < 1) guides.push({ from: tip, to })
                return { ...base, value, span: { from, to: tip, directed } }
            }
            if (a.axis == null || a.axis !== b.axis || (op !== '-' && op !== '+')) return null
            const axis = a.axis
            const from = op === '-' ? foot(axis, b.value) : origin
            const to = op === '-' ? foot(axis, a.value) : foot(axis, value)
            return { axis, value, span: { from, to, directed: true } }
        }
        if (!t.facet) {
            if (hasFacet(terms, t)) return null
            return { scalar: true, value }
        }
        const { facet, facetPosition: position, facetPose: pose, facetMs: atMs } = t
        if (!isVec3(position) || !Number.isFinite(atMs) || (sources.length && sources[0].atMs !== atMs)) return null
        if (!sources.some(s => s.facet === facet && sameVec3(s.position, position) && s.pose === pose))
            sources.push({ position, pose, atMs, facet })
        if (facet === 'heading' && pose) return { value }
        if (facet === 'distance' && isVec3(t.observerPosition))
            return { value, span: { from: t.observerPosition, to: position, directed: false } }
        const axis = axes.indexOf(facet)
        if (axis < 0 || position[axis] !== value) return null
        const drop = projection(position, facet)
        if (!sameVec3(position, drop.to)) guides.push(drop)
        return { axis, value, span: { from: origin, to: drop.to, directed: true } }
    }
    const result = read(selected)
    if (!result || !sources.length) return null
    const span = result.span
    const axial = selected.facet && result.axis != null && !guides.length
    const spans = !span || axial || sameVec3(span.from, span.to) ? [] : [span]
    return { atMs: sources[0].atMs, sources, spans, guides }
}
