import { colorAlpha } from './color_ink.js'

export const INK = '#e77808'

export function quantizeOpacity(opacity) {
    if (opacity == null || opacity >= 0.995) return 1
    if (opacity <= 0) return 0
    return Math.round(opacity * 100) / 100
}

export const meets = (a, b) => a === b || (a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2])

export function tagRun(ink, path, writer) {
    const { points, strand, thickness, color } = path
    const opacity = quantizeOpacity(colorAlpha(color))
    if (strand !== ink.strand || thickness !== ink.thickness || opacity !== ink.opacity || !meets(ink.end, points[0])) {
        ink.run++
        ink.strand = strand
        ink.thickness = thickness
        ink.opacity = opacity
    }
    ink.end = points.at(-1)
    path.runId = writer == null ? ink.run : `${writer}:${ink.run}`
}
