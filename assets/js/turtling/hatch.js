export const BEAT = {

    "first-light": 500,

    alive: 500,

    settled: 500,
}

export const NOTHING = { owed: false, reason: null }

export function hatchVerdict({ now, present, mine, walking, changedAt, lastHatchAt, firstDrawAt }) {
    if (!present || mine === false) return NOTHING

    if (changedAt <= lastHatchAt) return NOTHING
    const beat = !lastHatchAt ? "first-light" : walking ? "alive" : "settled"

    const since = beat === "settled"
        ? Math.max(firstDrawAt, changedAt)
        : Math.max(lastHatchAt, firstDrawAt, walking ? changedAt : 0)
    return { owed: true, reason: now - since >= BEAT[beat] ? beat : null }
}
