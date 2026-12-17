export const MOODS = Object.freeze(["rest", "waking", "ignite", "settle"])

export function moodOf({ keptLocal = 0, landing = false, settling = false } = {}) {
    if (landing) return "ignite"
    if (settling) return "settle"
    return keptLocal > 0 ? "waking" : "rest"
}

export function rigOf(mood) {
    switch (mood) {
        case "waking":
            return { "--sun-size": "300px", "--river-wash": "12%" }
        case "ignite":
            return { "--sun-size": "400px", "--river-wash": "16%" }
        case "settle":
            return { "--sun-size": "330px", "--river-wash": "9%" }
        default:
            return { "--sun-size": "340px", "--river-wash": "7%" }
    }
}

export function paintSky(root, mood) {
    root.dataset.mood = mood
    for (const [prop, value] of Object.entries(rigOf(mood))) {
        root.style.setProperty(prop, value)
    }
}

export function shadeOf(t) {
    const d = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0))
    return { dim: 1 - 0.45 * d }
}

export function nearness(dx, pitch) {
    if (!Number.isFinite(dx) || !Number.isFinite(pitch) || pitch <= 0) return 0
    return Math.min(1, Math.max(0, 1 - Math.abs(dx) / pitch))
}
