import { catchSite, createPlayCatch } from "../../turtling/catch.js"
import { currentPlay, foreignHold, holdPlay, holdsPlay, playOf, releasePlay, sameIncarnation } from "../../turtling/playback.js"
import { createSessionClock } from "./session-clock.js"

const QUIET_SEEK = Object.freeze({ settle: false, publish: false, quiet: true })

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
    acted = () => {}, docOf = () => null, restoreSource = null, diff = null,
}) {
    const clock = createSessionClock()
    let dirtyMemo = { doc: undefined, base: undefined, value: false }

    function sameDoc(a, b) {
        if (a === b) return true
        if (a == null || b == null) return false
        if (typeof a.eq === 'function') return a.eq(b)
        return String(a) === String(b)
    }

    function dirtyNow() {
        const base = clock.read().baselineSource
        if (base == null) return false
        const doc = docOf()
        if (dirtyMemo.doc === doc && dirtyMemo.base === base) return dirtyMemo.value
        dirtyMemo = { doc, base, value: !sameDoc(doc, base) }
        return dirtyMemo.value
    }
    const stopMoonScrub = turtle?.setMoonScrubHandler?.(
        (tMs) => { scrubTo(tMs) },
        { canScrub: () => clock.read().paused && turtle?.handGrabbing !== true },
    ) ?? null
    let epoch = 0
    let dead = false
    let lease = null
    let railWitness = null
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
        const released = releasePlay(turtle, receipt)
        if (released || !holdsPlay(turtle, receipt)) lease = null
        return released
    }

    function release() { return giveBack(lease) }

    const mayReplay = (play, at, held) => at === epoch && !dead && authority(play) &&
        currentPlay(turtle, play) && !foreignHold(turtle, held)

    function holdAcross(slot, run) {
        const play = slot == null ? null : playOf(turtle, slot)
        const paused = clock.read().paused
        const mine = lease != null && play != null && play.lease === lease
        const frozen = lease == null && paused && !foreignHold(turtle, null)
        const holds = play != null && play.alone && authority(play) && (mine || frozen)
        if (dead || !holds) return run(null)

        const pinned = paused ? clock.read().pinMs : null
        const caught = catcher?.read()
        const atMs = caught?.state === 'hit' && caught.receipt != null && caught.receipt === play.lease
            ? Math.max(0, play.ms - (caught.authorizedH - caught.instant))
            : (pinned != null ? Math.max(pinned, 0) : play.ms)
        cancelCatch()

        const at = epoch
        const result = run({ atMs, keepMoon: !clock.hasBaseline() })
        if (at !== epoch || dead) return result

        const fresh = playOf(turtle, slot)
        if (lease != null && !holdsPlay(turtle, lease)) lease = null
        if (!paused) {
            const replaced = !sameIncarnation(fresh, play)
            if (fresh && fresh.alone && !fresh.done && (replaced || !holdsPlay(turtle, lease))) acquire(fresh, at)
            return result
        }

        const acquired = fresh && fresh.alone && !fresh.done && at === epoch ? acquire(fresh, at) : null
        if (acquired == null && fresh && fresh.alone && Number.isFinite(pinned)) {
            turtle.compositor?.seekTo(Math.min(pinned, fresh.naturalEndMs ?? fresh.ms), QUIET_SEEK)
        }
        return result
    }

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
                if (receipt != null) {
                    enterPause(playOf(turtle, play.seat) ?? play)
                    queueMicrotask(() => { if (!dead && lease === receipt && holdsPlay(turtle, receipt)) acted() })
                }
                return receipt
            },
            release: giveBack,
        })
        return catcher.arm().state === 'armed'
    }

    function replayPlay(play, held, at, { keepMoon = null, resume = false } = {}) {
        if (!mayReplay(play, at, held)) return false
        const restart = prepareReplay(play)
        if (!restart || !mayReplay(play, at, held)) return false
        const wasMine = held != null && holdsPlay(turtle, held)
        const comparing = turtle.moonState?.comparing === true
        const keep = keepMoon ?? (comparing || (turtle.moonState?.count ?? 0) > 0)

        let armed = false
        const prepare = () => {
            cancelCatch()
            armed = breakpoint == null ? false : armCatch()
            if (comparing && turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        }
        if (!restart(prepare, { keepMoon: keep })) {
            if (wasMine) acquire(play, at)
            return false
        }
        if (comparing && turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        turtle.setGhostHover?.(null)

        if (resume) lease = null
        const fresh = playOf(turtle, play.seat)
        const reseated = fresh != null && fresh.alone && !fresh.done && !resume && !armed
        if (wasMine && reseated && at === epoch && !dead) acquire(fresh, at)
        if (reseated && holdsPlay(turtle, lease)) {
            clock.pinned({ tMs: fresh.ms, endMs: fresh.naturalEndMs ?? null, source: docOf() })
        } else {
            clock.played({ dirty: keep })
        }
        acted()
        return true
    }

    function railEnd(play) {
        if (play.naturalEndMs != null) return play.naturalEndMs
        const prior = railWitness
        if (!prior || play.done || play.ms >= prior.ms || turtle.moonState?.comparing) return null
        return prior.epoch === epoch && sameIncarnation(prior.play, play) && sameDoc(prior.doc, docOf()) ? prior.ms : null
    }

    function railLimit(endMs) {
        if (endMs == null) return Infinity
        const baseline = clock.read().baseline ?? turtle.moonState?.baseline
        return Math.max(endMs, baseline?.t1Ms ?? 0)
    }

    function landScrub(target, play, bounded) {
        clock.scrubbed(bounded ? Math.min(target, railLimit(play?.naturalEndMs)) : target)
        acted()
        return true
    }

    function scrubTo(tMs, { bounded = false } = {}) {
        if (dead || !Number.isFinite(tMs)) return false
        const standing = seat()
        const play = standing && playOf(turtle, standing.slot)
        if (!play) return false
        if (!clock.read().paused || turtle.handGrabbing === true) return false
        const at = epoch
        const fromEnd = railEnd(play)
        const target = Math.min(Math.max(0, tMs), bounded ? railLimit(fromEnd) : Infinity)
        const held = lease != null && play.lease === lease ? lease : null
        if (play.done && Number.isFinite(play.naturalEndMs) && target >= play.naturalEndMs && mayReplay(play, at, held)) {
            return landScrub(target, play, bounded)
        }
        if (held != null && target >= play.ms) {
            const ok = turtle.compositor?.seekTo(target, { ...QUIET_SEEK, lease: held }) === true
            if (!ok) return false
            const after = playOf(turtle, play.seat)
            const live = after != null && !after.done && holdsPlay(turtle, held)
            if (!live) lease = null
            return landScrub(target, after, bounded)
        }
        const doc = fromEnd == null ? null : docOf()
        const restart = prepareReplay(play)
        if (!restart) return false
        if (!restart(() => { cancelCatch() }, { keepMoon: clock.hasBaseline() })) return false
        if (at !== epoch || dead) return false
        const ok = turtle.compositor?.seekTo(target, QUIET_SEEK) === true
        if (!ok) return false
        const fresh = playOf(turtle, play.seat)
        if (fresh && fresh.alone && !fresh.done) acquire(fresh, at)
        railWitness = fresh && fromEnd != null ? { play: fresh, epoch: at, doc, ms: fromEnd } : null
        return landScrub(target, fresh, bounded)
    }

    function enterPause(play) {
        clock.pinned({ tMs: play.ms, endMs: play.naturalEndMs ?? null, source: docOf() })
        if (!clock.hasBaseline()) return
        turtle.freezeMoonlight?.()
        const source = clock.read().baselineSource
        if (source != null) diff?.show?.(source)
    }

    function pausePlay(play, at) {
        if (!acquire(play, at)) return false
        cancelCatch()
        enterPause(playOf(turtle, play.seat) ?? play)
        acted()
        return true
    }

    function resumePlay(play, held, at) {
        if (at !== epoch || dead || held == null) return false
        const keep = clock.played({ dirty: dirtyNow() })
        if (turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        if (keep) turtle.freezeMoonlight?.()
        else turtle.exhaleMoonlight?.()
        turtle.setGhostHover?.(null)
        if (!giveBack(held)) return false
        diff?.clear()
        cancelCatch()
        armCatch()
        acted()
        return true
    }

    function rewindPlay(play, held, at) {
        if (!replayPlay(play, held, at, { keepMoon: false, resume: true })) return false
        turtle.exhaleMoonlight?.()
        clock.rewound()
        diff?.clear()
        return true
    }

    function revertPlay(held, at) {
        if (at !== epoch || dead) return false
        const cursor = clock.read()
        if (!cursor.paused) return false
        const source = cursor.baselineSource
        if (turtle.moonState?.comparing) turtle.revertPauseComparison?.()
        if (source != null && restoreSource != null) restoreSource(source)
        clock.reverted()
        diff?.clear()
        acted()
        return true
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

        docChanged() {
            return dirtyNow()
        },

        docMoved({ line = null, deleted = false } = {}) {
            dirtyNow()
            if (breakpoint == null) return false
            if (deleted) {
                breakpoint = null
                chosenDoc = null
                cancelCatch()
                acted()
                return true
            }
            if (!Number.isFinite(line) || line === breakpoint) return false
            breakpoint = line
            chosenDoc = docOf()
            if (!catcher?.read().held) {
                cancelCatch()
                armCatch()
            }
            acted()
            return true
        },

        scrubTo,

        holdAcross,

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
            railWitness = null
            clock.reset()
            diff?.clear()
            if (turtle.moonState?.comparing) turtle.revertPauseComparison?.()
            return release()
        },

        close() {
            dead = true
            cancelCatch()
            epoch++
            railWitness = null
            clock.reset()
            diff?.clear()
            stopMoonScrub?.()
            if (turtle.moonState?.comparing) turtle.revertPauseComparison?.()
            return release()
        },

        read({ passiveWhenUnauthorized = false } = {}) {
            if (dead) return null
            const standing = seat()
            if (!standing) return null
            const play = playOf(turtle, standing.slot)
            if (!play) return null

            const rawMoon = turtle?.moonState ?? null
            const hasMoon = Boolean(rawMoon && (rawMoon.count > 0 || rawMoon.comparing))
            const grabbing = turtle.handGrabbing === true
            const cursor = clock.read()
            const paused = cursor.paused
            if (!play.waited && breakpoint == null && !hasMoon && !paused) return null
            const at = epoch
            const authorized = authority(play)
            const passive = passiveWhenUnauthorized && !authorized

            const held = !passive && lease != null && play.lease === lease ? lease : null
            const caught = held == null ? null : catcher?.read()

            const ms = caught?.state === 'hit' && caught.receipt === held
                ? Math.max(0, play.ms - (caught.authorizedH - caught.instant)) : play.ms

            const baseline = cursor.baseline ?? rawMoon?.baseline ?? null
            const view = {
                key: `${play.id}:${play.run}`,
                ms,
                phase: paused ? 'paused' : play.phase,
                incarnationPhase: play.phase,
                caught: caught?.state === 'hit' && caught.receipt === held,
                can: offers({
                    authorized, alone: play.alone, done: play.done,
                    blocked: foreignHold(turtle, held), held,
                }),
                moon: hasMoon
                    ? { count: rawMoon.count, comparing: rawMoon.comparing === true, hoverMs: rawMoon.hoverMs ?? null }
                    : null,
                tMs: paused ? Math.min(cursor.pinMs, play.naturalEndMs ?? cursor.pinMs) : ms,
                pinMs: cursor.pinMs,
                endMs: play.naturalEndMs ?? null,
                railEndMs: paused ? railEnd(play) : null,
                authority: paused ? (held != null ? 'lease' : 'frozen') : null,
                handGrabbing: grabbing,
                canScrub: !passive && paused && !grabbing,
                caughtUp: turtle.compositor?.caughtUp !== false,
                dirty: dirtyNow(),
                baseline,
                baselineEndMs: baseline?.t1Ms ?? null,
                baselineT0Ms: baseline?.t0Ms ?? null,
            }
            if (passive) return view
            const can = (ms) => Number.isFinite(ms)
            return {
                ...view,
                admit: () => {
                    if (at !== epoch || dead || held == null) return false
                    if (!turtle.moonState?.comparing) return false
                    const ok = turtle.admitPauseComparison?.() === true
                    if (ok) acted()
                    return ok
                },
                revert: () => revertPlay(held, at),
                dismissMoon: () => {
                    if (at !== epoch || dead || !authorized || !play.alone || foreignHold(turtle, held)) return false
                    if (turtle.moonState?.comparing || !((turtle.moonState?.count ?? 0) > 0)) return false
                    const ok = turtle.dismissMoonlight?.() === true
                    if (ok) {
                        clock.cleared()
                        diff?.clear()
                        acted()
                    }
                    return ok
                },
                clearBaseline: () => {
                    if (at !== epoch || dead || foreignHold(turtle, held)) return false
                    if (!clock.hasBaseline()) return false
                    turtle.exhaleMoonlight?.()
                    clock.reverted({ stayPaused: paused })
                    diff?.clear()
                    acted()
                    return true
                },
                pause: () => pausePlay(play, at),
                play: () => resumePlay(play, held, at),
                resume: () => resumePlay(play, held, at),
                rewind: () => rewindPlay(play, held, at),
                replay: () => replayPlay(play, held, at),
                scrubTo: (ms) => (can(ms) ? scrubTo(ms, { bounded: true }) : false),
            }
        },
    }
}

