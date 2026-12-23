import { isBeing } from './frame.js'
import { polylineEpoch, staticPointEpoch } from './epoch.js'
import { sameVec3 } from './vec3.js'
import { forEachTracePoint } from './trace_builder.js'
import { parseColor } from './color_ink.js'
import { finiteScalar, valueKey, represented, compare, tagTuple, tupleKind, tupleText } from './numerics.js'

const MAX_VAR_DEPTH = 4
const DEFAULT_MAX_SIGHTINGS = 512

const zeroed = n => n === 0 ? 0 : n

function freezeVec(value) {
    if (!Array.isArray(value) || value.length !== 3) return null
    if (!value.every(Number.isFinite)) return null
    return Object.freeze([zeroed(value[0]), zeroed(value[1]), zeroed(value[2])])
}

function freezeRotation(value) {
    if (!value || typeof value !== 'object') return null
    const { w, x, y, z } = value
    if (![w, x, y, z].every(Number.isFinite)) return null
    const len = Math.hypot(w, x, y, z)
    if (!Number.isFinite(len) || !(len > 1e-6)) return null
    return Object.freeze({
        w: zeroed(w / len),
        x: zeroed(x / len),
        y: zeroed(y / len),
        z: zeroed(z / len),
    })
}

function freezeValue(value, depth) {
    if (typeof value === 'number') return Number.isFinite(value) ? represented(zeroed(value)) : undefined
    if (finiteScalar(value) || typeof value === 'string' || typeof value === 'boolean') return value
    if (Array.isArray(value)) {
        if (depth <= 0) return undefined
        const out = []
        for (let i = 0; i < value.length; i++) {
            const item = freezeValue(value[i], depth - 1)
            if (item === undefined) return undefined
            out.push(item)
        }
        return Object.freeze(tagTuple(out, tupleKind(value)))
    }
    if (isBeing(value)) return Object.freeze({ kind: 'being', name: typeof value.name === 'string' ? value.name : null })
    return undefined
}

const EMPTY = Object.freeze([])
const NO_VARS = Object.freeze({ vars: Object.freeze({}), omittedVars: EMPTY })

function freezeVars(scope) {
    const keys = scope && Object.keys(scope)
    if (!keys?.length) return NO_VARS
    const out = {}
    const omitted = []
    for (const key of keys.sort()) {
        if (key === '__depth__') continue
        const value = freezeValue(scope[key], MAX_VAR_DEPTH)
        if (value === undefined) {
            omitted.push(key)
            continue
        }
        out[key] = value
    }
    return {
        vars: Object.freeze(out),
        omittedVars: omitted.length > 0 ? Object.freeze(omitted) : EMPTY,
    }
}

function freezePairs(loopPath) {
    if (!Array.isArray(loopPath)) return Object.freeze([])
    const out = []
    for (const pair of loopPath) {
        if (!Array.isArray(pair) || pair.length < 2) continue
        const [headerLine, iteration] = pair
        if (!Number.isInteger(headerLine) || !Number.isFinite(iteration)) continue
        out.push(Object.freeze([headerLine, iteration]))
    }
    return Object.freeze(out)
}

function freezeStack(callStack) {
    if (!Array.isArray(callStack)) return Object.freeze([])
    return Object.freeze(callStack.filter(name => typeof name === 'string'))
}

const interval = Symbol('visit interval')
const hasMovement = row => row.endPosition && !row.displaced &&
    (interval in row || !sameVec3(row.position, row.endPosition))

export function visitEdges(row, emit) {
    if (!hasMovement(row)) return
    if (!row[interval]) return emit(row.position, row.endPosition, row.drew)
    const { root, first, after } = row[interval]
    let from = row.position
    let i = first
    forEachTracePoint(root, ({ pt, cont }) => {
        if (!sameVec3(from, pt, 0)) emit(from, pt, cont === 1)
        from = pt
        return ++i < after
    }, first)
}

export function createWitnessCollector({ basisDigest = null, lines = null, maxSightings = DEFAULT_MAX_SIGHTINGS } = {}) {
    const allow = lines == null ? null : lines instanceof Set ? lines : new Set(lines)
    const cap = Number.isInteger(maxSightings) && maxSightings > 0 ? maxSightings : DEFAULT_MAX_SIGHTINGS
    const root = { mark: null, turn: null, callStack: EMPTY, loopPath: EMPTY }
    const sightings = []
    const pending = new Map()
    let seq = 0
    let dropped = 0
    let filtered = 0
    let omittedVars = 0
    let lastRotation = null
    function rotationOf(q) {
        if (!q) return null
        if (lastRotation && q.w === lastRotation.w && q.x === lastRotation.x &&
            q.y === lastRotation.y && q.z === lastRotation.z) return lastRotation
        return lastRotation = freezeRotation(q)
    }

    function observe(raw) {
        if (raw == null || !Number.isInteger(raw.line)) return false
        if (allow !== null && !allow.has(raw.line)) {
            filtered++
            return false
        }
        if (sightings.length >= cap) {
            dropped += 1
            return false
        }
        const position = freezeVec(raw.position)
        if (position === null) return false
        const rotation = rotationOf(raw.rotation)
        const displaced = raw.displaced === true
        const endPosition = displaced ? null : freezeVec(raw.endPosition)
        const ink = raw.draw ?? raw.penDown === true
        const drew = ink && endPosition !== null && !sameVec3(position, endPosition)
        const endLine = Number.isInteger(raw.endLine) && raw.endLine >= raw.line ? raw.endLine : raw.line
        const { vars, omittedVars: omitted } = freezeVars(raw.scope)
        omittedVars += omitted.length
        const scope = raw.context ?? root
        const nameRange = raw.nameRange && Number.isInteger(raw.nameRange.from) &&
            Number.isInteger(raw.nameRange.to) && typeof raw.nameRange.name === 'string'
            ? Object.freeze({ from: raw.nameRange.from, to: raw.nameRange.to, name: raw.nameRange.name })
            : null
        const row = {
            seq: seq++,
            atMs: Number.isFinite(raw.atMs) ? zeroed(raw.atMs) : null,
            line: raw.line,
            endLine,
            nodeType: typeof raw.nodeType === 'string' ? raw.nodeType : null,
            nodeValue: typeof raw.nodeValue === 'string' ? raw.nodeValue : null,
            frameName: typeof raw.frameName === 'string' ? raw.frameName : null,
            owner: raw.owner ?? null,
            launch: raw.launch ?? null,
            writes: raw.writes ?? EMPTY,
            nameRange,
            termsTruncated: raw.termsTruncated === true,
            callDepth: Number.isInteger(raw.callDepth) ? raw.callDepth : 0,
            callStack: raw.callStack ? freezeStack(raw.callStack) : scope.callStack,
            loopPath: raw.loopPath ? freezePairs(raw.loopPath) : scope.loopPath,
            turn: scope.turn,
            context: scope.mark,
            invocation: raw.invocation ?? null,
            previous: finiteScalar(raw.previous) ? represented(raw.previous) : null,
            scalar: finiteScalar(raw.scalar) ? represented(raw.scalar) : null,
            terms: Array.isArray(raw.terms) && Object.isFrozen(raw.terms) ? raw.terms : null,
            stmtTag: Number.isInteger(raw.stmtTag) ? raw.stmtTag : null,
            penDown: raw.penDown === true,
            drew,
            displaced,
            color: typeof raw.color === 'string' || typeof raw.color === 'number' ? raw.color : null,
            ...(Number.isFinite(raw.thickness) ? { thickness: raw.thickness } : null),
            ...(raw.durationMs > 0 ? { durationMs: raw.durationMs } : null),
            position,
            rotation,
            endRotation: displaced ? null : rotationOf(raw.endRotation),
            endPosition,
            vars,
            omittedVars: omitted,
        }
        if (raw.sweep && rotation && row.endRotation && endPosition) {
            const { omegaRad, axial } = raw.sweep
            row.sweep = Object.freeze({ omegaRad: Object.freeze([...omegaRad]), axial })
        }
        if (raw.readTrace && endPosition) {
            if (!pending.has(raw.readTrace)) pending.set(raw.readTrace, [])
            pending.get(raw.readTrace).push({ row, first: raw.firstPoint, after: raw.afterPoint })
        } else Object.freeze(row)
        sightings.push(row)
        return true
    }

    function seal(experiment = null) {
        for (const [read, ranges] of pending) {
            const root = read()
            for (const { row, first, after } of ranges) {
                row[interval] = Object.freeze({ root, first, after })
                row.drew = false
                let moved = false
                visitEdges(row, (_, __, draw) => {
                    moved = true
                    row.drew ||= draw
                })
                if (!moved) delete row[interval]
                Object.freeze(row)
            }
        }
        pending.clear()
        return Object.freeze({
            basisDigest,
            experiment,
            sightings: Object.freeze([...sightings]),
            dropped,
            filtered,
            truncated: dropped > 0,
            omittedVars,
        })
    }

    return Object.freeze({ observe, seal })
}

const sighted = witness => witness?.sightings ?? []

const recordings = new WeakMap()

function indexOf(witness) {
    if (recordings.has(witness)) return recordings.get(witness)
    const headers = new Map(), groups = new Map()
    const origins = new Map()
    function group(mark) {
        if (groups.has(mark)) return groups.get(mark)
        const branch = { direct: [], walk: [] }
        groups.set(mark, branch)
        if (mark.parent) group(mark.parent).walk.push(branch)
        return branch
    }
    for (const row of sighted(witness)) {
        if (row.launch) origins.set(row.launch, row)
        if (row.writes) for (const write of row.writes) origins.set(write, row)
        if (row.nodeType === 'Loop' && !headers.has(row.line)) headers.set(row.line, [])
        const mark = row.context ?? row.turn
        if (!mark) continue
        const branch = group(mark)
        if (row.turn && !branch.direct.length) {
            if (!headers.has(row.turn.line)) headers.set(row.turn.line, [])
            headers.get(row.turn.line).push(row)
        }
        branch.direct.push(row)
        if (row.sweep || hasMovement(row)) branch.walk.push(row)
    }
    for (const entries of headers.values()) Object.freeze(entries)
    for (const branch of groups.values()) Object.freeze(branch.direct)
    const index = { headers, groups, origins }
    recordings.set(witness, index)
    return index
}

export function originOf(witness, token) {
    return token ? indexOf(witness).origins.get(token) ?? null : null
}

export function readersOf(witness, write) {
    if (!originOf(witness, write)) return EMPTY
    const index = indexOf(witness)
    if (!index.readers) {
        const readers = new Map()
        for (const row of sighted(witness)) {
            if (row.termsTruncated) continue
            for (const term of row.terms ?? EMPTY) {
                if (!term.write) continue
                let rows = readers.get(term.write)
                if (!rows) readers.set(term.write, rows = [])
                if (rows.at(-1) !== row) rows.push(row)
            }
        }
        for (const rows of readers.values()) Object.freeze(rows)
        index.readers = readers
    }
    return index.readers.get(write) ?? EMPTY
}
export function loopVisits(witness, line) {
    return indexOf(witness).headers.get(line) ?? null
}

export function directVisits(witness, mark) {
    return indexOf(witness).groups.get(mark)?.direct ?? EMPTY
}

export function visitMovements(witness, mark) {
    const root = indexOf(witness).groups.get(mark)
    if (!root) return EMPTY
    const result = []
    function append(branch) {
        for (const item of branch.walk) {
            if (item.walk) append(item)
            else result.push(item)
        }
    }
    append(root)
    return Object.freeze(result)
}

export function relatedVisit(visits, anchor) {
    if (!anchor) return null
    if (visits.includes(anchor)) return anchor
    const current = anchor.invocation ?? anchor.context ?? anchor.turn
    if (!current) return null
    const path = new Map()
    for (let at = current; at; at = at.parent) path.set(at, path.size)
    let nearest = null, distance = Infinity
    for (const visit of visits) {
        for (let at = visit.invocation ?? visit.context ?? visit.turn; at; at = at.parent) {
            const rank = path.get(at)
            if (rank == null || rank >= distance) continue
            if (!rank) return visit
            nearest = visit
            distance = rank
        }
    }
    return nearest
}

export function sightingsAtLine(witness, line) {
    if (!Number.isInteger(line)) return Object.freeze([])
    const all = sighted(witness)
    const exact = all.filter(s => s.line === line)
    if (exact.length > 0) return Object.freeze(exact)
    const enclosing = all.filter(s => s.line <= line && line <= s.endLine)
    if (enclosing.length === 0) return Object.freeze([])
    let minSpan = Infinity
    for (const s of enclosing) minSpan = Math.min(minSpan, s.endLine - s.line)
    return Object.freeze(enclosing.filter(s => (s.endLine - s.line) === minSpan))
}

const keysEqual = (a, b) => a === b || JSON.stringify(a, valueKey) === JSON.stringify(b, valueKey)

export function summarizeVisits(visits, line) {
    if (!visits.length) return null
    let minDepth = Infinity, maxDepth = -Infinity
    for (const visit of visits) {
        minDepth = Math.min(minDepth, visit.callDepth)
        maxDepth = Math.max(maxDepth, visit.callDepth)
    }
    return Object.freeze({ line, visits: visits.length, minDepth, maxDepth })
}

export function summarizeLine(witness, line) {
    const visits = sightingsAtLine(witness, line)
    const summary = summarizeVisits(visits, line)
    if (!summary) return null
    const paths = new Map()
    for (const visit of visits) {
        for (const name of Object.keys(visit.vars)) {
            const key = JSON.stringify([visit.callStack, name])
            if (!paths.has(key)) paths.set(key, { callStack: visit.callStack, name, values: [] })
            paths.get(key).values.push(visit.vars[name])
        }
    }
    const trajectories = []
    for (const entry of paths.values()) {
        const values = entry.values
        const constant = values.every(value => keysEqual(value, values[0]))
        const numeric = values.every(finiteScalar)
        const monotonic = numeric && values.every((value, i) => i === 0 || compare(value, values[i - 1]) >= 0)
        const antitone = numeric && values.every((value, i) => i === 0 || compare(value, values[i - 1]) <= 0)
        trajectories.push(Object.freeze({
            callStack: entry.callStack,
            name: entry.name,
            values: Object.freeze([...values]),
            constant,
            monotonic: monotonic || antitone,
        }))
    }
    return Object.freeze({
        ...summary,
        trajectories: Object.freeze(trajectories),
    })
}

function pointToSegment(point, from, to) {
    const ax = from[0], ay = from[1], az = from[2]
    const bx = to[0], by = to[1], bz = to[2]
    const dx = bx - ax, dy = by - ay, dz = bz - az
    const lengthSq = dx * dx + dy * dy + dz * dz
    let t = lengthSq > 0 ? ((point[0] - ax) * dx + (point[1] - ay) * dy + (point[2] - az) * dz) / lengthSq : 0
    t = Math.min(1, Math.max(0, t))
    const cx = ax + dx * t, cy = ay + dy * t, cz = az + dz * t
    return Math.hypot(point[0] - cx, point[1] - cy, point[2] - cz)
}

function nearest(witness, point, line, limit, eps, project) {
    const pool = Number.isInteger(line) ? sightingsAtLine(witness, line) : sighted(witness)
    const scored = []
    let best = Infinity
    for (const sighting of pool) {
        let a = project(sighting.position)
        let distance = a ? pointToSegment(point, a, a) : Infinity
        visitEdges(sighting, (_, to) => {
            const b = project(to)
            if (b) distance = Math.min(distance, pointToSegment(point, a ?? b, b))
            a = b
        })
        if (distance <= limit + eps) {
            best = Math.min(best, distance)
            scored.push({ sighting, distance })
        }
    }
    if (!Number.isFinite(best) || best > limit) return null
    const matches = scored.filter(entry => entry.distance <= best + eps).map(entry => entry.sighting)
    return Object.freeze({ distance: best, matches: Object.freeze(matches) })
}

export function nearestSighting(witness, worldPoint, { line = null, maxDist = Infinity, tieEps = 1e-6 } = {}) {
    if (!freezeVec(worldPoint)) return null
    const eps = Number.isFinite(tieEps) && tieEps >= 0 ? tieEps : 1e-6
    return nearest(witness, worldPoint, line, maxDist, eps, p => p)
}

function readScreen2D(pt) {
    const [x, y] = Array.isArray(pt) ? pt : [pt?.x, pt?.y]
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y, 0] : null
}

export function nearestSightingProjected(witness, screenPt, project, { line = null, maxDistPx = 18, tieEpsPx = 0.75 } = {}) {
    const target = readScreen2D(screenPt)
    if (!target || typeof project !== 'function') return null
    if (typeof witness?.basisDigest !== 'string' || witness.basisDigest.length === 0) return null
    const limit = Number.isFinite(maxDistPx) && maxDistPx >= 0 ? maxDistPx : 18
    const eps = Number.isFinite(tieEpsPx) && tieEpsPx >= 0 ? tieEpsPx : 0.75
    return nearest(witness, target, line, limit, eps, p => readScreen2D(project(p)))
}

export function sightingEpoch(sighting) {
    if (sighting == null || !freezeVec(sighting.position)) return null
    const points = [sighting.position]
    visitEdges(sighting, (_, to) => points.push(to))
    const epoch = polylineEpoch(points)
    if (epoch) return Object.freeze({ epoch })
    return Object.freeze({ epoch: staticPointEpoch(sighting.position) })
}

const show = value => {
    if (Array.isArray(value)) return tupleText(value, show)
    if (value && typeof value === 'object' && value.kind === 'being') return value.name ?? 'being'
    return String(value)
}

export function formatVisitContext(mark) {
    const path = []
    for (let at = mark; at; at = at.parent) {
        path.push(at.index == null ? `${at.name} at ${at.line}` : `loop ${at.line} · iter ${at.index}`)
    }
    return path.reverse().join(' › ')
}
export function formatSightingLabel(sighting) {
    if (sighting == null) return ''
    const parts = []
    if (sighting.callDepth > 0) parts.push(`depth ${sighting.callDepth}`)
    const loop = sighting.loopPath.at(-1)
    if (sighting.context) parts.push(formatVisitContext(sighting.context))
    else if (loop) parts.push(`loop ${loop[0]} · iter ${loop[1]}`)
    const bindings = Object.keys(sighting.vars).sort().map(name => `${name} = ${show(sighting.vars[name])}`)
    if (bindings.length > 0) parts.push(bindings.join(', '))
    return parts.join(' · ')
}

const EMPTY_SWATCHES = Object.freeze([])

export function colorSwatchOf(value) {
    if (typeof value === 'string') {
        const parsed = parseColor(value)
        if (!parsed) return null
        return Object.freeze({ css: parsed.css, hex: parsed.hex, special: parsed.special })
    }
    if (Array.isArray(value) && tupleKind(value) === 'color') {
        const parsed = parseColor(value)
        if (!parsed) return null
        return Object.freeze({ css: parsed.css, hex: parsed.hex, special: parsed.special })
    }
    return null
}

export function collectSightingSwatches(sighting) {
    const vars = sighting?.vars
    if (!vars || typeof vars !== 'object') return EMPTY_SWATCHES
    const out = []
    for (const name of Object.keys(vars).sort()) {
        const swatch = colorSwatchOf(vars[name])
        if (!swatch) continue
        out.push(Object.freeze({ name, css: swatch.css, hex: swatch.hex, special: swatch.special }))
    }
    return out.length > 0 ? Object.freeze(out) : EMPTY_SWATCHES
}

const clocks = new WeakMap()

function clockOf(visits) {
    const cached = clocks.get(visits)
    if (cached) return cached
    let stable = Object.isFrozen(visits)
    let ordered = true
    let last = -Infinity
    for (const row of visits) {
        stable &&= Object.isFrozen(row)
        if (!Number.isFinite(row?.atMs) || row.atMs < last) ordered = false
        last = row?.atMs
    }

    const order = ordered ? null : Array.from(visits.keys())
        .filter(i => Number.isFinite(visits[i]?.atMs))
        .sort((a, b) => visits[a].atMs - visits[b].atMs)
    const size = order ? order.length : visits.length
    const index = i => order ? order[i] : i
    const time = i => visits[index(i)].atMs
    const clock = {
        distinct: size > 1 && time(0) !== time(size - 1),
        at(tMs, preferred) {
            if (!Number.isFinite(tMs)) return -1
            let lo = 0, hi = size
            while (lo < hi) {
                const mid = Math.floor((lo + hi) / 2)
                if (time(mid) <= tMs) lo = mid + 1
                else hi = mid
            }
            if (!lo) return -1
            const end = lo - 1
            if (preferred && preferred.atMs === time(end)) {
                for (let i = end; i >= 0 && time(i) === preferred.atMs; i--)
                    if (visits[index(i)] === preferred) return index(i)
            }
            return index(end)
        },
    }
    if (stable) clocks.set(visits, clock)
    return clock
}

export function hasDistinctTimes(visits) {
    return Array.isArray(visits) && visits.length > 1 && clockOf(visits).distinct
}

export function visitIndexAtTime(visits, tMs, preferred = null) {
    if (!Array.isArray(visits) || visits.length < 2) return -1
    const clock = clockOf(visits)
    return clock.distinct ? clock.at(tMs, preferred) : -1
}

export function encounterIndex(visits, tMs, preferred = null) {
    if (!Number.isFinite(tMs)) return -1
    return clockOf(visits).at(tMs, preferred)
}

export function matchesPlayback(witness, play) {
    if (!play?.authorized || !Number.isFinite(play.tMs) || play.alone === false) return false
    if (play.caught === true || play.handGrabbing === true || play.moon?.comparing === true) return false
    if (play.incarnationPhase === 'fault') return false
    const trial = witness?.experiment
    if (!witness || witness.truncated || witness.filtered > 0) return false
    if (trial?.kind !== 'detached' || !trial.standalone || trial.ageMs !== null || trial.extent !== 'finished') return false
    if (typeof play.admittedSource !== 'string' || play.admittedSource !== trial.source) return false
    return true
}

export function isTimeCompatible(witness, visits, play) {
    return play?.phase === 'paused' && play.canScrub === true && matchesPlayback(witness, play) && hasDistinctTimes(visits)
}
