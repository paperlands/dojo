import { add, scale, directionBetween, INVALID, finite3 } from "./vec3.js"
import { boundTerm } from "./authored.js"

const unitDirection = (dir) => {
    if (!finite3(dir)) return null
    const len = Math.hypot(dir[0], dir[1], dir[2])
    if (!Number.isFinite(len) || len === 0) return null
    return len === 1 ? dir : dir.map((n) => n / len)
}

export function preservedByOffsets(law, root, links) {
    const attached = id => links?.get(id)?.offset != null && links.get(id).parent === root
    if (law.feature === 'tilt') return law.frame === root && attached(law.endpoints[0])
    return law.feature === 'distance' && law.endpoints.length === 2 &&
        law.endpoints.every(id => id === root || attached(id))
}
export function nearestChild({ centre, at, radius, bond }) {
    if (!finite3(centre) || !finite3(at) || !Number.isFinite(radius) || radius < 0) return null
    if (radius === 0) return [...centre]
    const axis = directionBetween(centre, at)
    if (axis === INVALID) return null
    const dir = unitDirection(axis ?? bond)
    if (!dir) return null
    const placed = add(centre, scale(dir, radius))
    return finite3(placed) ? placed : null
}

export const bondOf = ({ parentId, childId, axis }) => {
    if (!finite3(axis)) return null
    return parentId <= childId ? axis : axis.map((n) => -n)
}

export function treeShape(laws, frames, rootId) {
    if (!frames.has(rootId)) return null
    const adjacency = new Map()
    for (const law of laws) {
        if (law.feature !== "distance") return null
        const [a, b] = law.endpoints ?? []
        if (a === undefined || b === undefined || !frames.has(a) || !frames.has(b)) return null
        const radius = boundTerm(law)?.radius
        if (!Number.isFinite(radius) || radius < 0) return null
        if (a === b) { if (radius !== 0) return null; continue }
        for (const [from, to] of [[a, b], [b, a]]) {
            const edges = adjacency.get(from) ?? new Map()
            const seen = edges.get(to)
            if (seen && seen.radius !== radius) return null
            edges.set(to, { radius, law })
            adjacency.set(from, edges)
        }
    }
    const order = []
    const visited = new Set([rootId])
    const parentOf = new Map([[rootId, null]])
    const queue = [rootId]
    while (queue.length > 0) {
        const id = queue.shift()
        for (const [to, edge] of adjacency.get(id) ?? []) {
            if (to === parentOf.get(id)) continue
            if (visited.has(to)) return null
            visited.add(to)
            parentOf.set(to, id)
            order.push({ parent: id, child: to, radius: edge.radius, law: edge.law })
            queue.push(to)
        }
    }
    if (visited.size !== frames.size) return null
    return { order, members: visited }
}

export function treeFold({ rootId, root, edges, place = ({ centre, edge }) => nearestChild({ ...edge, centre }) }) {
    if (!finite3(root)) return null
    const placed = new Map([[rootId, [...root]]])
    for (const edge of edges) {
        const centre = placed.get(edge.parent)
        if (!centre) return null
        const at = place({ centre, edge, placed })
        if (!at || !finite3(at)) return null
        placed.set(edge.child, at)
    }
    return placed
}
