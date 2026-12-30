import { meets } from './ink.js'

const CUES = new WeakMap()

export const cuesOf = event => CUES.get(event) ?? null

export function attachCue(event, cue) {
    const cues = CUES.get(event)
    if (cues) cues.push(cue)
    else CUES.set(event, [cue])
}

export function createStroke(capacity) {
    return { path: null, contour: null, strand: 0, capacity }
}

export function inkPath(pen, points, strand = 0) {
    return { type: 'path', color: pen.color, thickness: pen.thickness, points, strand }
}

export function flush(stroke) {
    const path = stroke.path
    stroke.path = null
    return path
}

export function lift(stroke) {
    stroke.contour = null
    stroke.strand++
    return flush(stroke)
}

export function extendContour(stroke, from, to) {
    if (!meets(stroke.contour?.at(-1), from)) stroke.contour = [from]
    stroke.contour.push(to)
}

export function fill(stroke, color) {
    const points = stroke.contour
    if (!points) return null
    stroke.contour = null
    const face = { type: 'face', color, points }
    return stroke.path ? [flush(stroke), face] : [face]
}

export function drawPassage(stroke, from, to, samples, pen, tag, cue) {
    const { capacity } = stroke
    let out = null
    const open = stroke.path
    if (open && (!meets(open.points.at(-1), from) || open.color !== pen.color || open.thickness !== pen.thickness)) {
        out = [flush(stroke)]
    }
    const count = samples?.length ?? 1
    for (let i = 0; i < count; i++) {
        const next = samples ? samples[i] : to
        const path = stroke.path ??= inkPath(pen, [from], stroke.strand)
        if (cue && i === 0) {
            cue.edge = path.points.length - 1
            attachCue(path, cue)
        } else if (cue && path.points.length === 1) attachCue(path, { ...cue, edge: 0, breakBefore: null })
        if (tag || path.tags) {
            path.tags ??= new Array(path.points.length - 1).fill(0)
            path.tags.push(tag)
        }
        path.points.push(next)
        extendContour(stroke, from, next)
        from = next
        if (capacity && path.points.length >= capacity) (out ??= []).push(flush(stroke))
    }
    return out
}
