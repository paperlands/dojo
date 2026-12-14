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

const isStill = (ghost) =>
    ghost.mode === 'hand-hold' ||
    ghost.mode === 'previous-walk' ||
    ghost.voice === 'potential' ||
    ghost.voice === 'peer'

const sampleAt = (ghost, tMs) => {
    const tSec = Math.min(Math.max(tMs / 1000, ghost.epoch.t0), ghost.epoch.t1)
    return Object.freeze({ tMs, reading: ghost.epoch.sample(tSec) })
}

export function createGhostLedger() {
    const byId = new Map()
    const watchers = new Set()
    let seq = 0
    let revision = 0

    const changed = () => {
        revision += 1
        for (const fn of [...watchers]) fn(revision)
    }

    const active = (tMs) => {
        const out = []
        for (const ghost of byId.values()) {
            if (tMs < ghost.t0Ms || tMs > ghost.t1Ms) continue
            out.push(Object.freeze({
                id: ghost.id,
                subjectFrameId: ghost.subjectFrameId,
                subjectRetired: ghost.subjectRetired,
                pickable: false,
                mode: ghost.mode,
                voice: ghost.voice,
                group: ghost.group,
                tint: ghost.tint,
                pick: ghost.pick,
                meta: ghost.meta,
                origin: ghost.origin,
                systemLabel: ghost.systemLabel,
                t0Ms: ghost.t0Ms,
                t1Ms: ghost.t1Ms,
                basisSampleKind: ghost.basisSampleKind,
                timed: ghost.epoch.timed === true,
                pivot: ghost.pivot,
                anchor: ghost.anchor,
                reading: ghost.epoch.sample(Math.min(Math.max(tMs / 1000, ghost.epoch.t0), ghost.epoch.t1)),
                witness: ghost.epoch.witness ?? null,
            }))
        }
        return Object.freeze(out)
    }

    return {
        get revision() {
            return revision
        },
        watch(fn) {
            if (typeof fn !== 'function') throw new TypeError('ghost watch requires a function')
            watchers.add(fn)
            return () => {
                watchers.delete(fn)
            }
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
        clearUngrouped(mode = null) {
            let removed = 0
            for (const [id, ghost] of byId) {
                if (ghost.group !== null || (mode != null && ghost.mode !== mode)) continue
                byId.delete(id)
                removed += 1
            }
            if (removed > 0) changed()
            return removed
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
            if (group == null) return 0
            let removed = 0
            for (const [id, ghost] of byId) {
                if (ghost.group !== group) continue
                byId.delete(id)
                removed += 1
            }
            if (removed > 0) changed()
            return removed
        },
        sample(tMs) {
            if (!Number.isFinite(tMs)) return Object.freeze([])
            return active(tMs)
        },
        sampleSpan(tStartMs, tEndMs, { steps = 24, stillSteps = null, id = null } = {}) {
            if (!Number.isFinite(tStartMs) || !Number.isFinite(tEndMs) || tEndMs < tStartMs) {
                return Object.freeze([])
            }
            const n = Number.isFinite(steps) ? Math.max(1, Math.min(256, Math.floor(steps))) : 24
            const out = []
            for (const ghost of byId.values()) {
                if (id != null && ghost.id !== id) continue
                const still = isStill(ghost)
                const pointQuery = id != null && tStartMs === tEndMs
                const lo = still && !pointQuery ? ghost.t0Ms : Math.max(tStartMs, ghost.t0Ms)
                const hi = still && !pointQuery ? ghost.t1Ms : Math.min(tEndMs, ghost.t1Ms)
                if (hi < lo) continue
                const samples = []
                if (hi === lo) {
                    samples.push(sampleAt(ghost, lo))
                } else if (still && !pointQuery && Array.isArray(ghost.epoch.runs) && ghost.epoch.runs.length > 0) {
                    for (let r = 0; r < ghost.epoch.runs.length; r++) {
                        const run = ghost.epoch.runs[r]
                        for (let i = 0; i < run.knots.length; i++) {
                            const kMs = run.knots[i] * 1000
                            if (!Number.isFinite(kMs)) continue
                            const tMs = Math.min(Math.max(kMs, lo), hi)
                            samples.push(Object.freeze({
                                tMs,
                                reading: run.sample(tMs / 1000),
                                breakBefore: r > 0 && i === 0,
                            }))
                        }
                    }
                } else if (still && !pointQuery && Array.isArray(ghost.epoch.knots) && ghost.epoch.knots.length >= 2) {
                    for (let i = 0; i < ghost.epoch.knots.length; i++) {
                        const kMs = ghost.epoch.knots[i] * 1000
                        if (!Number.isFinite(kMs)) continue
                        samples.push(sampleAt(ghost, Math.min(Math.max(kMs, lo), hi)))
                    }
                } else {
                    const count = still && Number.isFinite(stillSteps)
                        ? Math.max(1, Math.min(256, Math.floor(stillSteps)))
                        : n
                    for (let i = 0; i <= count; i++) samples.push(sampleAt(ghost, lo + ((hi - lo) * i) / count))
                }
                if (!samples.length) continue
                out.push(Object.freeze({
                    id: ghost.id,
                    subjectFrameId: ghost.subjectFrameId,
                    subjectRetired: ghost.subjectRetired,
                    pickable: false,
                    mode: ghost.mode,
                    voice: ghost.voice,
                    group: ghost.group,
                    tint: ghost.tint,
                    pick: ghost.pick,
                    meta: ghost.meta,
                    origin: ghost.origin,
                    systemLabel: ghost.systemLabel,
                    t0Ms: ghost.t0Ms,
                    t1Ms: ghost.t1Ms,
                    basisSampleKind: ghost.basisSampleKind,
                    timed: ghost.epoch.timed === true,
                    pivot: ghost.pivot,
                    anchor: ghost.anchor,
                    turn: ghost.epoch.turn ?? null,
                    witness: ghost.epoch.witness ?? null,
                    samples: Object.freeze(samples),
                }))
            }
            return Object.freeze(out)
        },
        prune(tMs) {
            if (!Number.isFinite(tMs)) return
            let removed = 0
            for (const [id, ghost] of byId) {
                if (isStill(ghost)) continue
                if (tMs > ghost.t1Ms) {
                    byId.delete(id)
                    removed += 1
                }
            }
            if (removed > 0) changed()
        },
        dismiss(id) {
            if (!byId.delete(id)) return false
            changed()
            return true
        },
        freeze(id, patch = {}) {
            const ghost = byId.get(id)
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
                if (filter != null && ghost.mode !== filter && ghost.voice !== filter && ghost.group !== filter) continue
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
