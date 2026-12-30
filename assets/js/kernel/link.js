export const SERVER = "server"

export function createLink(search, write = () => {}, { words = {}, base = null } = {}) {

    let seed = search ?? ""

    function params() {
        if (typeof location !== "undefined" && location.search != null) {
            return new URLSearchParams(location.search)
        }
        return new URLSearchParams(seed.startsWith("?") ? seed.slice(1) : seed)
    }

    function read(key) {
        return params().get(key)
    }

    function carry(key, value) {
        const p = params()
        const held = p.get(key)
        if (value == null) {
            if (held == null) return
            p.delete(key)
        } else {
            if (held === String(value)) return
            p.set(key, value)
        }
        const qs = p.toString()
        seed = qs ? `?${qs}` : ""
        write(qs)
    }

    function here() {
        if (base != null) return base
        if (typeof location === "undefined") return ""
        return `${location.origin}${location.pathname}`
    }

    function address(overrides = {}) {
        const held = params()
        const out = new URLSearchParams()
        for (const word of Object.keys(words)) {
            if (words[word] !== SERVER) continue
            const value = held.get(word)
            if (value != null) out.set(word, value)
        }
        for (const [word, value] of Object.entries(overrides)) {
            if (value != null) out.set(word, String(value))
        }
        const qs = out.toString()
        return `${here()}${qs ? `?${qs}` : ""}`
    }

    return { read, carry, address }
}
