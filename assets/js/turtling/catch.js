function siteIn(frame, line) {
    const stack = [...(frame?.seed?.ast ?? [])]
    while (stack.length > 0) {
        const node = stack.pop()
        if (!node || typeof node !== 'object') continue
        if (Array.isArray(node)) { stack.push(...node); continue }
        if (node.type === 'Loop') {
            for (const key of ['body', 'children']) if (Array.isArray(node[key])) stack.push(...node[key])
            continue
        }
        if (node.type && node.span?.line === line) return node
    }
    return null
}

export function catchSite(turtle, seat, line) {
    const frame = turtle?.scheduler?.root?.children?.get(seat) ?? null
    const node = frame && siteIn(frame, line)
    return node ? { line: node.span.line, type: node.type } : null
}

export function createPlayCatch(turtle, { seat, line, inspectPlace = null, hold = null, release = null, witness = null } = {}) {
    const schedulerOf = () => turtle?.scheduler ?? null
    const compositorOf = () => turtle?.compositor ?? null
    let state = 'off'
    let site = null
    let frame = null
    let run = null
    let instant = null
    let matched = false
    let lastEligible = null
    let receipt = null
    let unwatch = null
    let boundScheduler = null
    let boundCompositor = null
    let pendingBreak = false
    let arm = null, armedBatch = null, preNode = null

    const frontier = () => {
        const scheduler = schedulerOf()
        if (!scheduler) return Infinity
        let next = Infinity
        for (const f of scheduler.registry.values()) {
            if (f === scheduler.root || f.done) continue
            if (f.resumeAt < next) next = f.resumeAt
        }
        return next
    }

    const nodeAt = target => siteIn(target, line)
    const clearArm = () => {
        if (arm && armedBatch?.breakRequest === arm) {
            armedBatch.breakRequest = null
            armedBatch.breakLine = null
        }
        arm = null
        armedBatch = null
        preNode = null
    }

    const teardown = () => {
        if (unwatch) { unwatch(); unwatch = null }
        if (receipt != null) {
            const held = receipt
            receipt = null
            try { release?.(held) } catch {  }
        }
        clearArm()
        pendingBreak = false
    }

    const detach = (name) => {
        teardown()
        state = name
        return true
    }

    const stale = () => {

        if (witness != null && witness() !== true) return true
        const scheduler = schedulerOf()
        if (!frame) return false
        if (scheduler !== boundScheduler || compositorOf() !== boundCompositor) return true
        if (scheduler.root.children.size !== 1) return true
        return scheduler.root.children.get(seat) !== frame || frame.run !== run || (arm != null && armedBatch?.breakRequest !== arm)
    }

    const checkStale = () => (stale() ? detach('stale') : false)

    const handle = {
        get armed() { return (state === 'armed' || state === 'waiting') && receipt == null },
        get instant() { return instant },
        get eligible() {
            if (checkStale()) return Infinity
            if (matched) { lastEligible = instant; return instant }
            const next = frontier()
            if (!Number.isFinite(next) && schedulerOf()?.done) { detach('unreachable'); return Infinity }
            lastEligible = next
            return next
        },
        get held() { return receipt != null },
        get receipt() { return receipt },
        get breakpointHit() { return pendingBreak },
        sink(ambient, event) {
            if (checkStale()) return
            if (!handle.armed || matched || ambient !== frame) return
            if (event?.type !== 'breakpoint' || event.line !== line) return
            if (!arm || armedBatch?.breakRequest !== arm) return
            if (event.arm !== arm && (event.arm != null || arm.path != null)) return
            preNode = event.arm === arm ? event.preNode ?? null : null
            matched = true
            pendingBreak = true
            instant = event.instant ?? lastEligible
            state = 'waiting'
        },

        settle() {
            if (!matched || receipt != null || checkStale()) return
            const scheduler = schedulerOf()
            if (!scheduler || instant == null) return
            if (!pendingBreak && (!scheduler.isSettledThrough(instant) || !scheduler.atCut)) { state = 'waiting'; return }
            receipt = hold ? hold() : null
            state = receipt != null ? 'hit' : 'waiting-hold'

            if (receipt == null && scheduler.done) detach('unreachable')
        },
        arm() {
            handle.cancel()
            const scheduler = schedulerOf()
            const compositor = compositorOf()
            if (!scheduler || !compositor) return handle.read()
            boundScheduler = scheduler
            boundCompositor = compositor
            if (compositor.held || scheduler.held) { state = 'paused'; return handle.read() }
            frame = scheduler.root.children.get(seat) ?? null
            if (!frame) { state = 'unreachable'; return handle.read() }
            run = frame.run
            site = nodeAt(frame)
            if (!site) { state = 'unreachable'; return handle.read() }
            const batch = frame.batch
            if (!batch || frame.done) { state = 'unreachable'; return handle.read() }
            matched = false; instant = null; receipt = null; lastEligible = null
            state = 'armed'
            pendingBreak = false
            armedBatch = batch
            const path = Array.isArray(inspectPlace) ? [...inspectPlace] : null
            arm = Object.freeze({ path: path?.every(key => typeof key === 'string') ? Object.freeze(path) : null })
            batch.breakRequest = arm
            batch.breakLine = line
            unwatch = compositor.watchCatch(handle)
            turtle?.requestRender?.()
            return handle.read()
        },

        read() {
            const retired = stale()
            return {
                state,
                stale: retired,
                site: site ? { line: site.span?.line ?? line, type: site.type ?? null } : null,
                instant, authorizedH: schedulerOf()?.lastTickTime ?? null,
                held: receipt != null, receipt,
                preNode: retired ? null : preNode,
            }
        },
        cancel() {
            teardown()
            if (state !== 'off') state = 'cancelled'
            return handle.read()
        },
        resume() { return handle.cancel() },
    }
    return handle
}
