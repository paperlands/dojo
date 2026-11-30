import { sub, len, unit, finite3, directionBetween, INVALID } from "./vec3.js"
import { boundReferences } from "./authored.js"

export function componentOf(laws, seedIds) {
    const byFrame = new Map()
    for (const law of laws) {
        for (const id of law.endpoints ?? []) {
            if (!byFrame.has(id)) byFrame.set(id, [])
            byFrame.get(id).push(law)
        }
    }
    const frames = new Set()
    const found = new Set()
    const queue = [...(seedIds ?? [])]
    while (queue.length > 0) {
        const id = queue.pop()
        if (frames.has(id)) continue
        frames.add(id)
        for (const law of byFrame.get(id) ?? []) {
            found.add(law)
            for (const other of law.endpoints) if (!frames.has(other)) queue.push(other)
        }
    }
    return { frames, laws: [...found] }
}

export function validityDependents(laws, changes) {

    const wanted = new Map()
    for (const { id, aspect } of changes) {
        if (!wanted.has(id)) wanted.set(id, new Set())
        wanted.get(id).add(aspect)
    }
    return laws.filter((law) => boundReferences(law).some((r) => wanted.get(r.id)?.has(r.aspect)))
}

export function realizeDistanceTree(laws, anchorId, world, radiusOf) {
    if (!laws.length) return null
    const adj = new Map()
    for (const law of laws) {
        if (law.feature !== 'distance') return null
        const [a, b] = law.endpoints ?? []
        if (a === undefined || b === undefined) return null
        if (!adj.has(a)) adj.set(a, [])
        if (!adj.has(b)) adj.set(b, [])
        adj.get(a).push({ other: b, law })
        adj.get(b).push({ other: a, law })
    }
    if (!adj.has(anchorId)) return null
    const anchor = world(anchorId)
    if (!finite3(anchor)) return null

    const visited = new Set([anchorId])
    const parentOf = new Map([[anchorId, null]])

    const origins = new Map([[anchorId, [...anchor]]])
    const positions = new Map([[anchorId, [...anchor]]])
    const queue = [anchorId]
    while (queue.length > 0) {
        const parent = queue.shift()
        for (const { other, law } of adj.get(parent)) {
            if (other === parentOf.get(parent)) continue
            if (visited.has(other)) return null
            visited.add(other)
            parentOf.set(other, parent)
            const from = positions.get(parent)
            const parentOrigin = origins.get(parent)
            const childOrigin = world(other)

            const ask = directionBetween(parentOrigin, childOrigin)
            if (ask === INVALID) return null
            const dir = ask ?? [1, 0, 0]
            const r = radiusOf(law)
            if (!Number.isFinite(r) || r < 0) return null
            positions.set(other, [from[0] + dir[0] * r, from[1] + dir[1] * r, from[2] + dir[2] * r])
            origins.set(other, childOrigin)
            queue.push(other)
        }
    }
    return positions
}
