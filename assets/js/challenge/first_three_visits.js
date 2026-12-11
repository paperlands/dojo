import { spanOccurrence } from '../turtling/geometry.js'
import { tracePoints } from '../turtling/trace_builder.js'
import { dyadicUnits, roundedDyadicRatio } from '../turtling/mafs/dyadic.js'
import { measure, policyOf, toleranceOf, verdict } from './verdict.js'

export { EXACT, RELATIVE, policyOf } from './verdict.js'

const freeze = Object.freeze
const paperLength = 32n
const screen = freeze({ from: freeze([0, 0, 0]), to: freeze([Number(paperLength), 0, 0]) })
const initial = () => ({ next: 0, v: 0, lastPt: null, lastVertex: null, marks: [], closed: null, cause: null })
const captured = new WeakMap()

const finitePlace = p => Array.isArray(p) && p.length === 3 && Array.from(p).every(Number.isFinite)
const ownRay = ({ from, to } = {}) => finitePlace(from) && finitePlace(to) && from.some((n, i) => n !== to[i])
    ? freeze({ from: freeze([...from]), to: freeze([...to]) }) : null

export function liveCursor(ray = screen) {
    const ownedRay = ray === screen ? screen : ownRay(ray ?? {})
    const units = ray === screen ? 'paper-units' : 'ray-fraction'
    let seq = -1, id, inc, state = initial(), extraction
    let extractionSteps = 0
    return {
        get extractionSteps() { return extractionSteps },
        update(root) {
            if (root.commitSeq <= seq) return extraction
            seq = root.commitSeq
            if (id !== root.frameId || inc !== root.runIncarnation) state = initial()
            id = root.frameId
            inc = root.runIncarnation
            if (ownedRay && !state.closed && root.intactFromBirth) {
                for (const { pt, cont, span } of tracePoints(root, state.next)) {
                    const pointIndex = state.next++
                    if (!cont) {
                        state.v = 0
                        state.lastVertex = null
                        state.lastPt = pt
                        continue
                    }
                    if (pt.every((n, i) => n === state.lastPt[i])) continue
                    extractionSteps++
                    const hit = spanOccurrence({ from: state.lastPt, to: pt }, ownedRay)
                    state.lastPt = pt
                    state.v++
                    if (hit.kind === 'unresolved' || hit.kind === 'overlap') {
                        state.closed = 'undetermined'
                        state.cause = hit.kind
                        break
                    }
                    if (hit.kind !== 'point' || hit.bEnd === 'from') continue
                    const vertex = hit.aEnd === 'from' ? state.v - 1 : hit.aEnd === 'to' ? state.v : null
                    if (vertex !== null && vertex === state.lastVertex) continue
                    state.lastVertex = vertex
                    const occ = state.v - 1 + hit.t
                    state.marks.push(freeze({ at: freeze(hit.at), bParam: hit.bParam, occ, pointIndex, span }))
                    if (state.marks.length === 3) { state.closed = 'closed'; break }
                }
            }
            const status = !ownedRay ? 'undetermined' : !root.intactFromBirth ? 'missing-prefix'
                : state.closed ?? (root.truncatedAtTail ? 'trace-overflow'
                    : root.extent === 'sealed' ? 'insufficient-visits' : root.extent === 'faulted' ? 'faulted' : 'waiting')
            const provenance = freeze({ frameId: id, runIncarnation: inc, commitSeq: seq, source: root.source ?? null, ray: ownedRay })
            extraction = freeze({ status, marks: freeze(state.marks.slice()), cause: ownedRay ? state.cause : 'invalid-ray', units, provenance })
            if (!captured.has(root)) captured.set(root, new WeakSet())
            captured.get(root).add(extraction)
            return extraction
        },
    }
}

export const coldScan = (root, ray) => liveCursor(ray).update(root)

const blocked = (reason, policy) => verdict(reason === 'open-prefix' ? 'waiting' : 'unavailable', reason, null, policy)

const gate = (extraction, policy) => {
    const status = extraction?.status
    const marks = extraction?.marks
    if (status === 'closed' && marks?.length >= 3) return null
    if (status === 'waiting') return blocked('open-prefix', policy)
    if (status === 'insufficient-visits') return blocked('insufficient-visits', policy)
    if (status === 'trace-overflow') return blocked('trace-overflow', policy)
    if (status === 'undetermined') return blocked(extraction.cause ?? 'unresolved', policy)
    if (status === 'missing-prefix') return blocked('missing-prefix', policy)
    if (status === 'faulted') return blocked('faulted', policy)
    return blocked(status === 'closed' ? 'insufficient-visits' : 'open-prefix', policy)
}

const radiiOf = ({ marks, units }) => {
    const length = units === 'paper-units' ? paperLength : units === 'ray-fraction' ? 1n : null
    if (length === null) return null
    const params = [marks[0]?.bParam, marks[1]?.bParam, marks[2]?.bParam]
    if (!params.every(p => typeof p?.num === 'bigint' && typeof p.den === 'bigint' && p.num >= 0n && p.den > 0n)) return null
    return params.map(p => ({ num: length * p.num, den: p.den }))
}

const subtract = (a, b) => ({ num: a.num * b.den - b.num * a.den, den: a.den * b.den })
const divide = (a, b) => ({ num: a.num * b.den, den: a.den * b.num })
const rounded = ({ num, den }) => roundedDyadicRatio(num, den)

const within = ({ error: { num, den }, scale }, policy) => {
    const tol = toleranceOf(scale, policy)
    if (!Number.isFinite(tol)) return null
    return tol === 0 ? num === 0n : ((num < 0n ? -num : num) << 1074n) <= dyadicUnits(tol) * den
}

const relate = (extraction, policy, compute, decide = within) => {
    const chosen = policyOf(policy)
    if (!chosen) return blocked('policy', null)
    const held = gate(extraction, chosen)
    if (held) return held
    const xs = radiiOf(extraction)
    if (!xs) return blocked('non-finite', chosen)
    const found = compute(xs, chosen)
    if (found.reason) return blocked(found.reason, chosen)
    const values = found.pair.map(rounded)
    const residual = found.error ? rounded(found.error) : Math.min(...values)
    if (![...values, residual, found.scale].every(Number.isFinite)) return blocked('non-finite', chosen)
    const pass = decide(found, chosen)
    if (pass === null) return blocked('non-finite', chosen)
    return verdict(pass ? 'holds' : 'misses', null, measure(values, residual, found.scale), chosen)
}

const gaps = ([a, b, c]) => [subtract(b, a), subtract(c, b)]
const radiusScale = xs => Math.max(...xs.map(rounded))

export function equalGaps(extraction, policy) {
    return relate(extraction, policy, (xs, chosen) => {
        if (extraction.units === 'ray-fraction' && chosen.abs > 0) return { reason: 'physical-gap-units-required' }
        const pair = gaps(xs)
        return { pair, error: subtract(pair[1], pair[0]), scale: radiusScale(xs) }
    })
}

export function equalRatios(extraction, policy) {
    return relate(extraction, policy, ([a, b, c]) => {
        if (a.num === 0n || b.num === 0n) return { reason: 'zero-radius' }
        const pair = [divide(b, a), divide(c, b)]
        return { pair, error: subtract(pair[1], pair[0]), scale: Math.max(...pair.map(rounded), 1) }
    })
}

export function strictlyIncreasing(extraction, policy) {
    return relate(extraction, policy, xs => ({ pair: gaps(xs), scale: radiusScale(xs) }),
        ({ pair }) => pair.every(({ num }) => num > 0n))
}

export const pinCard = (traceRoot, extraction) => captured.get(traceRoot)?.has(extraction)
    ? freeze({ traceRoot, extraction, pinnedAtSeq: traceRoot.commitSeq }) : null
export const sourceMatches = (card, editor) => {
    const source = card?.traceRoot.source
    return !!source && source.docId === editor?.docId && source.sourceRev === editor.sourceRev
}
