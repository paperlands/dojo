const stages = new WeakMap()

export function attachStage(scheduler, controls) {
    let owner = null
    let seatChanged = null
    stages.set(scheduler, (hooks = null) => {
        if (owner) throw new Error('paper already has a compositor')
        const token = owner = Object.freeze({})
        seatChanged = typeof hooks?.onSeatChange === 'function' ? hooks.onSeatChange : null
        const owned = (fn, fallback = false) => (...args) => owner === token ? fn(...args) : fallback
        return Object.freeze({
            token,
            setHorizon: owned(controls.setHorizon),
            setHeld: owned(controls.setHeld),
            wake: owned(controls.wake),
            acknowledge: owned(controls.acknowledge),
            advanceWait: owned(controls.advanceWait),
            pendingPaper: owned(controls.pendingPaper, []),
            takeSheet: owned(controls.takeSheet, null),
            reset: owned(controls.reset),
            release() {
                if (owner !== token) return false
                owner = null
                seatChanged = null
                controls.onRelease?.(() => owner === null)
                return true
            },
        })
    })
    return Object.freeze({
        canDrain: token => token === undefined ? owner === null : owner !== null && owner === token,
        hasOwner: () => owner !== null,
        notifySeatChange: () => { seatChanged?.() },
    })
}

export const claimStage = (scheduler, hooks = null) => stages.get(scheduler)?.(hooks)

export function registryView(registry) {
    return {
        get size() { return registry.size },
        get: id => registry.get(id),
        has: id => registry.has(id),
        values: () => registry.values(),
        keys: () => registry.keys(),
        entries: () => registry.entries(),
        [Symbol.iterator]: () => registry.entries(),
    }
}

const afterDeliveries = new WeakMap()

export function raiseFailures(failures) {
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'publication subscribers failed')
}
export function delivering(root, send) {
    const before = root.notifyingCommit === true
    root.notifyingCommit = true
    try { return send() } finally {
        root.notifyingCommit = before
        if (!before) {
            const pending = afterDeliveries.get(root)
            if (pending) {
                afterDeliveries.delete(root)
                for (const fn of pending) fn()
            }
        }
    }
}

export function createPublication(root, evidence, ghosts, afterTransition) {
    let queue = null
    const deliver = send => delivering(root, send)

    function afterDelivery(fn) {
        if (!root.notifyingCommit) return fn()
        if (queue) return void queue.push(fn)
        let pending = afterDeliveries.get(root)
        if (!pending) afterDeliveries.set(root, pending = [])
        pending.push(() => transition(fn))
    }

    function transition(work) {
        if (queue) return evidence.batch(work)
        queue = []
        let failures
        function run(write) {
            try { return ghosts.batch(() => evidence.batch(write), deliver) }
            catch (error) { (failures ??= []).push(error) }
        }
        try {
            const result = run(work)
            for (const pending of queue) run(pending)
            if (failures?.length === 1) throw failures[0]
            if (failures) throw new AggregateError(failures, 'publication failed')
            return result
        } finally {
            queue = null
            afterTransition?.()
        }
    }

    function command(write, busy = false) {
        return (...args) => root.notifyingCommit ? busy : transition(() => write(...args))
    }

    function release(close) {
        let open = true
        return opts => {
            if (!open || root.notifyingCommit && !queue) return false
            open = false
            if (!root.notifyingCommit) return transition(() => close(opts))
            queue.push(() => close(opts))
            return true
        }
    }
    function seat(write) {
        return (key, ...args) => {
            if (!root.notifyingCommit) return transition(() => write(key, ...args))
            const current = root.children.get(key)
            queue?.push(() => {
                if (root.children.get(key) === current) write(key, ...args)
            })
            return null
        }
    }

    function port(store, queries, commands) {
        const api = {}
        for (const name of queries) {
            const member = Object.getOwnPropertyDescriptor(store, name)
            if (member.get) Object.defineProperty(api, name, { get: member.get.bind(store), enumerable: true })
            else api[name] = member.value.bind(store)
        }
        for (const name of commands) api[name] = command(store[name].bind(store))
        return api
    }

    return { transition, deliver, afterDelivery, command, release, seat, port, writing: () => queue !== null }
}
