export function createArena() {
    return makeArena(null)
}

function makeArena(onDestroy) {
    let alive = true
    const cleanups = new Set()
    const children = new Set()

    function guard() {
        if (!alive) throw new Error("arena: use after destroy")
    }

    function add(cleanup) {
        guard()
        if (typeof cleanup !== "function") {
            throw new Error("arena.add: cleanup must be a function")
        }
        cleanups.add({ fn: cleanup })
    }

    function on(el, type, fn, opts) {
        guard()
        el.addEventListener(type, fn, opts)
        add(() => el.removeEventListener(type, fn, opts))
    }

    function timer(fn, ms) {
        guard()
        let armed = true
        let id
        const entry = {
            fn: () => {
                if (!armed) return
                armed = false
                clearTimeout(id)
            },
        }
        id = setTimeout(() => {
            if (!armed) return
            armed = false
            cleanups.delete(entry)
            fn()
        }, ms)
        if (armed) cleanups.add(entry)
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
        let armed = true
        let id
        const entry = {
            fn: () => {
                if (!armed) return
                armed = false
                cancelAnimationFrame(id)
            },
        }
        id = requestAnimationFrame((t) => {
            if (!armed) return
            armed = false
            cleanups.delete(entry)
            fn(t)
        })
        if (armed) cleanups.add(entry)
        return id
    }

    function observe(observer) {
        guard()
        add(() => observer.disconnect())
        return observer
    }

    function pass() {
        guard()
        let seq = 0
        const live = (n) => alive && n === seq
        const take = () => {
            const n = ++seq
            return () => live(n)
        }
        const current = () => {
            const n = seq
            return () => live(n)
        }
        return { take, current }
    }

    function child() {
        guard()
        let c
        c = makeArena(() => children.delete(c))
        children.add(c)
        return c
    }

    function drain() {
        const kids = [...children].reverse()
        const own = [...cleanups].reverse()
        children.clear()
        cleanups.clear()
        let failure = null
        for (const kid of kids) {
            try { kid.destroy() } catch (err) { failure ??= err }
        }
        for (const entry of own) {
            try { entry.fn() } catch (err) { failure ??= err }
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
        onDestroy?.()
        drain()
    }

    return {
        on, timer, interval, raf, observe, add, pass, child, clear, destroy,
        get alive() { return alive },
    }
}
