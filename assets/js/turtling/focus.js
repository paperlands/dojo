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
    if (scheduler.root.children.has(ref)) return ref
    for (const ambient of scheduler.registry.values()) {
        if (ambient.address === ref) return ref
    }
    for (const ambient of scheduler.registry.values()) {
        if (ambient !== scheduler.root && ambient.name === ref) return ambient.address
    }
    return null
}
