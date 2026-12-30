import { dueAt } from './play_time.js'
import { allDone } from './frame_tree.js'
import { isWalkBlock } from './walk_cursor.js'

function siteIn(frame, line) {
    const stack = [...(frame?.seed?.ast ?? [])]
    while (stack.length > 0) {
        const node = stack.pop()
        if (!node?.type || node.type === 'Empty' || node.type === 'Error') continue
        if (node.span?.line === line && node.type !== 'Loop') return node
        if (isWalkBlock(node) && node.span?.line < line && line < node.span.endLine) stack.push(...node.children)
    }
    return null
}

export function catchSite(turtle, seat, line) {
    const frame = turtle?.scheduler?.root?.children?.get(seat) ?? null
    const node = frame && siteIn(frame, line)
    return node ? { line: node.span.line, type: node.type } : null
}

export function createPlayCatch(turtle, { seat, line, lines = [line], inspectPlace = null, hold = null, release = null, witness = null } = {}) {
    const schedulerOf = () => turtle?.scheduler ?? null
    const compositorOf = () => turtle?.compositor ?? null
    let state = 'off'
    let site = null
    const sites = new Map()
    let frame = null
    let run = null
    let instant = null
    let matched = false
    let lastEligible = null
    let receipt = null
    let unwatch = null
    let unresolve = null
    let boundScheduler = null
    let boundCompositor = null
    let pendingBreak = false
    let arm = null, armedBatch = null, preNode = null

    const frontier = () => {
        const scheduler = schedulerOf()
        if (!scheduler) return Infinity
        let next = scheduler.resolutionDue ?? Infinity
        for (const f of scheduler.registry.values()) {
            if (f === scheduler.root || f.done) continue
            next = Math.min(next, dueAt(f))
        }
        return next
    }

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
        if (unresolve) { unresolve(); unresolve = null }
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

    const hit = event => {
        site = sites.get(event.line)
        preNode = event.arm === arm ? event.preNode ?? null : null
        matched = true
        pendingBreak = true
        instant = event.instant ?? lastEligible
        state = 'waiting'
    }

    const handle = {
        get armed() { return (state === 'armed' || state === 'waiting') && receipt == null },
        get instant() { return instant },
        get eligible() {
            if (checkStale()) return Infinity
            if (matched) { lastEligible = instant; return instant }
            const next = frontier()
            if (!Number.isFinite(next) && schedulerOf()?.done && !unresolve) detach('unreachable')
            lastEligible = next
            return next
        },
        get held() { return receipt != null },
        get receipt() { return receipt },
        get breakpointHit() { return pendingBreak },
        sink(ambient, event) {
            if (checkStale()) return
            if (!handle.armed || matched) return
            if (event?.type !== 'breakpoint' || !sites.has(event.line)) return
            if (!arm || armedBatch?.breakRequest !== arm) return
            if (event.arm !== arm && (ambient !== frame || event.arm != null || arm.path != null)) return
            hit(event)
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
            sites.clear()
            const reactive = new Map()
            for (const selected of lines) {
                const node = siteIn(frame, selected)
                if (!node) continue
                sites.set(selected, node)
                if (node.type === 'Declaration' || node.type === 'Law') reactive.set(node.span, node)
            }
            site = sites.values().next().value ?? null
            const batch = frame.batch ?? frame.actorState
            if (!site || !batch || (!reactive.size && frame.done && allDone(frame))) { state = 'unreachable'; return handle.read() }
            matched = false; instant = null; receipt = null; lastEligible = null
            state = 'armed'
            pendingBreak = false
            armedBatch = batch
            const path = Array.isArray(inspectPlace) ? [...inspectPlace] : null
            arm = Object.freeze({ path: path?.every(key => typeof key === 'string') ? Object.freeze(path) : null })
            batch.breakRequest = arm
            batch.breakLine = sites.size === 1 ? site.span.line : sites
            if (reactive.size) unresolve = scheduler.watchResolution?.(reactive, arm, hit)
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
