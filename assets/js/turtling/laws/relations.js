export const RELATIONAL_NAMES = ["distance", "bearing", "sync"]
export const SPATIAL_NAMES = ["x", "y", "z", "heading", "elevation"]
export const DEG = 180 / Math.PI

export const compassOf = (dx, dy) => Math.atan2(dx, dy) * DEG
export const wrapPositive = (degrees) => ((degrees % 360) + 360) % 360

export function forwardOf(rotation) {
    const { x, y, z, w } = rotation
    return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)]
}

const PLANE_MIN = 1e-9

const compassOrNull = (dx, dy) => Math.hypot(dx, dy) <= PLANE_MIN ? null : wrapPositive(compassOf(dx, dy))

export function headingOf(rotation) {
    const [fx, fy] = forwardOf(rotation)
    return compassOrNull(fx, fy)
}

export function upOf(rotation) {
    const { x, y, z, w } = rotation
    return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]
}

export function elevationOf(rotation) {
    const fz = forwardOf(rotation)[2]
    return Math.asin(Math.max(-1, Math.min(1, fz))) * DEG
}

export function measure(relation, target, observer, read) {
    const t = read(target)
    switch (relation) {
        case "distance": {
            const o = read(observer)
            const [ax, ay, az] = t.position
            const [bx, by, bz] = o.position
            return Math.hypot(ax - bx, ay - by, az - bz)
        }
        case "bearing": {
            const o = read(observer)
            const dx = t.position[0] - o.position[0]
            const dy = t.position[1] - o.position[1]
            const h = headingOf(o.rotation)

            if (h === null) return null

            const c = compassOrNull(dx, dy)
            return c === null ? null : wrapPositive(c - h)
        }
        case "sync":
            return (t.time ?? 0) - (read(observer).time ?? 0)
        case "x":
            return t.position[0]
        case "y":
            return t.position[1]
        case "z":
            return t.position[2]
        case "heading":
            return headingOf(t.rotation)
        case "elevation":
            return elevationOf(t.rotation)
        default:
            return undefined
    }
}
