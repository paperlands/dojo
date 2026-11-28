export function createStroke() {
    return { path: null, lastPos: [0, 0, 0] }
}

export function extend(stroke, point, style) {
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
}

export function flush(stroke) {
    const event = stroke.path
    if (!event) return null
    stroke.path = null
    return event
}

export function fill(stroke) {
    if (!stroke.path) return null
    stroke.path.filled = true
    return flush(stroke)
}
