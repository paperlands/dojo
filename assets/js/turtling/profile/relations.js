function identities(...groups) {
    const ids = new Map()
    for (const group of groups) {
        for (const role in group) {
            const value = group[role]
            for (const id of Array.isArray(value) ? value : [value]) {
                if (id != null && id !== '…' && !ids.has(id)) ids.set(id, role)
            }
        }
    }
    return ids
}

export function references({ roles: { from, to, about, returns } = {} }) {
    return identities(about, from, to, returns)
}

export function recurrences({ events, gaps }, before, after) {
    const seen = new Map(), matches = []
    for (const event of events) {
        if (before(event)) {
            for (const id of references(event).keys()) seen.set(id, event.seq)
        } else if (after(event)) {
            for (const [id, role] of references(event)) {
                if (!seen.has(id)) continue
                matches.push({ id, role, prior: seen.get(id), next: event.seq })
                seen.delete(id)
            }
        }
    }
    return { matches, gaps }
}

export function route({ roles: { from, to } = {} }) {
    if (!from && !to) return null
    return [[...identities(from).keys()], [...identities(to).keys()]]
}

export function ports({ scopes = true, states = false } = {}) {
    return ({ roles = {} }) => {
        const { from, to = {}, about, scopes: enclosing = [], states: persistent = [] } = roles
        const inputs = identities(from, scopes && enclosing.map(key => about?.[key]))
        const outputs = states || !persistent.length ? to :
            Object.entries(to).filter(([key]) => !persistent.includes(key)).map(([, value]) => value)
        return [[...inputs.keys()], [...identities(outputs, scopes && roles.returns).keys()]]
    }
}

const scoped = ports()
export const matching = id => /^#\d+$/.test(id) ? e => id === '#' + e.seq : e => references(e).has(id)

function scan(events, seed, project, reverse) {
    const live = new Set(), rows = []
    for (let i = 0; i < events.length; i++) {
        const event = events[reverse ? events.length - 1 - i : i]
        const [inputs, outputs] = project(event)
        if (!seed(event) && !intersects(reverse ? outputs : inputs, live)) continue
        rows.push(event)
        for (const id of reverse ? inputs : outputs) live.add(id)
    }
    return reverse ? rows.reverse() : rows
}

function intersects(ids, live) {
    for (const id of ids) if (live.has(id)) return true
    return false
}
export const downstream = (events, seed, project = scoped) => scan(events, seed, project, false)
export const upstream = (events, seed, project = scoped) => scan(events, seed, project, true)

function intersect(left, right) {
    const found = new Set(right)
    return left.filter(e => found.has(e))
}

export function between(events, start, end, project) {
    return intersect(downstream(events, start, project), upstream(events, end, project))
}

export function common(events, a, b, project) {
    return intersect(upstream(events, a, project), upstream(events, b, project))
}

export function followJourney(events, id) {
    const seed = matching(id)
    const readers = new Map(), seen = new Set(), followed = new Set()
    for (const event of events) {
        if (seed(event)) seen.add(event)
        for (const id of scoped(event)[0]) {
            if (!readers.has(id)) readers.set(id, [])
            readers.get(id).push(event)
        }
    }
    for (const event of seen) {
        for (const id of scoped(event)[1]) {
            if (followed.has(id)) continue
            followed.add(id)
            for (const next of readers.get(id) ?? []) seen.add(next)
        }
    }
    return events.filter(event => seen.has(event))
}

