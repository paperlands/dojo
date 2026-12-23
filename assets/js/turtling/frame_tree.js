import { identicalPose, SE3 } from "./se3.js"
import { flowPoseAt } from "./flow.js"
import { prefixLength } from "./timeline.js"
import { Versor } from "./mafs/versors.js"
import { facingOf, facingRotation } from "./facing.js"
import { toSpace } from "./space.js"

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
    if (name === 'me') return frame.installation === true ? frame.receiver : frame
    if (name === 'parent') {
        const self = frame.installation === true ? frame.receiver : frame
        return self?.parent && self.parent !== metaRootFrame(self) ? self.parent : null
    }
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
    if (name === 'me' || name === 'parent') return null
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

export function findReferenceFrame(ctx, ref) {
    if (!ref) return null
    if (typeof ref === 'object') {
        if (ref.missing) return null
        const root = metaRootFrame(ctx)
        if (metaRootFrame(ref) !== root) return null
        const registry = root._registry
        return !registry || registry.get(ref.id) === ref ? ref : null
    }
    const gen = metaRootFrame(ctx)._treeGen || 0
    const memo = ctx._ref
    if (memo !== undefined && memo.gen === gen && memo.name === ref) return memo.frame
    const frame = findFrame(ctx, ref, 'world')
    ctx._ref = { gen, name: ref, frame }
    return frame
}

export const committedLocal = frame => frame.transform.deref()

export function localPoseAt(frame, t) {
    return t === undefined || !frame.inFlight ? committedLocal(frame) : flowPoseAt(frame.inFlight, t)
}


export function worldPositionAt(frame, t) {
    return SE3.apply(worldTransform(frame, t), localPoseAt(frame, t).position)
}
export function headPoseAt(frame, t, local = localPoseAt(frame, t)) {
    const reading = facingOf(frame)
    if (!reading) return local
    if (reading.frames.some(f => f.error || f.unresolved || f.present === false)) return null
    const birth = worldTransform(frame, t)
    const from = SE3.apply(birth, local.position)
    const point = reading.readAt(f => ({ position: f === frame ? from : worldPositionAt(f, t) }))
    const to = point.ok && toSpace(point.value, from[2])
    if (!to) return null
    const rotation = facingRotation(from, to)
    return rotation ? { position: local.position, rotation: SE3.invert(birth).rotation.multiply(rotation) } : null
}

export function placementChain(frame, readLocalPose) {
    const chain = []
    for (let current = frame; current.parent; current = current.parent) {
        chain.push(current.origin || readLocalPose(current.parent))
    }
    return chain.length ? chain.reverse().reduce(SE3.compose) : SE3.identity()
}

export function coherentPose(frame) {
    let start = frame.inFlight?.t0 ?? Infinity
    let last = frame.lastEventAt ?? -Infinity
    for (let edge = frame; edge.parent; edge = edge.parent) {
        if (edge.origin) continue
        const head = edge.parent
        if (start < head.lastEventAt || head.inFlight?.t0 < last) return false
        start = Math.min(start, head.inFlight?.t0 ?? Infinity)
        last = Math.max(last, head.lastEventAt ?? -Infinity)
    }
    return true
}
export function committedPose(frame) {
    const world = SE3.compose(placementChain(frame, committedLocal), committedLocal(frame))
    return Object.freeze(world.position.map(n => n === 0 ? 0 : n))
}

export function carriedBasis(frame, moving) {
    const path = []
    for (let edge = frame; edge.parent; edge = edge.parent) {
        const { parent, origin, run } = edge
        const follows = !origin && moving.has(parent)
        const head = origin || follows ? null : committedLocal(parent)
        path.push({ edge, origin, run, head })
        if (!follows) continue
        const offset = path.slice(0, -1).reverse().reduce((base, step) =>
            SE3.compose(base, step.origin ?? step.head), SE3.identity())
        const current = () => path.every(step =>
            step.edge.run === step.run && step.edge.origin === step.origin &&
            (!step.head || (!step.edge.parent.inFlight && identicalPose(committedLocal(step.edge.parent), step.head))))
        return { parent, offset, current }
    }
    return null
}
export function* placementHeads(frame) {
    for (let edge = frame; edge.parent; edge = edge.parent) {
        if (!edge.origin) yield edge.parent
    }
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

export function worldHeadAt(frame, t) {
    const local = headPoseAt(frame, t)
    return local && SE3.compose(worldTransform(frame, t), local)
}

export function frameWorldTransform(frame, t) {
    return worldHeadAt(frame, t) ?? SE3.compose(worldTransform(frame, t), localPoseAt(frame, t))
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

function restingPose(frame, t) {
    const cuts = frame._poseCuts?.cuts
    const next = cuts && cuts[prefixLength(cuts, cut => cut.tMs <= t)]
    return next ?? localPoseAt(frame, t)
}

export function historyLocalPoseAt(frame, tMs) {
    const live = frame.inFlight
    if (live && tMs >= live.t0 && tMs <= live.t1) return flowPoseAt(live, tMs)
    const history = frame._flowHistory
    if (!history?.length) return restingPose(frame, tMs)
    const i = prefixLength(history, entry => entry.t0 <= tMs) - 1
    const entry = history[Math.max(0, i)]
    if (frame._poseCuts && (i < 0 || tMs >= entry.t1)) return restingPose(frame, tMs)
    const at = Math.min(entry.t1, Math.max(entry.t0, tMs))
    return sampleEntryLocal(entry, at) ?? restingPose(frame, tMs)
}

export function* movingBases(target, t0, t1) {
    for (const head of placementHeads(target)) {
        const live = head.inFlight
        if (live && live.t1 > t0 && live.t0 < t1) yield { head, flow: live, t0: live.t0, t1: live.t1 }
        const history = head._flowHistory
        for (let i = (history?.length ?? 0) - 1; i >= 0; i--) {
            const entry = history[i]
            if (entry.t1 <= t0) break
            if (entry.t0 < t1) yield { head, flow: entry.localFlow ?? entry.flow,
                samples: entry.localSamples, t0: entry.t0, t1: entry.t1 }
        }
    }
}

export function ancestorMovedDuring(target, t0, t1) {
    return !movingBases(target, t0, t1).next().done
}

export function basisAt(target, tMs) {
    return placementChain(target, (parent) => historyLocalPoseAt(parent, tMs))
}
