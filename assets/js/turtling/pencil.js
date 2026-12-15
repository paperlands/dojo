import { dot, len, scale, sub } from './laws/vec3.js'
import { boundaryBetween } from './mafs/tower.js'

import { TracePassage, unavailable } from './trace_passage.js'

export const DEFAULT_CURVE_SEGMENTS = 24
const CHORD_GAP = 0.05
const MAX_DEPTH = 6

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
        const initial = at(from).get(column.frame.id)
        column.denied = initial.denied === true
        column.from = initial.position
        column.region = initial.region
    }
    const last = pencilInteriors(at, columns, segments, from, to)
    for (const column of columns) {
        const end = last.get(column.frame.id)
        if (end.denied) column.denied = true
        if (!column.fixedGrid) retainTurns(column, end.position)
        column.through = u => {
            const reading = u === to ? end : at(u).get(column.frame.id)
            return column.denied || reading.denied ? unavailable : tracePrefix(column, u, reading)
        }
        grid.set(column.frame, column)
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
function pencilInteriors(sample, columns, segments, from, to) {
    const steps = segments || DEFAULT_CURVE_SEGMENTS
    const eps = 32 * Number.EPSILON
    const pencils = columns.filter(c => !c.fixedGrid)
    function deniedBetween(column, lo, left, mid, right, hi) {
        if (column.denied || (lo >= from && left.denied) || (hi <= to && right.denied)) return true
        const center = (lo + hi) / 2
        if (center >= from && center <= to && mid.denied) return true
        if (!column.limits?.size) return false
        for (const key of column.limits) {
            const a = left.clearance.get(key), b = mid.clearance.get(key), c = right.clearance.get(key)
            const curvature = (a - b) + (c - b)
            if (!(curvature > 0)) continue
            const offset = (a - c) / (2 * curvature)
            if (!offset || Math.abs(offset) >= 1) continue
            const u = (lo + hi + offset * (hi - lo)) / 2
            if (from < u && u < to && sample(u).get(column.frame.id).denied) return true
        }
        return false
    }
    function deposit(u, row, targets) {
        for (const column of targets) {
            const reading = row.get(column.frame.id)
            if (reading.denied) column.denied = true
            column.points.push(reading.position)
            column.parameters.push(u)
        }
    }
    function refine(lo, a, hi, b, active, depth) {
        if (!active.length || hi <= from + eps || lo >= to - eps) return
        if (!depth && !active.some(c => c.spec)) return
        const u = (lo + hi) / 2, mid = sample(u)
        const bent = active.filter(column => {
            const id = column.frame.id
            const left = a.get(id), middle = mid.get(id), right = b.get(id)
            if (column.spec && deniedBetween(column, lo, left, middle, right, hi)) {
                column.denied = true
                return false
            }
            const x = left.position, y = middle.position, z = right.position
            const split = boundaryBetween(left.region, middle.region) ?? boundaryBetween(middle.region, right.region)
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

    let i = Math.floor((from + eps) * steps)
    let left = sample(i / steps)
    for (; i / steps < to - eps; i++) {
        const u = (i + 1) / steps, right = sample(u)
        refine(i / steps, left, u, right, pencils, MAX_DEPTH)
        if (u < to - eps) deposit(u, right, columns)
        left = right
    }
    return i / steps === to ? left : sample(to)
}
