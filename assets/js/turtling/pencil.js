import { add, dot, len, scale, sub } from './laws/vec3.js'
import { boundaryBetween } from './mafs/tower.js'

import { TracePassage, unavailable } from './trace_passage.js'

export const DEFAULT_CURVE_SEGMENTS = 24
const CHORD_GAP = 0.05
const MAX_DEPTH = 6
const MAX_PASSAGE_SEGMENTS = 32_768
const TURN_STEP = Math.PI / 24

export function angularSegments(angularRate) {
    const demand = angularRate / TURN_STEP
    return Math.max(DEFAULT_CURVE_SEGMENTS, Math.ceil(demand * (1 - 32 * Number.EPSILON)))
}

export function passageSegments({ angularRate, acceleration }) {
    if (!(angularRate >= 0 && acceleration >= 0)) return null
    let steps = angularSegments(angularRate)
    while (steps <= MAX_PASSAGE_SEGMENTS) {
        if (acceleration <= 8 * CHORD_GAP * steps * steps) return steps
        steps *= 2
    }
    return null
}

export function requireSegments(segments) {
    if (segments == null) throw new RangeError(`passage needs more than ${MAX_PASSAGE_SEGMENTS} segments; split the journey`)
    return segments
}

function chordResidual(chord, offset) {
    const t = dot(offset, chord) / (dot(chord, chord) || 1)
    return sub(offset, scale(chord, Math.min(1, Math.max(0, t))))
}

function misses(a, m, b, keepTurn = true) {
    const offset = sub(m, a)
    if (keepTurn && dot(offset, sub(b, m)) < -1e-18) return true
    return len(chordResidual(sub(b, a), offset)) > CHORD_GAP
}

export function pencilPrefix({ points, parameters }, u, end, line) {
    for (let i = 0; i < parameters.length && parameters[i] < u - 32 * Number.EPSILON; i++) line.push(points[i])
    line.push(end)
    return line
}

function tracePrefix({ from, points, parameters }, u, end) {
    const path = new TracePassage(from)
    let visit = false
    for (let i = 0; i < parameters.length && parameters[i] < u - 32 * Number.EPSILON; i++) {
        const point = points[i]
        if (point?.until) visit = u >= point.until || !!boundaryBetween(point.region, end.region)
        else {
            path.step(point, !visit)
            visit = false
        }
    }
    return path.step(end.position, !visit)
}

export function sharedSample(sample) {
    let last, row
    return u => {
        if (last !== u) {
            row = sample(u)
            last = u
        }
        return row
    }
}

export function pencilGrid(sample, columns, segments, from = 0, to = 1) {
    const grid = new Map()
    if (!columns.length || to <= from) return grid
    const at = sharedSample(sample)
    for (const column of columns) {
        column.points = []
        column.parameters = []
        column.key ??= column.frame.id
        const initial = at(from).get(column.key)
        column.deniedAt = initial.denied ? from : Infinity
        column.from = initial.position
        column.region = initial.region
    }
    const last = pencilInteriors(at, columns, segments, from, to)
    for (const column of columns) {
        const end = last.get(column.key)
        if (end.denied) column.deniedAt = Math.min(column.deniedAt, to)
        if (!column.fixedGrid) retainTurns(column, end.position)
        column.at = u => u === to ? end : at(u).get(column.key)
        column.through = u => {
            const reading = column.at(u)
            return u >= column.deniedAt || reading.denied ? unavailable : tracePrefix(column, u, reading)
        }
        grid.set(column.frame ?? column.key, column)
    }
    return grid
}

function passesThrough(a, m, b) {
    if (!a || !m || !b || a.until || m.until || b.until) return false
    const chord = sub(b, a), offset = sub(m, a)
    if (dot(offset, sub(b, m)) < 0) return false
    const span = len(chord)
    return chordResidual(chord, offset).every((x, i) =>
        Math.abs(x) <= 32 * Number.EPSILON * Math.min(span, Math.max(1, Math.abs(chord[i]))))
}

function retainTurns({ from, points, parameters }, end) {
    let kept = 0
    for (let i = 0; i < points.length; i++) {
        const next = i + 1 < points.length ? points[i + 1] : end
        if (passesThrough(from, points[i], next)) continue
        from = points[i]
        points[kept] = from
        parameters[kept++] = parameters[i]
    }
    points.length = parameters.length = kept
}
export function timedSamples(read, knots) {
    const samples = []
    const column = { key: 0, timed: true, points: samples }
    const at = sharedSample(t => new Map([[0, read(t)]]))
    const from = knots[0], to = knots.at(-1)
    samples.push(at(from).get(0))
    const last = pencilInteriors(at, [column], knots, from, to)
    if (column.unresolved) return null
    samples.push(last.get(0))
    return samples
}

function pencilInteriors(sample, columns, segments, from, to) {
    const knots = Array.isArray(segments) ? segments : null
    const steps = knots ? 0 : segments || DEFAULT_CURVE_SEGMENTS
    const eps = 32 * Number.EPSILON
    const pencils = columns.filter(c => !c.fixedGrid)
    function firstDenial(column, lo, left, mid, right, hi) {
        if (lo >= from && left.denied) return lo
        const center = (lo + hi) / 2
        let denied = column.deniedAt
        if (hi <= to && right.denied) denied = Math.min(denied, hi)
        if (center >= from && center <= to && mid.denied) denied = Math.min(denied, center)
        if (!column.limits?.size) return denied
        for (const key of column.limits) {
            const a = left.clearance.get(key), b = mid.clearance.get(key), c = right.clearance.get(key)
            const curvature = (a - b) + (c - b)
            if (!(curvature > 0)) continue
            const offset = (a - c) / (2 * curvature)
            if (!offset || Math.abs(offset) >= 1) continue
            const u = (lo + hi + offset * (hi - lo)) / 2
            if (from < u && u < to && u < denied && sample(u).get(column.key).denied) denied = u
        }
        return denied
    }
    function deposit(u, row, targets) {
        for (const column of targets) {
            const reading = row.get(column.key)
            if (reading.denied) column.deniedAt = Math.min(column.deniedAt, u)
            if (column.timed) column.points.push(reading)
            else {
                column.points.push(reading.position)
                column.parameters.push(u)
            }
        }
    }
    function refine(lo, a, hi, b, active, depth) {
        if (!active.length || hi <= from + eps || lo >= to - eps) return
        if (!depth && !active.some(c => c.spec || c.timed)) return
        const u = (lo + hi) / 2, mid = sample(u)
        const bent = active.filter(column => {
            const id = column.key
            const left = a.get(id), middle = mid.get(id), right = b.get(id)
            if (column.spec) {
                if (column.deniedAt <= lo) return false
                column.deniedAt = firstDenial(column, lo, left, middle, right, hi)
                if (column.deniedAt <= lo) return false
            }
            const x = left.position, y = middle.position, z = right.position
            const split = boundaryBetween(left.region, middle.region) ?? boundaryBetween(middle.region, right.region)
            if (column.timed) {
                const bent = len(sub(y, scale(add(x, z), 0.5))) > CHORD_GAP
                if (!depth && bent) column.unresolved = true
                return depth && bent
            }
            if (depth) return x && y && z ? split || misses(x, y, z) : !!(x || y || z)
            if (column.spec && x && z && (!y || split || misses(x, y, z, false))) {
                const region = lo < from ? column.region : left.region
                if (split === 'visits' && lo < from && !boundaryBetween(region, right.region)) return false
                column.points.push(split === 'visits' && y ? { region, until: hi } : null)
                column.parameters.push(Math.max(from, lo))
            }
            return false
        })
        if (!bent.length) return
        refine(lo, a, u, mid, bent, depth - 1)
        if (from + eps < u && u < to - eps) deposit(u, mid, bent)
        refine(u, mid, hi, b, bent, depth - 1)
    }

    let i = knots ? 0 : Math.floor((from + eps) * steps)
    let lo = knots ? from : i / steps
    let left = sample(lo)
    while (lo < to - eps) {
        const hi = knots ? (knots[i++] ?? to) : ++i / steps
        if (hi <= lo) continue
        const right = sample(hi)
        refine(lo, left, hi, right, pencils, MAX_DEPTH)
        if (hi < to - eps) deposit(hi, right, columns)
        lo = hi
        left = right
    }
    return lo === to ? left : sample(to)
}
