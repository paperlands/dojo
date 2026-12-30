function pinAt(ms, originMs = ms, play = null) {
    const observation = play?.observation
    return observation ? { ms, originMs, observation, fallbackMs: play.ms } : { ms, originMs }
}

function referenceAt({ tMs, endMs, source = null }) {
    const t1Ms = Number.isFinite(endMs) ? Math.min(endMs, tMs) : tMs
    return { span: Object.freeze({ t0Ms: 0, t1Ms }), source }
}

export function createSessionClock() {
    let pin, baseline, cursor

    function set(next, reference) {
        pin = next
        baseline = reference
        cursor = Object.freeze({
            pinMs: pin?.ms ?? null, originMs: pin?.originMs ?? null, paused: pin != null,
            baseline: baseline?.span ?? null, baselineSource: baseline?.source ?? null,
        })
        return cursor
    }

    function read(observation = pin?.observation) {
        if (!pin?.observation || observation === pin.observation) return cursor
        return Object.freeze({ ...cursor, pinMs: pin.fallbackMs })
    }

    const reset = () => set(null, null)
    const cleared = () => set(pin, null)
    reset()

    return Object.freeze({
        read, reset, cleared, rewound: reset,
        hasBaseline: () => baseline != null,
        paused: () => pin != null,
        reference(input) {
            if (!baseline) set(pin, referenceAt(input))
        },
        restore(saved) {
            const pin = saved.paused ? pinAt(saved.pinMs, saved.originMs) : null
            const baseline = saved.baseline && { span: Object.freeze({ ...saved.baseline }), source: saved.baselineSource }
            set(pin, baseline)
        },
        pinned({ tMs, endMs, source, play } = {}) {
            const at = Math.max(0, Number.isFinite(tMs) ? tMs : (pin?.ms ?? 0))
            return set(pinAt(at, at, play), baseline ?? referenceAt({ tMs: at, endMs, source }))
        },
        scrubbed(ms, { can = true, play } = {}) {
            if (!can || !pin || !Number.isFinite(ms)) return false
            set(pinAt(Math.max(0, ms), pin.originMs, play), baseline)
            return true
        },
        played({ dirty = false } = {}) {
            set(null, dirty === true ? baseline : null)
            return baseline != null
        },
        reverted({ stayPaused = true } = {}) {
            return stayPaused ? cleared() : reset()
        },
    })
}
