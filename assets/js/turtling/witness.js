import { isBeing, isReversed, referent } from './reference.js'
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
    if (isReversed(value)) return Object.freeze({ kind: 'bearing', name: referent(value).name, away: true })
    return undefined
}

const EMPTY = Object.freeze([])
const NO_VARS = Object.freeze({ vars: Object.freeze({}), omittedVars: EMPTY })

function freezeVars(scope) {
    const keys = scope && Object.keys(scope)
    if (!keys?.length || (keys.length === 1 && keys[0] === '__depth__')) return NO_VARS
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
export const hasMovement = row => row.endPosition && !row.displaced &&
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

export function createWitnessCollector({ basisDigest = null, lines = null, maxSightings = DEFAULT_MAX_SIGHTINGS, readingsOnly = false } = {}) {
    const allow = lines == null ? null : lines instanceof Set ? lines : new Set(lines)
    const cap = Number.isInteger(maxSightings) && maxSightings > 0 ? maxSightings : DEFAULT_MAX_SIGHTINGS
    const root = { mark: null, turn: null, callStack: EMPTY, loopPath: EMPTY }
    const sightings = []
    const pending = new Map()
    const calls = new Map()
    let seq = 0
    let dropped = 0
    let filtered = 0
    let omittedVars = 0
    let lastPosition = null
    function positionOf(p) {
        if (lastPosition && Array.isArray(p) && p.length === 3 &&
            p[0] === lastPosition[0] && p[1] === lastPosition[1] && p[2] === lastPosition[2]) return lastPosition
        return lastPosition = freezeVec(p)
    }
    let lastRotation = null, w, x, y, z
    function rotationOf(q) {
        if (!q) return null
        if (lastRotation && q.w === w && q.x === x && q.y === y && q.z === z) return lastRotation
        w = q.w
        x = q.x
        y = q.y
        z = q.z
        return lastRotation = freezeRotation(q)
    }

    function retainApplications(row, raw) {
        if (raw.generated) row.generated = true
        if (raw.callsTruncated) row.callsTruncated = true
        else if (raw.applications) row.applications = raw.applications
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
        const endLine = Number.isInteger(raw.endLine) && raw.endLine >= raw.line ? raw.endLine : raw.line
        const scope = raw.context ?? root
        const nodeType = typeof raw.nodeType === 'string' ? raw.nodeType : null
        const nodeValue = typeof raw.nodeValue === 'string' ? raw.nodeValue : null
        const frameName = typeof raw.frameName === 'string' ? raw.frameName : null
        const terms = Array.isArray(raw.terms) && Object.isFrozen(raw.terms) ? raw.terms : null
        const nameRange = raw.nameRange && Number.isInteger(raw.nameRange.from) &&
            Number.isInteger(raw.nameRange.to) && typeof raw.nameRange.name === 'string'
            ? Object.freeze({ from: raw.nameRange.from, to: raw.nameRange.to, name: raw.nameRange.name })
            : null
        if (readingsOnly) {
            const reading = {
                seq: seq++, line: raw.line, endLine, nodeType, nodeValue, frameName,
                owner: raw.owner ?? null, launch: raw.launch ?? null,
                turn: scope.turn, context: scope.mark, invocation: raw.invocation ?? null,
                nameRange, writes: raw.writes ?? EMPTY, terms,
                condition: raw.condition,
                termsTruncated: raw.termsTruncated === true,
                previous: finiteScalar(raw.previous) ? represented(raw.previous) : null,
                scalar: finiteScalar(raw.scalar) ? represented(raw.scalar) : null,
            }
            retainApplications(reading, raw)
            sightings.push(Object.freeze(reading))
            return true
        }
        const position = positionOf(raw.position)
        if (position === null) return false
        const rotation = rotationOf(raw.rotation)
        const displaced = raw.displaced === true
        const endPosition = displaced ? null : positionOf(raw.endPosition)
        const ink = raw.draw ?? raw.penDown === true
        const drew = ink && endPosition !== null && !sameVec3(position, endPosition)
        const { vars, omittedVars: omitted } = freezeVars(raw.readScope ? raw.readScope() : raw.scope)
        omittedVars += omitted.length
        const row = {
            seq: seq++,
            atMs: Number.isFinite(raw.atMs) ? zeroed(raw.atMs) : null,
            line: raw.line,
            endLine,
            nodeType, nodeValue, frameName,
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
            terms,
            stmtTag: Number.isInteger(raw.stmtTag) ? raw.stmtTag : null,
            penDown: raw.penDown === true,
            drew,
            displaced,
            color: typeof raw.color === 'string' || typeof raw.color === 'number' ? raw.color : null,
            position,
            rotation,
            endRotation: displaced ? null : rotationOf(raw.endRotation),
            endPosition,
            vars,
            omittedVars: omitted,
        }
        retainApplications(row, raw)
        if (typeof raw.condition === 'boolean') row.condition = raw.condition
        if (Number.isFinite(raw.thickness)) row.thickness = raw.thickness
        if (raw.durationMs > 0) row.durationMs = raw.durationMs
        if (raw.stepToken) row.stepToken = raw.stepToken
        if (raw.inscription) row.inscription = raw.inscription
        if (raw.blockedOn && (raw.blockedOn.target || typeof raw.blockedOn.name === 'string')) {
            const startMs = Number.isFinite(raw.blockedOn.startMs) ? zeroed(raw.blockedOn.startMs) : row.atMs
            const wakeMs = Number.isFinite(raw.blockedOn.wakeMs) ? zeroed(raw.blockedOn.wakeMs) : row.atMs
            row.blockedOn = Object.freeze({
                target: raw.blockedOn.target ?? null,
                name: typeof raw.blockedOn.name === 'string' ? raw.blockedOn.name : (raw.blockedOn.target?.name ?? null),
                startMs,
                wakeMs,
                waitMs: Number.isFinite(startMs) && Number.isFinite(wakeMs) ? Math.max(0, zeroed(wakeMs - startMs)) : 0,
                ...(raw.blockedOn.wakeStep ? { wakeStep: raw.blockedOn.wakeStep } : null),
                ...(raw.blockedOn.resolved === true ? { resolved: true } : null),
            })
        }
        if (raw.law && typeof raw.law === 'object') {
            row.law = Object.freeze({
                kind: raw.law.kind,
                ...(typeof raw.law.feature === 'string' ? { feature: raw.law.feature } : null),
                ...(typeof raw.law.name === 'string' ? { name: raw.law.name } : null),
                ...(typeof raw.law.axis === 'string' ? { axis: raw.law.axis } : null),
                ...(typeof raw.law.aim === 'string' ? { aim: raw.law.aim } : null),
                ...(Array.isArray(raw.law.subjects) ? { subjects: Object.freeze([...raw.law.subjects]) } : null),
                ...(typeof raw.law.op === 'string' ? { op: raw.law.op } : null),
                ...(typeof raw.law.live === 'boolean' ? { live: raw.law.live } : null),
                ...(typeof raw.law.settled === 'boolean' ? { settled: raw.law.settled } : null),
                ...(typeof raw.law.address === 'string' ? { address: raw.law.address } : null),
            })
        }
        if (raw.sweep && rotation && row.endRotation && endPosition) {
            const { omegaRad, axial } = raw.sweep
            row.sweep = Object.freeze({ omegaRad: Object.freeze([...omegaRad]), axial })
        }
        if (raw.readTrace && endPosition) {
            if (!pending.has(raw.readTrace)) pending.set(raw.readTrace, [])
            pending.get(raw.readTrace).push({ row, first: raw.firstPoint, after: raw.afterPoint })
        } else if (row.invocation) calls.set(row.invocation, row)
        else Object.freeze(row)
        sightings.push(row)
        return true
    }

    function complete(invocation, pose, atMs = null) {
        const row = calls.get(invocation)
        if (!row) return
        calls.delete(invocation)
        const position = positionOf(pose.position), rotation = rotationOf(pose.rotation)
        if (position && rotation) row.returnPose = Object.freeze({
            position, rotation, seq: seq++, atMs: Number.isFinite(atMs) ? zeroed(atMs) : null,
        })
        Object.freeze(row)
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
        for (const row of calls.values()) Object.freeze(row)
        calls.clear()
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

    return Object.freeze({ observe, complete, seal })
}

export function witnessUnfinished(witness) {
    const extent = witness?.experiment?.extent
    return extent != null && extent !== 'finished'
}

export function witnessClosed(witness) {
    return Boolean(witness && !witness.truncated && !(witness.filtered > 0) && !witnessUnfinished(witness))
}

export function witnessCapped(witness) {
    return Boolean(witness && (witness.truncated || witnessUnfinished(witness)))
}

const sighted = witness => witness?.sightings ?? []

const movements = new WeakMap()
const provenance = new WeakMap()

function movementIndex(witness) {
    if (movements.has(witness)) return movements.get(witness)
    const headers = new Map(), groups = new Map()
    function group(mark) {
        if (groups.has(mark)) return groups.get(mark)
        const branch = { direct: [], walk: [] }
        groups.set(mark, branch)
        if (mark.parent) group(mark.parent).walk.push(branch)
        return branch
    }
    for (const row of sighted(witness)) {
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
    const index = { headers, groups }
    movements.set(witness, index)
    return index
}

function sourcesOf(witness) {
    if (provenance.has(witness)) return provenance.get(witness)
    const origins = new Map(), last = new Map()
    const runs = new Map(), counts = new Map()
    for (const row of sighted(witness)) {
        const { owner } = row
        if (owner?.launchedBy && !runs.has(owner)) {
            const n = (counts.get(owner.name) ?? 0) + 1
            counts.set(owner.name, n)
            runs.set(owner, n)
        }
        if (row.launch) origins.set(row.launch, row)
        if (row.stepToken) origins.set(row.stepToken, row)
        for (const write of row.writes ?? EMPTY) {
            origins.set(write, row)
            const role = write.site ?? row.nameRange?.from
            if (role != null) last.set(role, row.seq)
        }
    }
    const index = { origins, last, readers: null, runs, counts }
    provenance.set(witness, index)
    return index
}

const populations = new WeakMap()

export function runPopulation(rows) {
    if (!rows) return { multi: false, stable: true }
    const cached = populations.get(rows)
    if (cached) return cached
    let first, multi = false, stable = Object.isFrozen(rows)
    for (const row of rows) {
        stable &&= Object.isFrozen(row)
        if (!row?.owner) continue
        first ??= row.owner
        if (row.owner !== first) multi = true
    }
    const result = { multi, stable }
    if (stable) populations.set(rows, result)
    return result
}

export function runLabel(witness, owner) {
    if (!owner?.launchedBy || !owner.name) return null
    const { runs, counts } = sourcesOf(witness)
    if (!runs.has(owner)) return null
    return counts.get(owner.name) > 1 ? owner.name + ' · ' + runs.get(owner) : owner.name
}

export function originOf(witness, token) {
    return token ? sourcesOf(witness).origins.get(token) ?? null : null
}

export function operandsOf(row) {
    const terms = row.terms ?? EMPTY
    if (!row.applications) return terms
    let operands
    for (const call of row.applications) {
        if (call.discarded || call.unavailable) continue
        for (const term of call.terms) if (term.write) (operands ??= terms.slice()).push(term)
    }
    return operands ?? terms
}

export function readersOf(witness, write) {
    if (!write) return EMPTY
    const index = sourcesOf(witness)
    if (!index.origins.has(write)) return EMPTY
    if (!index.readers) {
        const readers = new Map()
        for (const row of sighted(witness)) {
            if (row.termsTruncated) continue
            for (const term of operandsOf(row)) {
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

export function frameChange(row) {
    const end = row.returnPose, start = row.rotation
    if (!end || !start || row.displaced) return null
    const q = end.rotation
    const sign = start.w * q.w + start.x * q.x + start.y * q.y + start.z * q.z < 0 ? -1 : 1
    const chord = Math.hypot(start.w - sign * q.w, start.x - sign * q.x, start.y - sign * q.y, start.z - sign * q.z)
    return {
        distance: Math.hypot(...row.position.map((v, i) => v - end.position[i])),
        degrees: 4 * Math.asin(chord / 2) * 180 / Math.PI,
    }
}

export function unfold(witness, seeds, report = null) {
    if (!seeds.length || !witnessClosed(witness)) return null
    const { origins, last } = sourcesOf(witness)
    const consumed = new Set(), moves = new Set(), returns = new Map()
    const pending = []
    const start = origins.get(seeds[0])
    if (!start) return null
    const focus = seeds[0].site ?? start.nameRange?.from
    if (focus == null) return null

    function enter(row, write, trail) {
        const role = write.site ?? row.nameRange?.from
        if (role == null || row.termsTruncated) return
        for (let p = trail; p; p = p.parent) {
            if (p.role !== role || p.owner !== row.owner) continue
            if (role === focus && row.owner === start.owner && seeds.length === 1) returns.set(write, row)
            return
        }
        const seen = trail.seen ??= new Set()
        if (seen.has(write)) return
        seen.add(write)
        const next = last.get(role) > row.seq ? { role, owner: row.owner, parent: trail } : trail
        pending.push({ write, trail: next })
    }

    const root = {}
    for (const seed of seeds) {
        const row = origins.get(seed)
        if (!row || (seed.site ?? row.nameRange?.from) !== focus) return null
        enter(row, seed, root)
    }
    const limit = witness.sightings.length * 16
    let budget = limit
    while (pending.length) {
        const { write, trail } = pending.pop()
        for (const row of readersOf(witness, write)) {
            if (--budget < 0) {
                report?.(witness, seeds.length, limit, null)
                return null
            }
            for (const read of operandsOf(row)) {
                if (read.write !== write || read.discarded) continue
                consumed.add(read)
                moves.add(row)
                const output = row.writes.find(t => t.slot === read.slot)
                if (output) enter(row, output, trail)
            }
        }
    }
    report?.(witness, seeds.length, limit - budget, moves.size)
    return { moves: [...moves].sort((a, b) => a.seq - b.seq), returns, consumed }
}

export function loopVisits(witness, line) {
    return movementIndex(witness).headers.get(line) ?? null
}

export function directVisits(witness, mark) {
    return movementIndex(witness).groups.get(mark)?.direct ?? EMPTY
}

export function visitMovements(witness, mark) {
    const root = movementIndex(witness).groups.get(mark)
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

export function expressionVisits(witness, line) {
    const rows = sightingsAtLine(witness, line)
    return rows.some(row => row.generated) ? Object.freeze(rows.filter(row => !row.generated)) : rows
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
    const ax = from[0], ay = from[1], az = from[2] ?? 0
    const bx = to[0], by = to[1], bz = to[2] ?? 0
    const dx = bx - ax, dy = by - ay, dz = bz - az
    const lengthSq = dx * dx + dy * dy + dz * dz
    let t = lengthSq > 0 ? ((point[0] - ax) * dx + (point[1] - ay) * dy + (point[2] - az) * dz) / lengthSq : 0
    t = Math.min(1, Math.max(0, t))
    const cx = ax + dx * t, cy = ay + dy * t, cz = az + dz * t
    return Math.hypot(point[0] - cx, point[1] - cy, point[2] - cz)
}

function nearest(witness, point, line, limit, eps, project, tipRadius = 0, projectSegment) {
    const pool = Number.isInteger(line) ? sightingsAtLine(witness, line) : sighted(witness)
    const scored = []
    const tips = []
    let best = Infinity, tipDistance = Infinity
    for (const sighting of pool) {
        let a = project(sighting.position)
        let distance = a ? pointToSegment(point, a, a) : Infinity
        const start = a
        visitEdges(sighting, (from, to) => {
            const b = project(to)
            const clipped = projectSegment && (!a || !b) ? projectSegment(from, to) : null
            if (clipped) distance = Math.min(distance, pointToSegment(point, clipped[0], clipped[1]))
            else if (b) distance = Math.min(distance, pointToSegment(point, a ?? b, b))
            a = b
        })
        if (tipRadius && a && start) {
            const gap = Math.hypot(a[0] - point[0], a[1] - point[1])
            if (gap <= limit && gap <= tipRadius && gap * 3 < Math.hypot(a[0] - start[0], a[1] - start[1])) {
                tips.push({ sighting, distance: gap })
                tipDistance = Math.min(tipDistance, gap)
            }
        }
        if (distance <= limit + eps) {
            best = Math.min(best, distance)
            scored.push({ sighting, distance })
        }
    }
    if (tips.length) best = tipDistance
    if (!Number.isFinite(best) || best > limit) return null
    const matches = (tips.length ? tips : scored).filter(entry => entry.distance <= best + eps).map(entry => entry.sighting)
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

export function nearestSightingProjected(witness, screenPt, project, { line = null, maxDistPx = 18, tieEpsPx = 0.75, tipRadius = 0, projectSegment } = {}) {
    const target = readScreen2D(screenPt)
    if (!target || typeof project !== 'function') return null
    if (typeof witness?.basisDigest !== 'string' || witness.basisDigest.length === 0) return null
    const limit = Number.isFinite(maxDistPx) && maxDistPx >= 0 ? maxDistPx : 18
    const eps = Number.isFinite(tieEpsPx) && tieEpsPx >= 0 ? tieEpsPx : 0.75
    return nearest(witness, target, line, limit, eps, p => readScreen2D(project(p)), tipRadius, projectSegment)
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
    let lastSeq = -Infinity
    for (const row of visits) {
        stable &&= Object.isFrozen(row)
        const seq = Number.isInteger(row?.seq) ? row.seq : null
        if (!Number.isFinite(row?.atMs) || row.atMs < last ||
            (row.atMs === last && seq !== null && seq < lastSeq)) ordered = false
        last = row?.atMs
        lastSeq = seq ?? -Infinity
    }

    const order = ordered ? null : Array.from(visits.keys())
        .filter(i => Number.isFinite(visits[i]?.atMs))
        .sort((a, b) => {
            const dt = visits[a].atMs - visits[b].atMs
            if (dt !== 0) return dt
            const sa = visits[a].seq, sb = visits[b].seq
            return Number.isInteger(sa) && Number.isInteger(sb) ? sa - sb : a - b
        })
    const size = order ? order.length : visits.length
    const index = i => order ? order[i] : i
    const time = i => visits[index(i)].atMs
    function bounds(tMs) {
        let lo = 0, hi = size
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2)
            if (time(mid) < tMs) lo = mid + 1
            else hi = mid
        }
        const first = lo
        hi = size
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2)
            if (time(mid) <= tMs) lo = mid + 1
            else hi = mid
        }
        return [first, lo - 1]
    }
    const ranks = order && new Int32Array(visits.length).fill(-1)
    order?.forEach((i, k) => { ranks[i] = k })
    function rankOf(visitIndex) {
        if (!Number.isInteger(visitIndex) || visitIndex < 0 || visitIndex >= visits.length) return -1
        return ranks ? ranks[visitIndex] : visitIndex
    }
    const clock = {
        order: Object.freeze({ size, index, rankOf, shuffled: !!order }),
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
        slice(visitIndex) {
            const k = rankOf(visitIndex)
            if (k < 0) return null
            const [first, last] = bounds(time(k))
            if (last <= first) return null
            return { pos: k - first, size: last - first + 1, first, last }
        },
        step(visitIndex, direction) {
            if (direction !== 1 && direction !== -1) return null
            const k = rankOf(visitIndex)
            const next = k + direction
            if (k < 0 || next < 0 || next >= size) return null
            return { index: index(next), atMs: time(next), sameInstant: time(next) === time(k) }
        },
        stepFrom(tMs, selected, direction) {
            if (!Number.isFinite(tMs) || (direction !== 1 && direction !== -1) || !size) return null
            if (selected && selected.atMs === tMs) {
                const [first, last] = bounds(tMs)
                for (let k = first; k <= last; k++) {
                    if (visits[index(k)] === selected) {
                        const next = k + direction
                        if (next < 0 || next >= size) return null
                        return { index: index(next), atMs: time(next), sameInstant: time(next) === tMs }
                    }
                }
            }
            const [first, last] = bounds(tMs)
            const k = first <= last ? (direction < 0 ? last - 1 : first) : (direction < 0 ? first - 1 : first)
            if (k < 0 || k >= size) return null
            return { index: index(k), atMs: time(k), sameInstant: time(k) === tMs }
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

export function encounterOrder(visits) {
    return clockOf(visits).order
}

export function instantSlice(visits, index) {
    if (!Array.isArray(visits) || !Number.isInteger(index)) return null
    return clockOf(visits).slice(index)
}

export function stepEncounter(visits, index, direction) {
    if (!Array.isArray(visits) || !Number.isInteger(index)) return null
    return clockOf(visits).step(index, direction)
}

export function stepFromTime(visits, tMs, selected = null, direction = 1) {
    if (!Array.isArray(visits)) return null
    return clockOf(visits).stepFrom(tMs, selected, direction)
}

export function matchesPlayback(witness, play) {
    if (!play?.authorized || !Number.isFinite(play.tMs) || play.alone === false) return false
    if (play.caught === true || play.handGrabbing === true || play.moon?.comparing === true) return false
    if (play.incarnationPhase === 'fault') return false
    const trial = witness?.experiment
    if (!witnessClosed(witness)) return false
    if (trial?.kind !== 'detached' || !trial.standalone || trial.ageMs !== null || trial.extent !== 'finished') return false
    if ((trial.choicesKey ?? '') !== (play.choicesKey ?? '')) return false
    if (typeof play.admittedSource !== 'string' || play.admittedSource !== trial.source) return false
    return true
}

export function isTimeCompatible(witness, visits, play) {
    return play?.phase === 'paused' && play.canScrub === true && matchesPlayback(witness, play) && hasDistinctTimes(visits)
}

export function intervalOf(sighting) {
    if (!sighting || !Number.isFinite(sighting.atMs)) return null
    if (sighting.durationMs > 0) {
        const endMs = sighting.atMs
        const startMs = Math.max(0, zeroed(endMs - sighting.durationMs))
        return Object.freeze({
            kind: sighting.nodeValue === 'wait' ? 'wait' : 'motion',
            startMs,
            endMs,
            durationMs: sighting.durationMs,
        })
    }
    if (sighting.blockedOn) {
        const endMs = Number.isFinite(sighting.blockedOn.wakeMs) ? sighting.blockedOn.wakeMs : sighting.atMs
        const startMs = Number.isFinite(sighting.blockedOn.startMs) ? sighting.blockedOn.startMs : endMs
        return Object.freeze({
            kind: 'blocked',
            startMs,
            endMs,
            durationMs: sighting.blockedOn.waitMs ?? Math.max(0, zeroed(endMs - startMs)),
        })
    }
    return null
}

export function readingSource(witness, sighting, term) {
    const blocker = blockerOf(witness, sighting)
    if (!term || !sighting?.terms) return blocker
    const sample = sighting.terms.find(t => t.facetStep && !t.discarded && t.from === term.from && t.to === term.to)
    const source = sample && originOf(witness, sample.facetStep)
    if (!source || source.seq >= sighting.seq || source.owner === sighting.owner) return blocker
    const name = runLabel(witness, source.owner)
    const launch = originOf(witness, source.owner?.launchedBy)
    if (!name || !launch) return blocker
    return {
        ...(source.seq === blocker?.seq ? blocker : null),
        name, line: launch.line, seq: launch.seq, observed: sample.value,
        spark: sample.facetPosition ? {
            position: sample.facetPosition,
            atMs: sample.facetMs,
            ...(sample.facetPose ? { pose: sample.facetPose } : null),
        } : null,
    }
}
export function blockerOf(witness, sighting) {
    const info = sighting?.blockedOn
    if (!info) return null
    const beforeSeq = Number.isInteger(sighting.seq) ? sighting.seq : Infinity
    let waking = null
    if (info.wakeStep) {
        const row = originOf(witness, info.wakeStep)
        if (row && row.seq < beforeSeq) waking = row
    }
    if (!waking && info.resolved) {
        const launched = info.target?.launchedBy ? originOf(witness, info.target.launchedBy) : null
        if (launched && launched.seq < beforeSeq) waking = launched
    }
    if (!waking && !info.resolved) {
        const rows = sighted(witness)
        for (let i = rows.length - 1; i >= 0; i--) {
            const row = rows[i]
            if (row.seq >= beforeSeq) continue
            if (info.target ? row.owner === info.target : (info.name && row.owner?.name === info.name)) {
                waking = row
                break
            }
        }
        if (!waking && info.target?.launchedBy) {
            const launched = originOf(witness, info.target.launchedBy)
            if (launched && launched.seq < beforeSeq) waking = launched
        }
    }
    const name = (info.target && (runLabel(witness, info.target) || info.target.name)) ||
        (waking?.owner && runLabel(witness, waking.owner)) || info.name || null
    if (!name) return null
    const wakeMs = Number.isFinite(info.wakeMs) ? info.wakeMs : sighting.atMs
    const waitMs = Number.isFinite(info.waitMs)
        ? info.waitMs
        : (Number.isFinite(info.startMs) && Number.isFinite(wakeMs) ? Math.max(0, zeroed(wakeMs - info.startMs)) : 0)
    return Object.freeze({
        name,
        line: waking?.line ?? null,
        seq: waking?.seq ?? null,
        sighting: waking,
        startMs: info.startMs,
        wakeMs,
        waitMs,
    })
}
