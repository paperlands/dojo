export function polygonSides(value, { min = 3, max = 64 } = {}) {
    if (!Number.isFinite(value)) return 0
    return Math.min(max, Math.max(min, Math.trunc(value)))
}

export function polygon(center, radius, sides, rotation = 0) {
    if (!(sides >= 1) || !Array.isArray(center)) return []
    const out = []
    for (let i = 0; i < sides; i++) {
        const a = rotation + (i / sides) * Math.PI * 2
        out.push([center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a), center[2]])
    }
    return out
}
