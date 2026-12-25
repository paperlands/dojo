import { AUTHORED, boundTerm, hasTwoLiveInputs, isLiveInput } from '../../../assets/js/turtling/laws/authored.js'
import { meetAll, nearest, railWindows, reachSupport, nearestReach } from '../../../assets/js/turtling/laws/meet.js'
import { reduceReach, shell } from './reach_ref.mjs'
import { railPrice } from './rail_price.mjs'
import { add, finite3, sub } from '../../../assets/js/turtling/laws/vec3.js'

const axes = [0, 1, 2]
const zero = [0, 0, 0]
const miss = (reason, id) => ({ kind: 'unresolved', reason, id })
const box = (min, max) => ({ kind: 'box', min, max })
const inverted = range => axes.some(i => range.min[i] > range.max[i])
const free = () => box(axes.map(() => -Infinity), axes.map(() => Infinity))
const same = (p, q) => axes.every(i => p[i] === q[i])
const copy = positions => new Map(Array.from(positions, ([id, p]) => [id, [...p]]))

function cut(range, term) {
    const i = ['x', 'y', 'z'].indexOf(term.axis)
    if (i < 0) return false
    if (term.op !== '<=') range.min[i] = Math.max(range.min[i], term.value)
    if (term.op !== '>=') range.max[i] = Math.min(range.max[i], term.value)
    return true
}

function pick(locus, range, center, prefer) {
    const answer = nearest(locus, prefer)
    const target = answer.ok ? answer.at : locus.kind === 'uncertain' ? center : null
    return target && nearest(range, target).at
}

export function project(root, laws, { positions, movable, boundary = new Set() } = {}) {
    if (!Array.isArray(laws) || !(positions instanceof Map) || !(movable instanceof Set) || !positions.has(root) ||
        !Array.from(positions).every(([id, p]) => isLiveInput(id) && finite3(p)) ||
        !(boundary instanceof Set) || ![...movable, ...boundary].every(id => positions.has(id))) return miss('context')
    const base = copy(positions)
    const held = new Map(Array.from(base).filter(([id]) => !movable.has(id)))
    const ranges = new Map(Array.from(base, ([id, p]) => [id, held.has(id) ? box([...p], [...p]) : free()]))
    const retained = new Set([...held.keys(), ...boundary])
    const bars = []
    const rows = []
    for (const law of laws) {
        const t = boundTerm(law)
        if (!t) return miss('term')
        if (law.feature === 'coordinate') {
            const [id] = t.references
            retained.add(id)
            if (held.has(id)) {
                const ctx = { worldOf: key => held.get(key) }
                if (AUTHORED.coordinate.measure(law, ctx).status !== 'valid') return miss('held cut', id)
            } else if (!ranges.has(id) || !cut(ranges.get(id), t)) return miss('cut', id)
        } else if (law.feature === 'distance' && hasTwoLiveInputs(t)) bars.push(t)
        else return miss('outside domain')
        rows.push({ ...law, expression: { ...t, references: [...t.references] } })
    }
    const reduced = reduceReach(root, base.keys(), retained, bars)
    if (!reduced) return miss('scope')
    const { edges, recover } = reduced

    function check(worlds) {
        for (const [id, p] of base) {
            const q = worlds.get(id)
            if (!finite3(q) || (held.has(id) && !same(p, q))) return miss('position', id)
        }
        const ctx = { worldOf: id => worlds.get(id) }
        for (const row of rows) {
            if (AUTHORED[row.feature].measure(row, ctx).status !== 'valid') return miss('predicate', row.address)
        }
        return { kind: 'witness', positions: copy(worlds) }
    }

    function at(position) {
        if (!finite3(position) || (held.has(root) && !same(position, base.get(root)))) return miss('request', root)
        const p = [...position]
        for (const row of rows) {
            if (row.feature === 'coordinate' && row.expression.references[0] === root &&
                AUTHORED.coordinate.measure(row, { worldOf: () => p }).status !== 'valid') return miss('cut', root)
        }
        const fibres = new Map()
        for (const [id, reach] of edges) {
            const locus = meetAll([ranges.get(id), shell(p, reach)])
            if (locus.kind === 'empty' || locus.kind === 'unresolved') return miss('reduction', id)
            fibres.set(id, locus)
        }
        function lift(preferences = new Map()) {
            if (!(preferences instanceof Map)) return miss('preferences')
            const preference = id => held.get(id) ?? (preferences.has(id) ? preferences.get(id) : base.get(id))
            const worlds = new Map([[root, p]])
            for (const id of base.keys()) if (id !== root) worlds.set(id, preference(id))
            const requested = check(worlds)
            if (requested.kind === 'witness') return requested
            for (const [id, locus] of fibres) {
                const prefer = preference(id)
                if (!finite3(prefer)) return miss('preference', id)
                const q = pick(locus, ranges.get(id), p, prefer)
                if (!q) return miss('selection', id)
                worlds.set(id, q)
            }
            return recover(worlds, preference) ? check(worlds) : miss('joint')
        }
        return { kind: 'fibre', locus: id => structuredClone(fibres.get(id)), lift }
    }

    const spans = () => Array.from(edges, ([id, reach]) => ({ set: ranges.get(id), ...reach }))

    function windows() {
        return railWindows(ranges.get(root), spans())
    }

    function near(wish = base.get(root)) {
        if (!finite3(wish)) return miss('request', root)
        const centre = ranges.get(root)
        const support = reachSupport(centre)
        const candidate = support ? nearestReach(support, spans(), wish) : !inverted(centre) && centre.min
        return candidate ? at(candidate) : miss('centre', root)
    }

    function arrowFirst() {
        const current = check(base)
        if (current.kind === 'witness') return current
        if (Array.from(ranges.values()).some(inverted)) return miss('nominal interval')
        const x = ranges.get(root), a = base.get(root)
        const origins = box([...x.min], [...x.max])
        const arrows = new Map()
        for (const [id, reach] of edges) {
            const y = ranges.get(id)
            const difference = box(sub(y.min, x.max), sub(y.max, x.min))
            const locus = meetAll([difference, shell(zero, reach)])
            const d = pick(locus, difference, zero, sub(base.get(id), a))
            if (!finite3(d)) return miss('arrow', id)
            arrows.set(id, d)
            for (const i of axes) {
                origins.min[i] = Math.max(origins.min[i], y.min[i] - d[i])
                origins.max[i] = Math.min(origins.max[i], y.max[i] - d[i])
            }
        }
        const t = axes.map(i => Math.max(origins.min[i], Math.min(a[i], origins.max[i])))
        const worlds = new Map([[root, held.get(root) ?? t]])
        for (const [id, d] of arrows) worlds.set(id, held.get(id) ?? add(t, d))
        const shift = sub(worlds.get(root), a)
        if (!recover(worlds, id => add(base.get(id), shift))) return miss('joint')
        const result = check(worlds)
        return result.kind !== 'witness' && inverted(origins) ? miss('incompatible arrows', root) : result
    }

    const rail = () => railPrice(root, base, held, reduced, ranges.get(root), at)
    return { kind: 'projection', at, near, arrowFirst, rail, windows, reach: id => edges.has(id) ? { ...edges.get(id) } : null }
}
