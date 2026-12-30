export function createGhostLease(turtle, group) {
    if (typeof group !== "string" || group.length === 0) {
        throw new TypeError("ghost lease group must be a non-empty string")
    }
    let alive = true
    let live = null
    let op = 0

    function isExactResident(scheduler, ids) {
        const ghosts = scheduler?.ghosts
        if (!ghosts) return false
        if (typeof ghosts.has === "function" && !ids.every(id => ghosts.has(id))) return false
        if (typeof ghosts.byGroup === "function") return ghosts.byGroup(group).length === ids.length
        return ids.length === 0 || Boolean(ghosts.hasGroup?.(group))
    }

    function clearLive() {
        if (!live) return null
        const { scheduler } = live
        live = null
        scheduler?.ghosts?.removeGroup?.(group)
        return scheduler
    }

    function clear() {
        op += 1
        clearLive()
    }

    function publish(sig, specs) {
        if (!alive) return Object.freeze([])
        const scheduler = turtle?.scheduler
        if (!scheduler?.ghosts) {
            clear()
            return Object.freeze([])
        }
        const list = Array.isArray(specs) ? specs : []
        if (live && live.scheduler === scheduler && live.sig === sig && isExactResident(scheduler, live.ids)) {
            return live.ids
        }
        const token = ++op
        const clearedScheduler = clearLive()
        if (!alive || op !== token) return Object.freeze([])
        if (clearedScheduler !== scheduler && scheduler.ghosts.hasGroup?.(group)) {
            scheduler.ghosts.removeGroup?.(group)
            if (!alive || op !== token) return Object.freeze([])
        }
        if (list.length === 0) return Object.freeze([])
        const ids = []
        const entry = { scheduler, sig: null, ids }
        live = entry
        try {
            for (const spec of list) {
                if (!alive || op !== token || live !== entry) return Object.freeze([])
                const id = scheduler.ghosts.add({ ...spec, group })
                if (!alive || op !== token || live !== entry) return Object.freeze([])
                if (id !== undefined) ids.push(id)
            }
        } catch (err) {
            if (op === token && live === entry) {
                op += 1
                live = null
                scheduler.ghosts.removeGroup?.(group)
            }
            throw err
        }
        if (!alive || op !== token || live !== entry) return Object.freeze([])
        entry.sig = sig
        entry.ids = Object.freeze(ids)
        return entry.ids
    }

    return {
        get group() { return group },
        publish,
        clear,
        isResident() {
            return live !== null && live.scheduler === turtle?.scheduler && isExactResident(live.scheduler, live.ids)
        },
        dispose() {
            if (!alive) return
            alive = false
            clear()
        },
    }
}
