import { sameViewProjection } from './view_snapshot.js'

const CELL_BIAS = 0x8000
const CELL_RADIX = 0x10000
export const MIN_ARTIFACT_PX = 1.5
const MIN_ARTIFACT_SQ = MIN_ARTIFACT_PX * MIN_ARTIFACT_PX

const cellKey = (col, row) => (row + CELL_BIAS) * CELL_RADIX + (col + CELL_BIAS)

export function createSolve() {
    let cache = null
    return function solve(env, { unstable = null } = {}, build) {
        const view = env?.view ?? null
        const ox = env?.overlay?.left ?? 0
        const oy = env?.overlay?.top ?? 0
        const matched = view != null && cache !== null
            && cache.ox === ox && cache.oy === oy && sameViewProjection(cache.view, view)
        if (matched && !(unstable && unstable(cache.items, env))) return cache.items
        const items = build(env)
        if (view != null) cache = { view, ox, oy, items }
        return items
    }
}

export function admitStrokes(projected) {
    const out = []
    for (let i = 0; i < projected.length; i++) {
        const line = projected[i]
        if (!line) continue
        const dx = line[1][0] - line[0][0]
        const dy = line[1][1] - line[0][1]
        if (dx * dx + dy * dy >= MIN_ARTIFACT_SQ) out.push(line)
    }
    return out
}

// Newest wins a crowded cell: the latest travel is the one a hand is looking at.
export function admitPoints(items, { at, gapPx }) {
    if (!items.length) return items
    const gap = gapPx > 0 ? gapPx : 1
    const gapSq = gap * gap
    const cells = new Map()
    const kept = []
    for (let i = items.length - 1; i >= 0; i--) {
        const p = at(items[i])
        if (!p) continue
        const x = p[0], y = p[1]
        const col = Math.floor(x / gap), row = Math.floor(y / gap)
        let crowded = false
        for (let dy = -1; dy <= 1 && !crowded; dy++) {
            for (let dx = -1; dx <= 1 && !crowded; dx++) {
                const near = cells.get(cellKey(col + dx, row + dy))
                if (!near) continue
                const ddx = near[0] - x, ddy = near[1] - y
                if (ddx * ddx + ddy * ddy < gapSq) crowded = true
            }
        }
        if (crowded) continue
        cells.set(cellKey(col, row), [x, y])
        kept.push(items[i])
    }
    return kept.reverse()
}
