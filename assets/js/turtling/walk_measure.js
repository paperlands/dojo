import { canonicalCommandName, LINEAR_COMMANDS, TURN_COMMANDS } from './command_words.js'
import { isVec3, rotateVec3ByQuat, sameVec3 } from './vec3.js'
import { originOf, readingSource, visitEdges } from './witness.js'
import { polylineEpoch } from './epoch.js'

function pathOf(row) {
    const points = [row.position]
    visitEdges(row, (_, to) => points.push(to))
    return Object.freeze(points)
}

const command = row => canonicalCommandName(row.nodeValue)
const argument = (row, slot) => row.terms?.find(t => t.argument && t.slot === slot)?.value

function sameContext(a, b) {
    while (a && b) {
        if (a.line !== b.line || a.index !== b.index || a.name !== b.name) return false
        a = a.parent
        b = b.parent
    }
    return !a && !b
}

function counterpart(before, after, old) {
    const launched = originOf(before, old.owner?.launchedBy)
    const launch = launched && counterpart(before, after, launched)
    if (old.owner?.launchedBy && !launch?.launch) return null
    let found = null
    for (const row of after.sightings) {
        if (row.line !== old.line || row.nodeType !== old.nodeType || row.nodeValue !== old.nodeValue ||
            row.frameName !== old.frameName || row.owner?.launchedBy !== (launch?.launch ?? null) ||
            !sameContext(row.context, old.context)) continue
        if (found || row.displaced) return null
        found = row
    }
    return found
}

function circle(row) {
    const radius = argument(row, 0), yaw = argument(row, 1) ?? 0, pitch = argument(row, 2) ?? 0
    const sweep = Math.hypot(yaw, pitch)
    if (!row.drew || !radius || !sweep || argument(row, 3)) return null
    const offset = rotateVec3ByQuat(row.rotation, 0, radius * yaw / sweep, -radius * pitch / sweep)
    if (!offset) return null
    const center = row.position.map((x, i) => x + offset[i])
    if (!isVec3(center)) return null
    return { kind: 'radius', center: Object.freeze(center), from: row.position, to: row.endPosition }
}

function inherits(witness, row, setting) {
    for (let at = row; at; at = originOf(witness, at.owner?.launchedBy)) {
        if (at.owner === setting.owner) return at.seq > setting.seq
    }
    return false
}

function pauseOf(row) {
    const duration = row.durationMs ?? 0
    return { kind: 'wait', duration, center: row.position, startMs: Math.max(0, row.atMs - duration) }
}

function paceOf(row, points = pathOf(row)) {
    if (!row.durationMs) return null
    const path = polylineEpoch(points)
    return path && {
        kind: 'pace', points, path, duration: row.durationMs, glide: !row.drew,
        startMs: Math.max(0, row.atMs - row.durationMs),
    }
}

function observedTravel(witness, source, atMs) {
    if (source.drew && source.atMs === atMs) return source
    return witness.sightings.find(row => row.owner === source.owner && row.drew && row.durationMs &&
        row.atMs >= atMs && row.atMs - row.durationMs <= atMs) ?? source
}

function withMeeting(before, witness, focus, measure) {
    if (witness.filtered || !focus.owner) return measure
    const waiting = new Map()
    let meeting = null
    for (const row of witness.sightings) {
        const pause = waiting.get(row.owner)
        if (command(row) === 'wait' && !row.displaced) waiting.set(row.owner, row)
        else waiting.delete(row.owner)
        if (!pause || row.displaced || row.termsTruncated || row.blockedOn ||
            (measure.kind === 'wait' && pause !== focus)) continue
        const samples = row.terms?.filter(t => t.facetPosition && !t.discarded && t.argument)
        if (samples?.length !== 1) continue
        const [term] = samples
        if (!term || term.facetMs !== pause.atMs) continue
        const source = originOf(witness, term.facetStep)
        if (!source || (measure.kind === 'pace' && source.owner !== focus.owner)) continue
        const spark = readingSource(witness, row, term)?.spark
        if (!spark) continue
        const travel = measure.kind === 'pace' ? focus : observedTravel(witness, source, spark.atMs)
        if (!travel.drew || travel.displaced || travel.owner === row.owner) continue
        const pace = measure.kind === 'pace' ? measure : paceOf(travel)
        if (!pace || spark.atMs < pace.startMs || (spark.atMs > travel.atMs && source !== travel)) continue
        if (meeting) return measure
        const wait = measure.kind === 'wait' ? measure : pauseOf(pause)
        const startMs = Math.min(wait.startMs, pace.startMs)
        const answer = row.drew && !row.durationMs ? pathOf(row) : null
        const original = counterpart(witness, before, row)
        const input = original?.terms?.find(t => t.argument && !t.discarded && t.slot === term.slot && t.facetStep)
        const reading = input ? Object.freeze({ at: input.to, value: term.value }) : null
        const prior = answer && original?.drew && sameVec3(row.position, original.position) ? original.endPosition : null
        meeting = { pace, wait, spark, answer, prior, reading, startMs, duration: Math.max(pause.atMs, travel.atMs) - startMs }
    }
    return meeting ? { ...measure, meeting: Object.freeze(meeting) } : measure
}
function strokeMeasure(before, after, setting) {
    const name = command(setting)
    const style = name === 'bold'
    for (const old of before.sightings) {
        if (old.seq <= setting.seq) continue
        if (old.owner === setting.owner && command(old) === name) break
        if (!old.drew && (style || command(old) !== 'jmp')) continue
        if (!inherits(before, old, setting) || old.displaced) continue
        const row = counterpart(before, after, old)
        if (!row) continue
        if (style ? old.thickness === row.thickness : old.durationMs === row.durationMs) continue
        const points = pathOf(row)
        if (points.length < 2) return null
        const pivotPose = Object.freeze({ position: row.position, rotation: row.rotation })
        if (style) return row.thickness > 0 ? { kind: 'width', points, width: row.thickness, reference: old.thickness, pivotPose } : null
        const pace = paceOf(row, points)
        if (!pace || !old.durationMs) return null
        return withMeeting(before, after, row, { ...pace, reference: old.durationMs, previousPath: polylineEpoch(pathOf(old)), pivotPose })
    }
    return null
}

export function readWalkMeasure(before, trial, old, slot) {
    const after = trial.witness
    if (!old || old.displaced || old.termsTruncated || !after || before.truncated || after.truncated) return null
    const next = counterpart(before, after, old)
    if (!next?.endPosition || next.termsTruncated || argument(next, slot) == null) return null
    const name = command(next)
    const held = argument(old, slot) != null
    let reading
    if (name === 'wait' && slot === 0 && held) {
        return Object.freeze(withMeeting(before, after, next, {
            ...pauseOf(next), reference: old.durationMs ?? 0,
            pivotPose: Object.freeze({ position: next.position, rotation: next.rotation }),
        }))
    }
    if (name === 'goto' || name === 'jmpto' || LINEAR_COMMANDS.has(name)) {
        reading = { kind: 'distance', from: next.position, to: next.endPosition, glide: !next.drew,
            prior: held && sameVec3(old.position, next.position) ? old.endPosition : null }
    } else if (TURN_COMMANDS.has(name) || name === 'dive' || name === 'roll') {
        const axis = name === 'roll' ? [0, 0, 1] : [1, 0, 0]
        const prior = held && rotateVec3ByQuat(old.endRotation, ...axis)
        const start = rotateVec3ByQuat(next.rotation, ...axis)
        const end = rotateVec3ByQuat(next.endRotation, ...axis)
        if (!start || !end) return null
        const degrees = Number(argument(next, slot)) * (name === 'rt' ? -1 : 1)
        const turn = trial.cue.turns.find(t => t.rollOnly === (name === 'roll') &&
            Number(t.axial?.degrees) === degrees && sameVec3(t.position, next.position) &&
            sameVec3(t.start, start) && sameVec3(t.end, end))
        if (!turn) return null
        reading = { kind: name === 'roll' ? 'roll' : 'heading', from: next.position,
            turn, prior: prior ? Object.freeze(prior) : null }
    } else if (name === 'arc') {
        reading = circle(next)
        if (reading && slot > 0) {
            const prior = circle(old)
            reading.kind = 'sweep'
            if (prior && sameVec3(prior.center, reading.center)) reading.prior = prior.to
        }
    } else if ((name === 'bold' || name === 'speed') && argument(old, slot) !== argument(next, slot)) {
        reading = strokeMeasure(before, after, old)
    }
    if (!reading) return null
    if (reading.kind === 'radius' || reading.kind === 'sweep') {
        reading.points = pathOf(next)
    }
    const pivotPose = reading.pivotPose ?? Object.freeze({ position: next.position, rotation: next.rotation })
    const head = reading.kind === 'width' || reading.kind === 'pace' || !next.endRotation ? null : Object.freeze({
        position: next.endPosition,
        forward: Object.freeze(rotateVec3ByQuat(next.endRotation, 1, 0, 0)),
        up: Object.freeze(rotateVec3ByQuat(next.endRotation, 0, 0, 1)),
    })
    return Object.freeze({ ...reading, pivotPose, head })
}
