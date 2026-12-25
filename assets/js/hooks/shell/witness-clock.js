import { playbackEvidence } from "../../editor/playback-evidence.js"

export function createWitnessClock({ turtle, readPlay, stateOf, onPlay } = {}) {
    let phase = null
    let cut = null
    let binding = null

    function release() {
        const entry = binding
        if (!entry) return
        binding = null
        const stop = entry.stop
        entry.stop = null
        if (typeof stop === 'function') stop()
    }

    const activeReading = state => state != null && state.phase === 'active' && state.following === true &&
        state.selectedSighting != null && state.followKey != null && state.witness != null

    function matchesCut(state, cut) {
        return activeReading(state) && state.witness === cut.witness && state.followKey === cut.key &&
            !(state.selectedSighting.atMs > cut.tMs)
    }

    function pruneCut(state) {
        if (cut && !matchesCut(state, cut)) cut = null
    }

    function admit(play, state) {
        if (!play || !activeReading(state)) {
            cut = null
            return
        }
        const evidence = playbackEvidence(state, play)
        if (evidence.linked && evidence.selected) {
            cut = Object.freeze({ key: state.followKey, tMs: play.tMs, witness: state.witness })
            return
        }
        if (evidence.held && evidence.selected && cut && matchesCut(state, cut) &&
            cut.tMs <= play.tMs) return
        cut = null
    }

    function needsSignal(state) {
        if (!state || phase == null || state.phase !== 'active') return false
        if (state.watching) return true
        return state.following === true && phase === 'running'
    }

    function subscribe() {
        const attach = turtle?.onPass ?? turtle?.onViewFrame
        if (typeof attach !== 'function') return
        const entry = { stop: null }
        binding = entry
        const fire = () => { if (binding === entry) onPlay?.() }
        const stop = attach.call(turtle, fire)
        if (binding === entry) entry.stop = stop
        else if (typeof stop === 'function') stop()
    }

    function sync(state = stateOf ? stateOf() : null) {
        pruneCut(state)
        if (!needsSignal(state)) { release(); return }
        if (binding) return
        subscribe()
    }

    function sample(run) {
        const play = readPlay ? readPlay() : null
        phase = play ? play.phase : null
        try { return run(play) }
        finally {
            const state = stateOf ? stateOf() : null
            admit(play, state)
            sync(state)
        }
    }

    function reset() {
        release()
        phase = null
        cut = null
    }

    return { sample, sync, reset, cut: () => cut }
}
