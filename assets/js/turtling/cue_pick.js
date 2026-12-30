export const PICK_ORDER = Object.freeze(['witness', 'potential', 'past'])

const PICK_VOICES = new Set(PICK_ORDER)
const DEFAULT_HIT_RADIUS_PX = 22
const DEFAULT_DRAG_RADIUS_PX = 120
const TAP_SLOP_PX = 6

const VOICE_FILTERS = Object.freeze({
    potential: (track) => track.voice === 'potential' && track.pick === 'accept',
    past: (track) => (track.voice == null && track.pick == null) || (track.voice === 'past' && track.pick === 'scrub'),
})

function normalizeRegistration(voice, handler, opts = {}) {
    if (!handler) return null
    const isPast = voice === 'past'
    const raw = typeof handler === 'function'
        ? (isPast ? { onDown: handler, onMove: handler } : { onDown: handler })
        : handler
    return {
        voice,
        pick: typeof raw.pick === 'function' ? raw.pick : (typeof opts.pick === 'function' ? opts.pick : null),
        onHover: typeof raw.onHover === 'function' ? raw.onHover : null,
        onDown: typeof raw.onDown === 'function' ? raw.onDown : null,
        onTap: typeof raw.onTap === 'function' ? raw.onTap : null,
        onMove: typeof raw.onMove === 'function' ? raw.onMove : null,
        onUp: typeof raw.onUp === 'function' ? raw.onUp : null,
        onCancel: typeof raw.onCancel === 'function' ? raw.onCancel : null,
        canPick: typeof opts.canPick === 'function' ? opts.canPick : null,
        cursor: opts.cursor ?? raw.cursor ?? (isPast && !raw.onTap ? 'ew-resize' : 'pointer'),
        drag: opts.drag ?? raw.drag ?? (isPast && !raw.onTap),
        hitRadiusPx: Number.isFinite(opts.hitRadiusPx) ? opts.hitRadiusPx : DEFAULT_HIT_RADIUS_PX,
        dragRadiusPx: Number.isFinite(opts.dragRadiusPx) ? opts.dragRadiusPx : DEFAULT_DRAG_RADIUS_PX,
        token: handler,
    }
}

const withinTap = (origin, pt) => Math.hypot(pt[0] - origin[0], pt[1] - origin[1]) <= TAP_SLOP_PX

export function createCuePick(host) {
    const handlers = new Map()
    let activeGesture = null
    let hoveredVoice = null

    const hitFor = (voice, reg, pt, radius, event) => {
        if (reg?.pick) return reg.pick(pt, radius, event) ?? null
        if (!host.hasGhosts?.()) return null
        const filter = VOICE_FILTERS[voice]
        return filter ? (host.pickTime?.(pt, radius, filter) ?? null) : null
    }

    const canPastHover = () => {
        if (host.isHandGrabbing?.()) return false
        const reg = handlers.get('past')
        if (!reg?.pick && !host.hasGhosts?.()) return false
        if (reg?.canPick) return reg.canPick() === true
        return host.isHeld?.() === true
    }

    const canPickVoice = (voice, reg) => {
        if (!reg || host.isHandGrabbing?.()) return false
        if (!reg.pick && !host.hasGhosts?.()) return false
        if (reg.canPick) return reg.canPick() === true
        return voice === 'past' ? host.isHeld?.() === true : true
    }

    const clearNonPastHover = (event = null) => {
        if (!hoveredVoice) return
        const prev = handlers.get(hoveredVoice)
        hoveredVoice = null
        prev?.onHover?.(null, event)
    }

    const releaseGesture = (pointerId, releasePointer) => {
        if (!activeGesture || activeGesture.pointerId !== pointerId) return null
        const ended = activeGesture
        activeGesture = null
        releasePointer?.(pointerId)
        return ended
    }

    const finishTap = ({ cancelled, origin, hit, voice, reg }, event) => {
        if (cancelled || handlers.get(voice) !== reg || !canPickVoice(voice, reg)) return
        const pt = Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)
            ? [event.clientX, event.clientY] : origin
        if (!withinTap(origin, pt)) return
        const stillThere = hitFor(voice, reg, pt, reg.hitRadiusPx, event)
        if (stillThere && stillThere.ghostId === hit.ghostId) reg.onTap(hit, event)
    }

    return {
        get activePointerId() {
            return activeGesture ? activeGesture.pointerId : null
        },
        setHandler(voice, handler, opts = {}) {
            if (!PICK_VOICES.has(voice)) {
                throw new RangeError("cue pick voice must be 'witness', 'potential', or 'past'")
            }
            const reg = normalizeRegistration(voice, handler, opts)
            if (reg) handlers.set(voice, reg)
            else handlers.delete(voice)
            return () => {
                const current = handlers.get(voice)
                if (current && current === reg) handlers.delete(voice)
            }
        },
        setMoonScrubHandler(fn, { canScrub } = {}) {
            const guard = typeof canScrub === 'function' ? canScrub : null
            const action = typeof fn === 'function' ? { onTap: (hit) => fn(hit.tMs) } : guard ? {} : null
            return this.setHandler('past', action, { canPick: guard })
        },
        hover(pt, event = null) {
            if (activeGesture) return null
            if (host.isHandGrabbing?.()) {
                clearNonPastHover(event)
                host.setGhostHover?.(null)
                return { cursor: 'default', hit: null }
            }

            for (let i = 0; i < PICK_ORDER.length; i++) {
                const voice = PICK_ORDER[i]
                if (voice === 'past') {
                    if (!canPastHover()) continue
                    const reg = handlers.get('past')
                    const radius = reg?.hitRadiusPx ?? DEFAULT_HIT_RADIUS_PX
                    const hit = hitFor('past', reg, pt, radius, event)
                    if (hit) {
                        clearNonPastHover(event)
                        host.setGhostHover?.(hit.tMs)
                        return { cursor: reg?.onTap || reg?.onDown ? reg.cursor : 'default', hit }
                    }
                    continue
                }
                const reg = handlers.get(voice)
                if (!canPickVoice(voice, reg)) continue
                const hit = hitFor(voice, reg, pt, reg.hitRadiusPx, event)
                if (hit) {
                    if (hoveredVoice && hoveredVoice !== voice) clearNonPastHover(event)
                    hoveredVoice = voice
                    host.setGhostHover?.(null)
                    reg.onHover?.(hit, event)
                    return { cursor: reg.cursor, hit }
                }
            }

            clearNonPastHover(event)
            host.setGhostHover?.(null)
            return { cursor: 'default', hit: null }
        },
        pointerDown(pt, event, { capturePointer } = {}) {
            if (activeGesture || host.isHandGrabbing?.()) return { claimed: false }
            for (let i = 0; i < PICK_ORDER.length; i++) {
                const voice = PICK_ORDER[i]
                const reg = handlers.get(voice)
                if (!(reg?.onDown || reg?.onTap) || !canPickVoice(voice, reg)) continue
                if (reg.onTap && (event.button ?? 0) !== 0) continue
                const hit = hitFor(voice, reg, pt, reg.hitRadiusPx, event)
                if (!hit) continue
                if (voice === 'past') {
                    clearNonPastHover(event)
                    host.setGhostHover?.(hit.tMs)
                } else {
                    host.setGhostHover?.(null)
                }
                const drag = typeof reg.drag === 'function' ? reg.drag(hit) : reg.drag
                if (drag || reg.onTap) {
                    activeGesture = { pointerId: event.pointerId, voice, reg, origin: pt, hit, cancelled: false }
                    capturePointer?.(event.pointerId)
                }
                reg.onDown?.(hit, event)
                return { claimed: true, cursor: drag ? 'grabbing' : reg.cursor, hit }
            }
            return { claimed: false }
        },
        pointerMove(pt, event) {
            if (!activeGesture || activeGesture.pointerId !== event.pointerId) return false
            const { voice, reg, hit: start } = activeGesture
            if (reg.onTap) {
                if (!activeGesture.cancelled && !withinTap(activeGesture.origin, pt)) {
                    activeGesture.cancelled = true
                    if (voice === 'past') host.setGhostHover?.(null)
                }
                return true
            }
            const hit = hitFor(voice, reg, pt, reg.dragRadiusPx, event)
            if (hit) {
                if (voice === 'past') host.setGhostHover?.(hit.tMs)
                reg.onMove?.(hit, event, start)
            }
            return true
        },
        pointerUp(pointerId, event, { releasePointer } = {}) {
            const ended = releaseGesture(pointerId, releasePointer)
            if (!ended) return false
            if (ended.reg.onTap) finishTap(ended, event)
            ended.reg.onUp?.(event)
            return true
        },
        pointerCancel(pointerId, event, { releasePointer } = {}) {
            const ended = releaseGesture(pointerId, releasePointer)
            if (!ended) return false
            ended.reg.onCancel?.(event)
            if (ended.voice === 'past') host.setGhostHover?.(null)
            return true
        },
        leave(event = null) {
            if (activeGesture) return false
            clearNonPastHover(event)
            host.setGhostHover?.(null)
            return true
        },
        clear() {
            activeGesture = null
            clearNonPastHover(null)
            host.setGhostHover?.(null)
        },
    }
}
