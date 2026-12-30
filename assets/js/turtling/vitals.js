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

const progressByWait = new WeakMap()

function measure(scheduler, seat) {
    let commands = 0, ambients = 0, run = null
    function seeRun(frame) {
        if (frame.run != null && (run == null || frame.run > run)) run = frame.run
    }
    function count(frame) {
        commands += commandsOf(frame)
        if (frame !== scheduler.root && !frame.done) ambients++
    }
    function walk(frame) {
        count(frame)
        for (const child of frame.children?.values() ?? []) walk(child)
    }
    if (seat === scheduler.root) {
        for (const top of seat.children.values()) seeRun(top)
        for (const frame of scheduler.registry.values()) count(frame)
    } else {
        seeRun(seat)
        walk(seat)
    }
    return { commands, ambients, run }
}

export function worldProgress(scheduler, seats = null) {
    if (!scheduler) return { phase: 'settled', lines: 0, commands: 0, ambients: 0, run: null }

    const { root, waitProof } = scheduler
    let cache = waitProof && progressByWait.get(waitProof)
    if (waitProof && !cache) progressByWait.set(waitProof, cache = new Map())
    const lines = scheduler.stock?.resident ?? 0
    let commands = 0, ambients = 0, run = null
    function include(seat) {
        let counts = cache?.get(seat)
        if (!counts) {
            counts = measure(scheduler, seat)
            cache?.set(seat, counts)
        }
        commands += counts.commands
        ambients += counts.ambients
        if (counts.run != null && (run == null || counts.run > run)) run = counts.run
    }
    if (seats == null) include(root)
    else for (const key of seats) {
        const seat = root?.children?.get(key)
        if (seat) include(seat)
    }
    const phase = (seats == null && scheduler.building || ambients > 0) ? 'building' : 'settled'
    return { phase, lines, commands, ambients, run }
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
