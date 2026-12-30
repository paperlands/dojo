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

export function createCarrierStore({ host, defaultModel = null, onRemove } = {}) {
    if (!host) throw new TypeError('createCarrierStore requires a host')
    const carriers = new Map()
    const standing = new Set()

    const entryOf = (frame) => {
        const token = host.tokenOf(frame)
        return token == null ? null : (carriers.get(token) ?? null)
    }

    const witnessOf = (entry) => Object.freeze({
        status: entry.status,
        fault: entry.fault ?? null,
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

    function prepareChunk(entry, t0Ms) {
        const alignedChunkMs = Math.max(
            entry.stepSec,
            Math.floor((entry.chunkSec + 1e-12) / entry.stepSec) * entry.stepSec,
        ) * 1000
        const endMs = Math.min(t0Ms + alignedChunkMs, entry.untilMs)
        if (!(endMs > t0Ms + CHUNK_GUARD_MS)) return null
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
        if (!epoch.end || Math.abs(epoch.end.t - endMs / 1000) > COVER_GUARD_SEC ||
            !Number.isFinite(epoch.end.t)) throw new RangeError('carrier epoch has no terminal knot')
        const start = host.prepareFlow?.(flow, entry.frame, entry.owner, t0Ms, endMs)
        return { next: { ...entry, epoch, flow, status: 'active' }, start }
    }

    function current(entry) {
        return host.tokenOf(entry.frame) === entry.token && host.tokenOf(entry.owner) === entry.ownerToken
    }

    function install(changes, notices) {
        const publish = () => {
            for (const { next } of changes) carriers.set(next.token, next)
            return changes.map(({ control }) => control ? host.publishControl(control) : null)
        }
        if (host.installFlows) return host.installFlows(changes, publish, notices)
        const [{ prior, next }] = changes
        if (prior) host.cut(prior.frame, next.flow?.t0 ?? prior.flow.t1)
        const ids = publish()
        if (next.flow) host.launch(next.flow)
        return ids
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
        const token = host.tokenOf(frame)
        const ownerToken = host.tokenOf(owner)
        const basis = host.bindBasis?.(frame)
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
            token, ownerToken,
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
        let prepared
        try { prepared = prepareChunk(entry, boundAtMs) }
        catch { return refusal('integration-failed') }
        if (!prepared) return refusal('empty-horizon')
        const conflict = host.certifyChanges?.([prepared])
        if (conflict) return refusal(conflict)
        if (!current(entry) || entryOf(frame) || host.bindError(frame, owner) || basis && !basis()) return refusal('stale-basis')
        install([prepared])
        return Object.freeze({ ok: true, carrier: witnessOf(prepared.next) })
    }

    function currentBasis({ prior, basis }) {
        return current(prior) && entryOf(prior.frame) === prior && host.validateBasis(basis).valid
    }

    function keep(law) {
        if (!host.judgeTransition || !Array.isArray(law?.before)) return refusal('invalid-transition')
        if (standing.has(law)) return Object.freeze({ ok: true })
        if (law.closed === false) return refusal('open-balance')
        const changes = [], at = host.now()
        for (const entry of carriers.values()) {
            if (!law.before.includes(entry.frameId)) continue
            if (entry.status !== 'active') return refusal('not-in-flight')
            const peek = host.peek(entry.frame, at)
            if (!peek.ok) return refusal(peek.reason)
            if (peek.reading.t !== at) return refusal('stale-basis')
            changes.push({ prior: entry, next: entry, reading: peek.reading, start: peek.reading, basis: peek.basis })
        }
        const check = host.judgeTransition(law, changes)
        if (!check.ok) return check
        if (!changes.every(currentBasis)) return refusal('stale-basis')
        standing.add(law)
        host.obligationsChanged?.()
        return Object.freeze({ ok: true })
    }

    function release(law) {
        if (!standing.delete(law)) return false
        host.obligationsChanged?.()
        return true
    }

    const remove = token => {
        const entry = carriers.get(token)
        if (!entry) return
        for (const law of standing) if (law.before.includes(entry.frameId)) standing.delete(law)
        carriers.delete(token)
        onRemove?.()
    }
    const unbind = (frame, opts = null) => {
        const entry = entryOf(frame)
        if (!entry) return false
        remove(entry.token)
        if (entry.flow) host.stop(entry.frame, entry.flow, opts?.cancel === true)
        return true
    }

    const retire = (ids) => {
        const gone = ids instanceof Set ? ids : new Set(ids)
        for (const [token, entry] of carriers) {
            if (gone.has(entry.frameId)) remove(token)
            else if (gone.has(entry.ownerId)) unbind(entry.frame)
        }
    }

    const has = (frame) => entryOf(frame) != null

    function hasStandingBalance(frame) {
        const entry = entryOf(frame)
        if (!entry) return false
        for (const law of standing) if (law.before.includes(entry.frameId)) return true
        return false
    }

    const onChunkClosed = (frame, flow, notices) => {
        const entry = entryOf(frame)
        if (!entry || entry.flow !== flow) return false
        const landed = { ...entry, knot: entry.epoch.end, flow: null, chunkIndex: entry.chunkIndex + 1 }
        let prepared
        try {
            prepared = prepareChunk(landed, flow.t1)
            const fault = prepared && host.certifyChanges?.([prepared])
            if (fault) prepared = { next: { ...landed, status: 'faulted', fault } }
        } catch {
            prepared = { next: { ...landed, status: 'faulted', fault: 'integration-failed' } }
        }
        if (!current(entry) || entryOf(frame) !== entry) return false
        prepared ??= { next: { ...landed, status: 'finished' } }
        install([{ ...prepared, prior: entry }], notices)
        return true
    }

    function prepareIntervention({ frame, basis, intervention, ghostHorizonSec = 3.13, ghostMode = 'restarted-control' }) {
        const entry = entryOf(frame)
        if (!entry) return refusal('not-carried')
        if (entry.status === 'finished') return refusal('horizon-ended')
        if (entry.status !== 'active') return refusal('not-in-flight')
        const verdict = host.validateBasis(basis)
        if (!verdict.valid) return refusal(verdict.reason ?? 'stale-basis')
        if (basis.frameId !== host.frameIdOf(frame)) return refusal('frame-mismatch')
        if (basis.landedT + CHUNK_GUARD_MS >= entry.untilMs) return refusal('horizon-ended')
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
            baseKnot = entry.model.knotFromReading({ tSec: cutSec, reading: peek.reading, epoch: entry.epoch })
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
        let prepared, control = null
        try {
            if (host.publishControl) {
                const ghostEpoch = ghostMode === 'retained-suffix'
                    ? oldEpoch.restrict(cutSec, Math.min(oldEpoch.t1, cutSec + ghostHorizonSec))
                    : entry.model.integrate({ knot: baseKnot, system: oldSystem, horizonSec: ghostHorizonSec, stepSec: entry.stepSec })
                if (typeof ghostEpoch.sample !== 'function' || !Number.isFinite(ghostEpoch.t0) ||
                    !Number.isFinite(ghostEpoch.t1) || ghostEpoch.t0 > cutSec + COVER_GUARD_SEC ||
                    ghostEpoch.t1 + COVER_GUARD_SEC < cutSec + ghostHorizonSec ||
                    !Number.isFinite((cutSec + ghostHorizonSec) * 1000)) throw new RangeError('control has no coverage')
                control = Object.freeze({
                    subjectFrameId: entry.frameId,
                    mode: ghostMode,
                    origin: ghostEpoch.witness.origin,
                    systemLabel: oldSystem.label ?? oldSystem.kind,
                    t0Ms: basis.landedT,
                    t1Ms: Math.min(ghostEpoch.t1, cutSec + ghostHorizonSec) * 1000,
                    basisSampleKind: applied.basisSampleKind,
                    pivot: entry.pivot,
                    anchor: 'from-here',
                    epoch: ghostEpoch,
                })
            }
            prepared = prepareChunk({ ...entry, system: applied.system, knot: applied.knot, chunkIndex: 0 }, basis.landedT)
            if (prepared) prepared.points = host.preparePrefix?.(entry.flow, peek.reading)
        } catch {
            return refusal('integration-failed')
        }
        if (!prepared) return refusal('horizon-ended')
        return { ...prepared, basis, prior: entry, reading: peek.reading, control, applied }
    }

    function admitInterventions(requests, law) {
        if (!Array.isArray(requests) || !requests.length) return refusal('empty-cohort')
        if (requests.length > 1 && !host.installFlows) return refusal('unsupported-cohort')
        const changes = [], targets = new Set()
        for (const request of requests) {
            if (!request?.frame) return refusal('not-carried')
            if (targets.has(request.frame)) return refusal('duplicate-frame')
            targets.add(request.frame)
            const change = prepareIntervention(request)
            if (change.ok === false) return change
            changes.push(change)
        }
        const fault = host.certifyChanges?.(changes)
        if (fault) return refusal(fault)
        const checks = []
        for (const rule of standing) {
            const scope = changes.filter(({ next }) => rule.before.includes(next.frameId))
            if (!scope.length) continue
            const check = host.judgeTransition(rule, scope)
            if (!check.ok) return check
            checks.push(check)
        }
        if (law !== undefined) {
            if (!host.judgeTransition) return refusal('unsupported-transition')
            const check = host.judgeTransition(law, changes)
            if (!check.ok) return check
            checks.push(check)
        }
        if (!changes.every(currentBasis)) return refusal('stale-basis')
        const ids = install(changes)
        const members = changes.map(({ next, applied }, i) => Object.freeze({
            ok: true,
            exchange: applied.exchange,
            basisSampleKind: applied.basisSampleKind,
            ghostId: ids[i],
            carrier: witnessOf(next),
        }))
        const result = { ok: true, members: Object.freeze(members) }
        if (checks.length) result.transitions = Object.freeze(checks)
        return Object.freeze(result)
    }

    function admitIntervention(frame, spec, law) {
        const result = admitInterventions([{ ...spec, frame }], law)
        if (!result.ok) return result
        return result.transitions ? Object.freeze({ ...result.members[0], transitions: result.transitions }) : result.members[0]
    }

    return {
        bind,
        keep,
        release,
        unbind,
        retire,
        has,
        hasStandingBalance,
        onChunkClosed,
        admitIntervention,
        admitInterventions,
        witness,
    }
}
