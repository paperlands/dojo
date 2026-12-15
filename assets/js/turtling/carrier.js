const CHUNK_GUARD_MS = 1e-9
const COVER_GUARD_SEC = 1e-12

const freezePose = (pose) => Object.freeze([pose.position[0], pose.position[1], pose.position[2]])
const refusal = (reason) => Object.freeze({ ok: false, reason })

const MODEL_OPS = Object.freeze([
    'createSystem',
    'seedKnot',
    'knotFromReading',
    'retimeKnot',
    'integrate',
    'toFlow',
    'applyIntervention',
])

const isModel = (model) => model != null &&
    typeof model.method === 'string' &&
    MODEL_OPS.every(op => typeof model[op] === 'function')

export function createCarrierStore({ host, ghosts = null, defaultModel = null } = {}) {
    if (!host) throw new TypeError('createCarrierStore requires a host')
    const carriers = new Map()

    const entryOf = (frame) => {
        const token = host.tokenOf(frame)
        return token == null ? null : (carriers.get(token) ?? null)
    }

    const witnessOf = (entry) => Object.freeze({
        frameId: entry.frameId,
        runIncarnation: entry.runIncarnation,
        boundAtMs: entry.boundAtMs,
        chunkSec: entry.chunkSec,
        stepSec: entry.stepSec,
        chunkIndex: entry.chunkIndex,
        method: entry.model.method,
        system: entry.system,
        knot: entry.knot,
        lastEpochWitness: entry.epoch ? entry.epoch.witness : null,
    })

    const witness = (frame) => {
        const entry = entryOf(frame)
        return entry ? witnessOf(entry) : null
    }

    const launchChunk = (entry, t0Ms) => {
        const alignedChunkMs = Math.max(
            entry.stepSec,
            Math.floor((entry.chunkSec + 1e-12) / entry.stepSec) * entry.stepSec,
        ) * 1000
        const endMs = Math.min(t0Ms + alignedChunkMs, entry.untilMs)
        if (!(endMs > t0Ms + CHUNK_GUARD_MS)) {
            entry.flow = null
            return false
        }
        const knot = entry.model.retimeKnot(entry.knot, t0Ms / 1000)
        const horizonSec = (endMs - t0Ms) / 1000
        const epoch = entry.model.integrate({ knot, system: entry.system, horizonSec, stepSec: entry.stepSec })
        const flow = entry.model.toFlow({
            epoch,
            pivot: entry.pivot,
            t0: t0Ms,
            t1: endMs,
            target: entry.frame,
            owner: entry.owner,
            draw: entry.draw,
        })
        host.launch(flow)
        entry.epoch = epoch
        entry.flow = flow
        return true
    }

    const bind = (frame, {
        model = defaultModel,
        system,
        owner = frame,
        at,
        chunkSec = 0.25,
        stepSec = 0.005,
        untilMs = Infinity,
        draw = false,
        ...spec
    } = {}) => {
        if (entryOf(frame)) return refusal('already-bound')
        const fault = host.bindError(frame, owner)
        if (fault) return refusal(fault)
        if (!isModel(model)) return refusal('invalid-spec')
        if (!Number.isFinite(chunkSec) || chunkSec <= 0) return refusal('invalid-spec')
        if (!Number.isFinite(stepSec) || stepSec <= 0) return refusal('invalid-spec')
        if (untilMs !== Infinity && !Number.isFinite(untilMs)) return refusal('invalid-spec')
        if (at !== undefined && (!Number.isFinite(at) || at < 0)) return refusal('invalid-spec')
        const boundAtMs = at !== undefined ? at : host.now()
        if (!Number.isFinite(boundAtMs) || boundAtMs > untilMs) return refusal('invalid-spec')
        let systemBound
        let seed
        let pose
        try {
            systemBound = model.createSystem(system)
            pose = host.poseOf(frame)
            seed = model.seedKnot({ tSec: boundAtMs / 1000, pose, spec })
        } catch {
            return refusal('invalid-spec')
        }
        const entry = {
            frame,
            token: host.tokenOf(frame),
            frameId: host.frameIdOf(frame),
            runIncarnation: host.incarnationOf(frame),
            ownerId: host.frameIdOf(owner),
            owner,
            model,
            system: systemBound,
            knot: seed,
            pivot: freezePose(pose),
            boundAtMs,
            chunkSec,
            stepSec,
            untilMs,
            draw,
            chunkIndex: 0,
            epoch: null,
            flow: null,
        }
        carriers.set(entry.token, entry)
        if (!launchChunk(entry, boundAtMs)) {
            carriers.delete(entry.token)
            return refusal('empty-horizon')
        }
        return Object.freeze({ ok: true, carrier: witnessOf(entry) })
    }

    const unbind = (frame, opts = null) => {
        const entry = entryOf(frame)
        if (!entry) return false
        carriers.delete(entry.token)
        if (entry.flow) host.stop(entry.frame, entry.flow, opts?.cancel === true)
        return true
    }

    const retire = (ids) => {
        const gone = ids instanceof Set ? ids : new Set(ids)
        for (const [token, entry] of carriers) {
            if (gone.has(entry.frameId)) carriers.delete(token)
            else if (gone.has(entry.ownerId)) unbind(entry.frame)
        }
    }

    const has = (frame) => entryOf(frame) != null

    const onChunkClosed = (frame, flow, frontierMs) => {
        const entry = entryOf(frame)
        if (!entry || entry.flow !== flow) return false
        entry.knot = entry.epoch.end
        entry.flow = null
        const nextT0Ms = Number.isFinite(frontierMs) ? frontierMs : flow.t1
        entry.chunkIndex += 1
        if (nextT0Ms + CHUNK_GUARD_MS >= entry.untilMs) return false
        return launchChunk(entry, nextT0Ms)
    }

    const admitIntervention = (frame, { basis, intervention, ghostHorizonSec = 3.13, ghostMode = 'restarted-control' } = {}) => {
        const entry = entryOf(frame)
        if (!entry) return refusal('not-carried')
        const verdict = host.validateBasis(basis)
        if (!verdict.valid) return refusal(verdict.reason ?? 'stale-basis')
        if (basis.frameId !== host.frameIdOf(frame)) return refusal('frame-mismatch')
        if (ghostMode !== 'restarted-control' && ghostMode !== 'retained-suffix') {
            return refusal('invalid-ghost-mode')
        }
        if (!Number.isFinite(ghostHorizonSec) || ghostHorizonSec <= 0) {
            return refusal('invalid-ghost-horizon')
        }
        const peek = host.peek(frame, basis.landedT)
        if (!peek.ok) return refusal(peek.reason)
        const cutSec = basis.landedT / 1000
        let baseKnot
        let applied
        try {
            baseKnot = entry.model.knotFromReading({ tSec: cutSec, reading: peek.reading })
            applied = entry.model.applyIntervention({ knot: baseKnot, system: entry.system, intervention })
        } catch {
            return refusal('invalid-intervention')
        }
        const oldEpoch = entry.epoch
        const oldSystem = entry.system
        if (ghostMode === 'retained-suffix') {
            if (!(oldEpoch.t0 <= cutSec + COVER_GUARD_SEC &&
                oldEpoch.t1 + COVER_GUARD_SEC >= cutSec + ghostHorizonSec)) {
                return refusal('suffix-horizon-exceeded')
            }
        }
        host.cut(frame, basis.landedT)

        let ghostId = null
        if (ghosts) {
            const ghostEpoch = ghostMode === 'retained-suffix'
                ? oldEpoch.restrict(cutSec)
                : entry.model.integrate({
                    knot: baseKnot,
                    system: oldSystem,
                    horizonSec: ghostHorizonSec,
                    stepSec: entry.stepSec,
                })
            ghostId = ghosts.add({
                subjectFrameId: entry.frameId,
                subjectRetired: false,
                mode: ghostMode,
                origin: ghostEpoch.witness.origin,
                systemLabel: oldSystem.label ?? oldSystem.kind,
                t0Ms: cutSec * 1000,
                t1Ms: (cutSec + ghostHorizonSec) * 1000,
                basisSampleKind: applied.basisSampleKind,
                pivot: entry.pivot,
                anchor: 'from-here',
                epoch: ghostEpoch,
            })
        }

        entry.system = applied.system
        entry.knot = applied.knot
        entry.chunkIndex = 0
        entry.flow = null
        if (basis.landedT + CHUNK_GUARD_MS < entry.untilMs) {
            launchChunk(entry, basis.landedT)
        }
        return Object.freeze({
            ok: true,
            exchange: applied.exchange,
            basisSampleKind: applied.basisSampleKind,
            ghostId,
            carrier: witnessOf(entry),
        })
    }

    return {
        bind,
        unbind,
        retire,
        has,
        onChunkClosed,
        admitIntervention,
        witness,
    }
}
