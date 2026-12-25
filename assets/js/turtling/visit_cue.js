import { makeWalkHighlightCue } from './play_cue_paint.js'
import { materializeTurn } from './cue_ledger.js'
import { Versor } from './mafs/versors.js'
import { visitEdges } from './witness.js'
import { sameVec3 } from './vec3.js'

const rotationOf = ({ w, x, y, z }) => Versor.raw(w, x, y, z)

export function exhaleTurns(cue, startedAt) {
    if (!cue?.turns.length || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return null
    return makeWalkHighlightCue({ startedAt, exhaling: { turns: cue.turns, fromIntensity: 1 } })
}
function heading({ position, rotation }) {
    const pose = rotationOf(rotation)
    return { position, forward: pose.rotateVec(1, 0, 0), up: pose.rotateVec(0, 0, 1) }
}

function forkCompass(row) {
    if (!row?.returnPose || !row.rotation || row.displaced) return null
    const incoming = heading(row), outgoing = heading(row.returnPose)
    const changed = !sameVec3(incoming.forward, outgoing.forward) || !sameVec3(incoming.up, outgoing.up)
    return { incoming, outgoing, changed }
}
export function visitCue(highlight, prior = null, labelTarget = null, spark = null, receiver = null) {
    const memory = []
    const trail = []
    for (const row of highlight?.trail ?? [])
        visitEdges(row, (from, to, draw) => { if (draw) trail.push({ from, to }) })
    if (prior?.drew) visitEdges(prior, (from, to, draw) => { if (draw) memory.push({ from, to }) })
    const seen = highlight?.branch ? [highlight.branch] :
        !highlight ? [] : highlight.moves.length ? highlight.moves : [highlight.sighting]
    if (highlight?.relatives) {
        const focused = new Set(seen)
        for (const row of highlight.relatives)
            if (row.drew && !focused.has(row))
                visitEdges(row, (from, to, draw) => { if (draw) memory.push({ from, to }) })
    }
    const segments = [], glides = [], heads = [], turns = []
    const compass = forkCompass(highlight?.compass)
    for (const s of seen) {
        if (!s.position || !s.endPosition || s.displaced) continue
        if (s.sweep) {
            const turn = materializeTurn({ turn: {
                ...s.sweep, seq: s.seq, position: s.position,
                fromRot: rotationOf(s.rotation), nextRot: rotationOf(s.endRotation),
            } })
            turns.push(turn)
            const arrival = heads.at(-1)
            if (arrival && sameVec3(arrival.position, turn.position)) {
                arrival.forward = turn.forward
                arrival.up = turn.up
            }
            continue
        }
        let moved = false
        visitEdges(s, (from, to, draw) => {
            const path = draw ? segments : glides
            path.push({ from, to })
            moved = true
        })
        const rotation = s.endRotation ?? s.rotation
        const turned = rotation && ['w', 'x', 'y', 'z'].some(k => rotation[k] !== s.rotation?.[k])
        if (!compass && !highlight.returning && !highlight.branch && rotation && (turned || (moved && highlight.sighting && !highlight.strokeOnly))) {
            const pose = rotationOf(rotation)
            heads.push({ position: s.endPosition, forward: pose.rotateVec(1, 0, 0), up: pose.rotateVec(0, 0, 1) })
        }
    }
    if (compass) heads.push(compass.outgoing)
    const point = highlight?.returning ? highlight.sighting.endPosition : highlight?.branch?.endPosition
    if (!highlight?.figure && !spark && !labelTarget && !point && !memory.length && !segments.length && !glides.length && !heads.length && !turns.length) return null
    const anchors = point ? [{ position: point }] : []
    const reading = highlight?.measure
    const stroke = highlight?.measured ?? highlight?.branch ?? highlight?.sighting
    const measure = !reading ? null : turns.length
        ? { ...reading, turn: turns[0] }
        : { ...reading, from: stroke.position, to: stroke.endPosition }
    return makeWalkHighlightCue({ labelTarget, spark, receiver, figure: highlight?.figure, segments, glides, heads, turns, memory, anchors, trail, measure, compass, reducedMotion: true })
}
