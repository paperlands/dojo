export function createStroke() {
    return { path: null, contour: null, contourPaced: false, lastPos: [0, 0, 0] }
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
}

export function extendContour(stroke, from, to, style) {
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
    stroke.contourPaced = true
}

export function flush(stroke) {
    const event = stroke.path
    if (!event) return null
    stroke.path = null
    return event
}

export function breakStroke(stroke) {
    stroke.contour = null
    stroke.contourPaced = false
    return flush(stroke)
}

export function fill(stroke) {
    if (stroke.path && !stroke.contourPaced) {
        stroke.path.filled = true
        stroke.contour = null
        return flush(stroke)
    }
    const contour = stroke.contour
    stroke.path = null
    stroke.contour = null
    stroke.contourPaced = false
    if (!contour || contour.points.length < 2) return null
    return {
        type: "path",
        color: contour.color,
        thickness: contour.thickness,
        points: contour.points,
        filled: true,
    }
}
