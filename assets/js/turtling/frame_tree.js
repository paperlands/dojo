import { identicalPose, SE3 } from "./se3.js"
import { atRest } from "./coroutine.js"
import { flowPoseAt } from "./flow.js"
import { prefixLength } from "./timeline.js"
import { Versor } from "./mafs/versors.js"
import { facingLinkOf, directedLocal } from "./facing.js"

export function visitPostOrder(ctx, fn) {
    for (const child of ctx.children.values()) {
        visitPostOrder(child, fn)
    }
    fn(ctx)
}

export { atRest }

export function allDone(ctx, summary = null, count = true) {
    if (!atRest(ctx) || ctx.inFlight || ctx.compareOwed === true) return false
    if (summary) {
        if (!ctx.done) summary.finished = false
        if (count) summary.commands += ctx.commandCount || 0
    }
    if (!ctx.children.size && !ctx.installations?.size) return true
    for (const record of ctx.installations?.values() ?? []) {
        if (!allDone(record.frame, summary, false)) return false
    }
    for (const child of ctx.children.values()) {
        if (!allDone(child, summary, count)) return false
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


function observedLocal(frame, t, positions) {
    const local = localPoseAt(frame, t)
    if (t === undefined || !frame.isPlace) return local
    const position = positions?.has(frame) ? positions.get(frame) : frame._root?._placementAt?.(frame, t)
    if (position === undefined) return local
    return position && { rotation: local.rotation, position: SE3.unapply(worldTransform(frame, t, false, positions), position) }
}

export function observedBasis(frame, t) {
    return worldTransform(frame, t, true)
}
export function worldPositionAt(frame, t) {
    const local = observedLocal(frame, t)
    const basis = local && observedBasis(frame, t)
    return basis && SE3.apply(basis, local.position)
}

export function headPoseAt(frame, t, local = observedLocal(frame, t)) {
    if (!local) return null
    const link = facingLinkOf(frame)
    if (!link) return local
    return directedLocal(frame, link, worldTransform(frame, t), local, f => worldPositionAt(f, t))
}

function placementSample(frame, readLocalPose, strict, instant) {
    const local = readLocalPose(frame)
    const basis = local && placementChain(frame, readLocalPose, strict, instant)
    return basis && { position: SE3.apply(basis, local.position) }
}
export function placementChain(frame, readLocalPose, strict = false, instant) {
    const chain = []
    for (let edge = frame; edge.parent; edge = edge.parent) chain.push(edge)
    const sample = f => placementSample(f, readLocalPose, strict, instant)
    const projected = f => instant !== undefined && f.isPlace
        ? f._root?._placementAt?.(f, instant, sample) : undefined
    let basis
    for (let i = chain.length - 1; i >= 0; i--) {
        const { parent, origin } = chain[i]
        let local = origin ?? readLocalPose(parent)
        if (!local) return null
        if (!origin && instant !== undefined && parent.isPlace) {
            const position = projected(parent)
            if (position === null && strict) return null
            if (position) local = { rotation: local.rotation, position: basis ? SE3.unapply(basis, position) : position }
        }
        const link = !origin && facingLinkOf(parent)
        if (link) {
            const directed = directedLocal(parent, link, basis ?? SE3.identity(), local,
                mark => {
                    const position = projected(mark)
                    return position === undefined ? sample(mark)?.position : position
                })
            if (!directed && strict) return null
            local = directed ?? local
        }
        basis = basis ? SE3.compose(basis, local) : local
    }
    return basis ?? SE3.identity()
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
    if (aimedCarrier(frame)) return null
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
const sampledInput = frame => frame.inFlight ?? committedLocal(frame)

export function* placementInputs(frame, input = sampledInput) {
    for (let edge = frame; edge.parent; edge = edge.parent) {
        yield edge.origin ?? input(edge.parent)
        if (edge.origin) continue
        const link = facingLinkOf(edge.parent)
        if (link) yield link
        if (link || edge.parent._root?._readouts?.isDriven(edge.parent)) {
            for (const head of placementHeads(edge)) yield input(head)
        }
    }
}
export function aimedCarrier(frame) {
    if (!frame._root?._facings) return null
    for (let edge = frame; edge.parent; edge = edge.parent) {
        if (!edge.origin && facingLinkOf(edge.parent)) return edge.parent
    }
    return null
}


export function* placementHeads(frame, includeMarks = true, seen) {
    for (let edge = frame; edge.parent; edge = edge.parent) {
        if (edge.origin) continue
        const head = edge.parent
        yield head
        const reading = facingLinkOf(head)?.reading
        const reads = head._root?._readouts
        const driven = includeMarks && reads?.isDriven(head)
        if (!reading && !driven) continue
        seen ??= new Set()
        if (seen.has(head)) continue
        seen.add(head)
        const sources = driven ? reads.drivenSources(head) : new Set()
        for (const mark of reading?.frames ?? []) {
            sources.add(mark)
            if (reads?.isDriven(mark)) reads.drivenSources(mark, sources)
        }
        for (const source of sources) {
            if (source === head) continue
            if (includeMarks) yield source
            yield* placementHeads(source, includeMarks, seen)
        }
    }
}

export function hasFlyingAncestor(ctx, writes) {
    for (let current = ctx; current.parent; current = current.parent) {
        if (current.origin) continue
        if (current.parent.inFlight || writes?.has(current.parent)) return true
        if (facingLinkOf(current.parent) || current.parent._root?._readouts?.isDriven(current.parent)) {
            for (const head of placementHeads(current)) if (head.inFlight || writes?.has(head)) return true
            return false
        }
    }
    return false
}

export function worldTransform(ctx, t, strict = false, positions) {
    if (!ctx._basis || aimedCarrier(ctx) || (t !== undefined && hasFlyingAncestor(ctx)))
        return placementChain(ctx, f => observedLocal(f, t, positions) ?? (strict ? null : localPoseAt(f, t)), strict)

    const root = ctx._root, revision = root._spatialRevision
    if (ctx._basis.revision === revision || ctx === root) return ctx._basis.value
    if (!ctx.parent) return placementChain(ctx, committedLocal)
    let path, edge = ctx.parent
    while (edge !== root) {
        if (!edge.parent || !edge._basis || edge._root !== root) return placementChain(ctx, committedLocal)
        if (edge._basis.revision === revision) break
        ;(path ??= []).push(edge)
        edge = edge.parent
    }
    let basis = edge._basis?.value
    while (path?.length) basis = updateBasis(path.pop(), basis, revision)
    return updateBasis(ctx, basis, revision)
}

function frozenComposition(basis, local) {
    const pose = SE3.compose(basis, local)
    Object.freeze(pose.position)
    Object.freeze(pose.rotation)
    return Object.freeze(pose)
}

function updateBasis(frame, basis, revision) {
    const memo = frame._basis
    const local = frame.origin ?? committedLocal(frame.parent)
    if (memo.parent !== basis || memo.local !== local) {
        memo.parent = basis
        memo.local = local
        memo.value = basis ? frozenComposition(basis, local) : local
    }
    memo.revision = revision
    return memo.value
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

export function worldStateAt(frame, t, positions, heads) {
    const local = observedLocal(frame, t, positions)
    const basis = local && worldTransform(frame, t, true, positions)
    if (!basis) return null
    const head = headPoseAt(frame, t, local)
    if (!head) return { position: SE3.apply(basis, local.position), rotation: null }
    if (!heads || basis !== frame._basis?.value || !Object.isFrozen(head) || !Object.isFrozen(basis))
        return SE3.compose(basis, head)
    const prior = heads.get(frame)
    if (prior?.basis === basis && prior.head === head) return prior.world
    const world = frozenComposition(basis, head)
    heads.set(frame, { basis, head, world })
    return world
}

export function worldHeadAt(frame, t, heads) {
    const state = worldStateAt(frame, t, undefined, heads)
    return state?.rotation ? state : null
}

export function frameWorldTransform(frame, t) {
    const actual = localPoseAt(frame, t)
    return SE3.compose(worldTransform(frame,t), headPoseAt(frame,t,actual) ?? actual)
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

export function* movingBases(heads, t0, t1) {
    for (const head of heads) {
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
    return !movingBases(placementHeads(target), t0, t1).next().done
}

function placementFloor(frame) {
    let floor = Math.max(frame.logicalBirth ?? 0, frame._poseCuts?.floor ?? 0)
    if (frame._flowHistoryTruncated) floor = Math.max(floor, frame._flowHistory[0].t0)
    for (let edge = frame; edge; edge = edge.parent) {
        floor = Math.max(floor, edge._attachedSince ?? 0)
        if (!edge.origin) return Math.max(floor, edge.parent?._facingSince ?? 0)
    }
    return floor
}

export function placementDomain(target, also = []) {
    const heads = new Set(placementHeads(target))
    let floor = placementFloor(target)
    for (const other of also) {
        floor = Math.max(floor, placementFloor(other))
        for (const head of placementHeads(other)) heads.add(head)
    }
    for (const head of heads) floor = Math.max(floor, placementFloor(head))
    return { heads, birth: target.logicalBirth ?? 0, floor }
}

export function basisAt(target, tMs) {
    if (placementDomain(target).floor > Math.max(0, tMs)) return null
    return placementChain(target, parent => historyLocalPoseAt(parent, tMs), false, tMs)
}
