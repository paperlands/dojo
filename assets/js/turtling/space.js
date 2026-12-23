import { projected } from "./numerics.js"

export const SPACE = 3

export function toSpace(value, height = 0) {
    if (!Array.isArray(value) || value.length < 1) return null
    const n = [projected(value[0]), value.length > 1 ? projected(value[1]) : 0, value.length > 2 ? projected(value[2]) : height]
    return n.every(Number.isFinite) ? n : null
}
