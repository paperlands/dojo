export const RAIL_WIDTH = 176
export const RAIL_PAD_LEFT = 8
const RAIL_PAD_RIGHT = 6
export const RAIL_SPAN = RAIL_WIDTH - RAIL_PAD_LEFT - RAIL_PAD_RIGHT

const MAJOR_STEPS = Object.freeze([500, 1000, 2000, 5000, 10000, 30000, 60000, 120000])

const finiteOr = (v, fallback = 0) => (Number.isFinite(v) && v >= 0 ? v : fallback)
const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v)

export function railHorizonMs({ tMs = 0, pinMs = null, endMs = null, baselineEndMs = null } = {}) {
    const peak = Math.max(
        0,
        finiteOr(tMs, 0),
        finiteOr(pinMs, 0),
        finiteOr(endMs, 0),
        finiteOr(baselineEndMs, 0),
    )
    const expanded = Math.ceil((peak * 1.25) / 100) * 100
    return Math.max(2000, expanded)
}

function railMajorStepMs(horizonMs) {
    const h = Math.max(1000, finiteOr(horizonMs, 2000))
    for (let i = 0; i < MAJOR_STEPS.length; i++) {
        if (h / MAJOR_STEPS[i] <= 6) return MAJOR_STEPS[i]
    }
    return MAJOR_STEPS[MAJOR_STEPS.length - 1]
}

export function railX(ms, horizonMs) {
    const h = Math.max(1, finiteOr(horizonMs, 2000))
    const u = clamp01(finiteOr(ms, 0) / h)
    return Math.round((RAIL_PAD_LEFT + u * RAIL_SPAN) * 100) / 100
}

export function railMsFromFraction(fraction, horizonMs) {
    const h = Math.max(1, finiteOr(horizonMs, 2000))
    return Math.max(0, Math.round(clamp01(Number.isFinite(fraction) ? fraction : 0) * h))
}

export function railLayout(reading, { lockedHorizonMs = null, hoverMs = null } = {}) {
    const tMs = finiteOr(reading?.tMs ?? reading?.ms, 0)
    const pinMs = Number.isFinite(reading?.pinMs) && reading.pinMs >= 0 ? reading.pinMs : null
    const endMs = Number.isFinite(reading?.endMs) && reading.endMs >= 0 ? reading.endMs : null
    const baseline = reading?.baseline ?? null
    const baselineEndMs = Number.isFinite(reading?.baselineEndMs)
        ? reading.baselineEndMs
        : (Number.isFinite(baseline?.t1Ms) ? baseline.t1Ms : null)
    const baselineT0Ms = Number.isFinite(reading?.baselineT0Ms)
        ? reading.baselineT0Ms
        : (Number.isFinite(baseline?.t0Ms) ? baseline.t0Ms : null)

    const horizonMs = Number.isFinite(lockedHorizonMs) && lockedHorizonMs >= 1000
        ? lockedHorizonMs
        : railHorizonMs({ tMs, pinMs, endMs, baselineEndMs })
    const majorStepMs = railMajorStepMs(horizonMs)
    const minorStepMs = majorStepMs / 2

    const ticks = []
    for (let ms = 0; ms <= horizonMs + 1e-6; ms += minorStepMs) {
        const major = Math.abs((ms % majorStepMs)) < 1e-6
        ticks.push(Object.freeze({ ms, x: railX(ms, horizonMs), major }))
    }

    const showPinGhost = pinMs != null && endMs != null && endMs < pinMs - 1
    const baselineSpan = baselineT0Ms != null && baselineEndMs != null && baselineEndMs >= baselineT0Ms
        ? Object.freeze({ x0: railX(baselineT0Ms, horizonMs), x1: railX(baselineEndMs, horizonMs) })
        : null
    const effectiveHover = Number.isFinite(hoverMs) && hoverMs >= 0 ? hoverMs : null

    return Object.freeze({
        horizonMs,
        majorStepMs,
        ticks: Object.freeze(ticks),
        nowX: railX(tMs, horizonMs),
        showPinGhost,
        pinX: showPinGhost ? railX(pinMs, horizonMs) : null,
        baselineSpan,
        hoverX: effectiveHover != null ? railX(effectiveHover, horizonMs) : null,
    })
}
