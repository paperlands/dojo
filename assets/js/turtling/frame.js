import { SE3 } from "./se3.js"
import { createAtom } from "../kernel/observable.js"
import { createRingBuffer } from "./ring-buffer.js"
import { createInk } from "./ledger.js"

function frameHealth(frame) {
    if (frame.error || frame.unresolved) return 'faulted'
    if (frame.executionTruncated || frame.batch?.truncated || frame.actorState?.truncated) return 'truncated'
    return 'healthy'
}

export const frameExtent = frame => frameHealth(frame) === 'faulted' ? 'faulted' : frame.done ? 'sealed' : 'open'

export function* ownedFrames(frame) {
    yield* frame.children?.values() ?? []
    for (const record of frame.installations?.values() ?? []) yield record.frame
}

export function subtreeHealthy(frame) {
    if (!frame || frameHealth(frame) !== 'healthy') return false
    for (const child of ownedFrames(frame)) if (!subtreeHealthy(child)) return false
    return true
}

export function frameAt(root, path) {
    if (!Array.isArray(path)) return null
    let frame = root
    for (const key of path) {
        if (typeof key !== 'string') return null
        frame = frame?.children.get(key)
        if (!frame) return null
    }
    return frame ?? null
}

let _nextId = 0

export function createFrame(name, generator, opts = {}) {
    return {
        id: ++_nextId,
        name,

        parent: opts.parent || null,
        _root: null,
        children: new Map(),

        origin: opts.origin || null,
        transform: createAtom(opts.transform || SE3.identity()),

        _worldCache: null,
        _worldDirty: true,

        generator,
        resumeAt: 0,
        logicalBirth: opts.logicalBirth ?? null,
        lastEventAt: null,
        done: false,

        ink: createInk(),

        suspension: null,

        midInstant: false,
        inFlight: null,
        awaitingFlow: null,

        channel: createRingBuffer(opts.channelCapacity || 4096, { lossless: opts.lossless !== false }),
        sync: {},

        notices: [],
        mailbox: [],
    }
}

export const isBeing = (value) => value != null && typeof value === 'object' &&
    typeof value.id === 'number' && value.transform != null && value.children != null &&

    value.installation !== true

export const liveIn = (registry, frame) => frame != null && registry != null && registry.get(frame.id) === frame

export const isLiveBeing = (being, registry) => isBeing(being) && liveIn(registry, being)
