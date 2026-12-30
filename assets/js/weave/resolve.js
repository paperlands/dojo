export function normalize(word) {
    return String(word ?? '')
        .toLowerCase()
        .replace(/[\s\-_]+/g, ' ')
        .trim()
}

const ID_FACE = /^(frag|prim)-/i

const RESERVED_OWNERS = new Set(['~', 'my'])

function isKnownOwner(head, knownOwners) {
    if (RESERVED_OWNERS.has(head)) return true
    if (!knownOwners) return false
    if (knownOwners instanceof Set) return knownOwners.has(head)
    if (Array.isArray(knownOwners)) return knownOwners.includes(head)
    return false
}

export function parseAddress(word, knownOwners = null) {
    const raw = String(word ?? '').trim()
    const slash = raw.indexOf('/')
    let owner = null
    let name = raw
    if (slash !== -1) {
        const head = raw.slice(0, slash)
        const rest = raw.slice(slash + 1)
        if (isKnownOwner(head, knownOwners)) {
            owner = head
            name = rest
        }

    }
    const face = ID_FACE.test(name) ? 'id' : 'name'
    return { owner, name, face }
}

function findAmbient(name, ambients) {
    const key = normalize(name)
    if (!key || !Array.isArray(ambients)) return null
    for (const a of ambients) {
        if (normalize(a) === key) return a
    }
    return null
}

function findById(id, index) {
    if (!index) return null
    const key = normalize(id)
    for (const [k, v] of Object.entries(index)) {
        if (normalize(k) === key) return { id: k, name: v.name, title: v.title }
    }
    return null
}

function findByName(name, index) {
    if (!index) return null
    const key = normalize(name)
    for (const [k, v] of Object.entries(index)) {
        if (normalize(v.name) === key) return { id: k, name: v.name, title: v.title }
    }
    return null
}

function unborn(word) {
    return { kind: 'unborn', word }
}

function fragment(hit) {
    return { kind: 'fragment', name: hit.name, id: hit.id, title: hit.title }
}

export function resolve(word, world = {}) {
    const { owner, name, face } = parseAddress(word, world.owners ?? null)
    const ambients = world.ambients ?? []
    const index = world.index ?? null

    if (owner === '~') {
        if (face === 'id') {
            const hit = findById(name, index)
            return hit ? fragment(hit) : unborn(word)
        }
        const hit = findByName(name, index) ?? findById(name, index)
        return hit ? fragment(hit) : unborn(word)
    }

    if (owner === 'my') {
        const alive = findAmbient(name, ambients)
        return alive != null
            ? { kind: 'ambient', name: alive }
            : unborn(word)
    }

    if (owner != null) {
        return unborn(word)
    }

    if (face === 'id') {
        const hit = findById(name, index)
        return hit ? fragment(hit) : unborn(word)
    }

    const alive = findAmbient(name, ambients)
    if (alive != null) return { kind: 'ambient', name: alive }

    const hit = findByName(name, index) ?? findById(name, index)
    if (hit) return fragment(hit)

    return unborn(word)
}
