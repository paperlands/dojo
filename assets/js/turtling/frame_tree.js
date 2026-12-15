import { SE3 } from "./se3.js"
import { flowPoseAt } from "./flow.js"
import { prefixLength } from "./timeline.js"
import { Versor } from "./mafs/versors.js"

export function visitPostOrder(ctx, fn) {
    for (const child of ctx.children.values()) {
        visitPostOrder(child, fn)
    }
    fn(ctx)
}

export const atRest = frame => frame.done ||
    (frame.suspension?.kind === 'presence' && !frame.suspension.on.present)

export function allDone(ctx) {
    if (!atRest(ctx)) return false
    if (ctx.inFlight) return false
    if (ctx.compareOwed === true) return false
    for (const record of ctx.installations?.values() ?? []) {
        if (!allDone(record.frame)) return false
    }
    for (const child of ctx.children.values()) {
        if (!allDone(child)) return false
    }
    return true
}

export function sumCounts(ctx) {
    let total = ctx.commandCount || 0
    for (const child of ctx.children.values()) {
        total += sumCounts(child)
    }
    return total
}

export function frameAddress(root, frame) {
    const names = []
    let f = frame
    while (f && f.parent && f.parent !== root) {
        names.unshift(f.name)
        f = f.parent
    }
    if (f) {
        let topKey = f.name
        for (const [k, v] of root.children) { if (v === f) { topKey = k; break } }
        names.unshift(topKey)
    }
    return names.join('/')
}

export function metaRootFrame(frame) {
    const cached = frame._root
    if (cached) return cached
    let root = frame
    while (root.parent) root = root.parent
    for (let node = frame; node; node = node.parent) {
        node._root = root
        if (node === root) break
    }
    return root
}

export function topLevelFrame(frame) {
    const root = metaRootFrame(frame)
    if (frame === root) return root
    let node = frame
    while (node.parent !== root) node = node.parent
    return node
}

export function resolveReserved(frame, name) {
    if (name === 'world') return topLevelFrame(frame)
    if (name === 'origin') return metaRootFrame(frame)
    const ambient = metaRootFrame(frame)._ambients?.observe(name)
    if (ambient) return ambient.present ? ambient : null
    return null
}

export function findInTree(node, name, self) {
    for (const child of node.children.values()) {
        const hit = findInTree(child, name, self)
        if (hit) return hit
    }
    return (node !== self && node.name === name) ? node : null
}

export function findFrame(frame, name, reach = 'near') {
    const reserved = resolveReserved(frame, name)
    if (reserved) return reserved
    for (const child of frame.children.values()) {
        if (child.name === name) return child
    }
    const parent = frame.parent || frame
    for (const child of parent.children.values()) {
        if (child.name === name) return child
    }
    let ancestor = frame.parent
    while (ancestor) {
        if (ancestor.name === name) return ancestor
        ancestor = ancestor.parent
    }
    return reach === 'world' ? findInTree(metaRootFrame(frame), name, frame) : null
}

export function findReferenceFrame(ctx, name) {
    const gen = metaRootFrame(ctx)._treeGen || 0
    const memo = ctx._ref
    if (memo !== undefined && memo.gen === gen && memo.name === name) return memo.frame
    const frame = findFrame(ctx, name, 'world')
    ctx._ref = { gen, name, frame }
    return frame
}

export const committedLocal = frame => frame.transform.deref()

export function localPoseAt(frame, t) {
    if (t === undefined || !frame.inFlight) return committedLocal(frame)
    return flowPoseAt(frame.inFlight, t)
}

export function placementChain(frame, readLocalPose) {
    const chain = []
    for (let current = frame; current.parent; current = current.parent) {
        chain.push(current.origin || readLocalPose(current.parent))
    }
    return chain.length ? chain.reverse().reduce(SE3.compose) : SE3.identity()
}

export function committedPose(frame) {
    const world = SE3.compose(placementChain(frame, committedLocal), committedLocal(frame))
    return Object.freeze(world.position.map(n => n === 0 ? 0 : n))
}

export function hasFlyingAncestor(ctx) {
    for (let current = ctx; current.parent; current = current.parent) {
        if (!current.origin && current.parent.inFlight) return true
    }
    return false
}

export function worldTransform(ctx, t) {
    const flying = t !== undefined && hasFlyingAncestor(ctx)
    if (!flying && ctx._worldWatched && !ctx._worldDirty && ctx._worldCache) {
        return ctx._worldCache
    }
    const result = placementChain(ctx, parent => localPoseAt(parent, t))
    if (flying) return result
    ctx._worldCache = result
    ctx._worldDirty = false
    return ctx._worldCache
}

export function relativeTransform(ctx, target, t) {
    return SE3.compose(SE3.invert(worldTransform(target, t)), worldTransform(ctx, t))
}

export function inkBasisOf(frame) {
    return (frame.targetFrame && findReferenceFrame(frame, frame.targetFrame)) || frame
}

export function inkWorldTransform(frame, t) {
    return worldTransform(inkBasisOf(frame), t)
}

export function frameWorldTransform(frame, t) {
    const world = worldTransform(frame, t)
    const local = localPoseAt(frame, t)
    return SE3.compose(world, local)
}

function blendQuat(a, b, u) {
    const sign = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z < 0 ? -1 : 1
    return new Versor(
        a.w + (sign * b.w - a.w) * u,
        a.x + (sign * b.x - a.x) * u,
        a.y + (sign * b.y - a.y) * u,
        a.z + (sign * b.z - a.z) * u,
    )
}

export function localPoseFromSamples(samples, tMs) {
    if (samples.length === 1) return samples[0]
    const i = Math.max(0, prefixLength(samples, sample => sample.tMs <= tMs) - 1)
    const a = samples[i]
    const b = samples[Math.min(samples.length - 1, i + 1)]
    if (a === b) return a
    const gap = b.tMs - a.tMs
    const u = gap > 1e-9 ? Math.min(1, Math.max(0, (tMs - a.tMs) / gap)) : 0
    return {
        position: [
            a.position[0] + (b.position[0] - a.position[0]) * u,
            a.position[1] + (b.position[1] - a.position[1]) * u,
            a.position[2] + (b.position[2] - a.position[2]) * u,
        ],
        rotation: a.rotation && b.rotation ? blendQuat(a.rotation, b.rotation, u) : (a.rotation ?? b.rotation ?? null),
    }
}

function sampleEntryLocal(entry, tMs) {
    const flow = entry.localFlow ?? entry.flow
    if (flow) return flowPoseAt(flow, tMs)
    if (entry.localSamples) return localPoseFromSamples(entry.localSamples, tMs)
    return null
}

function historyLocalPoseAt(frame, tMs) {
    const live = frame.inFlight
    if (live && tMs >= live.t0 && tMs <= live.t1) return flowPoseAt(live, tMs)
    const history = frame._flowHistory
    if (!history || history.length === 0) return localPoseAt(frame, tMs)
    let before = null
    for (let i = history.length - 1; i >= 0; i--) {
        const entry = history[i]
        if (tMs >= entry.t0 && tMs <= entry.t1) {
            const pose = sampleEntryLocal(entry, tMs)
            if (pose) return pose
            break
        }
        if (entry.t1 < tMs) {
            before = entry
            break
        }
    }
    if (before) return sampleEntryLocal(before, before.t1) ?? localPoseAt(frame, tMs)
    const first = history[0]
    if (tMs < first.t0) return sampleEntryLocal(first, first.t0) ?? localPoseAt(frame, tMs)
    return localPoseAt(frame, tMs)
}

export function ancestorMovedDuring(target, t0, t1) {
    for (let frame = target; frame.parent; frame = frame.parent) {
        if (frame.origin) continue
        const node = frame.parent
        const live = node.inFlight
        if (live && live.t1 > t0 && live.t0 < t1) return true
        const history = node._flowHistory
        if (!history) continue
        for (let i = history.length - 1; i >= 0; i--) {
            const entry = history[i]
            if (entry.t1 > t0 && entry.t0 < t1) return true
            if (entry.t0 <= t0) break
        }
    }
    return false
}

export function basisAt(target, tMs) {
    return placementChain(target, (parent) => historyLocalPoseAt(parent, tMs))
}
