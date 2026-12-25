const clamp01 = v => Math.max(0, Math.min(1, v))
const progressFrom = (start, duration) => now =>
    duration <= 0 || now >= start + duration ? 1 : clamp01((now - start) / duration)
const fade = t => (1 - t) ** 1.85

export function kindleEnvelope(startedAt, { riseMs = 240, reducedMotion = false } = {}) {
    const durationMs = reducedMotion ? 0 : riseMs
    const progress = progressFrom(startedAt, durationMs)
    return Object.freeze({
        startedAt, durationMs, progress,
        active: () => true,
        animating: now => progress(now) < 1,
        intensity: (now, from = .18) => {
            const start = Number.isFinite(from) ? Math.max(.18, Math.min(1, from)) : .18
            return start + (1 - start) * (1 - (1 - progress(now)) ** 3)
        },
    })
}

export function exhaleEnvelope(startedAt, { fadeMs = 220, from = 1, reducedMotion = false } = {}) {
    const start = reducedMotion ? 0 : clamp01(from)
    const progress = progressFrom(startedAt, fadeMs)
    const active = now => start > 0 && progress(now) < 1
    return Object.freeze({
        startedAt, durationMs: reducedMotion ? 0 : fadeMs,
        progress, active, animating: active,
        intensity: now => start * fade(progress(now)),
    })
}

export function pulseEnvelope(startedAt, { durationMs, reducedMotion = false, held } = {}) {
    const span = durationMs ?? (reducedMotion ? 360 : 700)
    const progress = progressFrom(startedAt, span)
    const active = now => progress(now) < 1
    const start = held?.intensity(startedAt) ?? .22
    const warmth = held?.warmth?.(startedAt) ?? 0
    const crest = .13
    return Object.freeze({
        startedAt, durationMs: span, progress, active,
        animating: now => !reducedMotion && active(now),
        warmth: now => warmth * (1 - progress(now)),
        intensity(now) {
            const t = progress(now)
            if (reducedMotion) return t < 1 ? .78 : 0
            if (t < crest) return start + (1 - start) * Math.sin(t / crest * Math.PI / 2)
            return fade((t - crest) / (1 - crest))
        },
    })
}

const momentumMs = 120, warmthMs = 40
const response = momentumMs / (momentumMs - warmthMs)

export function gestureLight(previous, at, x, y = 0) {
    const startedAt = previous?.startedAt ?? at
    const distance = previous ? Math.hypot(x - previous.x, y - previous.y) : 0
    const drive = 1 - (1 - (previous?.momentum(at) ?? 0)) * Math.exp(-distance / 48)
    const initial = previous?.warmth(at) ?? 0
    const age = now => Math.max(0, now - at)
    const momentum = now => drive * Math.exp(-age(now) / momentumMs)
    const warmth = now => {
        const settle = Math.exp(-age(now) / warmthMs)
        return initial * settle + response * (momentum(now) - drive * settle)
    }
    const progress = progressFrom(startedAt, 135)
    return Object.freeze({
        x, y, startedAt, momentum, warmth, progress,
        active: () => true,
        animating: now => progress(now) < 1 || momentum(now) > .005 || warmth(now) > .005,
        intensity: now => .84 - .32 * (1 - progress(now)) ** 3 + .16 * warmth(now),
    })
}
