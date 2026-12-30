const cache = new Map()

let indexCache = undefined

export async function fragmentIndex() {
    if (indexCache !== undefined) return indexCache
    try {
        const res = await fetch("/codex/index.json")
        if (!res.ok) {

            if (res.status === 404) indexCache = null
            return null
        }
        indexCache = await res.json()
        return indexCache
    } catch {
        return null
    }
}

export function tagGroups(index) {
    const groups = {}
    if (!index) return groups
    for (const [id, entry] of Object.entries(index)) {
        for (const tag of entry.tags ?? []) {
            ;(groups[tag] ??= []).push(id)
        }
    }
    return groups
}

export async function fetchFragment(name) {
    if (cache.has(name)) return cache.get(name)
    try {
        const res = await fetch(`/codex/${name}.org`)
        if (!res.ok) return null
        const text = await res.text()
        cache.set(name, text)
        return text
    } catch {
        return null
    }
}
