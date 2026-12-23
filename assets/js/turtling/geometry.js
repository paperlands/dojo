import { DomainRefusal, KIND, asKind } from './mafs/tower.js'
import { toSpace } from './space.js'
import { cross, dot, finite3 as finitePoint, len, sub } from './laws/vec3.js'
import { dyadicUnits, dyadicValue, roundedDyadicRatio } from './mafs/dyadic.js'
import { tracePoints } from './trace_builder.js'

const RELATIVE = 1e-9

const PARALLEL_SINE = 1e-12
const CONDITION_SINE = 1e-9

const tag = (value, kind) => Object.defineProperty(value, KIND, { value: kind, enumerable: false })
const speciesOf = (value) => value != null && typeof value === 'object' && !Array.isArray(value)
    ? value[KIND] ?? null : null

export const isPath = (value) => speciesOf(value) === 'path'
export const isCrossing = (value) => speciesOf(value) === 'crossing'

export const isGeometry = (value) => isPath(value) || isCrossing(value)

const copyRun = (run) => run.map((place) => [place[0], place[1], place[2]])
const copyRuns = (runs) => Object.freeze(runs.map(copyRun))

export function makePath(runs = []) {
    return tag({ runs: copyRuns(runs) }, 'path')
}

export function pathFromTrace(cut, project) {
    let runs
    return tag({ get runs() {
        if (cut.truncatedAtTail) throw new Error(`No path: trace exceeded its bound of ${cut.pointCount} places`)
        if (!runs) {
            runs = []
            for (const { pt, cont } of tracePoints(cut)) recordPlace(runs, project(pt), cont)
            Object.freeze(runs)
        }
        return runs
    } }, 'path')
}
export function makeCrossing(points = []) {
    return tag({ points: Object.freeze(copyRun(points)) }, 'crossing')
}

export function snapshotPath(runs = []) {
    const immutable = Object.isFrozen(runs) && runs.every(run => Object.isFrozen(run) && run.every(Object.isFrozen))
    return immutable ? tag({ runs }, 'path') : makePath(runs)
}

export function recordPlace(runs, point, extend) {
    const last = runs.length ? runs[runs.length - 1] : null
    if (extend && last) last.push(point)
    else runs.push([point])
    return point
}

function declaredPlace(place) {
    const point = toSpace(place)

    if (!point) throw new DomainRefusal('path', 'a finite place', describe(place))
    return point
}

const describe = (value) => isPath(value) ? 'a path'
    : isCrossing(value) ? 'a set of crossings'
        : Array.isArray(value) ? `[${value.map(String).join(', ')}]` : String(value)

function sizeOf(origin, ...points) {
    let size = 0
    for (const point of points) {
        for (let i = 0; i < point.length; i++) {
            const magnitude = Math.abs(point[i] - origin[i])
            if (!Number.isFinite(magnitude)) return null
            if (magnitude > size) size = magnitude
        }
    }
    return size
}

function separated(a, b) {
    for (let i = 0; i < 3; i++) {
        const aLo = Math.min(a.from[i], a.to[i]), aHi = Math.max(a.from[i], a.to[i])
        const bLo = Math.min(b.from[i], b.to[i]), bHi = Math.max(b.from[i], b.to[i])
        if (aHi < bLo || bHi < aLo) return true
    }
    return false
}

const clamp01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t)
const spanAt = (span, t) => t === 0 ? [...span.from] : t === 1 ? [...span.to]
    : sub(span.to, span.from).map((component, i) => span.from[i] + component * t)
const spanFraction = (span, point) => {
    const g = sub(span.to, span.from)
    const length = len(g)
    return length > 0 ? clamp01(dot(sub(point, span.from), g) / (length * length)) : 0
}

function placeOn(span, point, tol) {
    const g = sub(span.to, span.from)
    const length = len(g)
    if (length <= tol) return len(sub(point, span.from)) <= tol ? [...span.from] : null
    const s = dot(sub(point, span.from), g) / (length * length)
    if (s < -tol / length || s > 1 + tol / length) return null
    const at = spanAt(span, clamp01(s))
    return len(sub(point, at)) <= tol ? at : null
}

function placeCrossing(a, b, aIsPlace, bIsPlace, tol) {
    if (aIsPlace && bIsPlace) {
        return len(sub(a.from, b.from)) <= tol
            ? { kind: 'point', t: 0, s: 0, at: [...a.from] } : { kind: 'none' }
    }
    if (aIsPlace) {
        const at = placeOn(b, a.from, tol)
        return at ? { kind: 'point', t: 0, s: spanFraction(b, at), at: [...a.from] } : { kind: 'none' }
    }
    const at = placeOn(a, b.from, tol)
    return at ? { kind: 'point', t: spanFraction(a, at), s: 0, at } : { kind: 'none' }
}

function parallelCrossing(a, b, unit, dLen, tol) {
    const offset = sub(b.from, a.from)
    if (len(cross(offset, unit)) > tol) return { kind: 'none' }
    const start = Math.min(dot(offset, unit), dot(sub(b.to, a.from), unit)) / dLen
    const end = Math.max(dot(offset, unit), dot(sub(b.to, a.from), unit)) / dLen
    const tEps = tol / dLen
    const sharedLo = start <= 0 ? 0 : start
    const sharedHi = end >= 1 ? 1 : end
    if (sharedHi < sharedLo - tEps) return { kind: 'none' }
    if (sharedHi - sharedLo <= tEps) {
        const at = spanAt(a, clamp01(sharedLo))
        return { kind: 'point', t: clamp01(sharedLo), s: spanFraction(b, at), at }
    }
    return { kind: 'overlap', enter: clamp01(sharedLo), exit: clamp01(sharedHi) }
}

export function spanCrossing(a, b) {
    if (!a || !b || !finitePoint(a.from) || !finitePoint(a.to) ||
        !finitePoint(b.from) || !finitePoint(b.to)) {
        return { kind: 'unresolved', reason: 'a span endpoint is not a finite place' }
    }
    if (separated(a, b)) return { kind: 'none' }
    return candidateCrossing(a, b)
}

function candidateCrossing(a, b) {
    const size = sizeOf(a.from, a.to, b.from, b.to)
    if (size == null) return { kind: 'unresolved', reason: 'the spans are not sized in the number line' }
    const tol = size * RELATIVE
    const d = sub(a.to, a.from), e = sub(b.to, b.from)
    const dLen = len(d), eLen = len(e)
    if (dLen <= tol || eLen <= tol) return placeCrossing(a, b, dLen <= tol, eLen <= tol, tol)

    const du = d.map((component) => component / dLen)
    const eu = e.map((component) => component / eLen)
    const normal = cross(du, eu)
    const sine = len(normal)
    if (sine <= PARALLEL_SINE) return parallelCrossing(a, b, du, dLen, tol)
    if (sine <= CONDITION_SINE) {
        return { kind: 'unresolved', reason: 'the spans are too close to parallel to classify' }
    }

    const offset = sub(b.from, a.from)
    const square = dot(normal, normal)
    const t = dot(cross(offset, eu), normal) / (dLen * square)
    const s = dot(cross(offset, du), normal) / (eLen * square)
    if (!Number.isFinite(t) || !Number.isFinite(s)) {
        return { kind: 'unresolved', reason: 'the crossing arithmetic left the number line' }
    }
    const tEps = tol / dLen, sEps = tol / eLen
    if (t < -tEps || t > 1 + tEps || s < -sEps || s > 1 + sEps) return { kind: 'none' }
    const travel = clamp01(t), screen = clamp01(s)
    const at = spanAt(a, travel)

    if (len(sub(at, spanAt(b, screen))) > tol) return { kind: 'none' }
    return { kind: 'point', t: travel, s: screen, at }
}

const allZero = vector => vector.every(n => n === 0n)
const endpoint = (numerator, denominator) => numerator === 0n ? 'from' : numerator === denominator ? 'to' : null
const inSpan = (numerator, denominator) => denominator > 0n
    ? numerator >= 0n && numerator <= denominator : numerator <= 0n && numerator >= denominator

function occurrence(at, t, d, s, e) {
    const bEnd = endpoint(s, e)
    const bParam = Object.freeze(bEnd ? { num: bEnd === 'from' ? 0n : 1n, den: 1n }
        : e < 0n ? { num: -s, den: -e } : { num: s, den: e })
    return { kind: 'point', at, aEnd: endpoint(t, d), bEnd, bParam, t: roundedDyadicRatio(t, d) }
}

export function spanOccurrence(a, b) {
    if (![a?.from, a?.to, b?.from, b?.to].every(finitePoint)) {
        return { kind: 'unresolved', reason: 'a span endpoint is not a finite place' }
    }
    if (separated(a, b)) return { kind: 'none' }
    const points = [a.from, a.to, b.from, b.to]
    const [p, p1, q, q1] = points.map(point => point.map(dyadicUnits))
    const d = sub(p1, p), e = sub(q1, q), offset = sub(q, p)
    const normal = cross(d, e), axis = normal.findIndex(n => n !== 0n)
    if (axis >= 0) {
        if (dot(offset, normal) !== 0n) return { kind: 'none' }
        const den = normal[axis], t = cross(offset, e)[axis], s = cross(offset, d)[axis]
        if (!inSpan(t, den) || !inSpan(s, den)) return { kind: 'none' }
        const at = p.map((x, i) => dyadicValue(x * den + d[i] * t, den) || 0)
        return occurrence(at, t, den, s, den)
    }

    const direction = allZero(d) ? e : d
    const along = direction.findIndex(n => n !== 0n)
    if (along < 0) return occurrence([...a.from], 0n, 1n, 0n, 1n)
    if (!allZero(cross(offset, direction))) return { kind: 'none' }
    const [lo, hi] = [
        Math.max(Math.min(a.from[along], a.to[along]), Math.min(b.from[along], b.to[along])),
        Math.min(Math.max(a.from[along], a.to[along]), Math.max(b.from[along], b.to[along])),
    ]
    if (lo < hi) return { kind: 'overlap' }
    const at = points.find(point => point[along] === lo)
    const x = dyadicUnits(lo)
    return occurrence([...at], x - p[along], d[along] || 1n, x - q[along], e[along] || 1n)
}

const spansOf = (path) => {
    const spans = []
    path.runs.forEach((run, runIndex) => {
        if (run.length === 1) {
            spans.push({ run: runIndex, span: 0, from: run[0], to: run[0] })
            return
        }
        for (let i = 1; i < run.length; i++) {
            spans.push({ run: runIndex, span: i - 1, from: run[i - 1], to: run[i] })
        }
    })
    return spans
}

const samePlace = (a, b, tol) => len(sub(a, b)) <= tol

export function incidence(screen, point) {
    if (!isPath(screen) || !finitePoint(point)) return false
    for (const span of spansOf(screen)) {
        const size = sizeOf(span.from, span.to, point)
        if (size == null) return false
        if (placeOn(span, point, size * RELATIVE) !== null) return true
    }
    return false
}

export function firstMeeting(screen, from, to) {
    if (!isPath(screen)) return { kind: 'unresolved', reason: 'the screen is not a path' }
    if (!finitePoint(from) || !finitePoint(to)) {
        return { kind: 'unresolved', reason: 'the step endpoints are not finite places' }
    }
    const step = { from, to }
    let best = null
    for (const span of spansOf(screen)) {
        const hit = spanCrossing(step, span)
        if (hit.kind === 'unresolved') return hit
        const t = hit.kind === 'overlap' ? hit.enter : hit.t
        if (t === undefined || (best !== null && t >= best.t)) continue
        best = { kind: 'point', t, at: hit.kind === 'overlap' ? spanAt(step, t) : hit.at }
    }
    return best ?? { kind: 'none' }
}

function prepareBounds(span) {
    const { from, to } = span
    if (!finitePoint(from) || !finitePoint(to)) return false
    span.bounds = [
        Math.min(from[0], to[0]), Math.max(from[0], to[0]),
        Math.min(from[1], to[1]), Math.max(from[1], to[1]),
        Math.min(from[2], to[2]), Math.max(from[2], to[2]),
    ]
    return true
}

function disjoint(a, b) {
    return a[1] < b[0] || b[1] < a[0] || a[3] < b[2] || b[3] < a[2] || a[5] < b[4] || b[5] < a[4]
}
export function intersectPaths(a, b) {
    if (!isPath(a) || !isPath(b)) {

        throw new DomainRefusal('intersect', 'two paths', `${describe(a)} and ${describe(b)}`)
    }
    const points = []
    let tol = 0
    const lefts = spansOf(a), rights = spansOf(b)
    const prepared = lefts.every(prepareBounds) && rights.every(prepareBounds)
    for (const left of lefts) {
        for (const right of rights) {
            if (prepared && disjoint(left.bounds, right.bounds)) continue
            const hit = prepared ? candidateCrossing(left, right) : spanCrossing(left, right)
            if (hit.kind === 'unresolved') {

                throw new Error(`intersect is unresolved: ${hit.reason}`)
            }
            if (hit.kind === 'overlap') throw new Error('intersect is unresolved: the spans overlap along one line')
            if (hit.kind !== 'point') continue

            tol = Math.max(tol, (sizeOf(left.from, left.to, right.from, right.to) ?? 0) * RELATIVE)
            if (!points.some((found) => samePlace(found, hit.at, tol))) points.push(hit.at)
        }
    }
    if (points.length === 1) return asKind(points[0], 'point')
    return makeCrossing(points)
}

export function* visits(path) {
    for (const run of path.runs) {
        for (let i = 0; i < run.length; i++) yield { place: run[i], start: i === 0 }
    }
}
export const isWalkName = (name) => name === 'path'

export const CALLABLE_ARITY = Object.freeze({ path: '*', intersect: 2, steps: 2, stops: '*' })
export function geometryCall(name, args) {
    if (name === 'path') {
        if (!Array.isArray(args) || args.length === 0) {
            throw new Error('a path needs at least one place')
        }
        return makePath([args.map(declaredPlace)])
    }
    if (name === 'intersect') return intersectPaths(args?.[0], args?.[1])
    return undefined
}
