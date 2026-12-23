import { boundParticipants, boundReferences, indexByIdentities, pointQuery } from "./authored.js"
import { componentLookup, motionScope } from "./component.js"
import { treeShape, treeFold, bondOf, nearestChild, preservedByOffsets } from "./following.js"
import { canMove, lawContext, positionPose } from "./candidate.js"
import { affineResponsePlan, heldFrame, lawViolation } from "./verdict.js"
import { directionBetween, INVALID, finite3 } from "./vec3.js"
import { freePoint } from "./batch.js"
import { meetAll, nearest as meetNearest } from "./meet.js"
import { SE3 } from "../se3.js"

export function programFollowing(verdict, root, registry, laws, world, travel = false) {
    if (!laws || !world || !root || verdict.kind !== 'accept') return null
    if ((verdict.component?.length ?? 0) > 0) return null
    const scope = motionScope(laws.active(), [root.id])
    const work = new Map([[root, verdict.pose]])
    const links = new Map()
    for (const law of scope.laws) {
        if (law.feature !== 'tilt' || law.frame !== root.id) continue
        const [id] = law.endpoints
        const frame = registry.get(id)
        if (links.has(id) || !canMove(frame, scope.laws) ||
            (frame.parent !== root.parent && frame.parent !== root)) continue
        const offset = SE3.unapply(world.read(root, null), world.read(frame, null).position)
        links.set(id, { parent: root.id, offset })
        work.set(frame, positionPose(world, frame, SE3.apply(world.read(root, work), offset)))
    }
    const fixed = id => scope.pins.has(id)
    const rows = scope.laws.filter(law => law.feature === 'affine')
    const rest = scope.laws.filter(law => law.feature !== 'affine' && !preservedByOffsets(law, root.id, links))
    const direct = rest.length === scope.laws.length ? () => scope : componentLookup(rest, fixed)
    const island = componentLookup(rows, fixed)
    const joined = new Set()
    for (const frame of work.keys()) {
        const input = links.get(frame.id)
        if (!input || input.plan || input.offset) {
            const branch = direct([frame.id])
            if (branch.laws.some(law => law.feature === 'distance')) {
                const edges = pullResponse(frame, registry, scope.pins, world, branch, work)
                if (!edges) return null
                for (const edge of edges) links.set(edge.child, edge)
            }
        }
        if (!rows.length || input?.plan || joined.has(frame.id)) continue
        if (!links.size && !travel && verdict.pose.position.every((x, i) => x === root.transform.deref().position[i])) return null
        const group = island([frame.id])
        if (!group.laws.length) continue
        const sources = [...group.frames].filter(id => work.has(registry.get(id)))
        for (const id of sources) joined.add(id)
        const plan = affineResponsePlan(frame, [...rest, ...group.laws], registry, target => work.has(target))
        const edits = plan?.project(lawContext(registry, work, world, { writerId: frame.id }))
        if (!edits?.size) return null
        for (const [id, at] of edits) {
            const target = registry.get(id)
            if (work.has(target)) return null
            work.set(target, positionPose(world, target, at))
            links.set(id, { sources, plan })
        }
    }
    if (!links.size) return null
    work.delete(root)
    return { ...verdict, links, component: Array.from(work, ([frame, pose]) => ({ frame, pose })) }
}

function pullResponse(root, registry, pins, world, scope, work) {
    const coupling = scope.laws.filter((law) => law.feature === "distance" &&
        (law.endpoints ?? []).length === 2 && law.endpoints.every((id) => scope.frames.has(id)))

    const anchors = new Set()
    for (const id of scope.frames) {
        if (id === root.id || !pins.has(id)) continue
        const frame = registry.get(id)
        if (!frame || frame.id !== id || !freePoint(frame) || heldFrame(frame)) return null
        anchors.add(id)
    }

    const rootAnchorLaws = coupling.filter((law) => {
        const [a, b] = law.endpoints ?? []
        return (a === root.id && anchors.has(b)) || (b === root.id && anchors.has(a))
    })
    if (rootAnchorLaws.length && lawViolation(rootAnchorLaws, work, registry, world).status !== 'valid') return null

    const free = anchors.size ? new Set([...scope.frames].filter(id => !anchors.has(id))) : scope.frames
    const treeCoupling = coupling.filter((law) => (law.endpoints ?? []).every((id) => free.has(id)))
    const shape = treeShape(treeCoupling, free, root.id)
    if (!shape || shape.order.length === 0) return null
    for (const id of shape.members) {
        if (id === root.id) continue
        const member = registry.get(id)
        if (!member || work.has(member) || !canMove(member, scope.laws)) return null

        if (member.parent !== root.parent && member.parent !== root) return null
    }
    const readyIncidence = indexByIdentities(scope.laws, boundParticipants)
    const reference = new Map()
    const at = (frame) => {
        if (!reference.has(frame.id)) reference.set(frame.id, world.read(frame, null).position)
        return reference.get(frame.id)
    }
    const edges = []
    for (const { parent, child, radius, law } of shape.order) {
        const above = registry.get(parent), below = registry.get(child), declaring = registry.get(law.frame)
        if (!above || !below || !declaring) return null
        const here = at(below)
        if (!finite3(here)) return null
        const held = directionBetween(at(above), here)
        if (held === INVALID) return null
        const bond = held ?? bondOf({ parentId: parent, childId: child,
            axis: world.transform(declaring).rotation.rotateVec(1, 0, 0) })
        if (!bond) return null
        edges.push({ parent, child, radius, at: here, bond })
    }
    const wish = world.read(root, work)
    if (!finite3(wish.position)) return null

    const readyFor = (id) => {
        const positionKnown = (refId) => refId === id || !shape.members.has(refId) || work.has(registry.get(refId))
        return (readyIncidence.get(id) ?? []).filter((law) => {
            const parts = boundParticipants(law)
            return parts.includes(id) && parts.every(positionKnown) &&
                boundReferences(law).every(({ id: refId, aspect }) => aspect !== "position" || positionKnown(refId))
        })
    }
    const placed = treeFold({ rootId: root.id, root: wish.position, edges,
        place: ({ centre, edge }) => {
            const member = registry.get(edge.child)
            const radial = nearestChild({ ...edge, centre })
            if (!radial) return null
            const ready = readyFor(edge.child)
            work.set(member, positionPose(world, member, radial))

            if (lawViolation(ready, work, registry, world).status === 'valid') return radial
            const ctx = lawContext(registry, work, world, { writerId: member.id })
            const q = pointQuery(edge.child, ready, ctx)
            if (q.unavailable.length > 0 || q.sets.length === 0 || q.sets.some((set) => !set)) return null
            const near = meetNearest(meetAll(q.sets), edge.at, { keep: edge.at })
            if (!near.ok) return null
            work.set(member, positionPose(world, member, near.at))
            return near.at
        } })
    return placed ? edges : null
}
