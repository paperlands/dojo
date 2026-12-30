export function createObservable() {

    let next = 0
    const watchers = new Map()

    return {
        watch(fn) {
            const token = ++next
            watchers.set(token, fn)
            return () => { watchers.delete(token) }
        },

        notify(...args) {
            for (const [token, fn] of [...watchers]) {
                if (watchers.has(token)) fn(...args)
            }
        },
    }
}

export function createAtom(initial) {
    let value = initial
    const watchers = new Map()

    return {
        deref() {
            return value
        },

        swap(fn) {
            const old = value
            const next = fn(old)
            value = next
            if (!Object.is(old, next)) {
                for (const watcher of watchers.values()) watcher(old, next)
            }
            return next
        },

        swapDeferred(fn) {
            const old = value
            const next = fn(old)
            value = next
            if (Object.is(old, next)) return () => {}
            return () => { for (const watcher of watchers.values()) watcher(old, next) }
        },

        watch(key, fn) {
            watchers.set(key, fn)
        },

        unwatch(key) {
            watchers.delete(key)
        },
    }
}
