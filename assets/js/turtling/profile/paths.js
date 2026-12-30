import { between, common, downstream, matching, ports, upstream } from './relations.js'

const walks = { upstream, downstream, between, common }
const arity = kind => kind === 'between' || kind === 'common' ? 2 : 1
const readings = { direct: ports({ scopes: false }), scoped: ports(), writes: ports({ states: true }) }
export const explanations = {
    direct: 'Handoffs only',
    scoped: 'Handoffs + enclosing executions',
    writes: 'Scopes + all prior writes · candidates, not last writer',
}

export function parsePath(query) {
    const [kind, ...ids] = query.trim().split(/\s+/)
    if (!Object.hasOwn(walks, kind)) return null
    const count = arity(kind)
    const lens = ids.length > count ? ids.pop() : 'scoped'
    if (ids.length !== count || !Object.hasOwn(readings, lens)) {
        return { error: 'Use upstream ID, downstream ID, between ID ID or common ID ID.\nOptional reading: direct, scoped or writes. #sequence selects an event.' }
    }
    return { kind, ids, lens }
}

export function tracePath({ events, gaps, dropped, after = 0 }, question, project) {
    const path = typeof question === 'string' ? parsePath(question) : question
    if (!path?.kind) throw new TypeError(path?.error ?? 'Expected a path question')
    const { kind, ids, lens = 'scoped' } = path
    if (!Object.hasOwn(walks, kind) || !Array.isArray(ids) || ids.length !== arity(kind)) {
        throw new TypeError('Invalid path endpoints')
    }
    if (!project && !Object.hasOwn(readings, lens)) throw new TypeError('Unknown path reading')
    project ??= readings[lens]
    const unknown = [], projected = new Map()
    for (const event of events) {
        const pair = project(event)
        if (pair == null) unknown.push(event.seq)
        projected.set(event, pair == null ? [[], []] : pair.map(side => Array.isArray(side) ? side : Array.from(side)))
    }
    const read = e => projected.get(e)
    const seeds = ids.map(matching)
    const missing = [], unlinked = []
    for (const [i, seed] of seeds.entries()) {
        const side = kind === 'downstream' || kind === 'between' && !i ? 1 : 0
        const hits = events.filter(seed)
        if (!hits.length) missing.push(ids[i])
        else if (!hits.some(e => read(e)[side].length)) unlinked.push(ids[i])
    }
    const rows = walks[kind](events, ...seeds, read)
    return { rows, sides: rows.map(read), gaps, dropped, after, unknown, missing, unlinked }
}

export function replayPath(data) {
    const { version, query, after } = data.path
    if (version !== 1 || !Number.isSafeInteger(after) || after < 0 || after > data.total ||
        typeof query !== 'string' || !parsePath(query)?.kind) throw Error('Unsupported Observatory path')
    return { ...data, after, events: data.events.filter(e => e.seq > after) }
}
