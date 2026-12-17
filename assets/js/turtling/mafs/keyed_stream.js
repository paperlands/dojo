export function keyedSeed(...parts) {

    let h = 2166136261 >>> 0
    for (const part of parts) {
        const text = String(part ?? '')
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i)
            h = Math.imul(h, 16777619)
        }
        h ^= 0x1f
        h = Math.imul(h, 16777619)
    }
    return h >>> 0
}

export function keyedStream(seed) {
    let state = seed >>> 0
    return function next() {
        state = (state + 0x6D2B79F5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}
