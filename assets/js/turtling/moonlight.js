import { freezeMoonlightForReplay } from './hand_ghost.js'

export function createMoonlight(host) {
    const watchers = new Set()
    let pauseStage = null
    let pauseCutSpecs = null
    let reverting = false
    let wasHeld = false
    let handFocusId = null
    let handFocusRevision = null

    const notify = () => {
        for (const fn of watchers) {
            try { fn() } catch (error) { console.error('moon observer error:', error) }
        }
    }

    const baselineRange = () => host.scheduler?.()?.ghosts?.range?.({ mode: 'previous-walk', group: null }) ?? null

    const setHover = (tMs) => {
        const cue = host.ghostCue?.()
        if (!cue?.setHoverMs(tMs)) return false
        notify()
        host.requestRender?.()
        return true
    }

    const admitPauseComparison = () => {
        const stage = pauseStage
        if (!stage) return false
        pauseStage = null
        const cut = pauseCutSpecs
        if (cut) {
            const admitted = new Set([...stage.frames.keys()].map(frame => frame.id))
            for (const [key, specs] of cut.byFrame) {
                if (admitted.has(key) || specs.some((spec) => spec.subjectFrameId != null && admitted.has(spec.subjectFrameId))) {
                    cut.byFrame.delete(key)
                }
            }
            if (cut.byFrame.size === 0) pauseCutSpecs = null
        }
        for (const slot of stage.pendingSeats) host.onHandInput?.(slot)
        notify()
        host.requestRender?.()
        return true
    }

    const revertPauseComparison = () => {
        const stage = pauseStage
        const scheduler = host.scheduler?.()
        if (!stage || !scheduler) return false
        pauseStage = null
        reverting = true
        try {
            for (const [frame, { prePose, run }] of [...stage.frames].reverse()) {
                if (scheduler.registry.get(frame.id) !== frame || frame.runIncarnation !== run) continue
                scheduler.requestMotion(frame, prePose, scheduler.motionRevision)
            }
            for (const id of stage.ghostIds) scheduler.ghosts.dismiss(id, 'counterfactual')
            if (handFocusId != null && stage.frames.has(scheduler.registry.get(handFocusId))) {
                handFocusId = null
            }
            host.clearHandFlash?.()
            setHover(null)
        } finally {
            reverting = false
        }
        notify()
        host.requestRender?.()
        return true
    }

    return {
        get comparing() {
            return Boolean(pauseStage && pauseStage.frames.size > 0)
        },
        get hasStage() {
            return Boolean(pauseStage)
        },
        get hoverMs() {
            return host.ghostCue?.()?.hoverMs ?? null
        },
        get state() {
            return Object.freeze({
                count: host.scheduler?.()?.ghosts?.ungroupedSize ?? 0,
                comparing: Boolean(pauseStage && pauseStage.frames.size > 0),
                hoverMs: host.ghostCue?.()?.hoverMs ?? null,
                grabbing: Boolean(host.handGrabbing?.()),
                baseline: baselineRange(),
            })
        },
        baselineRange,
        notify,
        onChange(fn) {
            if (typeof fn !== 'function') return () => {}
            watchers.add(fn)
            return () => watchers.delete(fn)
        },
        setHover,
        withRevertGuard(fn) {
            reverting = true
            try {
                return fn()
            } finally {
                reverting = false
            }
        },
        handInput(slot, { activeGrabHeld = false, activeGrabPendingSeats = null } = {}) {
            if (reverting) return
            if (activeGrabHeld) {
                activeGrabPendingSeats?.add(slot)
                return
            }
            if (pauseStage) {
                pauseStage.pendingSeats.add(slot)
                return
            }
            host.onHandInput?.(slot)
        },
        cachedPauseSpecs(frame, tMs) {
            const cache = pauseCutSpecs
            if (!cache || !Number.isFinite(tMs) || Math.abs(cache.tMs - tMs) > 1e-6) return null
            return cache.byFrame.get(frame.id) ?? null
        },
        rememberPauseSpecs(frame, tMs, specs) {
            const existing = pauseCutSpecs
            const cache = existing && Math.abs(existing.tMs - tMs) <= 1e-6
                ? existing
                : (pauseCutSpecs = { tMs, byFrame: new Map() })
            cache.byFrame.set(frame.id, specs)
            for (const spec of specs) {
                if (spec.subjectFrameId != null) cache.byFrame.set(spec.subjectFrameId, specs)
            }
        },
        clearCutSpecs() {
            pauseCutSpecs = null
        },
        prunePauseStage() {
            const scheduler = host.scheduler?.()
            const cut = pauseCutSpecs
            if (cut && scheduler) {
                for (const key of [...cut.byFrame.keys()]) {
                    if (!scheduler.registry.get(key)) cut.byFrame.delete(key)
                }
                if (cut.byFrame.size === 0) pauseCutSpecs = null
            }
            const stage = pauseStage
            if (!stage) return
            const live = frame => scheduler?.registry.get(frame.id) === frame && frame.runIncarnation === stage.frames.get(frame).run
            for (const frame of stage.frames.keys()) if (!live(frame)) stage.frames.delete(frame)
            if (stage.frames.size === 0) {
                pauseStage = null
                host.ghostCue?.()?.setHoverMs(null)
            }
            notify()
        },
        departureOriginOf(frame) {
            const entry = pauseStage?.frames.get(frame)
            if (!entry || entry.run !== frame.runIncarnation || host.scheduler?.()?.registry.get(frame.id) !== frame) return null
            return entry.origin
        },
        recordHandRelease({ frame, run = frame.runIncarnation, prePose, origin = prePose?.position, promoted, pendingSeats, docked, armed, cancelling }) {
            if (run !== frame.runIncarnation) return
            if (docked) {
                const stage = pauseStage
                if (stage?.frames.has(frame)) {
                    stage.frames.delete(frame)
                    if (stage.frames.size === 0) pauseStage = null
                }
            } else if (armed && !cancelling) {
                if (!pauseStage) {
                    pauseStage = { frames: new Map(), ghostIds: new Set(), pendingSeats: new Set() }
                }
                if (!pauseStage.frames.has(frame) || pauseStage.frames.get(frame).run !== run) {
                    pauseStage.frames.set(frame, { prePose, run, origin: origin && Object.freeze([...origin]) })
                }
                for (const id of promoted) pauseStage.ghostIds.add(id)
                for (const slot of pendingSeats) pauseStage.pendingSeats.add(slot)
            }
            notify()
        },
        setHandFocus(frameId) {
            handFocusId = frameId ?? null
            handFocusRevision = host.scheduler?.()?.continuationRevision ?? null
        },
        focusId(continuationRev, { held = false, grabbed = null } = {}) {
            return continuationRev === handFocusRevision && (held || grabbed) ? handFocusId : null
        },
        reconcileEdge() {
            const scheduler = host.scheduler?.()
            const compositor = host.compositor?.()
            if (!scheduler || !compositor) return
            const grabbed = host.grabbed?.() ?? null
            const held = compositor.held === true
            if (wasHeld && !held) {
                pauseCutSpecs = null
                host.ghostCue?.()?.setHoverMs(null)
                if (pauseStage) {
                    queueMicrotask(() => {
                        if (host.isDisposed?.()) return
                        if (host.compositor?.()?.held === true) return
                        if (pauseStage) admitPauseComparison()
                    })
                }
            }
            wasHeld = held
            const continuationRev = scheduler.continuationRevision
            if (continuationRev !== handFocusRevision) {
                handFocusRevision = continuationRev
                handFocusId = null
            }
            if (!held && !grabbed) handFocusId = null
        },
        admitPauseComparison,
        revertPauseComparison,
        dismiss(mode = null) {
            if (pauseStage) return false
            const ghosts = host.scheduler?.()?.ghosts
            if (!ghosts?.ungroupedSize) return false
            if (ghosts.clearUngrouped(mode) === 0) return false
            setHover(null)
            notify()
            host.requestRender?.()
            return true
        },
        clear() {
            pauseStage = null
            pauseCutSpecs = null
            host.scheduler?.()?.ghosts?.clearUngrouped()
            setHover(null)
            notify()
            host.requestRender?.()
        },
        freeze({ durationSec, force = false } = {}) {
            const scheduler = host.scheduler?.()
            if (!scheduler) return 0
            if (!force && baselineRange() != null) return scheduler.ghosts.ungroupedSize
            const compositor = host.compositor?.()
            const tMs = scheduler.time?.current ?? compositor?.playhead ?? scheduler.lastTickTime ?? 0
            return freezeMoonlightForReplay(scheduler, {
                tMs,
                durationSec: durationSec ?? Math.max(1.5, tMs / 1000),
            })
        },
        reset() {
            pauseStage = null
            pauseCutSpecs = null
        },
    }
}
