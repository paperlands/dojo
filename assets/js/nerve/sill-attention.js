export const canScrubNow = play =>
    play?.phase === 'paused' && play.handGrabbing !== true &&
    play.canScrub === true && typeof play.scrubTo === 'function'

export function projectAttention({ axis, play }) {
    const visits = axis && !axis.trace
    const ruler = visits ? 'visits' : axis || play?.phase === 'paused' ? 'time' : 'hidden'
    const magnet = visits ? axis.origin : ruler === 'time' ? play?.originMs : null
    const seekOffer = visits && axis.canSeekVisit && canScrubNow(play) ? axis.selectedAtMs : null
    return {
        ruler,
        hasQuestion: !!axis,
        magnet: Number.isFinite(magnet) && magnet >= 0 ? magnet : null,
        seekOffer: Number.isFinite(seekOffer) && seekOffer >= 0 ? seekOffer : null,
    }
}
