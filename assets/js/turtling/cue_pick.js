export const PICK_ORDER = Object.freeze(['witness', 'potential', 'peer', 'past'])

const PICK_VOICES = new Set(PICK_ORDER)
const DEFAULT_HIT_RADIUS_PX = 22
const DEFAULT_DRAG_RADIUS_PX = 120

const VOICE_FILTERS = Object.freeze({
    potential: (track) => track.voice === 'potential' && track.pick === 'accept',
    peer: (track) => track.voice === 'peer' && track.pick === 'inspect',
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
        onMove: typeof raw.onMove === 'function' ? raw.onMove : null,
        onUp: typeof raw.onUp === 'function' ? raw.onUp : null,
        onCancel: typeof raw.onCancel === 'function' ? raw.onCancel : null,
        canPick: typeof opts.canPick === 'function' ? opts.canPick : null,
        cursor: opts.cursor ?? raw.cursor ?? (isPast ? 'ew-resize' : 'pointer'),
        drag: opts.drag ?? raw.drag ?? isPast,
        hitRadiusPx: Number.isFinite(opts.hitRadiusPx) ? opts.hitRadiusPx : DEFAULT_HIT_RADIUS_PX,
        dragRadiusPx: Number.isFinite(opts.dragRadiusPx) ? opts.dragRadiusPx : DEFAULT_DRAG_RADIUS_PX,
        token: handler,
    }
}

export function createCuePick(host) {
    const handlers = new Map()
    let activeDrag = null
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

    const releaseDrag = (pointerId, releasePointer) => {
        if (!activeDrag || activeDrag.pointerId !== pointerId) return null
        const ended = activeDrag
        activeDrag = null
        releasePointer?.(pointerId)
        return ended
    }

    return {
        get activePointerId() {
            return activeDrag ? activeDrag.pointerId : null
        },
        setHandler(voice, handler, opts = {}) {
            if (!PICK_VOICES.has(voice)) {
                throw new RangeError("cue pick voice must be 'witness', 'potential', 'peer', or 'past'")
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
            const handler = typeof fn === 'function' ? fn : null
            const guard = typeof canScrub === 'function' ? canScrub : null
            if (!handler) {
                const reg = guard ? {
                    voice: 'past',
                    pick: null,
                    onHover: null,
                    onDown: null,
                    onMove: null,
                    onUp: null,
                    onCancel: null,
                    canPick: guard,
                    cursor: 'default',
                    drag: false,
                    hitRadiusPx: DEFAULT_HIT_RADIUS_PX,
                    dragRadiusPx: DEFAULT_DRAG_RADIUS_PX,
                    token: null,
                } : null
                if (reg) handlers.set('past', reg)
                else handlers.delete('past')
                return () => {
                    if (handlers.get('past') === reg) handlers.delete('past')
                }
            }
            return this.setHandler('past', {
                onDown: (hit) => handler(hit.tMs),
                onMove: (hit) => handler(hit.tMs),
            }, {
                canPick: guard,
                cursor: 'ew-resize',
                drag: true,
            })
        },
        hover(pt, event = null) {
            if (activeDrag) return null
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
                        return { cursor: reg?.onDown ? reg.cursor : 'default', hit }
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
            if (host.isHandGrabbing?.()) return { claimed: false }
            for (let i = 0; i < PICK_ORDER.length; i++) {
                const voice = PICK_ORDER[i]
                const reg = handlers.get(voice)
                if (!reg?.onDown || !canPickVoice(voice, reg)) continue
                const hit = hitFor(voice, reg, pt, reg.hitRadiusPx, event)
                if (!hit) continue
                if (voice === 'past') {
                    clearNonPastHover(event)
                    host.setGhostHover?.(hit.tMs)
                } else {
                    host.setGhostHover?.(null)
                }
                if (reg.drag) {
                    activeDrag = { pointerId: event.pointerId, voice, reg }
                    capturePointer?.(event.pointerId)
                }
                reg.onDown(hit, event)
                return { claimed: true, cursor: reg.drag ? 'grabbing' : reg.cursor, hit }
            }
            return { claimed: false }
        },
        pointerMove(pt, event) {
            if (!activeDrag || activeDrag.pointerId !== event.pointerId) return false
            const { voice, reg } = activeDrag
            const hit = hitFor(voice, reg, pt, reg.dragRadiusPx, event)
            if (hit) {
                if (voice === 'past') host.setGhostHover?.(hit.tMs)
                reg.onMove?.(hit, event)
            }
            return true
        },
        pointerUp(pointerId, event, { releasePointer } = {}) {
            const ended = releaseDrag(pointerId, releasePointer)
            if (!ended) return false
            ended.reg.onUp?.(event)
            return true
        },
        pointerCancel(pointerId, event, { releasePointer } = {}) {
            const ended = releaseDrag(pointerId, releasePointer)
            if (!ended) return false
            ended.reg.onCancel?.(event)
            if (ended.voice === 'past') host.setGhostHover?.(null)
            return true
        },
        leave(event = null) {
            if (activeDrag) return false
            clearNonPastHover(event)
            host.setGhostHover?.(null)
            return true
        },
        clear() {
            activeDrag = null
            clearNonPastHover(null)
            host.setGhostHover?.(null)
        },
    }
}
