import { catchSite, createPlayCatch } from "../../turtling/catch.js"
import { currentPlay, foreignHold, holdPlay, holdsPlay, playOf, releasePlay, sameIncarnation } from "../../turtling/playback.js"
import { choicesKey } from "../../turtling/laws/hand_choices.js"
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
    seat, authority, source = null, choices = null, catchable = () => true, prepareReplay = () => null,
    acted = () => {}, docOf = () => null, restoreSource = null, diff = null,
}) {
    const clock = createSessionClock()
    const pauses = new WeakMap()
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
    let epoch = 0
    let dead = false
    let lease = null
    let railWitness = null
    let catcher = null
    let breakpoint = null
    let releasedSource = null
    let rememberedMs = null

    function pinPlay(play, tMs = play.visibleMs) {
        return clock.pinned({ tMs, endMs: play.naturalEndMs, source: docOf(), play })
    }

    function reanchor(play) {
        if (clock.hasBaseline() || releasedSource == null || sameDoc(releasedSource, docOf())) return
        clock.reference({ tMs: play.visibleMs, endMs: play.naturalEndMs, source: releasedSource })
        diff?.show?.(releasedSource)
        releasedSource = null
    }

    function retireCaughtUp(play) {
        if (rememberedMs == null || !play || play.visibleMs < rememberedMs || dirtyNow() || turtle.moonState?.comparing) return
        rememberedMs = null
        turtle.dismissMoonlight?.('previous-walk')
    }

    function cancelCatch() {
        const prior = catcher
        catcher = null
        prior?.cancel()
    }

    function acquire(play, at, adopt = null) {
        if (at !== epoch || dead || !authority(play)) return null
        const receipt = holdPlay(turtle, play, () => at === epoch && !dead && authority(play), adopt)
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

    const stopMoonScrub = turtle?.setMoonScrubHandler?.(
        (tMs) => { scrubTo(tMs) },
        { canScrub: () => {
            const standing = !dead && clock.paused() && seat()
            return !!standing && turtle.handGrabbing !== true && ownsPin(playOf(turtle, standing.slot))
        } },
    ) ?? null
    function ownsPin(play) {
        return !!play?.alone && clock.paused() && (lease == null ? play.done : play.lease === lease)
    }
    function catchTime(play, caught) {
        if (!play.waited) return 0
        return Math.max(0, play.ms - (caught.authorizedH - caught.instant))
    }
    function holdAcross(slot, run) {
        const play = slot == null ? null : playOf(turtle, slot)
        const paused = ownsPin(play)
        const mine = lease != null && play != null && play.lease === lease
        const frozen = lease == null && paused && !foreignHold(turtle, null)
        const holds = play != null && play.alone && authority(play) && (mine || frozen)
        if (dead || !holds) return run(null)

        const pinned = paused ? clock.read(play.observation).pinMs : null
        const caught = catcher?.read()
        const atMs = caught?.state === 'hit' && caught.receipt != null && caught.receipt === play.lease
            ? catchTime(play, caught)
            : (pinned ?? play.visibleMs)
        cancelCatch()

        const at = epoch
        if (paused) reanchor(play)
        const keepMoon = dirtyNow()
        const result = run({ atMs, keepMoon })
        if (at !== epoch || dead) return result

        const fresh = playOf(turtle, slot)
        if (paused && fresh && !sameIncarnation(fresh, play)) {
            clock.scrubbed(pinned)
            if (keepMoon) rememberedMs ??= play.ms
            retireCaughtUp(fresh)
        }
        if (lease != null && !holdsPlay(turtle, lease)) lease = null
        if (!paused) {
            const replaced = !sameIncarnation(fresh, play)
            if (fresh && fresh.alone && !fresh.done && (replaced || !holdsPlay(turtle, lease))) acquire(fresh, at)
            return result
        }

        const acquired = fresh && fresh.alone && !fresh.done && at === epoch ? acquire(fresh, at) : null
        if (acquired == null && fresh && fresh.alone && Number.isFinite(pinned)) {
            seekPlay(fresh, Math.min(pinned, fresh.naturalEndMs ?? fresh.ms))
        }
        return result
    }

    function armCatch() {
        const target = breakpoint
        if (!target || dead || docOf() !== target.doc) return false
        const standing = seat()
        const play = standing && playOf(turtle, standing.slot)
        if (!play || (play.phase !== 'running' && play.phase !== 'finished') ||
            !play.alone || !authority(play) || !catchable(play)) return false

        const at = epoch
        catcher = createPlayCatch(turtle, {
            seat: play.seat, lines: target.lines,

            witness: () => breakpoint === target && docOf() === target.doc,
            hold: () => {
                const current = playOf(turtle, play.seat)
                if (!sameIncarnation(current, play)) return null
                const receipt = acquire(current, at)
                if (receipt != null) {
                    enterPause(current, catchTime(current, catcher.read()))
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
            armed = armCatch()
            if (comparing && turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        }
        if (!restart(prepare, { keepMoon: keep })) {
            if (wasMine) acquire(play, at)
            return false
        }
        if (comparing && turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        turtle.setGhostHover?.(null)

        if (armed && catcher?.read().state === 'hit' && holdsPlay(turtle, lease)) {
            acted('replay')
            return true
        }
        if (resume) lease = null
        const fresh = playOf(turtle, play.seat)
        const reseated = fresh != null && fresh.alone && !fresh.done && !resume && !armed
        if (wasMine && reseated && at === epoch && !dead) acquire(fresh, at)
        if (reseated && holdsPlay(turtle, lease)) {
            pinPlay(fresh)
        } else {
            clock.played({ dirty: keep })
        }
        acted('replay')
        return true
    }

    function railEnd(play) {
        if (play.naturalEndMs != null) return play.naturalEndMs
        const prior = railWitness
        if (!prior || play.done || play.visibleMs >= prior.ms || turtle.moonState?.comparing) return null
        return prior.epoch === epoch && sameIncarnation(prior.play, play) && sameDoc(prior.doc, docOf()) ? prior.ms : null
    }

    function railLimit(endMs) {
        if (endMs == null) return Infinity
        const { baseline, originMs } = clock.read()
        const span = baseline ?? turtle.moonState?.baseline
        return Math.max(endMs, span?.t1Ms ?? 0, originMs ?? 0)
    }

    function seekPlay(play, elapsed, receipt = null) {
        const options = receipt == null ? QUIET_SEEK : { ...QUIET_SEEK, lease: receipt }
        return turtle.compositor?.seekTo(play.birthMs + elapsed, options) === true
    }
    function landScrub(target, play, bounded) {
        const ms = bounded ? Math.min(target, railLimit(play?.naturalEndMs)) : target
        clock.scrubbed(ms, { play })
        retireCaughtUp(play)
        acted('scrub')
        return true
    }

    function scrubTo(tMs, { bounded = false } = {}) {
        if (dead || !Number.isFinite(tMs)) return false
        const standing = seat()
        const play = standing && playOf(turtle, standing.slot)
        if (!play) return false
        if (!ownsPin(play) || turtle.handGrabbing === true) return false
        const at = epoch
        const fromEnd = railEnd(play)
        const target = Math.min(Math.max(0, tMs), bounded ? railLimit(fromEnd) : Infinity)
        const held = lease != null && play.lease === lease ? lease : null
        if (!mayReplay(play, at, held)) return false
        if (play.done && Number.isFinite(play.naturalEndMs) && target >= play.naturalEndMs) {
            return landScrub(target, play, bounded)
        }
        if (held != null) {
            const forward = target >= play.ms
            if (seekPlay(play, target, held)) {
                const after = playOf(turtle, play.seat)
                const live = after != null && !after.done && holdsPlay(turtle, held)
                if (!live) lease = null
                return landScrub(target, after, bounded)
            }
            if (forward) return false
        }
        const doc = fromEnd == null ? null : docOf()
        const restart = prepareReplay(play)
        if (!restart) return false
        const keepMoon = target < play.ms || dirtyNow()
        if (!mayReplay(play, at, held) || !restart(() => { cancelCatch() }, { keepMoon })) return false
        if (at !== epoch || dead) return false
        if (keepMoon) rememberedMs ??= play.ms
        const restarted = playOf(turtle, play.seat)
        if (!restarted?.alone || !seekPlay(restarted, target)) return false
        const fresh = playOf(turtle, play.seat)
        if (fresh && fresh.alone && !fresh.done) acquire(fresh, at)
        railWitness = fresh && fromEnd != null ? { play: fresh, epoch: at, doc, ms: fromEnd } : null
        return landScrub(target, fresh, bounded)
    }

    function enterPause(play, tMs) {
        const { baselineSource: source } = pinPlay(play, tMs)
        releasedSource = null
        if (source != null) diff?.show?.(source)
    }

    function pausePlay(play, at) {
        const receipt = acquire(play, at, turtle.compositor?.observation)
        if (!receipt) return false
        cancelCatch()
        if (turtle.compositor?.caughtUp === false) {
            turtle.compositor.seekTo(turtle.scheduler.lastTickTime, { ...QUIET_SEEK, lease: receipt })
            if (at !== epoch || dead || lease !== receipt) return false
            if (!currentPlay(turtle, play) || !authority(play)) {
                giveBack(receipt)
                return false
            }
            if (!holdsPlay(turtle, receipt)) {
                lease = null
                if (!playOf(turtle, play.seat)?.done) return false
            }
        }
        enterPause(playOf(turtle, play.seat) ?? play)
        acted('pause')
        return true
    }

    function resumePlay(held, at) {
        if (at !== epoch || dead || held == null || held !== lease || !holdsPlay(turtle, held)) return false
        const keep = clock.played({ dirty: dirtyNow() })
        if (!keep) rememberedMs = null
        if (turtle.moonState?.comparing) turtle.admitPauseComparison?.()
        if (!keep) turtle.exhaleMoonlight?.()
        turtle.setGhostHover?.(null)
        if (!giveBack(held)) return false
        diff?.clear()
        cancelCatch()
        armCatch()
        acted('resume')
        return true
    }

    function rewindPlay(play, held, at) {
        if (!replayPlay(play, held, at, { keepMoon: false, resume: true })) return false
        if (holdsPlay(turtle, lease)) return true
        turtle.exhaleMoonlight?.()
        clock.rewound()
        rememberedMs = releasedSource = null
        diff?.clear()
        return true
    }

    function revertPlay() {
        const cursor = clock.read()
        if (!cursor.paused) return false
        const source = cursor.baselineSource
        if (turtle.moonState?.comparing) turtle.revertPauseComparison?.()
        if (source != null && restoreSource != null) restoreSource(source)
        clock.reverted()
        releasedSource = source ?? docOf()
        rememberedMs = null
        turtle.dismissMoonlight?.('previous-walk')
        diff?.clear()
        acted('revert')
        return true
    }
    function catchReadings() {
        if (!breakpoint) return []
        const live = catcher?.read()
        const standing = seat()
        const bound = live?.stale !== true && docOf() === breakpoint.doc
        return Array.from(breakpoint.lines, line => ({
            line,
            available: bound && standing != null && catchSite(turtle, standing.slot, line) != null,
            hit: bound && live?.state === 'hit' && live.held && live.site?.line === line,
        }))
    }
    function ended() {
        epoch++
        breakpoint = null
        cancelCatch()
        railWitness = null
        clock.reset()
        rememberedMs = releasedSource = null
        diff?.clear()
        if (turtle.moonState?.comparing) turtle.revertPauseComparison?.()
        return release()
    }
    return {
        catchLine(line) {
            if (dead || !Number.isSafeInteger(line) || line < 1) return false
            const live = catcher?.read()

            const doc = docOf()
            if (!breakpoint || breakpoint.doc !== doc) breakpoint = { doc, lines: new Set() }
            const { lines } = breakpoint
            if (!lines.delete(line)) lines.add(line)
            if (!lines.size) breakpoint = null
            if (live?.state === 'hit') {
                if (live.site.line === line && resumePlay(live.receipt, epoch)) return true
                if (live.held) { acted(); return true }
            }
            cancelCatch()
            armCatch()
            acted()
            return true
        },

        syncCatch() {
            const live = catcher?.read()
            if (live?.stale && !live.held) cancelCatch()
            if (!catcher) armCatch()
        },

        docChanged() {
            return dirtyNow()
        },

        docMoved({ line, deleted, lines = deleted ? [] : [line] } = {}) {
            dirtyNow()
            if (breakpoint == null) return false
            const doc = docOf()
            const next = new Set(lines.filter(Number.isSafeInteger))
            if (doc === breakpoint.doc && next.size === breakpoint.lines.size &&
                [...next].every(n => breakpoint.lines.has(n))) return false
            breakpoint = next.size ? { doc, lines: next } : null
            if (!breakpoint || !catcher?.read().held) {
                cancelCatch()
                armCatch()
            }
            acted()
            return true
        },

        scrubTo,

        holdAcross,

        leaveDocument(id) {
            const doc = docOf()
            if (dead || !clock.paused() || !doc || typeof doc !== 'object') return
            const standing = seat()
            const play = standing && playOf(turtle, standing.slot)
            if (ownsPin(play) && authority(play) && !foreignHold(turtle, lease) && catchable(play)) {
                pauses.set(doc, { id, cursor: clock.read(play.observation) })
            }
        },

        returnToDocument(id) {
            const doc = docOf()
            const saved = pauses.get(doc)
            if (!saved || saved.id !== id) return false
            pauses.delete(doc)
            if (dead || clock.paused() || lease != null || turtle.handGrabbing) return false
            const standing = seat()
            const play = standing && playOf(turtle, standing.slot)
            const at = epoch
            if (!play?.alone || !mayReplay(play, at, null) || !catchable(play)) return false
            if (!play.done && acquire(play, at) == null) return false

            const { pinMs, baselineSource } = saved.cursor
            clock.restore(saved.cursor)
            releasedSource = saved.cursor.baseline ? null : doc
            if (!scrubTo(pinMs)) {
                if (epoch === at) {
                    clock.reset()
                    releasedSource = null
                    release()
                }
                return false
            }
            if (at !== epoch || doc !== docOf()) return false
            if (baselineSource != null) diff?.show?.(baselineSource)
            return true
        },

        disarm() {
            if (breakpoint == null || docOf() === breakpoint.doc) return false
            if (catcher?.read().held) return false
            cancelCatch()
            breakpoint = null
            acted()
            return true
        },

        catchReadings,
        catchReading() {
            const marks = catchReadings()
            return marks.find(mark => mark.hit) ?? marks.at(-1) ?? null
        },

        ended,
        close() {
            dead = true
            stopMoonScrub?.()
            return ended()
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
            const paused = ownsPin(play)
            const cursor = clock.read(play.observation)
            if (!play.waited && breakpoint == null && !hasMoon && !paused) return null
            const at = epoch
            const authorized = authority(play)
            const passive = passiveWhenUnauthorized && !authorized

            const held = !passive && lease != null && play.lease === lease ? lease : null
            const caught = held == null ? null : catcher?.read()

            const ms = caught?.state === 'hit' && caught.receipt === held
                ? catchTime(play, caught) : play.visibleMs

            const baseline = cursor.baseline ?? rawMoon?.baseline ?? null
            const railEndMs = paused ? railEnd(play) : null
            const timed = play.waited || railEndMs > 0 || cursor.originMs > 0 || baseline?.t1Ms > 0
            const view = {
                key: `${play.id}:${play.run}`,
                ms, timed, step: play.step,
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
                pinMs: paused ? cursor.pinMs : null,
                originMs: paused ? cursor.originMs : null,
                endMs: play.naturalEndMs ?? null,
                railEndMs,
                authority: paused ? (held != null ? 'lease' : 'frozen') : null,
                handGrabbing: grabbing,
                canScrub: timed && !passive && authorized && play.alone && paused && !grabbing && !foreignHold(turtle, held),
                caughtUp: turtle.compositor?.caughtUp !== false,
                dirty: dirtyNow(),
                authorized,
                alone: play.alone,
                admittedSource: source?.(play) ?? null,
                choicesKey: choicesKey(choices?.(play)),
                baseline,
                baselineEndMs: baseline?.t1Ms ?? null,
                baselineT0Ms: baseline?.t0Ms ?? null,
            }
            if (passive) return view
            const ownsPause = () => paused && held === lease && mayReplay(play, at, held) &&
                (held == null || holdsPlay(turtle, held))
            return {
                ...view,
                admit: () => {
                    if (at !== epoch || dead || held == null) return false
                    if (!turtle.moonState?.comparing) return false
                    const ok = turtle.admitPauseComparison?.() === true
                    if (ok) acted()
                    return ok
                },
                revert: () => ownsPause() && revertPlay(),
                dismissMoon: () => {
                    if (at !== epoch || dead || !authorized || !play.alone || foreignHold(turtle, held)) return false
                    if (turtle.moonState?.comparing || !((turtle.moonState?.count ?? 0) > 0)) return false
                    const ok = turtle.dismissMoonlight?.() === true
                    if (ok) {
                        clock.cleared()
                        releasedSource = paused ? docOf() : null
                        rememberedMs = null
                        diff?.clear()
                        acted()
                    }
                    return ok
                },
                clearBaseline: () => {
                    if (!mayReplay(play, at, held) || lease !== held) return false
                    if (!clock.hasBaseline()) return false
                    turtle.exhaleMoonlight?.()
                    clock.reverted({ stayPaused: paused })
                    releasedSource = paused ? docOf() : null
                    rememberedMs = null
                    diff?.clear()
                    acted()
                    return true
                },
                pause: () => pausePlay(play, at),
                pinFinish: () => {
                    if (!timed || paused || play.phase !== 'finished' || !play.alone || clock.paused() || turtle.handGrabbing ||
                        !mayReplay(play, at, null)) return false
                    enterPause(play)
                    acted('pause')
                    return true
                },
                play: () => resumePlay(held, at),
                resume: () => resumePlay(held, at),
                rewind: () => rewindPlay(play, held, at),
                replay: () => replayPlay(play, held, at),
                scrubTo: ms => timed && ownsPause() && scrubTo(ms, { bounded: true }),
                goToOrigin: () => timed && ownsPause() && cursor.originMs != null && clock.read().originMs === cursor.originMs &&
                    scrubTo(cursor.originMs, { bounded: true }),
            }
        },
    }
}

