const CUES = new WeakMap()

export const cuesOf = (event) => (event ? CUES.get(event) ?? null : null)

export function attachCue(event, cue) {
    if (!event || !cue) return event
    const cues = CUES.get(event)
    if (cues) cues.push(cue)
    else CUES.set(event, [cue])
    return event
}

const carry = (stroke, event) => {
    for (const cue of stroke.cues) attachCue(event, cue)
    stroke.cues = []
    return event
}

export function createStroke() {
    return { path: null, contour: null, contourPaced: false, lastPos: [0, 0, 0], cues: [] }
}

export function strokeCue(stroke, cue) {
    if (!cue) return
    stroke.cues.push(cue)
}

export function extend(stroke, point, style, tag = 0) {
    if (!stroke.path) {
        stroke.path = {
            type: "path",
            color: style.color,
            thickness: style.thickness,
            points: [stroke.lastPos],
            filled: false,
        }
    }
    stroke.path.points.push(point)
    if (tag !== 0 || stroke.path.tags) {
        if (!stroke.path.tags) stroke.path.tags = new Array(stroke.path.points.length - 2).fill(0)
        stroke.path.tags.push(tag)
    }
    if (!stroke.contour) {
        stroke.contour = {
            color: style.color,
            thickness: style.thickness,
            points: [stroke.lastPos],
        }
    }
    stroke.contour.color = style.color
    stroke.contour.thickness = style.thickness
    stroke.contour.points.push(point)
    stroke.lastPos = point
    if (tag !== 0 || stroke.contour.tags) {
        if (!stroke.contour.tags) stroke.contour.tags = new Array(stroke.contour.points.length - 2).fill(0)
        stroke.contour.tags.push(tag)
    }
}

export function extendContour(stroke, from, to, style, tag = 0) {
    if (!stroke.contour) {
        stroke.contour = {
            color: style.color,
            thickness: style.thickness,
            points: [[from[0], from[1], from[2]]],
        }
    }
    stroke.contour.color = style.color
    stroke.contour.thickness = style.thickness
    stroke.contour.points.push([to[0], to[1], to[2]])
    if (tag !== 0 || stroke.contour.tags) {
        if (!stroke.contour.tags) stroke.contour.tags = new Array(stroke.contour.points.length - 2).fill(0)
        stroke.contour.tags.push(tag)
    }
    stroke.contourPaced = true
}

export function flush(stroke) {
    const event = stroke.path
    if (!event) return null
    stroke.path = null
    return carry(stroke, event)
}

export function breakStroke(stroke) {
    stroke.contour = null
    stroke.contourPaced = false
    return flush(stroke)
}

export function fill(stroke) {
    if (stroke.path && !stroke.contourPaced) {
        stroke.path.filled = true
        if (stroke.contour && stroke.contour.points.length > stroke.path.points.length) {
            stroke.path.fillContour = stroke.contour.points
        }
        stroke.contour = null
        return flush(stroke)
    }
    const contour = stroke.contour
    stroke.path = null
    stroke.contour = null
    stroke.contourPaced = false
    if (!contour || contour.points.length < 2) return null
    return carry(stroke, {
        type: "path",
        color: contour.color,
        thickness: contour.thickness,
        points: contour.points,
        ...(contour.tags ? { tags: contour.tags } : null),
        filled: true,
    })
}
