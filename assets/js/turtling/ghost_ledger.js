const ANCHORS = new Set(['from-here', 'from-birth'])
const VOICES = new Set(['past', 'hold', 'potential', 'peer'])
const PICK_INTENTS = new Set(['scrub', 'accept', 'inspect'])

const readPivot = (value) => {
    if (value == null) return null
    if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
        throw new TypeError('ghost pivot must be a finite 3-vector or null')
    }
    return Object.freeze([value[0], value[1], value[2]])
}

const readAnchor = (value) => {
    if (value == null) return null
    if (!ANCHORS.has(value)) throw new RangeError("ghost anchor must be 'from-here', 'from-birth' or null")
    return value
}

const defaultVoiceFor = (mode) => (mode === 'hand-hold' ? 'hold' : 'past')

const defaultPickFor = (voice) => {
    if (voice === 'past') return 'scrub'
    if (voice === 'potential') return 'accept'
    return null
}

const readVoice = (value, mode) => {
    if (value == null) return defaultVoiceFor(mode)
    if (!VOICES.has(value)) throw new RangeError("ghost voice must be 'past', 'hold', 'potential', or 'peer'")
    return value
}

const readPick = (value, voice) => {
    if (value === undefined) return defaultPickFor(voice)
    if (value === null) return null
    if (!PICK_INTENTS.has(value)) throw new RangeError("ghost pick must be 'scrub', 'accept', 'inspect', or null")
    return value
}

const readOptionalString = (value, label) => {
    if (value == null) return null
    if (typeof value !== 'string' || value.length === 0) {
        throw new TypeError(`ghost ${label} must be a non-empty string or null`)
    }
    return value
}

const readMeta = (value) => {
    if (value == null) return null
    return typeof value === 'object' ? Object.freeze({ ...value }) : value
}

export const isStillGhost = ({ mode, voice }) =>
    mode === 'hand-hold' || mode === 'previous-walk' || voice === 'potential' || voice === 'peer'

const describe = ({ epoch, ...fields }) => ({
    ...fields, pickable: false, timed: epoch.timed === true,
    fidelity: epoch.fidelity ?? null, witness: epoch.witness ?? null,
})

const readingAt = (epoch, tMs) => epoch.sample(Math.min(Math.max(tMs / 1000, epoch.t0), epoch.t1))
const stepsOf = (value, fallback) => Number.isFinite(value) ? Math.max(1, Math.min(256, Math.floor(value))) : fallback

function samplesOf(ghost, lo, hi, whole, count) {
    const { epoch } = ghost
    const samples = []
    if (lo === hi) {
        const reading = readingAt(epoch, lo)
        if (reading != null) samples.push(Object.freeze({ tMs: lo, reading }))
    } else if (epoch.runs?.length || (whole && epoch.knots?.length >= 2)) {
        for (const run of epoch.runs?.length ? epoch.runs : [epoch]) {
            const start = Math.max(lo, run.t0 * 1000)
            const end = Math.min(hi, run.t1 * 1000)
            if (end < start) continue
            const add = (tMs, reading = readingAt(run, tMs), breakBefore = false) => samples.push(Object.freeze({
                tMs, reading, breakBefore,
            }))
            const base = samples.length
            add(start, undefined, base > 0)
            if (run.visitInterior) {
                if (run.visitInterior(start, end, add) === false) {
                    samples.length = base
                    continue
                }
            } else for (const sec of run.knots) {
                const tMs = sec * 1000
                if (start < tMs && tMs < end) add(tMs)
            }
            if (end > start) add(end)
        }
    } else {
        for (let i = 0; i <= count; i++) {
            const tMs = i === count ? hi : lo + (hi - lo) * i / count
            samples.push(Object.freeze({ tMs, reading: readingAt(epoch, tMs) }))
        }
    }
    return Object.freeze(samples)
}

export function createGhostLedger({ now = () => undefined, onError } = {}) {
    const byId = new Map()
    const watchers = new Set()
    let seq = 0
    let revision = 0

    let depth = 0
    let delivered = 0

    function flush() {
        if (depth || delivered === revision) return
        const failures = []
        depth++
        try {
            while (delivered !== revision) {
                delivered = revision
                for (const listen of [...watchers]) {
                    if (!watchers.has(listen)) continue
                    try { listen(delivered) } catch (error) { failures.push(error) }
                }
            }
        } finally { depth-- }
        if (failures.length) {
            const error = failures.length === 1 ? failures[0] : new AggregateError(failures, 'ghost observers failed')
            if (!onError) throw error
            onError(error)
        }
    }

    function changed() {
        revision++
        flush()
    }

    const current = (id, from) => {
        const g = byId.get(id)
        return from == null || (g?.group === null && g.mode === from) ? g : null
    }
    const remove = matches => {
        let count = 0
        for (const [id, ghost] of byId) {
            if (!matches(ghost)) continue
            byId.delete(id)
            count++
        }
        if (count) changed()
        return count
    }

    function* entries(id) {
        if (id == null) yield* byId.values()
        else if (byId.has(id)) yield byId.get(id)
    }

    return {
        batch(fn, deliver) {
            depth++
            try { return fn() } finally {
                depth--
                if (!depth && delivered !== revision) deliver(flush)
            }
        },
        get revision() {
            return revision
        },
        watch(fn) {
            if (typeof fn !== 'function') throw new TypeError('ghost watch requires a function')
            const listen = revision => fn(revision)
            watchers.add(listen)
            return () => watchers.delete(listen)
        },
        add(spec) {
            if (!spec || !spec.epoch || typeof spec.epoch.sample !== 'function') {
                throw new TypeError('ghost requires an epoch with sample(tSec)')
            }
            if (!Number.isFinite(spec.epoch.t0) || !Number.isFinite(spec.epoch.t1)) {
                throw new RangeError('ghost epoch requires finite t0 and t1')
            }
            const t0Ms = spec.t0Ms ?? spec.epoch.t0 * 1000
            const t1Ms = spec.t1Ms ?? spec.epoch.t1 * 1000
            if (!Number.isFinite(t0Ms) || !Number.isFinite(t1Ms) || !(t1Ms >= t0Ms)) {
                throw new RangeError('ghost requires finite t1Ms >= t0Ms')
            }
            const mode = spec.mode ?? 'detached'
            const pivot = readPivot(spec.pivot)
            const anchor = readAnchor(spec.anchor)
            const voice = readVoice(spec.voice, mode)
            const pick = readPick(spec.pick, voice)
            const group = readOptionalString(spec.group, 'group')
            const tint = readOptionalString(spec.tint, 'tint')
            const meta = readMeta(spec.meta)
            const id = ++seq
            byId.set(id, {
                id,
                subjectFrameId: spec.subjectFrameId ?? null,
                subjectRetired: spec.subjectRetired === true,
                mode,
                voice,
                group,
                tint,
                pick,
                meta,
                origin: spec.origin ?? spec.epoch.witness?.origin ?? 'detached',
                systemLabel: spec.systemLabel ?? null,
                t0Ms,
                t1Ms,
                basisSampleKind: spec.basisSampleKind ?? null,
                pivot,
                anchor,
                epoch: spec.epoch,
            })
            changed()
            return id
        },
        has(id) {
            return byId.has(id)
        },
        get size() {
            return byId.size
        },
        get ungroupedSize() {
            let count = 0
            for (const ghost of byId.values()) {
                if (ghost.group === null) count += 1
            }
            return count
        },
        ungrouped() {
            const out = []
            for (const ghost of byId.values()) {
                if (ghost.group === null) out.push(Object.freeze(describe(ghost)))
            }
            return Object.freeze(out)
        },
        clearUngrouped(mode = null) {
            return remove(g => g.group === null && (mode == null || g.mode === mode))
        },
        byGroup(group) {
            if (group == null) return Object.freeze([])
            const ids = []
            for (const ghost of byId.values()) {
                if (ghost.group === group) ids.push(ghost.id)
            }
            return Object.freeze(ids)
        },
        hasGroup(group) {
            if (group == null) return false
            for (const ghost of byId.values()) {
                if (ghost.group === group) return true
            }
            return false
        },
        removeGroup(group) {
            return group == null ? 0 : remove(g => g.group === group)
        },
        observe(id, tMs = now(), side = 'at') {
            if (!Number.isFinite(tMs)) return null
            return byId.get(id)?.epoch.observe?.(tMs / 1000, side) ?? null
        },
        sample(tMs = now(), id = null) {
            if (!Number.isFinite(tMs)) return Object.freeze([])
            const out = []
            for (const ghost of entries(id)) {
                if (tMs < ghost.t0Ms || tMs > ghost.t1Ms) continue
                const reading = readingAt(ghost.epoch, tMs)
                if (reading != null) out.push(Object.freeze({ ...describe(ghost), reading }))
            }
            return Object.freeze(out)
        },
        sampleSpan(tStartMs, tEndMs, { steps = 24, stillSteps = null, id = null } = {}) {
            if (!Number.isFinite(tStartMs) || !Number.isFinite(tEndMs) || tEndMs < tStartMs) return Object.freeze([])
            const count = stepsOf(steps, 24)
            const out = []
            for (const ghost of entries(id)) {
                const whole = isStillGhost(ghost) && !(id != null && tStartMs === tEndMs)
                const lo = whole ? ghost.t0Ms : Math.max(tStartMs, ghost.t0Ms)
                const hi = whole ? ghost.t1Ms : Math.min(tEndMs, ghost.t1Ms)
                if (hi < lo) continue
                const samples = samplesOf(ghost, lo, hi, whole, whole ? stepsOf(stillSteps, count) : count)
                if (samples.length) out.push(Object.freeze({ ...describe(ghost), turn: ghost.epoch.turn ?? null, samples }))
            }
            return Object.freeze(out)
        },
        prune(floor) {
            if (Number.isFinite(floor)) remove(g => !isStillGhost(g) && floor > g.t1Ms)
        },
        dismiss(id, from) {
            if (!current(id, from)) return false
            byId.delete(id)
            changed()
            return true
        },
        freeze(id, patch = {}, from) {
            const ghost = current(id, from)
            if (!ghost) return false
            const nextMode = patch.mode != null ? patch.mode : ghost.mode
            let nextVoice = ghost.voice
            if (patch.voice !== undefined) {
                nextVoice = readVoice(patch.voice, nextMode)
            } else if (patch.mode === 'previous-walk' && ghost.voice === 'hold') {
                nextVoice = 'past'
            }
            let nextPick = ghost.pick
            if (patch.pick !== undefined) {
                nextPick = readPick(patch.pick, nextVoice)
            } else if (nextVoice !== ghost.voice) {
                nextPick = defaultPickFor(nextVoice)
            }
            const nextGroup = patch.group !== undefined ? readOptionalString(patch.group, 'group') : ghost.group
            const nextTint = patch.tint !== undefined ? readOptionalString(patch.tint, 'tint') : ghost.tint
            const nextMeta = patch.meta !== undefined ? readMeta(patch.meta) : ghost.meta

            ghost.mode = nextMode
            ghost.voice = nextVoice
            ghost.pick = nextPick
            ghost.group = nextGroup
            ghost.tint = nextTint
            ghost.meta = nextMeta
            if (patch.epoch != null) {
                ghost.epoch = patch.epoch
                ghost.t0Ms = patch.epoch.t0 * 1000
                ghost.t1Ms = patch.epoch.t1 * 1000
            }
            if (patch.mode === 'previous-walk') {
                ghost.subjectFrameId = null
                ghost.subjectRetired = false
            }
            changed()
            return true
        },
        clear() {
            if (byId.size === 0) return
            byId.clear()
            changed()
        },
        range(filter = null) {
            let t0Ms = Infinity
            let t1Ms = -Infinity
            for (const ghost of byId.values()) {
                if (filter != null && typeof filter === 'object') {
                    if (ghost.mode !== filter.mode || ghost.group !== filter.group) continue
                } else if (filter != null && ghost.mode !== filter && ghost.voice !== filter && ghost.group !== filter) continue
                if (ghost.t0Ms < t0Ms) t0Ms = ghost.t0Ms
                if (ghost.t1Ms > t1Ms) t1Ms = ghost.t1Ms
            }
            return t0Ms <= t1Ms ? Object.freeze({ t0Ms, t1Ms }) : null
        },
        retireSubjects(ids) {
            const gone = ids instanceof Set ? ids : new Set(ids)
            let flipped = 0
            for (const ghost of byId.values()) {
                if (ghost.subjectFrameId == null || !gone.has(ghost.subjectFrameId)) continue
                if (ghost.subjectRetired) continue
                ghost.subjectRetired = true
                flipped += 1
            }
            if (flipped > 0) changed()
        },
    }
}
