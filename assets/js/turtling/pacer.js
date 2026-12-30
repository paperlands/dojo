const DEFAULTS = {
    // 24ms / 0.8 gives calm <19.2ms and an inert 19.2–24ms band so 60Hz jitter never cuts
    targetMs: 24,
    startMs: 4,
    minMs: 0.5,
    maxMs: 8,
    cut: 0.5,
    growMs: 0.5,
    calmRatio: 0.8,
}

export function createPacer(opts = {}) {
    const cfg = { ...DEFAULTS, ...opts }
    let budgetMs = clamp(cfg.startMs, cfg)

    return {
        get budgetMs() { return budgetMs },
        get buildMs() { return cfg.maxMs },

        observe(frameMs) {
            if (!(frameMs >= 0)) return budgetMs
            if (frameMs > cfg.targetMs) {
                budgetMs = clamp(budgetMs * cfg.cut, cfg)
            } else if (frameMs < cfg.targetMs * cfg.calmRatio) {
                budgetMs = clamp(budgetMs + cfg.growMs, cfg)
            }
            return budgetMs
        },

        skip() { return budgetMs },

        reset() { budgetMs = clamp(cfg.startMs, cfg) },
    }
}

function clamp(ms, cfg) {
    return Math.min(cfg.maxMs, Math.max(cfg.minMs, ms))
}
