export const RAIL_WIDTH = 176
export const RAIL_CENTER = RAIL_WIDTH / 2
const MAJOR_PX = 44
export const RAIL_LABEL_COUNT = Math.floor(RAIL_WIDTH / MAJOR_PX) + 1

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const INTERVALS = [
    [50, 5], [100, 5], [200, 4], [250, 5], [500, 5],
    [SECOND, 5], [2 * SECOND, 4], [2.5 * SECOND, 5], [5 * SECOND, 5], [10 * SECOND, 5],
    [15 * SECOND, 3], [30 * SECOND, 6], [45 * SECOND, 3],
    [MINUTE, 6], [2 * MINUTE, 4], [3 * MINUTE, 3], [5 * MINUTE, 5], [10 * MINUTE, 5], [15 * MINUTE, 3], [30 * MINUTE, 6],
    [HOUR, 6], [2 * HOUR, 4], [6 * HOUR, 6], [12 * HOUR, 6], [24 * HOUR, 6],
]

const finiteTime = (ms) => Number.isFinite(ms) && ms >= 0
export const railTime = (r) => finiteTime(r.pinMs) ? r.pinMs : (r.tMs ?? r.ms)
const baselineEnd = (r) => r.baselineEndMs ?? r.baseline?.t1Ms
const pauseOrigin = r => finiteTime(r.originMs) && (r.phase == null || r.phase === 'paused') ? r.originMs : null
export const railEndMs = (r) => r.railEndMs ?? r.endMs
export const railLimitMs = (r) => {
    const end = railEndMs(r)
    return finiteTime(end) ? Math.max(end, baselineEnd(r) ?? 0, pauseOrigin(r) ?? 0) : Infinity
}
const onRail = (x) => x >= 0 && x <= RAIL_WIDTH

export function railScale(r) {
    const extent = Math.max(railTime(r), railEndMs(r) ?? 0, baselineEnd(r) ?? 0, pauseOrigin(r) ?? 0)
    const minimum = extent * MAJOR_PX / RAIL_CENTER
    const [majorMs, divisions] = INTERVALS.find(([ms]) => ms >= minimum)
        ?? [24 * HOUR * 10 ** Math.ceil(Math.log10(minimum / (24 * HOUR))), 5]
    return { majorMs, minorMs: majorMs / divisions, divisions, msPerPx: majorMs / MAJOR_PX }
}

export function railLabel(ms) {
    if (ms < MINUTE) return `${ms / SECOND}s`
    const hours = Math.floor(ms / HOUR)
    const minutes = Math.floor(ms % HOUR / MINUTE)
    const seconds = (ms % MINUTE) / SECOND
    const minute = String(minutes).padStart(2, '0')
    if (hours && seconds === 0) return minutes ? `${hours}h${minute}` : `${hours}h`
    return `${hours ? `${hours}:${minute}` : minutes}:${seconds < 10 ? '0' : ''}${seconds}`
}

export function snapOrigin(target, origin, unit) {
    return finiteTime(origin) && Math.abs(target - origin) <= 3 * unit ? origin : target
}
export function railMsAt(x, centerMs, scale) {
    return Math.max(0, Math.round(centerMs + (x - RAIL_CENTER) * scale.msPerPx))
}

export function railEdgeRate(x) {
    const edge = 28
    const strength = Math.min(1, Math.max(0, (Math.abs(x - RAIL_CENTER) - (RAIL_CENTER - edge)) / edge))
    return Math.sign(RAIL_CENTER - x) * .48 * strength ** 2
}

export function railLayout(r, hoverMs, scale = railScale(r)) {
    const centerMs = railTime(r)
    const landedMs = r.tMs ?? r.ms
    const limitMs = railLimitMs(r)
    const xAt = (ms) => Math.round((RAIL_CENTER + (ms - centerMs) / scale.msPerPx) * 100) / 100
    const first = Math.max(0, Math.ceil((centerMs - RAIL_CENTER * scale.msPerPx) / scale.minorMs))
    const ticks = []
    for (let i = 0; i <= (RAIL_WIDTH / MAJOR_PX) * scale.divisions; i++) {
        const index = first + i
        const ms = index * scale.minorMs
        if (ms > limitMs) break
        const x = xAt(ms)
        if (!onRail(x)) break
        ticks.push({ x, ms, major: index % scale.divisions === 0 })
    }

    const x0 = Math.max(0, xAt(r.baselineT0Ms ?? r.baseline?.t0Ms))
    const x1 = Math.min(RAIL_WIDTH, xAt(baselineEnd(r)))
    const end = railEndMs(r)
    const endX = finiteTime(end) ? xAt(end) : null
    const hoverX = finiteTime(hoverMs) && hoverMs <= limitMs ? xAt(hoverMs) : null
    const origin = pauseOrigin(r)
    const originX = origin != null && origin !== centerMs ? xAt(origin) : null
    const beyondEnd = centerMs > landedMs
    return {
        ticks,
        trackStart: Math.max(0, xAt(0)),
        trackEnd: Math.min(RAIL_WIDTH, Math.max(0, xAt(limitMs))),
        beyondEnd,
        endX: endX != null && onRail(endX) ? endX : null,
        baselineSpan: x1 >= x0 ? { x0, x1 } : null,
        hoverX: hoverX != null && onRail(hoverX) ? hoverX : null,
        originX: originX != null && onRail(originX) ? originX : null,
    }
}
