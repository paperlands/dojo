export function createArena() {
    let alive = true
    const cleanups = []
    const children = []

    function guard() {
        if (!alive) throw new Error("arena: use after destroy")
    }

    function add(cleanup) {
        guard()
        if (typeof cleanup !== "function") {
            throw new Error("arena.add: cleanup must be a function")
        }
        cleanups.push(cleanup)
    }

    function on(el, type, fn, opts) {
        guard()
        el.addEventListener(type, fn, opts)
        add(() => el.removeEventListener(type, fn, opts))
    }

    function timer(fn, ms) {
        guard()
        const id = setTimeout(fn, ms)
        add(() => clearTimeout(id))
        return id
    }

    function interval(fn, ms) {
        guard()
        const id = setInterval(fn, ms)
        add(() => clearInterval(id))
        return id
    }

    function raf(fn) {
        guard()
        const id = requestAnimationFrame(fn)
        add(() => cancelAnimationFrame(id))
        return id
    }

    function observe(observer) {
        guard()
        add(() => observer.disconnect())
        return observer
    }

    function child() {
        guard()
        const c = createArena()
        children.push(c)
        return c
    }

    function drain() {
        const kids = children.slice().reverse()
        const own = cleanups.slice().reverse()
        children.length = 0
        cleanups.length = 0
        let failure = null
        for (const child of kids) {
            try { child.destroy() } catch (err) { failure ??= err }
        }
        for (const cleanup of own) {
            try { cleanup() } catch (err) { failure ??= err }
        }
        if (failure) console.warn("arena: a cleanup failed", failure)
    }

    function clear() {
        guard()
        drain()
    }

    function destroy() {
        if (!alive) return

        alive = false
        drain()
    }

    return {
        on, timer, interval, raf, observe, add, child, clear, destroy,
        get alive() { return alive },
    }
}
