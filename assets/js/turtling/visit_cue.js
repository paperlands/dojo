import { makeWalkHighlightCue } from './play_cue_paint.js'
import { Versor } from './mafs/versors.js'

export function visitCue(highlight, prior = null) {
    const memory = prior?.drew && !prior.displaced && prior.position && prior.endPosition
        ? [{ from: prior.position, to: prior.endPosition }] : []
    const seen = !highlight ? [] : highlight.moves.length ? highlight.moves : [highlight.sighting]
    const segments = [], glides = [], heads = []
    for (const s of seen) {
        if (!s.position || !s.endPosition || s.displaced) continue
        const from = s.position, to = s.endPosition
        const moved = from.some((v, i) => v !== to[i])
        if (moved) {
            const path = s.drew ? segments : glides
            path.push({ from, to })
        }
        const rotation = s.endRotation ?? s.rotation
        const turned = rotation && ['w', 'x', 'y', 'z'].some(k => rotation[k] !== s.rotation?.[k])
        if (rotation && (moved || turned)) {
            const { w, x, y, z } = rotation
            const pose = new Versor(w, x, y, z)
            heads.push({ position: to, forward: pose.rotateVec(1, 0, 0), up: pose.rotateVec(0, 0, 1) })
        }
    }
    if (!memory.length && !segments.length && !glides.length && !heads.length) return null
    return makeWalkHighlightCue({ segments, glides, heads, memory, reducedMotion: true })
}
