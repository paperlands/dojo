// A paused comparison is a pin and a reference; stance, time and dirtiness are projections.
export function createSessionClock() {
    let pinMs = null
    let baseline = null

    const snapshot = () => Object.freeze({
        pinMs,
        paused: pinMs != null,
        baseline: baseline == null ? null : Object.freeze({ t0Ms: baseline.t0Ms, t1Ms: baseline.t1Ms }),
        baselineSource: baseline?.source ?? null,
    })

    return Object.freeze({
        read: snapshot,
        hasBaseline: () => baseline != null,
        paused: () => pinMs != null,

        pinned({ tMs, endMs = null, source = null } = {}) {
            const at = Math.max(0, Number.isFinite(tMs) ? tMs : (pinMs ?? 0))
            pinMs = at
            const end = Number.isFinite(endMs) ? endMs : null
            baseline ??= { t0Ms: 0, t1Ms: end != null ? Math.min(end, at) : at, source }
            return snapshot()
        },

        scrubbed(ms, { can = true } = {}) {
            if (!can || pinMs == null) return false
            pinMs = Math.max(0, Number.isFinite(ms) ? ms : pinMs)
            return true
        },

        played({ dirty = false } = {}) {
            const keep = baseline != null && dirty === true
            if (!keep) baseline = null
            pinMs = null
            return keep
        },

        rewound() {
            baseline = null
            pinMs = null
            return snapshot()
        },

        reverted({ stayPaused = true } = {}) {
            baseline = null
            if (!stayPaused) pinMs = null
            return snapshot()
        },

        cleared() {
            baseline = null
            return snapshot()
        },

        reset() {
            pinMs = null
            baseline = null
            return snapshot()
        },
    })
}
