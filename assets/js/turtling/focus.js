import { isBeing } from './frame.js'
import { topLevelFrame } from './frame_tree.js'

function addressed(scheduler, address) {
    if (!scheduler || address == null) return null
    const score = scheduler.root.children.get(address)
    if (score) return score
    if (typeof address !== 'string' || !address.includes('/')) return null
    for (const frame of scheduler.registry.values()) {
        if (frame.address === address && !frame.installation) return frame
    }
    return null
}

export function createFocus(scheduler = null) {
    let kindled = null
    let warm = new Set()

    return {

        bind(s) { scheduler = s },

        set light({ kindled: k = null, warm: w = null } = {}) {
            kindled = k
            warm = new Set(w ? [...w].filter((a) => a != null) : [])
        },
        get light() { return { kindled, warm: [...warm] } },

        get kindled() { return kindled },

        get warm() { return [...warm] },

        get score() {
            if (!scheduler) return null
            const scores = scheduler.root.children
            if (kindled == null) return scores.size === 1 ? scores.values().next().value : null
            const frame = addressed(scheduler, kindled)
            return frame ? topLevelFrame(frame) : null
        },

        boundSubject(name) {
            const owner = this.score
            return owner ? scheduler.boundSubject(name, owner.address) : null
        },

        isFocused(ambient) {
            return kindled != null && ambient.address === kindled
        },

        inFocusedSubtree(ambient) {
            if (!kindled || !scheduler) return false
            let f = ambient
            while (f && f !== scheduler.root) {
                if (f.address === kindled) return true
                f = f.parent
            }
            return false
        },
    }
}

export function resolveAddress(scheduler, ref) {
    if (ref == null || !scheduler) return null
    const frame = addressed(scheduler, ref)
    if (frame) return frame.address
    for (const ambient of scheduler.registry.values()) {
        if (ambient !== scheduler.root && ambient.name === ref) return ambient.address
    }
    return null
}

export function resolveBeing({ scheduler, focus }, ref) {
    if (typeof ref !== 'string' || !scheduler) return ref
    const exact = addressed(scheduler, ref)
    if (exact) return exact
    const owner = focus?.score
    const local = owner && (scheduler.boundSubject(ref, owner.address) ?? owner.children.get(ref))
    if (isBeing(local)) return local
    let match = null
    for (const frame of scheduler.registry.values()) {
        if (frame === scheduler.root || frame.name !== ref || !isBeing(frame) || frame.isAmbient || frame.isLens) continue
        if (match) return null
        match = frame
    }
    return match
}
