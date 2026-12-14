import { matchPattern } from "./match.js"
import { resolveAddress } from "./focus.js"
import { commandsOf } from "./scheduler.js"

function findFrame(scheduler, ref) {
    const address = resolveAddress(scheduler, ref)
    if (address == null) return null
    if (address === scheduler.root?.address) return scheduler.root
    for (const frame of scheduler.registry.values()) {
        if (frame.address === address) return frame
    }
    return null
}

export function frameVitals(scheduler, name) {
    if (!scheduler) return null
    const frame = findFrame(scheduler, name)
    if (!frame) return null
    return {
        name: frame.name,
        address: frame.address ?? frame.name,
        elapsed: frame.elapsedTime ?? 0,
        commands: commandsOf(frame),
        letters: frame.mailbox?.length ?? 0,
        kin: frame.children?.size ?? 0,
        error: frame.error?.message ?? frame.error ?? null,
    }
}

export function worldProgress(scheduler, seats = null) {
    if (!scheduler) return { phase: 'settled', lines: 0, commands: 0, ambients: 0, run: null }

    const lines = scheduler.stock?.resident ?? 0
    let commands = 0
    let ambients = 0
    let run = null
    const seeRun = (seat) => {
        if (seat.run != null && (run == null || seat.run > run)) run = seat.run
    }
    const count = (frame) => {
        commands += commandsOf(frame)

        if (frame !== scheduler.root && !frame.done) ambients++
    }

    if (seats == null) {
        for (const seat of scheduler.root.children.values()) seeRun(seat)
        for (const frame of scheduler.registry.values()) count(frame)

        const phase = (scheduler.building || ambients > 0) ? 'building' : 'settled'
        return { phase, lines, commands, ambients, run }
    }

    for (const seat of seats) {
        const top = scheduler.root?.children?.get(seat)
        if (!top) continue
        seeRun(top)
        walkFrame(top, count)
    }

    return { phase: ambients > 0 ? 'building' : 'settled', lines, commands, ambients, run }
}

function walkFrame(frame, fn) {
    fn(frame)
    for (const child of frame.children?.values() ?? []) walkFrame(child, fn)
}

export function livingFamily(scheduler, pattern) {
    if (!scheduler || !pattern) return []
    const names = []
    for (const frame of scheduler.registry.values()) {
        if (frame === scheduler.root) continue
        if (typeof frame.name !== "string") continue
        if (matchPattern(pattern, frame.name) !== null) names.push(frame.name)
    }
    return names
}
