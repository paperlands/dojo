import { SE3, identicalPose } from "./se3.js"
import { isBeing } from './reference.js'
import { createAtom } from "../kernel/observable.js"
import { createRingBuffer } from "./ring-buffer.js"
import { Sheet } from "./sheet.js"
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

export function createPoseStore({ writable, internal, publish, changed }) {
    const cells = new WeakMap()

    function edit(frame, fn, deferred, at) {
        const cell = cells.get(frame)
        const before = cell.deref()
        if (!writable()) return deferred ? () => {} : SE3.clone(before)
        const inside = internal()
        const draft = inside ? before : SE3.clone(before)
        const proposed = fn(draft)
        const same = proposed === before || proposed === draft && identicalPose(before, draft)
        const after = same ? before : SE3.snapshot(proposed)
        if (same || cell.deref() !== before) {
            if (deferred) return () => {}
            return inside ? cell.deref() : SE3.clone(cell.deref())
        }
        const install = () => {
            const notify = cell.swapDeferred(() => after)
            changed(frame, before, after, at, inside)
            return notify
        }
        if (!inside) return publish(install, deferred, cell.deref)
        const notify = install()
        if (deferred) return notify
        notify()
        return after
    }

    return {
        has: frame => cells.has(frame),
        bind(frame, initial) {
            const cell = createAtom(SE3.snapshot(initial))
            cells.set(frame, cell)
            return Object.freeze({
                ...cell,
                swap: fn => edit(frame, fn, false),
                swapDeferred: fn => edit(frame, fn, true),
            })
        },
        land(frame, pose, at, notices) {
            const notify = edit(frame, () => pose, !!notices, at)
            if (notices) notices.push(notify)
        },
    }
}
function paperChannel(frame, opts) {
    const channel = createRingBuffer(opts.channelCapacity || 4096, { lossless: opts.lossless !== false })
    if (!opts.onPut) return channel
    const { put, putPair, drain } = channel
    channel.drain = token => opts.canDrain(token) ? drain() : []
    channel.put = event => {
        if (!opts.writable()) return false
        if (channel.closed) return true
        if (!put(event)) return false
        opts.onPut(frame, event)
        return true
    }
    channel.putPair = (first, second) => {
        if (!opts.writable()) return false
        if (channel.closed) return true
        if (!putPair(first, second)) return false
        opts.onPut(frame, first)
        opts.onPut(frame, second)
        return true
    }
    return channel
}
class Frame {
    #geometry
    #writable
    #scheduleChanged
    #reportChanged
    #error
    #notices
    #parent
    #origin
    #observation
    #cycleEpoch
    #resumeAt = 0
    #logicalBirth
    #done = false
    #compareOwed
    #suspension = null
    #midInstant = false
    #inFlight = null

    constructor(name, generator, opts) {
        const { geometry, writable, scheduleChanged } = opts
        this.#geometry = geometry
        this.#writable = writable
        this.#scheduleChanged = scheduleChanged
        this.#parent = opts.parent || null
        this.#origin = opts.origin && geometry ? SE3.snapshot(opts.origin) : opts.origin || null
        this.#logicalBirth = opts.logicalBirth ?? null
        this.id = ++_nextId
        this.name = name
        this._root = null
        this.children = new Map()
        this._basis = null
        this.generator = generator
        this.lastEventAt = null
        this.ink = createInk()
        this.awaitingFlow = null
        this.sheet = new Sheet(opts.onPaper && (() => opts.onPaper(this)))
        this.#reportChanged = opts.reportChanged
        this.mailbox = []
        this.channel = paperChannel(this, opts)
        const initial = opts.transform ?? SE3.identity()
        this.transform = geometry ? geometry.poses.bind(this, initial) : createAtom(initial)
        Object.defineProperties(this, geometry ? fixedFields : fields)
    }

    get parent() { return this.#parent }
    set parent(next) {
        if (this.#parent === next || (this.#geometry && !this.#writable())) return
        this.#parent = next
        this.#geometry?.reparented(this)
    }

    get observation() { return this.#observation }
    set observation(next) {
        if (next !== this.#observation) this._root?._readouts?.revise(this)
        this.#observation = next
    }

    get _cycleEpoch() { return this.#cycleEpoch }
    set _cycleEpoch(next) {
        if (next === this.#cycleEpoch) return
        this.#geometry?.observationChanged()
        this._root?._readouts?.revise(this.parent)
        this.#cycleEpoch = next
    }

    get origin() { return this.#origin }
    set origin(next) {
        if (this.#geometry && !this.#writable()) return
        const before = this.#origin
        this.#origin = next && this.#geometry ? SE3.snapshot(next) : next
        this.#geometry?.placed(this, before)
    }

    get error() { return this.#error }
    set error(value) {
        if (this.#error === value) return
        this.#error = value
        this.#reportChanged?.(this)
    }

    get notices() {
        if (!this.#notices) this.notices = []
        return this.#notices
    }
    set notices(value) {
        if (this.#notices === value) return
        this.#notices = value
        this.#reportChanged?.(this)
    }
    canReport() { return this.#error != null || this.#notices != null }
    get resumeAt() { return this.#resumeAt }
    set resumeAt(value) { this.#resumeAt = value; this.#scheduleChanged?.() }
    get logicalBirth() { return this.#logicalBirth }
    set logicalBirth(value) { this.#logicalBirth = value; this.#scheduleChanged?.() }
    get done() { return this.#done }
    set done(value) { this.#done = value; this.#scheduleChanged?.() }
    get suspension() { return this.#suspension }
    set suspension(value) { this.#suspension = value; this.#scheduleChanged?.() }
    get midInstant() { return this.#midInstant }
    set midInstant(value) { this.#midInstant = value; this.#scheduleChanged?.() }
    get inFlight() { return this.#inFlight }
    set inFlight(value) { this.#inFlight = value; this.#scheduleChanged?.() }
    get compareOwed() { return this.#compareOwed }
    set compareOwed(value) { this.#compareOwed = value; this.#scheduleChanged?.() }
    get sync() { return this.sheet.pending ?? {} }
}

const fields = {}
const fixedFields = {
    id: { writable: false, configurable: false },
    transform: { writable: false, configurable: false },
}
for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(Frame.prototype))) {
    if (!descriptor.get) continue
    fields[key] = { ...descriptor, enumerable: true }
    fixedFields[key] = { ...fields[key], configurable: !['parent','origin','_cycleEpoch'].includes(key) }
}

export function createFrame(name, generator, opts = {}) {
    return new Frame(name, generator, opts)
}

export { isBeing }

export const liveIn = (registry, frame) => frame != null && registry != null && registry.get(frame.id) === frame

export const isLiveBeing = (being, registry) => isBeing(being) && liveIn(registry, being)
