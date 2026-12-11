import { isBeing } from './frame.js'
import { polylineEpoch, staticPointEpoch } from './epoch.js'
import { sameVec3 } from './vec3.js'
import { parseColor } from './color_ink.js'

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
    if (typeof value === 'number') return Number.isFinite(value) ? zeroed(value) : undefined
    if (typeof value === 'string' || typeof value === 'boolean') return value
    if (Array.isArray(value)) {
        if (depth <= 0) return undefined
        const out = []
        for (let i = 0; i < value.length; i++) {
            const item = freezeValue(value[i], depth - 1)
            if (item === undefined) return undefined
            out.push(item)
        }
        if (typeof value.kind === 'string' && !Object.prototype.propertyIsEnumerable.call(value, 'kind')) {
            Object.defineProperty(out, 'kind', { value: value.kind, enumerable: false })
        }
        return Object.freeze(out)
    }
    if (isBeing(value)) return Object.freeze({ kind: 'being', name: typeof value.name === 'string' ? value.name : null })
    return undefined
}

const EMPTY_OMITTED = Object.freeze([])

function freezeVars(scope) {
    const out = {}
    const omitted = []
    if (scope == null || typeof scope !== 'object') {
        return { vars: Object.freeze(out), omittedVars: EMPTY_OMITTED }
    }
    for (const key of Object.keys(scope).sort()) {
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
        omittedVars: omitted.length > 0 ? Object.freeze(omitted) : EMPTY_OMITTED,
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

export function createWitnessCollector({ basisDigest = null, lines = null, maxSightings = DEFAULT_MAX_SIGHTINGS } = {}) {
    const allow = lines == null ? null : lines instanceof Set ? lines : new Set(lines)
    const cap = Number.isInteger(maxSightings) && maxSightings > 0 ? maxSightings : DEFAULT_MAX_SIGHTINGS
    const sightings = []
    let seq = 0
    let dropped = 0
    let omittedVars = 0

    function observe(raw) {
        if (raw == null || !Number.isInteger(raw.line)) return false
        if (allow !== null && !allow.has(raw.line)) return false
        if (sightings.length >= cap) {
            dropped += 1
            return false
        }
        const position = freezeVec(raw.position)
        if (position === null) return false
        const rotation = freezeRotation(raw.rotation)
        const displaced = raw.displaced === true
        const endPosition = displaced ? null : freezeVec(raw.endPosition)
        const drew = !displaced && raw.penDown === true && endPosition !== null && !sameVec3(position, endPosition)
        const endLine = Number.isInteger(raw.endLine) && raw.endLine >= raw.line ? raw.endLine : raw.line
        const { vars, omittedVars: omitted } = freezeVars(raw.scope)
        omittedVars += omitted.length
        sightings.push(Object.freeze({
            seq: seq++,
            line: raw.line,
            endLine,
            nodeType: typeof raw.nodeType === 'string' ? raw.nodeType : null,
            nodeValue: typeof raw.nodeValue === 'string' ? raw.nodeValue : null,
            frameName: typeof raw.frameName === 'string' ? raw.frameName : null,
            callDepth: Number.isInteger(raw.callDepth) ? raw.callDepth : 0,
            callStack: freezeStack(raw.callStack),
            loopPath: freezePairs(raw.loopPath),
            stmtTag: Number.isInteger(raw.stmtTag) ? raw.stmtTag : null,
            penDown: raw.penDown === true,
            drew,
            displaced,
            color: typeof raw.color === 'string' || typeof raw.color === 'number' ? raw.color : null,
            position,
            rotation,
            endPosition: displaced ? null : endPosition,
            vars,
            omittedVars: omitted,
        }))
        return true
    }

    function seal() {
        return Object.freeze({
            basisDigest,
            sightings: Object.freeze([...sightings]),
            dropped,
            truncated: dropped > 0,
            omittedVars,
        })
    }

    return Object.freeze({ observe, seal })
}

const sighted = witness => witness?.sightings ?? []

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

const keysEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function summarizeLine(witness, line) {
    const visits = sightingsAtLine(witness, line)
    if (visits.length === 0) return null
    let minDepth = Infinity
    let maxDepth = -Infinity
    const paths = new Map()
    for (const visit of visits) {
        minDepth = Math.min(minDepth, visit.callDepth)
        maxDepth = Math.max(maxDepth, visit.callDepth)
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
        const numeric = values.every(value => typeof value === 'number')
        const monotonic = numeric && values.every((value, i) => i === 0 || value >= values[i - 1])
        const antitone = numeric && values.every((value, i) => i === 0 || value <= values[i - 1])
        trajectories.push(Object.freeze({
            callStack: entry.callStack,
            name: entry.name,
            values: Object.freeze([...values]),
            constant,
            monotonic: monotonic || antitone,
        }))
    }
    return Object.freeze({
        line,
        visits: visits.length,
        minDepth: minDepth === Infinity ? 0 : minDepth,
        maxDepth: maxDepth === -Infinity ? 0 : maxDepth,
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

function distanceToSighting(sighting, point) {
    const segment = sighting.endPosition !== null && !sighting.displaced &&
        !sameVec3(sighting.position, sighting.endPosition)
    return segment ? pointToSegment(point, sighting.position, sighting.endPosition) : Math.hypot(
        point[0] - sighting.position[0],
        point[1] - sighting.position[1],
        point[2] - sighting.position[2],
    )
}

export function nearestSighting(witness, worldPoint, { line = null, maxDist = Infinity, tieEps = 1e-6 } = {}) {
    if (!freezeVec(worldPoint)) return null
    const pool = Number.isInteger(line) ? sightingsAtLine(witness, line) : sighted(witness)
    if (pool.length === 0) return null
    const scored = pool.map(sighting => ({ sighting, distance: distanceToSighting(sighting, worldPoint) }))
    const best = Math.min(...scored.map(entry => entry.distance))
    if (!(best <= maxDist)) return null
    const eps = Number.isFinite(tieEps) && tieEps >= 0 ? tieEps : 1e-6
    const matches = scored.filter(entry => entry.distance <= best + eps).map(entry => entry.sighting)
    return Object.freeze({ distance: best, matches: Object.freeze(matches) })
}

function readScreen2D(pt) {
    if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        return [pt[0], pt[1]]
    }
    if (pt && typeof pt === 'object' && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        return [pt.x, pt.y]
    }
    return null
}

function pointToSegment2D(point, from, to) {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const lengthSq = dx * dx + dy * dy
    let t = lengthSq > 0 ? ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / lengthSq : 0
    t = Math.min(1, Math.max(0, t))
    return Math.hypot(point[0] - (from[0] + dx * t), point[1] - (from[1] + dy * t))
}

export function nearestSightingProjected(witness, screenPt, project, { line = null, maxDistPx = 18, tieEpsPx = 0.75 } = {}) {
    const target = readScreen2D(screenPt)
    if (!target || typeof project !== 'function') return null
    if (typeof witness?.basisDigest !== 'string' || witness.basisDigest.length === 0) return null
    const pool = Number.isInteger(line) ? sightingsAtLine(witness, line) : sighted(witness)
    if (pool.length === 0) return null
    const scored = []
    for (const sighting of pool) {
        const a = readScreen2D(project(sighting.position))
        const isSeg = sighting.endPosition !== null && !sighting.displaced &&
            !sameVec3(sighting.position, sighting.endPosition)
        const b = isSeg ? readScreen2D(project(sighting.endPosition)) : null
        let distance = Infinity
        if (a && b) distance = pointToSegment2D(target, a, b)
        else if (a) distance = Math.hypot(target[0] - a[0], target[1] - a[1])
        else if (b) distance = Math.hypot(target[0] - b[0], target[1] - b[1])
        if (Number.isFinite(distance)) scored.push({ sighting, distance })
    }
    if (scored.length === 0) return null
    const best = Math.min(...scored.map(entry => entry.distance))
    const limit = Number.isFinite(maxDistPx) && maxDistPx >= 0 ? maxDistPx : 18
    if (!(best <= limit)) return null
    const eps = Number.isFinite(tieEpsPx) && tieEpsPx >= 0 ? tieEpsPx : 0.75
    const matches = scored.filter(entry => entry.distance <= best + eps).map(entry => entry.sighting)
    return Object.freeze({ distance: best, matches: Object.freeze(matches) })
}

export function sightingEpoch(sighting) {
    if (sighting == null || !freezeVec(sighting.position)) return null
    const segment = sighting.displaced !== true && sighting.endPosition !== null &&
        !sameVec3(sighting.position, sighting.endPosition)
    if (segment) {
        const epoch = polylineEpoch([sighting.position, sighting.endPosition], { t0Sec: 0, durationSec: 1 })
        if (epoch !== null) return Object.freeze({ epoch })
    }
    return Object.freeze({ epoch: staticPointEpoch(sighting.position) })
}

const show = value => {
    if (Array.isArray(value)) return `[${value.map(show).join(', ')}]`
    if (value && typeof value === 'object' && value.kind === 'being') return value.name ?? 'being'
    return String(value)
}

export function formatSightingLabel(sighting) {
    if (sighting == null) return ''
    const parts = []
    if (sighting.callDepth > 0) parts.push(`depth ${sighting.callDepth}`)
    const loop = sighting.loopPath[sighting.loopPath.length - 1]
    if (loop) parts.push(`loop ${loop[0]} · iter ${loop[1]}`)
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
    if (Array.isArray(value) && value.kind === 'color') {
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

