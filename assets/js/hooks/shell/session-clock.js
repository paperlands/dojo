export function createSessionClock() {
    let pinMs = null
    let originMs = null
    let baseline = null

    const snapshot = () => Object.freeze({
        pinMs,
        originMs,
        paused: pinMs != null,
        baseline: baseline == null ? null : Object.freeze({ t0Ms: baseline.t0Ms, t1Ms: baseline.t1Ms }),
        baselineSource: baseline?.source ?? null,
    })

    function reference({ tMs, endMs, source = null }) {
        const end = Number.isFinite(endMs) ? Math.min(endMs, tMs) : tMs
        baseline ??= { t0Ms: 0, t1Ms: end, source }
    }
    return Object.freeze({
        read: snapshot,
        hasBaseline: () => baseline != null,
        paused: () => pinMs != null,
        reference,

        restore(cursor) {
            pinMs = cursor.pinMs
            originMs = cursor.originMs
            baseline = cursor.baseline && { ...cursor.baseline, source: cursor.baselineSource }
        },
        pinned({ tMs, endMs = null, source = null } = {}) {
            const at = Math.max(0, Number.isFinite(tMs) ? tMs : (pinMs ?? 0))
            pinMs = originMs = at
            reference({ tMs: at, endMs, source })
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
            pinMs = originMs = null
            return keep
        },

        rewound() {
            baseline = null
            pinMs = originMs = null
            return snapshot()
        },

        reverted({ stayPaused = true } = {}) {
            baseline = null
            if (!stayPaused) pinMs = originMs = null
            return snapshot()
        },

        cleared() {
            baseline = null
            return snapshot()
        },

        reset() {
            pinMs = originMs = null
            baseline = null
            return snapshot()
        },
    })
}
