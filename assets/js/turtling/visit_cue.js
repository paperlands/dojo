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
export function visitCue(highlight, prior = null) {
    const memory = []
    if (prior?.drew) visitEdges(prior, (from, to, draw) => { if (draw) memory.push({ from, to }) })
    const seen = !highlight ? [] : highlight.moves.length ? highlight.moves : [highlight.sighting]
    if (highlight?.relatives) {
        const focused = new Set(seen)
        for (const row of highlight.relatives)
            if (row.drew && !focused.has(row))
                visitEdges(row, (from, to, draw) => { if (draw) memory.push({ from, to }) })
    }
    const segments = [], glides = [], heads = [], turns = []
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
        if (rotation && (turned || (moved && highlight.sighting && !highlight.strokeOnly))) {
            const pose = rotationOf(rotation)
            heads.push({ position: s.endPosition, forward: pose.rotateVec(1, 0, 0), up: pose.rotateVec(0, 0, 1) })
        }
    }
    if (!memory.length && !segments.length && !glides.length && !heads.length && !turns.length) return null
    return makeWalkHighlightCue({ segments, glides, heads, turns, memory, reducedMotion: true })
}
