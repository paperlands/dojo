import { formatReading as number, procession, REEL_SIZE, singleReading } from './series-reading.js'

export const visibleVisit = held => held?.probe ?? held

export function skippedBlocks(spec) {
    const guards = new Map()
    for (const test of spec.tests ?? []) {
        if (!guards.get(test.line)?.condition) guards.set(test.line, test)
    }
    return [...guards.values()].filter(test => !test.condition)
}

export function stepLine(held) {
    const shown = visibleVisit(held)
    if (!shown || shown.stale || shown.reading?.preview) return null
    const line = shown.action?.line ?? shown.callLine
    if (line == null) return null
    return skippedBlocks(shown).some(t => line > t.line && line < t.endLine) ? null : line
}

export function overviewRoom(held, preview) {
    if (!held?.samples || held.visitIndex !== null || held.watching || held.following) return null
    const series = new Set()
    for (const { line, values } of held.effects ?? [])
        if (line !== held.line && values.length > REEL_SIZE && !singleReading(values)) series.add(line)
    if (series.size < 2) return null
    const room = new Map()
    for (let i = 0; i < Math.min(REEL_SIZE, held.samples.length); i++) {
        const visit = preview(i)
        if (!visit) return null
        for (const [line, text] of effectLines(visit)) {
            if (line !== held.line && text.length > (room.get(line)?.length ?? 0)) room.set(line, text)
        }
    }
    return { series, room }
}

export function witnessLines(held, links) {
    const uses = []
    const effects = effectLines(visibleVisit(held), links, uses)
    const reserve = held.overview?.room ?? (held.probe && held.visitIndex == null ? effectLines(held) : null)
    if (held.overview && !held.probe)
        for (const line of held.overview.series) effects.delete(line)
    if (reserve) for (const line of reserve.keys()) if (!effects.has(line)) effects.set(line, "")
    return { effects, reserve, uses }
}

function effectLines(spec, links, uses) {
    const effects = new Map()
    for (const test of spec.tests ?? []) {
        const variable = !test.termsTruncated && test.terms?.find(t => t.write)
        const input = variable && Number.isSafeInteger(variable.value)
            ? variable.write.name + " = " + number(variable.value) + " · " : ""
        const word = input + test.condition
        effects.set(test.line, effects.has(test.line) ? effects.get(test.line) + " · " + word : word)
    }
    if (spec.action?.kind === "back" && spec.action.resume == null) effects.set(spec.action.line, "back")
    for (const start of spec.starts ?? []) effects.set(start.line, procession(start.values))
    if (spec.route) {
        const { line, lengths } = spec.route
        const path = lengths.slice(-4).map(number)
        while (path.length > 1 && path.join(" › ").length > 21) path.shift()
        effects.set(line, (lengths.length > path.length ? "… › " : "") + path.join(" › "))
    }
    for (const { line, from, values, reads, received } of spec.effects ?? []) {
        if (line === spec.line && spec.visitCount === 1 && values.length === 1 && values[0] === spec.value) continue
        if (uses && reads) uses.push(...reads)
        if (typeof values[0] === "boolean") {
            if (!effects.has(line)) effects.set(line, procession(values))
            continue
        }
        if (line === spec.route?.line || reads?.some(read => read.argument) ||
            links?.some(link => link.from === from)) continue
        const result = procession(values) + (received == null ? "" : " → " + number(received))
        effects.set(line, effects.has(line) ? effects.get(line) + ", " + result : "→ " + result)
    }
    return effects
}

