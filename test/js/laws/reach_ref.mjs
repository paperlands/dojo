import { meetAll, nearest, point, points, sphere } from '../../../assets/js/turtling/laws/meet.js'
import { finite3, len, sub } from '../../../assets/js/turtling/laws/vec3.js'

export function shell(center, { min, max }) {
    if (min !== max) return { kind: 'radial', center, min, max }
    return min === 0 ? point(center) : sphere(center, min)
}

function series(a, b) {
    return { min: Math.max(0, a.min - b.max, b.min - a.max), max: a.max + b.max }
}

function parallel(a, b) {
    return { min: Math.max(a.min, b.min), max: Math.min(a.max, b.max) }
}

function joint(a, x, b, y, prefer) {
    const u = len(sub(prefer, a)), v = len(sub(prefer, b))
    if (x.min <= u && u <= x.max && y.min <= v && v <= y.max) return prefer
    if (x.min === x.max && y.min === y.max) {
        return nearest(meetAll([shell(a, x), shell(b, y)]), prefer).at
    }
    const candidates = []
    for (const [center, range, other, guard] of [[a, x, b, y], [b, y, a, x]]) {
        for (const radius of new Set([range.min, range.max])) {
            const surface = radius === 0 ? point(center) : sphere(center, radius)
            const foot = nearest(surface, prefer)
            if (!foot.ok) continue
            const d = len(sub(foot.at, other))
            const r = d < guard.min ? guard.min : d > guard.max ? guard.max : null
            const hit = r == null ? foot : nearest(meetAll([surface, shell(other, { min: r, max: r })]), prefer)
            if (hit.ok) candidates.push(hit.at)
        }
    }
    return nearest(points(candidates), prefer).at
}

export function reduceReach(root, ids, retained, bars) {
    const graph = new Map(Array.from(ids, id => [id, new Map()]))
    function link(a, b, range) {
        graph.get(a).set(b, range)
        graph.get(b).set(a, range)
    }
    for (const { references: [a, b], radius } of bars) {
        if (a === b || !graph.has(a) || !graph.has(b) || graph.get(a).has(b)) return null
        link(a, b, { min: radius, max: radius })
    }
    const pending = [...graph.keys()]
    const steps = []
    for (const id of pending) {
        const neighbours = graph.get(id)
        if (id === root || retained.has(id) || neighbours?.size !== 2) continue
        const [[a, x], [b, y]] = neighbours
        const prior = graph.get(a).get(b)
        const path = series(x, y)
        const range = prior ? parallel(prior, path) : path
        if (!Number.isFinite(path.max) || range.min > range.max) return null
        steps.push({ id, a, x, b, y })
        graph.delete(id)
        graph.get(a).delete(id)
        graph.get(b).delete(id)
        link(a, b, range)
        if (prior) pending.push(a, b)
    }
    const edges = graph.get(root)
    if (!edges?.size || edges.size + 1 !== graph.size) return null
    for (const id of edges.keys()) if (graph.get(id).size !== 1) return null

    function recover(worlds, preference) {
        for (let i = steps.length - 1; i >= 0; i--) {
            const { id, a, x, b, y } = steps[i]
            const prefer = preference(id)
            if (!finite3(prefer)) return false
            const p = joint(worlds.get(a), x, worlds.get(b), y, prefer)
            if (!finite3(p)) return false
            worlds.set(id, p)
        }
        return true
    }
    return { edges, recover, steps }
}
