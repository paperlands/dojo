import { makeWalkHighlightCue } from './play_cue_paint.js'
import { Versor } from './mafs/versors.js'
import { visitEdges } from './witness.js'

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
    const segments = [], glides = [], heads = []
    for (const s of seen) {
        if (!s.position || !s.endPosition || s.displaced) continue
        let moved = false
        visitEdges(s, (from, to, draw) => {
            const path = draw ? segments : glides
            path.push({ from, to })
            moved = true
        })
        const rotation = s.endRotation ?? s.rotation
        const turned = rotation && ['w', 'x', 'y', 'z'].some(k => rotation[k] !== s.rotation?.[k])
        if (rotation && (turned || (moved && highlight.sighting && !highlight.strokeOnly))) {
            const { w, x, y, z } = rotation
            const pose = new Versor(w, x, y, z)
            heads.push({ position: s.endPosition, forward: pose.rotateVec(1, 0, 0), up: pose.rotateVec(0, 0, 1) })
        }
    }
    if (!memory.length && !segments.length && !glides.length && !heads.length) return null
    return makeWalkHighlightCue({ segments, glides, heads, memory, reducedMotion: true })
}
