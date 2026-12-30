export const CANONICAL_ALIAS = Object.freeze(Object.assign(Object.create(null), {
    beColour: "color",
    becolour: "color",
    colour: "color",
    pitch: "dive",
    forward: "fw",
    fd: "fw",
    right: "rt",
    left: "lt",
    jump: "jmp",
    jumpto: "jmpto",
    turnspeed: "turnSpeed",
    hd: "hide",
    repeat: "loop",
}))

export function canonicalCommandName(specOrName) {
    const raw = typeof specOrName === "string"
        ? specOrName
        : specOrName?.names?.[0] ?? ""
    const lower = raw.toLowerCase()
    return (Object.hasOwn(CANONICAL_ALIAS, raw) ? CANONICAL_ALIAS[raw] : null)
        ?? (Object.hasOwn(CANONICAL_ALIAS, lower) ? CANONICAL_ALIAS[lower] : null)
        ?? raw
}

export const LINEAR_COMMANDS = new Set(["fw", "jmp"])
export const TURN_COMMANDS = new Set(["rt", "lt", "yaw"])

export const cleanNumber = (n) => {
    if (!Number.isFinite(n)) return 0
    const v = Math.abs(n) < 1e-9 ? 0 : n
    return Number(v.toFixed(2))
}

export const emptyRhythm = Object.freeze({ step: null, turn: null, turnCmd: null })

export function advanceRhythm(rhythm, text) {
    const match = /^\s*([A-Za-z_][\w-]*)\s+(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:#.*)?$/.exec(text)
    if (!match) return rhythm
    const cmd = canonicalCommandName(match[1]).toLowerCase()
    if (LINEAR_COMMANDS.has(cmd)) return Object.freeze({ ...rhythm, step: cleanNumber(Number(match[2])) })
    if (TURN_COMMANDS.has(cmd)) return Object.freeze({ ...rhythm, turn: cleanNumber(Number(match[2])), turnCmd: cmd })
    return rhythm
}

export function appendRhythm(left, right) {
    if (right === emptyRhythm) return left
    if (left === emptyRhythm) return right
    return Object.freeze({
        step: right.step ?? left.step,
        turn: right.turn ?? left.turn,
        turnCmd: right.turnCmd ?? left.turnCmd,
    })
}
