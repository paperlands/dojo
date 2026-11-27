const DEFAULTS = {
    targetMs: 1000 / 60,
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
