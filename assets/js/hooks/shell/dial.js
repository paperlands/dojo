import { catchSite, createPlayCatch } from "../../turtling/catch.js"
import { currentPlay, foreignHold, holdPlay, holdsPlay, playOf, releasePlay } from "../../turtling/playback.js"

export function offers({ authorized, alone, done, blocked, held }) {
    const may = authorized === true && blocked !== true
    return {
        hold: may && alone === true && done !== true && held == null,
        resume: held != null,
        replay: may && alone === true,
    }
}

export function createDial(turtle, {
    seat, authority, catchable = () => true, prepareReplay = () => null,
    acted = () => {}, docOf = () => null,
}) {
    let epoch = 0
    let dead = false
    let lease = null
    let catcher = null
    let breakpoint = null
    let chosenDoc = null

    function cancelCatch() {
        const prior = catcher
        catcher = null
        prior?.cancel()
    }

    function acquire(play, at) {
        if (at !== epoch || dead || !authority(play)) return null
        const receipt = holdPlay(turtle, play, () => at === epoch && !dead && authority(play))
        if (receipt != null) lease = receipt
        return receipt
    }

    function giveBack(receipt) {
        if (receipt == null || receipt !== lease) return false
        lease = null
        return releasePlay(turtle, receipt)
    }

    function release() { return giveBack(lease) }

    const mayReplay = (play, at, held) => at === epoch && !dead && authority(play) &&
        currentPlay(turtle, play) && !foreignHold(turtle, held)

    function armCatch() {
        const standing = seat()
        const play = standing && playOf(turtle, standing.slot)
        if (breakpoint == null || dead || !play || play.phase !== 'running' ||
            !play.alone || !authority(play) || !catchable(play)) return false

        if (docOf() !== chosenDoc) return false
        const at = epoch
        const armedDoc = docOf()
        catcher = createPlayCatch(turtle, {
            seat: play.seat, line: breakpoint,

            witness: () => docOf() === armedDoc,
            hold: () => {
                const receipt = acquire(play, at)
                if (receipt != null) queueMicrotask(() => { if (!dead && lease === receipt) acted() })
                return receipt
            },
            release: giveBack,
        })
        return catcher.arm().state === 'armed'
    }

    return {
        catchLine(line) {
            const hit = catcher?.read().state === 'hit' && catcher.read().held

            const drifted = breakpoint != null && docOf() !== chosenDoc
            breakpoint = breakpoint === line && !drifted ? null : line
            chosenDoc = breakpoint == null ? null : docOf()
            if (hit) {
                cancelCatch()
                if (breakpoint != null) armCatch()
            } else if (!catcher?.read().held) {
                cancelCatch()
                armCatch()
            }
            acted()
            return true
        },

        syncCatch() { if (!catcher) armCatch() },

        disarm() {
            if (breakpoint == null || docOf() === chosenDoc) return false
            if (catcher?.read().held) return false
            cancelCatch()
            breakpoint = null
            chosenDoc = null
            acted()
            return true
        },

        catchReading() {
            const live = catcher?.read()
            const standing = seat()
            const drifted = breakpoint != null && docOf() !== chosenDoc

            const bound = live?.stale !== true && !drifted
            const available = bound && breakpoint != null && standing != null &&
                catchSite(turtle, standing.slot, breakpoint) != null
            return breakpoint == null ? null : {
                line: breakpoint,
                available,
                hit: bound && live?.state === 'hit' && live.held && live.site?.line === breakpoint,
            }
        },

        ended() {
            epoch++
            breakpoint = null
            cancelCatch()
            return release()
        },

        close() {
            dead = true
            cancelCatch()
            epoch++
            return release()
        },

        read({ passiveWhenUnauthorized = false } = {}) {
            if (dead) return null
            const standing = seat()
            if (!standing) return null
            const play = playOf(turtle, standing.slot)
            if (!play) return null

            if (!play.waited && breakpoint == null) return null
            const at = epoch
            const authorized = authority(play)
            const passive = passiveWhenUnauthorized && !authorized

            const held = !passive && lease != null && play.lease === lease ? lease : null
            const caught = held == null ? null : catcher?.read()

            const ms = caught?.state === 'hit' && caught.receipt === held
                ? Math.max(0, play.ms - (caught.authorizedH - caught.instant)) : play.ms

            const view = {
                key: `${play.id}:${play.run}`,
                ms,
                phase: play.phase,
                caught: caught?.state === 'hit' && caught.receipt === held,
                can: offers({
                    authorized, alone: play.alone, done: play.done,
                    blocked: foreignHold(turtle, held), held,
                }),
            }
            if (passive) return view
            return {
                ...view,
                pause: () => {
                    if (!acquire(play, at)) return false
                    cancelCatch()
                    acted()
                    return true
                },
                resume: () => {
                    if (at !== epoch || dead || held == null) return false
                    if (!giveBack(held)) return false
                    cancelCatch()
                    armCatch()
                    acted()
                    return true
                },
                replay: () => {
                    if (!mayReplay(play, at, held)) return false
                    const restart = prepareReplay(play)
                    if (!restart || !mayReplay(play, at, held)) return false
                    const wasMine = held != null && holdsPlay(turtle, held)

                    let armed = false
                    const prepare = () => {
                        cancelCatch()
                        armed = breakpoint == null ? false : armCatch()
                    }
                    if (!restart(prepare)) {

                        if (wasMine) acquire(play, at)
                        return false
                    }

                    if (wasMine && !armed && at === epoch && !dead) {
                        const fresh = playOf(turtle, play.seat)
                        if (fresh && fresh.alone && !fresh.done) {
                            acquire(fresh, at)
                        }
                    }
                    acted()
                    return true
                },
            }
        },
    }
}
