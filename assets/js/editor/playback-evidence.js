import { matchesPlayback } from '../turtling/witness.js'

export function playbackEligible(play) {
    return play?.authorized === true && play.alone !== false && play?.key != null && (
        play.phase === 'running' ||
        (play.phase === 'finished' && play.caughtUp !== false) ||
        (play.phase === 'paused' && play.caughtUp !== false && play.canScrub === true)
    )
}

export function canAskPlayback(witness, play) {
    return playbackEligible(play) && matchesPlayback(witness, play)
}

export function canAdoptPlayback(witness, play) {
    return play?.caughtUp !== false && canAskPlayback(witness, play)
}

export function pausedTie(state, play, sameRows = true) {
    if (!sameRows || !state?.following || play?.phase !== 'paused' ||
        state.followKey == null || state.followKey !== play.key) return null
    const selected = state.selectedSighting ?? null
    return selected?.atMs === play.tMs ? selected : null
}

export function playbackEvidence(state, play) {
    const ask = canAskPlayback(state?.witness, play)
    const caughtUp = play?.caughtUp !== false
    const settled = ask && caughtUp
    const selection = state?.selectedSighting ?? null
    const sameRun = state?.followKey == null || play?.key === state.followKey
    const timely = selection == null || (Number.isFinite(selection.atMs) && selection.atMs <= play?.tMs)
    const following = !!state?.following && ask && sameRun && timely
    const linked = following && caughtUp
    const held = following && !caughtUp && (state.watching || state.glance) &&
        play?.phase === 'running' && state.followKey != null
    const selected = linked || held ? selection : null
    return { adopt: settled, linked, held, selected }
}
