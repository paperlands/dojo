export function createStroke() {
    return { path: null, lastPos: [0, 0, 0] }
}

export function extend(stroke, point, style) {
    if (!stroke.path) {
        stroke.path = {
            color: style.color,
            thickness: style.thickness,
            points: [stroke.lastPos],
            filled: false,
        }
    }
    stroke.path.points.push(point)
}

export function flush(stroke) {
    if (!stroke.path) return null
    const event = { type: "path", ...stroke.path }
    stroke.path = null
    return event
}

export function fill(stroke) {
    if (!stroke.path) return null
    stroke.path.filled = true
    return flush(stroke)
}
