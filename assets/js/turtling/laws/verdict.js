import { liveIn, ownedFrames } from "../frame.js"
import { measure } from "./relations.js"
import { meetAll, nearest as meetNearest, radialContact, reachSupport, nearestReach } from "./meet.js"
import { ACCEPT_TOL } from "./realize.js"
import { methodEpoch } from './authority.js'
import { isBoundEquality } from './equality.js'
import { freedom, sharedEquation } from './freedom.js'
import { AUTHORED, measureBound, bindWorld, boundTerm, hasTwoLiveInputs, indexByIdentities, isLiveInput, inputPosition, nativePin, nativePointReadings, placementPoint, placementTerm, pointCut, pointQuery, pointSubjects, payloadOf, affinePlan, clipAffineDrag, makeAffineTerm } from "./authored.js"
import { componentLookup, componentOf, endpointIndex, motionScope, realizeDistanceTree } from "./component.js"
import { finite3, len, sub } from "./vec3.js"
import { balancedWeights } from "./affine.js"
import { closeLinkage } from "./linkage.js"
import { linearForm } from "./linear.js"
import { sameFactorValues } from "./reactive.js"
import { finiteScalar } from "../mafs/number.js"
import { addressOf, bindLaw, bindDeclaration, reviseLaw, fixedPosition, positionSample, ownedPlacement, installedDriver, placementGroups } from "./replacement.js"
import { predicateOk } from "./expression.js"
import { exposed, freePoint, hasBody } from "./batch.js"
import { availableToMove, handRoom, canMove, lawContext as lawCtx, pinnedLaw, positionPose } from "./candidate.js"
import { affineHandWitness, affineWitness } from '../participation.js'
import { nearestChild } from "./following.js"
import { heldIdentity, coincidentPartners, heldFrame } from "./constraints.js"

export { heldFrame }
import { conditionOf, FINITE } from "../numerics.js"
import { SE3 } from "../se3.js"
import { toLocalPoint } from "../localize.js"
import { toSpace } from "../space.js"
import { same } from "./readout.js"

const LAWFUL = Object.freeze({ status: 'valid' })
const cannotMeasure = (law, reason) => ({ status: 'cannot-measure', law, reason })
const lawMetaCache = new WeakMap()

function addDep(map, id, index) {
    if (id == null) return
    let list = map.get(id)
    if (!list) {
        list = []
        map.set(id, list)
    }
    if (list[list.length - 1] !== index) list.push(index)
}

const frozenField = (row, key) => row && Object.isFrozen(row) && Object.getOwnPropertyDescriptor(row, key)?.value

function fixedPointSpan(law) {
    if (frozenField(law, 'feature') !== 'distance') return false
    const term = frozenField(law, 'expression')
    const refs = frozenField(term, 'references')
    return frozenField(term, 'type') === 'distance' && Number.isFinite(frozenField(term, 'radius')) &&
        Array.isArray(refs) && refs.length === 2 && isLiveInput(frozenField(refs, 0)) && isLiveInput(frozenField(refs, 1))
}

function fixedPointReading(law) {
    if (ownedPlacement(law)) return true
    if (frozenField(law, 'feature') !== 'equation') return false
    const term = frozenField(law, 'expression')
    const refs = frozenField(term, 'references')
    const value = frozenField(term, 'value')
    if (frozenField(term, 'type') !== 'equation' || !isBoundEquality(value) ||
        !Array.isArray(refs) || refs.length !== value.blocks.length) return false
    for (let i = 0; i < refs.length; i++) if (!isLiveInput(frozenField(refs, i))) return false
    return true
}
function indexLawDeps(activeLaws) {
    const byDep = new Map()
    const recheck = [], handRecheck = []
    const unknown = []
    const affineLaws = [], witnessLaws = []
    for (let i = 0; i < activeLaws.length; i++) {
        const law = activeLaws[i]
        if (!fixedPointSpan(law)) {
            recheck.push(i)
            if (!fixedPointReading(law)) handRecheck.push(i)
        }
        if (law.feature === 'affine') affineLaws.push(law)
        if (!Object.isFrozen(law) || 'witnesses' in law) witnessLaws.push(law)
        if (!AUTHORED[law.feature]?.measure) {
            unknown.push(i)
            continue
        }
        const add = id => addDep(byDep, id, i)
        const eps = law.endpoints
        if (eps) for (let j = 0; j < eps.length; j++) add(eps[j])
        const refs = law.expression?.references
        if (refs) {
            for (let j = 0; j < refs.length; j++) {
                const r = refs[j]
                add(isLiveInput(r) ? r : (r != null && typeof r === 'object' ? r.frame : null))
            }
        }
        if (law.expression?.frame != null) add(law.expression.frame)
        if (law.frame != null) add(law.frame)
        if (law.scope != null) add(law.scope)
        const src = law.sourceIds
        if (src) for (let j = 0; j < src.length; j++) add(src[j])
    }
    return { byDep, unknown, affineLaws, witnessLaws, recheck, handRecheck }
}

export function handWitness(frame, active) {
    return affineWitness(frame, lawMetaCache.get(active)?.witnessLaws ?? active)
}

function storeMeta(laws) {
    const active = laws?.active() ?? []
    if (!Object.isFrozen(active) || typeof laws?.version !== 'number') return { active, ...indexLawDeps(active) }
    let entry = lawMetaCache.get(active)
    if (!entry || entry.version !== laws.version) {
        entry = { version: laws.version, active, ...indexLawDeps(active) }
        lawMetaCache.set(active, entry)
    }
    return entry
}

function oncePerFrame(read, byDep) {
    let cache
    return frame => {
        if (byDep?.get(frame.id)?.length === 1) return read(frame)
        cache ??= new Map()
        if (!cache.has(frame)) cache.set(frame, read(frame))
        return cache.get(frame)
    }
}



function independentPins(active, root, { registry, poses }) {
    const targets = new Set()
    for (const law of active) {
        const id = fixedPosition(law)
        const frame = id != null && registry.get(id)
        if (!frame || frame.id !== id || frame === root || targets.has(frame) || frame._cycleEpoch === root._obsEpoch)
            return false
        targets.add(frame)
        for (let edge = frame; edge !== root; edge = edge.parent) {
            if (!edge?.origin || !poses.has(edge) || edge._root !== root || !edge._basis) return false
        }
    }
    return true
}

function pinProposal(spec, candidate, pump, run, methods) {
    const { target, drivers } = spec
    const { laws, registry, frameOpts: { geometry } } = pump
    const { root } = run
    const prior = drivers[0].law
    if (candidate.feature !== 'position' || pump.hands.hasInput(target) ||
        candidate.address !== prior.address || laws.lawAt(prior.address) !== prior ||
        registry.get(target.id) !== target || candidate.endpoints[0] !== target.id) return null

    const epoch = root._obsEpoch
    const last = geometry.pins
    let background = null
    if (last?.target && last.epoch === epoch && last.methods === methods) {
        const installed = laws.lawAt(last.address)
        if (fixedPosition(installed) === last.target.id)
            background = last.address === candidate.address ? [] : [installed]
    }
    const ticket = geometry.pins = {}
    const current = () => geometry.pins === ticket && root._obsEpoch === epoch && !root._facings?.size &&
        methodEpoch === methods && run.native() && nativePin()
    if (!current() || (!background && !independentPins(laws.active(), root, pump))) {
        run.mixed = true
        return null
    }
    return {
        background,
        current,
        accept() {
            if (current()) geometry.pins = { epoch, methods, target, address: candidate.address }
        },
    }
}

function measureActive(activeLaws, overrides, registry, world, byDep = null, except = null) {
    if (!activeLaws?.length) return LAWFUL
    const sample = read => activeLaws.length === 1 ? read : oncePerFrame(read, byDep)
    const ctx = bindWorld(id => registry.get(id), {
        live: sample(f => world.read(f, overrides)),
        position: world.position && sample(f => world.position(f, overrides)),
        placement: sample(f => world.transform(f, overrides)),
    })
    return measureLaws(activeLaws, ctx, except)
}

export function lawViolation(activeLaws, overrides, registry, world) {
    return measureActive(activeLaws, overrides, registry, world, lawMetaCache.get(activeLaws)?.byDep)
}

function measureLaws(activeLaws, ctx, except) {
    for (let i = 0; i < activeLaws.length; i++) {
        if (except?.has(i)) continue
        const law = activeLaws[i]
        const check = measureBound(law, ctx, positionSample)
        if (!check) return cannotMeasure(law, `the whole-law gate does not recognize '${law.feature}'`)
        if (check.status === 'cannot-measure') return cannotMeasure(law, check.reason)
        if (check.status === 'violation') return { status: 'violation', law, residual: check.residual }
    }
    return LAWFUL
}

export function brokenLaw(overrides, registry, laws, world) {
    return lawViolation(laws?.active(), overrides, registry, world)
}

const ownerLabel = (law) => law?.owner?.line != null ? `line ${law.owner.line}` : 'source'

export function conflictMessage(violation, candidate) {
    return `the ${violation.feature} at ${ownerLabel(violation)} conflicts with the ${candidate.feature} at ${ownerLabel(candidate)}`
}

const quatComponents = ['w', 'x', 'y', 'z']
const plainRotation = (r) => (r == null || typeof r !== 'object'
    ? r
    : Object.fromEntries(quatComponents.filter((k) => k in r).map((k) => [k, r[k]])))
const plainPose = (p) => (p == null || typeof p !== 'object'
    ? p
    : { rotation: plainRotation(p.rotation),
        position: Array.isArray(p.position) ? p.position.slice() : p.position })
export const plainPoses = (x) => (Array.isArray(x)
    ? x.map((p) => ({ frame: p.frame?.id ?? p.frame, pose: plainPose(p.pose) }))
    : (x ?? null))

// The position row owns the world-space pin. Its owner is not a coordinate chart. (D059)
const pinPosition = (pin) => AUTHORED.position.expected(pin)

function eligibilityOf(frame, laws, registry = null) {
    return {
        exposed: exposed(frame),
        seated: frame?.isPlace === true,
        settled: frame?.done === true,
        owned: hasBody(frame),
        broken: frame?.error != null || frame?.unresolved != null,
        pinned: pinnedLaw(laws, frame?.id) != null,
        held: heldFrame(frame),

        coincident: coincidentPartners(frame, laws).length > 0,
        coupled: registry != null && coincidentPartners(frame, laws).some((other) =>
            other == null || typeof other === 'object' || heldIdentity(registry.get(other), laws, registry)),
    }
}

function conflictAt(target, worldPos, laws, registry, world) {
    const ctx = lawCtx(registry, null, world)
    const active = laws.active()
    for (let i = 0; i < active.length; i++) {
        const law = active[i]
        if (law.feature !== 'distance') continue
        const term = boundTerm(law)
        if (!term) continue
        const [r0, r1] = term.references
        const targetRef = isLiveInput(r0) && registry.get(r0) === target ? r0
            : (isLiveInput(r1) && registry.get(r1) === target ? r1 : null)
        if (targetRef == null) continue
        const otherRef = targetRef === r0 ? r1 : r0
        if (isLiveInput(otherRef)) {
            const other = registry.get(otherRef)
            if (!other) continue
            if (canMove(other, laws)) continue
            const d = measure("distance", target, other, (f) => f === target
                ? { position: worldPos }
                : { position: world.read(f, null).position })
            if (conditionOf(d) !== FINITE) return { law, domain: true }
            if (Math.abs(d - term.radius) > ACCEPT_TOL) return { law, residual: d - term.radius }
        } else {

            const other = inputPosition(otherRef, ctx)
            if (!other) return { law, domain: true }
            const d = Math.hypot(worldPos[0] - other[0], worldPos[1] - other[1], worldPos[2] - other[2])
            if (!Number.isFinite(d)) return { law, domain: true }
            if (Math.abs(d - term.radius) > ACCEPT_TOL) return { law, residual: d - term.radius }
        }
    }
    return null
}

export function affectedMembers(registry, laws, seeds, extra = []) {
    const ids = new Set(componentOf(laws, seeds).frames)
    for (const frame of extra) if (frame?.id !== undefined) ids.add(frame.id)
    const frames = []
    for (const id of ids) {
        const frame = registry.get(id)
        if (frame) frames.push(frame)
    }
    return frames
}

const unsupported = (spec, reason) => ({ kind: 'unresolved', message: reason, span: spec.owner })

export const INAPPLICABLE = Object.freeze({ kind: 'inapplicable' })
const STALE_OUTCOME = (spec) => ({ kind: 'stale', message: 'a proposed participant left the world', span: spec.owner })

function preparePlacement(poses, plan, pump, scope, world) {
    const { hands, registry } = pump
    if (!hands) return poses
    if (plan && poses.length > 1 && poses.some(({ frame }) => hands.hasInput(frame))) {
        if (plan.joint) {
            const restored = hands.prepareJoint(poses, plan.joint)
            if (restored) return restored
        }
        const prepared = hands.prepare(poses, scope.filter(law => law.feature !== 'affine' && !sharedEquation(law)))
        const responders = new Set(prepared.filter(e => !e.handOutcome?.projected).map(e => e.frame.id))
        const overrides = new Map(prepared.map(e => [e.frame, e.pose]))
        const response = plan.project?.(lawCtx(registry, overrides, world), id => responders.has(id))
        if (response) return prepared.map(entry => {
            const at = response.get(entry.frame.id)
            return at ? { ...entry, pose: positionPose(world, entry.frame, at) } : entry
        })
    }
    return hands.prepare(poses, scope)
}

function settle(spec, candidate, worlds, pump, scope, world, { permitted, plan, fail = null, stale = STALE_OUTCOME(spec), heads = null, pins = null } = {}) {

    if (!Array.isArray(permitted)) throw new Error("settle needs the operation's permitted edit ids")
    let poses = []
    for (const [id, target] of worlds) {

        if (!permitted.includes(id) ||
            (spec.operation?.explicit && !spec.operation.movable.includes(id) && !spec.privateMovers?.includes(id))) {
            return { kind: 'rejected', message: `this operation may not move '${pump.registry.get(id)?.name ?? id}'`, span: spec.owner }
        }
        const frame = pump.registry.get(id)
        if (!frame) return stale

        if (!finite3(target)) return unsupported(spec, `a proposed position for '${frame.name}' is not a finite point`)
        const pose = positionPose(world, frame, target)
        if (!SE3.isValid(pose)) return unsupported(spec, `the prepared pose for '${frame.name}' is invalid`)
        poses.push({ frame, pose })
    }
    poses = preparePlacement(poses, plan, pump, scope, world)
    const edits = new Map()
    for (const { frame, pose } of poses) edits.set(frame, pose)
    if (pins?.background && (!pins.current() || edits.size !== 1 || !edits.has(spec.target)))
        scope = [...survivingLaws(spec, [candidate], pump), candidate]
    const check = lawViolation(scope, edits, pump.registry, world)
    if (check.status === 'cannot-measure') return { kind: 'unresolved', message: check.reason, span: spec.owner }
    if (check.status !== 'valid') {

        return fail ? fail(check, poses) : { kind: 'rejected', message: 'the candidate fails its original truths', span: spec.owner }
    }
    if (edits.size === 1 && edits.has(spec.target)) pins?.accept()
    return { kind: 'commit', poses, address: candidate.address, law: candidate, heads: heads ?? poses, span: spec.owner }
}

const CONTINUATION_STEP_TOL = 1e-9

const CONTINUATION_EDIT_TOL = 1e-9

export function affineResponsePlan(writer, laws, registry, held, seeds = [writer.id]) {
    return affinePlan(laws, seeds, id => {
        const frame = registry.get(id)
        return frame && frame !== writer && (frame.parent === writer.parent || affineHandWitness(writer, frame, laws)) &&
            canMove(frame, laws) && !held?.(frame)
    })
}

function rebindLiveAffine(oldLaw, values) {
    const expr = oldLaw.expression
    const live = expr?.live
    if (!live || !Array.isArray(values) || !values.every(finiteScalar)) return null
    let i = 0
    let bound
    try { bound = linearForm(live.form, () => values[i++]) } catch { return null }
    if (!bound?.weights || !balancedWeights(bound.weights)) return null
    const frozenValues = Object.freeze([...values])
    const nextLive = Object.freeze({
        ...live,
        values: frozenValues,
        get unprojectable() { return live.unprojectable },
        stableAt: worldById => {
            const res = live.evaluate(worldById)
            return res.ok && sameFactorValues(res.values, frozenValues)
        },
    })
    const term = makeAffineTerm(expr.references, bound.weights, expr.source, bound.sections, nextLive)
    return bindLaw({
        feature: oldLaw.feature,
        endpoints: oldLaw.endpoints,
        scope: oldLaw.scope,
        frame: oldLaw.frame,
        cue: oldLaw.cue ?? null,
        predicate: bound.weights,
        owner: oldLaw.owner,
        axis: oldLaw.axis ?? null,
        guards: oldLaw.guards,
        bounds: oldLaw.bounds,
        sourceIds: oldLaw.sourceIds,
        witnesses: oldLaw.witnesses ?? [],
        source: expr.source,
        expression: term,
    })
}


function pendingSupportOf(law, registry) {
    const live = law.expression?.live
    if (live?.pendingReadIds) return live.pendingReadIds()
    if (!registry || law.feature !== 'affine' || law.scope == null) return null
    const out = new Set()
    for (let node = registry.get(law.scope); node; node = node.parent) {
        if (node._pendingSupportReads === 'unknown') return 'unknown'
        for (const id of node._pendingSupportReads ?? []) out.add(id)
    }
    return out.size ? [...out] : null
}

function hasActiveLive(law, registry) {
    if (law.feature !== 'affine') return false
    const live = law.expression?.live
    if (live && (live.factors.length > 0 || live.unprojectable)) return true
    return !!pendingSupportOf(law, registry)
}

function liveMotionScope(laws, writerId, registry = null, meta = null) {
    const scope = motionScope(laws, [writerId])
    const resolved = meta ?? (Array.isArray(laws) ? { active: laws, affineLaws: laws.filter(l => l.feature === 'affine') } : storeMeta(laws))
    const liveAffine = resolved.affineLaws.length
        ? resolved.affineLaws.filter(law => hasActiveLive(law, registry))
        : []
    if (!liveAffine.length) return scope
    const byFrame = endpointIndex(laws)
    const isPinned = id => id !== writerId && placementPoint(byFrame.get(id) ?? [], id)
    const seenLaws = new Set(scope.laws)
    const expandedLive = new Set()
    const frames = new Set(scope.frames)
    const pins = new Set(scope.pins)
    const canCarry = id => frames.has(id) && (id === writerId || !pins.has(id))
    const extraSeeds = new Set()
    const admit = id => {
        if (frames.has(id)) return
        frames.add(id)
        if (isPinned(id)) {
            pins.add(id)
            for (const law of byFrame.get(id) ?? []) {
                if (law.endpoints.length <= 1 && !seenLaws.has(law)) seenLaws.add(law)
            }
            return
        }
        extraSeeds.add(id)
    }
    let grew = true
    while (grew) {
        grew = false
        for (const law of liveAffine) {
            if (expandedLive.has(law)) continue
            const readIds = law.expression?.live ? law.expression.live.readIds() : []
            const pending = pendingSupportOf(law, registry)
            const pendingTouched = pending === 'unknown' || (Array.isArray(pending) && pending.some(canCarry))
            const supportTouched = (law.expression?.live?.supportIds?.() ?? []).some(canCarry)
            const touched = seenLaws.has(law) || readIds.some(canCarry) || pendingTouched || supportTouched || law.endpoints.some(canCarry)
            if (!touched) continue
            expandedLive.add(law)
            seenLaws.add(law)
            for (const id of law.endpoints) {
                if (!frames.has(id)) { admit(id); grew = true }
            }
            for (const id of law.expression.references ?? []) {
                if (isLiveInput(id) && !frames.has(id)) { admit(id); grew = true }
            }
        }
        if (extraSeeds.size) {
            const expanded = motionScope(laws, [...extraSeeds])
            extraSeeds.clear()
            for (const law of expanded.laws) if (!seenLaws.has(law)) { seenLaws.add(law); grew = true }
            for (const id of expanded.frames) if (!frames.has(id)) { frames.add(id); grew = true }
            for (const id of expanded.pins) pins.add(id)
        }
    }
    return { frames, laws: [...seenLaws], pins }
}

const failureOfLive = (kind) => kind === 'stale'
    ? { kind: 'stale', message: 'a live affine ratio is no longer current' }
    : kind === 'unprojectable'
        ? { kind: 'unresolved', message: 'a live affine ratio cannot be projected' }
        : { kind: 'refuse', message: 'the move makes a live affine ratio undefined' }

export function certifyLiveAffine(attempt, verdict, registry, laws, world, allowDirectRebind = false) {
    if (attempt?.liveFailed) return { ok: false, ...attempt.liveFailed }
    const { active, affineLaws } = storeMeta(laws)
    if (!affineLaws.length) return { ok: true, effectiveLaws: active, replacements: [], touched: false }
    const liveLaws = affineLaws.filter(law => hasActiveLive(law, registry))
    if (!liveLaws.length) return { ok: true, effectiveLaws: active, replacements: [], touched: false }

    const overrides = new Map([[attempt.destination, verdict.pose]])
    for (const member of verdict.component ?? []) overrides.set(member.frame, member.pose)

    const movedIds = new Set()
    for (const [frame] of overrides) {
        const before = world.read(frame, null).position
        const after = world.read(frame, overrides).position
        if (!finite3(after)) return { ok: false, kind: 'unresolved', message: 'a proposed position is not finite' }
        if (!before || after.some((v, i) => v !== before[i])) movedIds.add(frame.id)
    }

    const proposals = attempt?.liveProposals ?? null
    const worldAt = id => {
        const frame = registry.get(id)
        return frame ? world.read(frame, overrides).position : null
    }

    const replacements = []
    const byOld = new Map()
    let liveReadMoved = false
    for (const law of liveLaws) {
        const live = law.expression?.live ?? null
        const proposed = proposals?.get(law.address) ?? null
        const pending = pendingSupportOf(law, registry)
        const pendingMoved = pending === 'unknown' || (Array.isArray(pending) && pending.some(id => movedIds.has(id)))
        const readMoved = (live ? live.readIds().some(id => movedIds.has(id)) : false) || pendingMoved
        const touched = proposed != null || readMoved
        if (!touched) {
            if (live?.blocks?.([...movedIds])) return { ok: false, ...failureOfLive('unprojectable') }
            continue
        }
        if (readMoved) liveReadMoved = true
        if (!live) continue
        if (pendingMoved || !live.current()) return { ok: false, ...failureOfLive('stale') }
        if (live.unprojectable) return { ok: false, ...failureOfLive('unprojectable') }
        const stored = laws.lawAt(law.address)
        if (!stored || stored.expression !== law.expression || stored.owner !== law.owner || stored.scope !== law.scope) {
            return { ok: false, kind: 'stale', message: 'a live affine law changed during motion' }
        }
        const res = live.evaluate(worldAt)
        if (!res.ok) return { ok: false, ...failureOfLive(res.kind) }
        if (!allowDirectRebind || proposed != null) {
            const expected = proposed ? proposed.expression.live.values : live.values
            if (!sameFactorValues(res.values, expected)) {
                return { ok: false, kind: 'refuse', message: 'the move changes a coupled live affine ratio' }
            }
        }
        if (!sameFactorValues(res.values, live.values)) {
            const nextLaw = rebindLiveAffine(stored, res.values)
            if (!nextLaw) return { ok: false, kind: 'refuse', message: 'the move makes a live affine ratio invalid' }
            replacements.push([stored, nextLaw])
            byOld.set(law.address, nextLaw)
        }
    }

    if (!replacements.length) return { ok: true, effectiveLaws: active, replacements: [], touched: liveReadMoved }

    const oldKeys = new Set(replacements.map(([oldLaw]) => oldLaw.address))
    const nextKeys = new Set()
    for (const [, nextLaw] of replacements) {
        if (nextKeys.has(nextLaw.address) || (laws.lawAt(nextLaw.address) && !oldKeys.has(nextLaw.address))) {
            return { ok: false, kind: 'unresolved', message: 'a live affine update collides with another law' }
        }
        nextKeys.add(nextLaw.address)
    }

    const effectiveLaws = active.map(law => byOld.get(law.address) ?? law)
    return { ok: true, effectiveLaws, replacements, touched: liveReadMoved }
}

function pointStep(id, laws, ctx, here, keep) {
    const query = pointQuery(id, laws, { ...ctx, writerId: id })
    if (!query.complete || !query.sets.length) return {}
    const met = meetAll(query.sets)
    const joint = meetNearest(met, here, { keep })
    if (joint.ok) {
        const locus = query.contributions.every(c => c.neutral || c.set) ? met : null
        return { at: joint.at, locus, exact: true, empty: false }
    }
    if (met.kind !== 'empty' && measureLaws(query.laws, ctx).status === 'valid') return { exact: true, empty: false }
    let at = null, gap = -1
    for (const set of query.sets) {
        const near = meetNearest(set, here, { keep })
        if (!near.ok) continue
        const d = len(sub(near.at, here))
        if (d > gap) { gap = d; at = near.at }
    }
    return { at, exact: false, empty: met.kind === 'empty' }
}

function affectedReadIds(frames, registry, facings) {
    const ids = new Set()
    const queue = []
    for (const id of frames) {
        const frame = registry.get(id)
        if (frame && !(frame.children instanceof Map)) return null
        ids.add(id)
        if (frame) queue.push(frame)
    }
    do {
        while (queue.length) {
            const node = queue.pop()
            for (const child of ownedFrames(node)) {
                if (child.id == null || ids.has(child.id)) continue
                if (!(child.children instanceof Map)) return null
                ids.add(child.id)
                queue.push(child)
            }
        }
        if (facings?.size) for (const [head, link] of facings) {
            if (ids.has(head.id) || !link.reading.frames.some(f => ids.has(f.id))) continue
            ids.add(head.id)
            queue.push(head)
        }
    } while (queue.length)
    return ids
}

function affectedIndices(meta, inputs, always = meta.unknown) {
    if (!inputs) return null
    const rows = new Set(always)
    for (const id of inputs) {
        const list = meta.byDep.get(id)
        if (list) for (const i of list) rows.add(i)
    }
    return rows.size < meta.active.length ? rows : null
}

function inStoreOrder(active, indices) {
    return [...indices].sort((a, b) => a - b).map(i => active[i])
}

export function placementObligations(active, inputs) {
    const meta = lawMetaCache.get(active)
    if (!meta) return active
    const always = nativePointReadings() ? meta.handRecheck : meta.recheck
    if (always.length === active.length) return active
    const indices = affectedIndices(meta, inputs, always)
    return indices ? inStoreOrder(active, indices) : active
}

function createMemoWorld(world) {
    const committed = oncePerFrame(f => world.read(f, null))
    const basis = oncePerFrame(f => world.transform(f))
    return {
        transform: (frame, overrides) => overrides?.size ? world.transform(frame, overrides) : basis(frame),
        read: (frame, overrides) => overrides?.size ? world.read(frame, overrides) : committed(frame),
        position: world.position && ((frame, overrides) => world.position(frame, overrides)),
    }
}

export function continueLaws(verdict, writer, registry, laws, world, hand = null) {
    if (!laws || verdict.kind !== 'accept') return verdict
    const meta = storeMeta(laws)
    const allLaws = meta.active
    const memoWorld = createMemoWorld(world)
    const requested = new Map([[writer, verdict.pose], ...verdict.component.map((m) => [m.frame, m.pose])])
    const component = liveMotionScope(laws, writer.id, registry, meta)
    const adjustable = new Set([...component.frames].filter(id =>
        !component.pins.has(id) && availableToMove(registry.get(id))))
    const compLive = meta.affineLaws.length ? component.laws.filter(law => hasActiveLive(law, registry)) : []
    const hasLiveAffine = compLive.length > 0
    const allLive = hasLiveAffine ? meta.affineLaws.filter(law => hasActiveLive(law, registry)) : []
    const pointIncidence = indexByIdentities(component.laws, pointSubjects)
    const affine = !hasLiveAffine && meta.affineLaws.length > 0 && component.laws.some(law => law.feature === 'affine')
        ? affineResponsePlan(writer, component.laws, registry, frame => !adjustable.has(frame.id)) : null
    let locus, projected, chosenLive = null, trialFailure = null

    const bound = component.laws.filter(law =>
        !(law.feature === 'affine' && law.expression?.live) &&
        law.endpoints.every(id => id === writer.id || !adjustable.has(id)))
    const wish = memoWorld.read(writer, requested).position

    if (!finite3(wish)) return verdict
    const committed = memoWorld.read(writer, null).position
    let lifted
    const room = hand && !hasLiveAffine && component.laws.some(sharedEquation)
        ? handRoom(writer, component, lawCtx(registry, null, memoWorld, { writerId: writer.id })) : null
    const facings = writer._root?._facings
    let liveAffectedBase = null
    if (hasLiveAffine) {
        const liveInputs = affectedReadIds([writer.id, ...component.frames], registry, facings)
        const liveAffected = affectedIndices(meta, liveInputs, meta.recheck)
        if (liveAffected && measureActive(allLaws, null, registry, memoWorld, meta.byDep, liveAffected).status === 'valid') {
            liveAffectedBase = inStoreOrder(allLaws, liveAffected)
        }
    }
    const invalidateReads = (cache, frame) => {
        if (!facings?.size && frame.children?.size === 0 && !frame.installations?.size) return cache.delete(frame)
        const ids = affectedReadIds([frame.id], registry, facings)
        if (!ids) return cache.clear()
        for (const id of ids) cache.delete(registry.get(id))
    }
    const refineFollowers = (candidate, incidence, fixed) => {
        const freeIds = []
        for (const id of adjustable) {
            if (id !== writer.id && !fixed?.has(id)) freeIds.push(id)
        }
        if (freeIds.length === 0) return
        const freeSet = new Set(freeIds)
        const freeNeighbors = new Map()
        for (let i = 0; i < freeIds.length; i++) {
            const id = freeIds[i]
            const neighbors = new Set()
            const rows = incidence instanceof Map ? (incidence.get(id) ?? []) : incidence
            for (let j = 0; j < rows.length; j++) {
                const subjects = pointSubjects(rows[j])
                for (let k = 0; k < subjects.length; k++) {
                    const other = subjects[k]
                    if (other !== id && freeSet.has(other)) neighbors.add(other)
                }
            }
            freeNeighbors.set(id, neighbors)
        }
        const candReads = new Map()
        const sweepWorld = {
            transform: memoWorld.transform,
            read: (f, ov) => {
                if (ov !== candidate) return memoWorld.read(f, ov)
                let v = candReads.get(f)
                if (v === undefined && !candReads.has(f)) {
                    v = memoWorld.read(f, candidate)
                    candReads.set(f, v)
                }
                return v
            },
        }
        const ctx = lawCtx(registry, candidate, sweepWorld)
        let dirty = new Set(freeIds)
        for (let sweep = 0; sweep <= 2 * component.frames.size + 2; sweep++) {
            let changed = false
            const nextDirty = new Set()
            for (let i = 0; i < freeIds.length; i++) {
                const id = freeIds[i]
                if (!dirty.has(id)) continue
                const frame = registry.get(id)
                const here = sweepWorld.read(frame, candidate).position
                const step = pointStep(id, incidence, ctx, here, memoWorld.read(frame, null).position)
                if (!step.at) continue
                const next = positionPose(memoWorld, frame, step.at)
                const was = candidate.get(frame)
                if (was && len(sub(next.position, was.position)) <= CONTINUATION_STEP_TOL) continue
                candidate.set(frame, next)
                invalidateReads(candReads, frame)
                changed = true
                for (const other of freeNeighbors.get(id)) nextDirty.add(other)
                if (!step.exact && !step.empty) nextDirty.add(id)
            }
            if (!changed || nextDirty.size === 0) break
            dirty = nextDirty
        }
    }

    const solve = (writerWorld, jointHand = false) => {
        const work = new Map()

        const writerLocal = (at) => ({ rotation: verdict.pose.rotation,
            position: toLocalPoint(memoWorld.transform(writer), at) })
        const ctx = lawCtx(registry, work, memoWorld, { writerId: writer.id })

        if (room) {
            const base = room.fold?.baseline(writer)
            let edits
            if (base && writer.id === room.fold.rail) {
                const fold = room.fold
                const at = memoWorld.read(registry.get(fold.ring), null).position
                const prior = hand.request.reset || fold.atPole(at) ? fold.point(base.without) : at
                edits = fold.project(writer.id, writerWorld, prior, !hand.request.reset && fold.atPole(at) && base.opposite)
            } else edits = room.project(writerWorld)
            if (edits) {
                lifted = work
                for (const [id, at] of edits) {
                    const frame = registry.get(id)
                    work.set(frame, frame === writer ? writerLocal(at) : positionPose(memoWorld, frame, at))
                }
                return work
            }
        }
        work.set(writer, writerLocal(writerWorld))
        if (bound.length) {
            const step = pointStep(writer.id, bound, ctx, writerWorld, committed)
            locus = step.locus
            if (step.at) work.set(writer, writerLocal(step.at))
        }
        if (hasLiveAffine) {
            trialFailure = null
            let evalWorld = ctx.worldOf
            for (let pass = 0; pass <= compLive.length; pass++) {
                trialFailure = null
                const rebound = new Map()
                const reboundByAddr = new Map()
                for (const law of compLive) {
                    const live = law.expression?.live ?? null
                    const canMoveId = id => id === writer.id || (component.frames.has(id) && !component.pins.has(id))
                    const pending = pendingSupportOf(law, registry)
                    const pendingTouched = pending === 'unknown' || (Array.isArray(pending) && pending.some(canMoveId))
                    if (!live) {
                        if (pendingTouched) { trialFailure = failureOfLive('stale'); return null }
                        rebound.set(law, law)
                        continue
                    }
                    const readTouched = live.readIds().some(canMoveId)
                    const movedForLive = [writer.id, ...component.frames]
                    if (!readTouched && !pendingTouched) {
                        if (live.blocks?.(movedForLive)) { trialFailure = failureOfLive('unprojectable'); return null }
                        rebound.set(law, law)
                        continue
                    }
                    if (live.unprojectable || live.blocks?.(movedForLive)) { trialFailure = failureOfLive('unprojectable'); return null }
                    if (pendingTouched || !live.current()) { trialFailure = failureOfLive('stale'); return null }
                    const res = live.evaluate(evalWorld)
                    if (!res.ok) { trialFailure = failureOfLive(res.kind); return null }
                    const nextLaw = sameFactorValues(res.values, live.values) ? law : rebindLiveAffine(law, res.values)
                    if (!nextLaw) { trialFailure = { kind: 'refuse', message: 'the move makes a live affine ratio invalid' }; return null }
                    rebound.set(law, nextLaw)
                    reboundByAddr.set(law.address, nextLaw)
                }
                const trialLaws = component.laws.map(law => rebound.get(law) ?? law)
                const trialCheckLaws = (liveAffectedBase ?? allLaws).map(law => rebound.get(law) ?? law)
                const seeds = new Set([writer.id])
                for (const [oldLaw, nextLaw] of rebound) {
                    const oldLive = oldLaw.expression?.live, nextLive = nextLaw.expression?.live
                    if (!oldLive || !nextLive) continue
                    if (!sameFactorValues(nextLive.values, oldLive.values)) {
                        for (const id of nextLaw.endpoints) seeds.add(id)
                    }
                }
                const trialAffine = affineResponsePlan(writer, trialLaws, registry, frame => !adjustable.has(frame.id), [...seeds])
                const inspectCandidate = (candidate) => {
                    const gate = lawViolation(trialCheckLaws, candidate, registry, memoWorld)
                    if (gate.status !== 'valid') {
                        if (gate.status === 'cannot-measure') trialFailure = { kind: 'unresolved', message: gate.reason }
                        return { status: 'invalid' }
                    }
                    const movedIds = new Set([writer.id])
                    for (const [frame] of candidate) {
                        const prev = memoWorld.read(frame, null).position
                        const next = memoWorld.read(frame, candidate).position
                        if (!prev || next.some((v, i) => v !== prev[i])) movedIds.add(frame.id)
                    }
                    const candWorldAt = id => {
                        const f = registry.get(id)
                        return f ? memoWorld.read(f, candidate).position : null
                    }
                    let downstreamChanged = false
                    for (const law of allLive) {
                        const live = law.expression?.live
                        if (!live) continue
                        const nextLaw = reboundByAddr.get(law.address)
                        if (!nextLaw && !live.readIds().some(id => movedIds.has(id))) continue
                        if (!live.current()) { trialFailure = failureOfLive('stale'); return { status: 'fail' } }
                        if (live.unprojectable) { trialFailure = failureOfLive('unprojectable'); return { status: 'fail' } }
                        const res2 = live.evaluate(candWorldAt)
                        if (!res2.ok) { trialFailure = failureOfLive(res2.kind); return { status: 'fail' } }
                        const expected = nextLaw?.expression?.live?.values ?? live.values
                        if (!sameFactorValues(res2.values, expected)) {
                            const selfCoupled = !nextLaw || live.readIds().some(id =>
                                id !== writer.id && movedIds.has(id) &&
                                (law.endpoints.includes(id) || nextLaw.endpoints.includes(id)))
                            if (selfCoupled) {
                                trialFailure = { kind: 'refuse', message: 'the move changes a coupled live affine ratio' }
                                return { status: 'fail' }
                            }
                            downstreamChanged = true
                        }
                    }
                    if (downstreamChanged) return { status: 'retry', worldAt: candWorldAt }
                    return { status: 'ok' }
                }
                const followNonAffine = (candidate, fixed) => {
                    if (!trialLaws.some(l => l.feature !== 'affine' && l.feature !== 'position' && l.feature !== 'coordinate')) return
                    refineFollowers(candidate, indexByIdentities(trialLaws, pointSubjects), fixed)
                }
                const materialize = (positions) => {
                    const candidate = new Map(work)
                    const fixed = new Set([writer.id])
                    for (const [id, at] of positions) {
                        const frame = registry.get(id)
                        if (!frame) continue
                        fixed.add(id)
                        candidate.set(frame, frame === writer ? writerLocal(at) : positionPose(memoWorld, frame, at))
                    }
                    if (lawViolation(trialCheckLaws, candidate, registry, memoWorld).status !== 'valid') {
                        followNonAffine(candidate, fixed)
                    }
                    return candidate
                }
                let retryWorld = null
                if (trialAffine) {
                    const edits = trialAffine.project(ctx)
                    if (edits != null) {
                        edits.set(writer.id, ctx.worldOf(writer.id))
                        const candidate = materialize(edits)
                        const res = inspectCandidate(candidate)
                        if (res.status === 'ok') {
                            chosenLive = reboundByAddr
                            return candidate
                        }
                        if (res.status === 'retry') retryWorld = res.worldAt
                        else if (res.status === 'invalid') {
                            const slide = clipAffineDrag(trialLaws, edits, id => memoWorld.read(registry.get(id), null).position)
                            if (slide) {
                                const clipped = materialize(slide)
                                const resClip = inspectCandidate(clipped)
                                if (resClip.status === 'ok') {
                                    chosenLive = reboundByAddr
                                    return clipped
                                }
                                if (resClip.status === 'retry') retryWorld = resClip.worldAt
                            }
                        }
                    }
                } else {
                    const candidate = new Map(work)
                    if (lawViolation(trialCheckLaws, candidate, registry, memoWorld).status !== 'valid') {
                        followNonAffine(candidate, new Set([writer.id]))
                    }
                    const res = inspectCandidate(candidate)
                    if (res.status === 'ok') {
                        chosenLive = reboundByAddr
                        return candidate
                    }
                    if (res.status === 'retry') retryWorld = res.worldAt
                }
                if (retryWorld && pass < compLive.length) {
                    evalWorld = retryWorld
                    continue
                }
                if (retryWorld && !trialFailure) {
                    trialFailure = { kind: 'refuse', message: 'the move changes a coupled live affine ratio' }
                }
                if (!trialFailure) trialFailure = { kind: 'refuse', message: 'the move would break the affine law' }
                return null
            }
            return null
        }
        if (affine) {
            const edits = affine.project(ctx)
            if (edits?.size) {
                edits.set(writer.id, ctx.worldOf(writer.id))
                const candidate = new Map()
                const valid = positions => {
                    for (const [id, at] of positions) {
                        const frame = registry.get(id)
                        candidate.set(frame, frame === writer ? writerLocal(at) : positionPose(memoWorld, frame, at))
                    }
                    return lawViolation(component.laws, candidate, registry, memoWorld).status === 'valid'
                }
                if (valid(edits)) {
                    projected = candidate
                    return candidate
                }
                const departure = id => memoWorld.read(registry.get(id), null)?.position
                const slide = clipAffineDrag(component.laws, edits, departure)
                if (slide && valid(slide)) return candidate
                if (jointHand) {
                    const joint = closeLinkage(component.laws, affine.axes, writer.id, edits.get(writer.id), departure)
                    if (joint && valid(joint)) return candidate
                }
            }
        }
        if (component.laws.some(law => law.witnesses?.length)) return work
        refineFollowers(work, pointIncidence)
        return work
    }

    const inputs = !hasLiveAffine ? affectedReadIds(component.frames, registry, facings) : null
    const affectedSet = affectedIndices(meta, inputs)
    const affectedLaws = affectedSet ? Array.from(affectedSet, i => allLaws[i]) : allLaws
    const feasible = (work, rows = affectedLaws) =>
        measureActive(rows, work, registry, memoWorld, meta.byDep).status === 'valid'
    const restHolds = () => !affectedSet ||
        measureActive(allLaws, null, registry, memoWorld, meta.byDep, affectedSet).status === 'valid'

    const useJointHand = hand != null && !hand.request.reset
    const initial = solve(wish, useJointHand)
    let chosen = initial
    if (hasLiveAffine) {
        if (!chosen) {
            if (hand) hand.liveFailed = trialFailure ?? { kind: 'refuse', message: 'the move would break the affine law' }
            return verdict
        }
        if (hand && chosenLive) hand.liveProposals = chosenLive
    } else if (feasible(chosen)) {
        if (hand && room && chosen === lifted) {
            hand.locus = room.locus
            hand.joint = room.linear ? 'linear' : 'curved'
            if (room.fold) hand.fold = room.fold
        }
        else if (hand && locus && (bound.length === component.laws.length ||
            (chosen === projected && component.laws.every(law => law.feature === 'affine' || bound.includes(law))))) {
            hand.locus = locus
            if (chosen === projected) hand.affine = affine
        }
    } else if (feasible(chosen, bound) && feasible(solve(committed)) && restHolds()) {
        let lo = 0
        let hi = 1
        for (let step = 0; step < 16; step++) {
            const mid = (lo + hi) / 2
            const candidate = solve([
                committed[0] + (wish[0] - committed[0]) * mid,
                committed[1] + (wish[1] - committed[1]) * mid,
                committed[2] + (wish[2] - committed[2]) * mid,
            ])
            if (feasible(candidate)) { lo = mid; chosen = candidate } else hi = mid
        }
        if (lo === 0) chosen = (useJointHand && affine) ? solve(wish) : initial
    }

    verdict.pose = chosen.get(writer)
    for (const id of component.frames) {
        const frame = registry.get(id)
        if (!frame || frame === writer) continue
        const pose = chosen.get(frame)
        if (!pose) continue
        const member = verdict.component.find((m) => m.frame === frame)
        if (member) { member.pose = pose; continue }
        const at = SE3.compose(memoWorld.transform(frame), pose).position
        if (hand?.fold || len(sub(at, memoWorld.read(frame, null).position)) > CONTINUATION_EDIT_TOL)
            verdict.component.push({ frame, pose })
    }
    return verdict
}

function componentMeetCandidate(spec, candidate, comp, pump, scope, world, retained = null) {
    const writer = spec.operation?.policy === 'target-only' ? spec.operation.movable[0] : null
    const meeters = comp.laws.filter(law => AUTHORED[law.feature]?.meet &&
        (writer == null || law.endpoints[0] === writer))
    if (meeters.length === 0) return INAPPLICABLE
    const p = meeters[0].endpoints[0]
    const point = p == null ? null : pump.registry.get(p)

    if (retained !== null) {
        const fact = point && eligibilityOf(point, scope, pump.registry)
        if (!point || !meeters.every((law) => law.endpoints[0] === p) ||
            !spec.operation?.movable?.includes(p) || !retained(p) ||
            !(fact?.exposed && fact.seated && fact.settled && !fact.owned && !fact.broken && !fact.held && !fact.pinned)) {
            return INAPPLICABLE
        }

        const source = (pump.hands?.selectionWorld(point) ?? world).read(point, null).position
        if (lawViolation(scope, new Map([[point, positionPose(world, point, source)]]),
            pump.registry, world).status === 'valid') {
            return settle(spec, candidate, new Map([[p, source]]), pump, scope, world, { permitted: [p] })
        }
    }
    if (!meeters.every((law) => law.endpoints[0] === p)) return unsupported(spec, 'a relation names another point')
    if (!point) return unsupported(spec, 'the point is not seated')
    return placeAtMeet(spec, candidate, comp, pump, scope, world, point)
}

function anchoredMeet(spec, candidate, free, pump, scope, world) {
    if (free.length !== 1) return INAPPLICABLE
    const [id] = free
    const local = motionScope(scope, free)
    if (local.pins.has(id) || local.frames.size !== local.pins.size + 1 ||
        !local.laws.some(law => law.feature === 'distance') ||
        !local.laws.every(law => pointCut(law) || law.feature === 'position' || law.feature === 'distance')) return INAPPLICABLE
    return placeAtMeet(spec, candidate, local, pump, scope, world, pump.registry.get(id))
}

function coordinateDomain(rows) {
    const sets = rows.map(law => AUTHORED.coordinate.set(law))
    return sets.every(Boolean) ? meetAll(sets) : null
}

function siblingReach(spec, candidate, scope, pump, requested, component = null) {
    if (requested.explicit || spec.drivers || spec.sources?.length || spec.observer.installation) return null
    const coordinate = candidate.feature === 'coordinate'
    const { registry, hands } = pump
    let [p] = candidate.endpoints
    if (coordinate) {
        if (!spec.target || registry.get(p) !== spec.target ||
            !scope.some(law => (law.feature === 'distance' || sharedEquation(law)) && law.endpoints.includes(p))) return null
    } else {
        if (candidate.feature !== 'distance' || requested.policy !== 'balanced') return null
        if (component) {
            const other = component.laws.find(law => law !== candidate && law.feature === 'distance')
            if (!other) return null
            p = candidate.endpoints.find(id => other.endpoints.includes(id))
            if (p == null) return null
        } else if (!requested.movable.some(id => hands?.hasInput(registry.get(id)))) return null
    }

    const { laws, frames } = component ?? componentOf(scope, [p])
    if (!coordinate && !component && laws.length !== 1) return null
    if (scope.some(law => law.sourceIds?.some(id => frames.has(id) && !law.endpoints.includes(id)))) return null
    let input
    for (const id of frames) {
        const f = registry.get(id)
        if (!f || f.parent !== spec.observer || f.parent.children?.get(f.name) !== f ||
            !availableToMove(f) || f.inFlight || pump.carriers?.has(f)) return null
        if (!hands?.hasInput(f)) continue
        if (input) return null
        input = f
    }

    if (coordinate && laws.some(sharedEquation) && laws.every(law => law.scope === spec.observer.id &&
        law.frame === spec.observer.id && (pointCut(law) || sharedEquation(law)))) {
        const movable = Object.freeze([...frames])
        return { joint: laws, input, operation: Object.freeze({ ...requested, movable }) }
    }
    const spokes = new Map()
    const cuts = indexByIdentities(laws.filter(law => law.feature === 'coordinate'), law => law.endpoints)
    for (const law of laws) {
        if (law.scope !== spec.observer.id || law.frame !== spec.observer.id ||
            law.sourceIds?.some(id => !law.endpoints.includes(id))) return null
        if (law.feature === 'coordinate') continue
        const term = boundTerm(law)
        if (law.feature !== 'distance' || !hasTwoLiveInputs(term) || !law.endpoints.includes(p)) return null
        const id = law.endpoints.find(other => other !== p)
        if (id == null || spokes.has(id)) return null
        spokes.set(id, law)
    }
    if (!coordinate && !component) return { input }
    const centre = coordinateDomain(cuts.get(p) ?? [])
    if (!centre) return null
    const shared = centre.kind !== 'point' && (spokes.size > 1 || cuts.size > 1)
    const support = shared ? reachSupport(centre) : null
    if (shared && !support) return null
    const policy = !support ? 'prefer-partner' : support.free.length === 3 ? 'bounded-centre' : 'nearest-centre'
    const movable = Object.freeze([p, ...spokes.keys()])
    return { hub: p, input, centre, support, spokes, cuts, laws, operation: Object.freeze({ ...requested, policy, movable }) }
}

function placeSiblings({ hub: p, centre, support, spokes, cuts, laws, input }, ctx, wish) {
    const worlds = new Map([[p, wish]])
    if (input && input.id !== p) worlds.set(input.id, ctx.worldOf(input.id))
    const selected = { worldOf: id => worlds.get(id) ?? ctx.worldOf(id) }
    if (measureLaws(laws, selected).status === 'valid') return { ok: true, worlds }

    const arms = Array.from(spokes, ([id, bar]) => {
        const rows = cuts.get(id) ?? []
        const radius = boundTerm(bar).radius
        return { id, bar, radius, rows: [bar, ...rows], set: coordinateDomain(rows) }
    })
    const name = id => ctx.frameOf(id)?.name ?? id
    const unavailable = (id, arm) => unsupported(ctx,
        `could not place '${name(id)}' under its coordinates and the distance ${arm.radius} at ${ownerLabel(arm.bar)}`)

    function place(id, domain, about, radius) {
        const near = meetNearest(radialContact(domain, selected.worldOf(about), radius), ctx.worldOf(id))
        if (near.ok) worlds.set(id, near.at)
        return near.ok
    }

    if (centre.kind === 'point') worlds.set(p, centre.at)
    else if (support) {
        const spans = arms.map(({ set, radius }) => ({ set, min: radius, max: radius }))
        const at = nearestReach(support, spans, wish)
        if (!at) {
            const shape = ['point', 'rail', 'plane', 'volume'][support.free.length]
            return unsupported(ctx, `no shared reach found for '${name(p)}' in its ${shape}`)
        }
        worlds.set(p, at)
    } else {
        const [arm] = arms
        if (!place(p, centre, arm.id, arm.radius)) return unavailable(p, arm)
    }
    for (const arm of arms) {
        if (measureLaws(arm.rows, selected).status === 'valid') continue
        if (!place(arm.id, arm.set, p, arm.radius) ||
            measureLaws(arm.rows, selected).status !== 'valid') return unavailable(arm.id, arm)
    }
    return { ok: true, worlds }
}

function placeAtMeet(spec, candidate, comp, pump, scope, world, point) {
    const p = point.id
    const ctx = lawCtx(pump.registry, null, world, { writerId: p })

    const query = pointQuery(p, comp.laws, ctx)
    const failed = query.setBearing.find((c) => c.set == null)
    if (failed) return unsupported(spec, `cannot form the ${failed.feature}`)
    const met = meetAll(query.sets)
    if (met.kind === 'empty') {
        if (query.laws.some((law) => law.feature === 'affine' || sharedEquation(law)))
            return unsupported(spec, 'the conditional affine meet is empty with other points held')

        const movers = new Map()
        for (const { law } of query.setBearing) {
            if (law.feature !== 'distance') continue
            const other = law.endpoints.find((id) => id !== p)
            const frame = other != null ? pump.registry.get(other) : null

            if (frame && !placementPoint(scope, frame.id)) movers.set(frame.id, frame)
        }
        if (movers.size > 0) {
            const held = [...movers.values()]
            return { kind: 'obstructed',
                message: `the truths have no point in common while ${held.map((f) => `'${f.name}'`).join(', ')} hold their places`,
                span: spec.owner,
                members: affectedMembers(pump.registry, comp.laws, [p, ...held.map((f) => f.id)]) }
        }
        return { kind: 'contradiction', message: 'the truths have no point in common', span: spec.owner,
            members: affectedMembers(pump.registry, comp.laws, [p]) }
    }
    if (met.kind === 'uncertain' || met.kind === 'unresolved') return unsupported(spec, 'the meet is not a named set')

    const near = meetNearest(met, (pump.hands?.selectionWorld(point) ?? world).read(point, null).position)
    if (!near.ok) return unsupported(spec, 'the meet has no nearest point')

    return settle(spec, candidate, new Map([[point.id, near.at]]), pump, scope, world, { permitted: [point.id] })
}

const drivesPlace = law => law.feature === 'position' || (law.feature === 'coordinate' && law.expression.op === '=')

function drivenTree(candidate, comp) {
    return candidate.feature === 'position' &&
        comp.laws.every(law => law.feature === 'distance' || pointCut(law) ||
            (law.feature === 'position' && law.endpoints[0] === candidate.endpoints[0]))
}

function revisesPlace(spec, candidate, store) {
    if (!drivesPlace(candidate)) return false
    if (spec.drivers) return true
    return spec.owner != null && !spec.sources?.length && store.lawAt?.(candidate.address)?.owner === spec.owner
}

function revisionPlan(spec, laws, pump, reads) {
    const plan = affineResponsePlan(spec.target, laws, pump.registry)
    if (!plan || !reads) return plan
    const separate = laws.every(law => law.feature === 'affine' || placementTerm(law))
    for (const [id, axes] of plan.axes) {
        const follower = new Set([pump.registry.get(id)])
        for (const axis of axes) if (reads(spec.drivers, follower, separate ? axis : null)) axes.delete(axis)
        if (!axes.size) plan.axes.delete(id)
    }
    return plan
}

function affineRevision(spec, candidate, worlds, pump, scope, world) {
    const writer = spec.target
    const { laws } = componentOf(scope, [writer.id])
    const overrides = new Map([[writer, positionPose(world, writer, worlds.get(writer.id))]])
    const ctx = lawCtx(pump.registry, overrides, world)
    const reads = spec.drivers && driverReads(pump, scope)
    const edits = revisionPlan(spec, laws, pump, reads)?.project(ctx)
    if (!edits?.size) return unsupported(spec, 'no affine response with the driving inputs held')
    const proposal = new Map([...worlds, ...edits])
    return settle(spec, candidate, proposal, pump, scope, world, {
        permitted: [...spec.operation.movable, ...edits.keys()],
    })
}

function liveRevision(law, pump) {
    if (!placementTerm(law)) {
        const driver = installedDriver(law, pump.readouts)
        if (!driver || driver.spec.observer !== pump.registry.get(law.scope) ||
            driver.spec.target !== pump.registry.get(driver.spec.target.id)) return null
        return { ...driver.spec, drivers: [driver] }
    }
    const target = pump.registry.get(law.endpoints[0])
    const drivers = target && placementGroups(target, pump).find(group => group.some(d => d.law.address === law.address))
    return drivers ? { ...drivers[0].spec, drivers } : null
}
export function responseProducers(pump) {
    const scope = pump.laws.active()
    const joined = new Set()
    for (const law of scope) {
        if (law.feature !== 'distance' && law.feature !== 'affine') continue
        for (const id of law.endpoints) joined.add(id)
    }
    const producers = new Map()
    if (!joined.size) return producers
    const component = componentLookup(scope)
    const reads = driverReads(pump, scope)
    for (const law of scope) {
        if (!drivesPlace(law) || !joined.has(law.endpoints[0])) continue
        const spec = liveRevision(law, pump)
        if (spec?.address !== law.address) continue
        const comp = component(law.endpoints)
        const add = (frame, axes = 7) => {
            if (!producers.has(frame)) producers.set(frame, new Map())
            for (const { node } of spec.drivers) producers.get(frame).set(node, axes)
        }
        if (drivenTree(law, comp)) {
            const plan = treeFollowers(spec, comp, pump, reads, spec.target.id)
            for (const frame of plan.followers ?? []) add(frame)
        } else if (comp.laws.some(l => l.feature === 'affine')) {
            const plan = revisionPlan(spec, comp.laws, pump, reads)
            for (const [id, axes] of plan?.axes ?? []) {
                let mask = 0
                for (const axis of axes) mask |= 1 << axis
                add(pump.registry.get(id), mask)
            }
        }
    }
    return producers
}

function componentCandidate(spec, candidate, pump, scope, world, anchorHint = null) {
    const comp = componentOf(scope, candidate.endpoints)
    if (comp.laws.length < 2) return INAPPLICABLE

    const drivenPin = spec.drivers && drivenTree(candidate, comp)
    if (!drivenPin && (pointCut(candidate) || candidate.feature === 'distance')) {
        const meet = anchoredMeet(spec, candidate, candidate.endpoints, pump, scope, world)
        if (meet !== INAPPLICABLE) return meet
    }
    if (!drivenPin && comp.laws.some(law => AUTHORED[law.feature]?.meet)) {
        return componentMeetCandidate(spec, candidate, comp, pump, scope, world)
    }

    return treeCandidate(spec, candidate, comp, pump, scope, world, anchorHint, drivenPin)
}

function driverReads(pump, laws) {
    const links = indexByIdentities(laws.filter(law => law.feature === 'distance'), pointSubjects)
    function* neighbours(frame) {
        for (const link of links.get(frame.id) ?? []) {
            for (const id of link.endpoints) {
                const other = pump.registry.get(id)
                if (other && other !== frame) yield other
            }
        }
    }
    return (drivers, followers, axis) => drivers.some(({ law, node }) =>
        pump.readouts.readsAny(node, followers, neighbours, drivesPlace(law) ? null : axis))
}

function conditionOnPlanes(planes) {
    const coordinates = indexByIdentities(planes, pointSubjects)
    for (const cuts of coordinates.values()) cuts.sort((a, b) => a.axis < b.axis ? -1 : a.axis > b.axis ? 1 : 0)
    return (id, edge, centre, radial) => {
        const cuts = coordinates.get(id)
        if (!cuts) return radial
        const query = pointQuery(id, [...cuts, edge], { writerId: id, worldOf: () => centre })
        if (!query.complete) return null
        const near = meetNearest(meetAll(query.sets), radial)
        return near.ok ? near.at : null
    }
}

function treeFollowers(spec, comp, pump, reads, anchorId) {
    const followers = new Set()
    for (const id of comp.frames) {
        if (id === anchorId) continue
        const frame = pump.registry.get(id)
        if (!frame || !frame.done) return unsupported(spec, 'a component member is not settled')
        if (heldFrame(frame)) return INAPPLICABLE
        if (reads) {
            if (frame.parent !== spec.target.parent || !freePoint(frame)) {
                return unsupported(spec, 'a driven follower must be a free sibling')
            }
            followers.add(frame)
        } else if (pinnedLaw(pump.laws, id)) {
            return unsupported(spec, 'a pinned component member cannot be reconfigured yet')
        }
    }
    if (reads && reads(spec.drivers, followers)) {
        return unsupported(spec, 'a driven position cannot move its own inputs')
    }
    return { followers }
}

function treeCandidate(spec, candidate, comp, pump, scope, world, anchorHint, drivenPin) {
    const anchorId = drivenPin ? spec.target.id
        : anchorHint ?? (comp.frames.has(spec.observer.id) ? spec.observer.id : spec.target?.id)
    if (anchorId == null || !comp.frames.has(anchorId)) return unsupported(spec, 'a component outside the declaring frame')

    const anchorPin = drivenPin ? candidate : comp.laws.find((law) => law.feature === 'position' && law.endpoints[0] === anchorId)
    if (!drivenPin && comp.laws.some((law) => law.feature !== 'distance' && law !== anchorPin)) {
        return unsupported(spec, 'a non-distance member is outside the analytic tree')
    }

    const plan = treeFollowers(spec, comp, pump, drivenPin && driverReads(pump, scope), anchorId)
    if (plan.kind) return plan

    const anchorFrame = pump.registry.get(anchorId)
    const anchorWorld = anchorPin ? pinPosition(anchorPin)
        : (anchorFrame ? world.read(anchorFrame, null).position : null)
    if (!anchorWorld) return unsupported(spec, 'the held anchor has no world')
    const worldAt = (id) => {
        if (id === anchorId) return anchorWorld
        const frame = pump.registry.get(id)
        const reference = drivenPin && frame ? pump.hands?.selectionWorld(frame) ?? world : world
        return frame ? reference.read(frame, null).position : null
    }
    const distances = comp.laws.filter((law) => law.feature === 'distance')
    const planes = drivenPin ? comp.laws.filter(pointCut) : []
    const condition = planes.length ? conditionOnPlanes(planes) : null
    const positions = realizeDistanceTree(distances, anchorId, worldAt, (law) => boundTerm(law)?.radius, condition)
    if (!positions) return unsupported(spec, drivenPin ? 'no placement from the anchored distance tree' : 'a cyclic or unanchored component')

    const move = new Map()
    for (const id of comp.frames) {
        if (id === spec.observer.id) continue
        const target = positions.get(id)
        if (target == null || !pump.registry.get(id)) return unsupported(spec, 'a component member left the registry')
        move.set(id, target)
    }

    const permitted = [...comp.frames].filter((id) => id !== spec.observer.id)
    return settle(spec, candidate, move, pump, scope, world, { permitted })
}

function reachOperation(spec, row, candidate) {
    const requested = spec.operation
    if (requested != null && (typeof requested !== 'object' || Array.isArray(requested))) {
        return { kind: "relation", message: "a reach operation must be a question object", span: spec.owner }
    }
    const policy = requested && Object.hasOwn(requested, 'policy') ? requested.policy
        : row.reachPolicy?.(spec) ?? "target-only"
    if (!(row.reachPolicies ?? ["target-only"]).includes(policy)) {
        return { kind: "relation", message: `unknown reach policy '${policy}'`, span: spec.owner }
    }
    const references = candidate.expression?.references ?? candidate.endpoints
    const live = references.filter(isLiveInput)
    const movable = requested && Object.hasOwn(requested, 'movable') ? requested.movable
        : (policy === "balanced" ? live : [spec.target?.id ?? live[0]])
    if (!Array.isArray(movable) || movable.some((id) => !live.includes(id))) {
        return { kind: "relation", message: "a reach mover must be a bound live input", span: spec.owner }
    }
    return Object.freeze({
        policy,
        movable: Object.freeze([...new Set(movable)]),
        held: Object.freeze(references.filter((r) => !isLiveInput(r) || !movable.includes(r))),
        request: payloadOf(row.name, boundTerm(candidate)),
        explicit: requested != null,
    })
}

function isolatedLeaf(spec, candidate, pump, scope, world, references, surviving, operation, retained = null) {
    const term = boundTerm(candidate)
    const live = references.filter(isLiveInput)
    const touched = (id) => surviving.some((law) => (law.endpoints ?? []).includes(id) &&
        AUTHORED[law.feature]?.staticVerdict?.(law)?.status !== 'tautology')
    const isolates = live.filter((id) => !touched(id))

    if (term?.type !== 'distance' || live.length !== 2 || isolates.length !== 1) return INAPPLICABLE
    const leafId = isolates[0]
    if (retained !== null && !retained(leafId)) return INAPPLICABLE
    const leaf = pump.registry.get(leafId)
    const fact = leaf && eligibilityOf(leaf, scope, pump.registry)
    if (!operation.movable.includes(leafId) || !(fact?.exposed && fact.seated && fact.settled &&
        !fact.owned && !fact.broken && !fact.held && !fact.pinned)) return INAPPLICABLE
    const leafCtx = lawCtx(pump.registry, null, pump.hands?.selectionWorld(leaf) ?? world)
    const centre = inputPosition(term.references.find((ref) => ref !== leafId), leafCtx)

    const source = leafCtx.worldOf(leaf)
    const at = lawViolation(scope, new Map([[leaf, positionPose(world, leaf, source)]]),
        pump.registry, world).status === 'valid'
        ? source
        : nearestChild({ centre, at: source, radius: term.radius,
            bond: world.transform(spec.observer).rotation.rotateVec(1, 0, 0) })

    return at ? settle(spec, candidate, new Map([[leafId, at]]), pump, scope, world, { permitted: [leafId] })
        : INAPPLICABLE
}

function reachEnvelope(spec, candidate, scope, ctx, operation, registry, accepted, poseLaws) {
    const copyPose = (pose) => {
        if (!pose) return null
        const copy = SE3.clone(pose)
        return Object.freeze({ ...pose, rotation: Object.freeze(copy.rotation),
            position: Object.freeze(copy.position) })
    }
    const ids = new Set([spec.observer.id, ...poseLaws.flatMap((law) =>
        [...(law.sourceIds ?? law.endpoints ?? []), boundTerm(law)?.frame ?? law.frame])])
    const snapshot = Object.freeze([...ids].filter(id => id != null).map(function snapshotEntry(id) {
        return Object.freeze({ id, live: copyPose(ctx.livePoseOf(id)), placement: copyPose(ctx.placementOf(id)),
            accepted: accepted ? copyPose(accepted.livePoseOf(id)) : null })
    }))
    const byId = new Map(snapshot.map((entry) => [entry.id, entry]))
    const readers = bindWorld((id) => registry.get(id), {
        live: (frame) => byId.get(frame.id)?.live ?? null,
        placement: (frame) => byId.get(frame.id)?.placement ?? null,
    })
    return {
        ...spec, ...ctx, ...readers,
        law: candidate, retained: scope,
        provisional: operation.movable.some(id => registry.get(id)?.handBase?.provisional),
        separateInputs: sharedEquation(candidate) && operation.movable.some(id => {
            const base = registry.get(id)?.handBase
            return base && !base.fold
        }),
        operation: Object.freeze({ ...operation, snapshot }),
        reachPolicy: operation.policy,
        reachRequest: operation.request,
        measurementContext: spec.observer ?? null,
        acceptedOf: (id) => byId.get(id)?.accepted?.position ?? readers.worldOf(id),
    }
}

export function applyLaw(spec, pump, world) {
    const row = AUTHORED[spec.feature]
    if (!row?.propose || !row?.validate) return { kind: 'unsupported', message: `Unsupported law: ${spec.feature}`, span: spec.owner }

    const references = spec.term?.references ?? spec.references ?? row.endpoints(spec)

    const candidate = bindDeclaration({
        feature: spec.feature, endpoints: references, scope: spec.observer.id,
        witnesses: spec.witnesses, sourceIds: spec.sources,
        frame: spec.reference?.id ?? (row.reference && spec.observer.installation === true
            ? spec.observer.receiver.id : spec.observer.id),
        predicate: spec.term ? (payloadOf(spec.feature, spec.term) ?? spec.value) : spec.value,
        owner: spec.owner, source: spec.source ?? spec.expression ?? null,
        expression: spec.term, axis: spec.axis, op: spec.op, cue: spec.cue ?? null,
    })
    return realizeReach(spec, [candidate], pump, world)
}

export function revisionInputs({ spec, raw, node }, pump) {
    const law = pump.laws.lawAt(spec.address)
    if (!law || !spec.target || spec.target.error) return null
    if (!spec.target.done && spec.target.suspension?.kind !== 'admission') return null
    const revision = liveRevision(law, pump)
    if (!revision || revision.drivers.some(d => d.raw === undefined)) return null
    const current = revision.drivers.find(d => d.node === node && d.spec === spec)
    if (!current || !same(current.raw, raw)) return null
    return prepareRevision(revision, pump)
}

function prepareRevision(revision, pump) {
    const [writer] = revision.drivers
    let position = null
    for (const d of revision.drivers) {
        if (placementTerm(d.law)) d.sources = pump.readouts.framesOf(d.node)
        d.value = d.law.kind === 'point' ? toSpace(d.raw) : d.raw
        if (d.law.feature === 'position' && (d === writer || !d.value)) position = d.value
    }
    const current = () => revision.drivers.every(d => {
        if (pump.laws.lawAt(d.law.address) !== d.law) return false
        const answer = pump.readouts.drivenAnswer(d.law.scope, d.law.address)
        return answer?.id === d.node && answer.drives.spec === d.spec && same(answer.value, d.raw) &&
            (!d.sources || d.sources.every(frame => liveIn(pump.registry, frame)))
    })
    return {
        nodes: revision.drivers.map(d => d.node), spec: writer.spec, position, current,
        propose(world, run) {
            if (!current()) return { kind: 'stale' }
            const candidates = []
            for (const d of revision.drivers) {
                if (d.law.feature === 'position' && !AUTHORED.position.agrees(d.value, position)) return { kind: 'rejected' }
                const candidate = reviseLaw(d.law, d.value, d.sources)
                if (!candidate) return { kind: 'stale' }
                candidates.push(candidate)
            }
            return realizeReach(revision, candidates, pump, world, run)
        },
    }
}

export function placementRevisions(target, pump, world) {
    const readings = []
    for (const drivers of placementGroups(target, pump)) {
        const revision = { ...drivers[0].spec, drivers }
        const terms = drivers.map(({ law, raw, spec }) => ({
            source: law.scope, name: spec.observer.name, line: law.owner?.line,
            feature: law.feature, frame: law.frame, axis: law.axis, op: law.expression.op,
            installed: law.predicate, desired: raw,
        }))
        if (revision.drivers.some(d => d.raw === undefined)) {
            readings.push({ terms, status: 'unavailable' })
            continue
        }
        const attempt = prepareRevision(revision, pump)
        if (attempt.spec.feature === 'position' && !attempt.position) {
            readings.push({ terms, status: 'unavailable', reason: 'the requested point has no finite placement' })
            continue
        }
        const outcome = attempt.propose(world)
        let status = outcome.kind
        if (status === 'commit') {
            status = revision.drivers.every(d => same(d.law.predicate, d.value)) ? 'satisfied' : 'admissible'
        }
        readings.push({ terms, status, reason: outcome.message })
    }
    return readings
}

function proposalEnvelope(spec, candidates, scope, siblings, pinWorld, pump, world, row, references) {
    const [candidate] = candidates
    const { operation } = spec
    const { policy } = operation
    const subjects = candidate.feature === 'affine' || sharedEquation(candidate) ? spec.participants ?? [] : [spec.target]
    const selection = siblings?.input ? pump.hands.selectionWorld(siblings.input)
        : policy === 'target-only' ? pump.hands?.selectionWorld(...subjects) ?? world : world
    const ctx = lawCtx(pump.registry, null, selection, {
        pinWorld,
        conflictAt: (target, worldPos) => conflictAt(target, worldPos, pump.laws, pump.registry, world),
        ownerOf: ownerLabel,
        tie: world.transform(spec.observer).rotation.rotateVec(policy === 'balanced' && references[0] > references[1] ? -1 : 1, 0, 0),
    })
    const free = candidate.feature === 'affine' ? operation.movable.filter(id => !placementPoint(scope, id)) : []
    const proposalScope = free.length ? motionScope(scope, free).laws : scope
    const poseLaws = row.proposalSnapshot === 'participants' && !siblings?.operation ? candidates : proposalScope
    return reachEnvelope(spec, candidate, proposalScope, ctx, operation, pump.registry,
        lawCtx(pump.registry, null, world), poseLaws)
}

function reachProposal(row, envelope, candidates, siblings, registry, scope) {
    const { law: candidate, owner, target, observer } = envelope
    if (siblings?.operation && candidate.feature === 'distance') {
        return placeSiblings(siblings, envelope, envelope.worldOf(siblings.hub))
    }
    const placed = row.propose(envelope, candidates)
    if (!placed.ok) {
        if (placed.kind === 'obstructed' || placed.kind === 'contradiction') {
            return { kind: placed.kind, message: placed.reason, span: owner,
                guides: placed.guides,
                candidate: placed.world ? { frame: target.id, world: placed.world } : null,
                residual: placed.residual ?? null,
                members: affectedMembers(registry, scope,
                    candidate.endpoints, [target, observer]) }
        }
        return { kind: placed.kind ?? 'relation', message: placed.reason, span: owner }
    }
    const check = row.validate({ ...envelope, world: placed.world, worlds: placed.worlds })
    if (!check.ok) return { kind: check.kind ?? 'relation', message: check.reason, span: owner }
    if (!siblings?.operation) return placed
    if (placed.worlds != null) return { kind: 'rejected', message: 'a coordinate proposal must name only its target', span: owner }
    if (siblings.joint) {
        const { movable } = siblings.operation
        const lead = siblings.input?.id ?? target.id
        const room = freedom(siblings.joint, lead, id => movable.includes(id), envelope.worldOf)
        const worlds = room?.project(lead === target.id ? placed.world : envelope.worldOf(lead))
        return worlds ? { ok: true, worlds, plan: { joint: siblings.joint } }
            : unsupported(envelope, 'no joint placement under the coordinate')
    }
    return placeSiblings(siblings, envelope, placed.world)
}

function survivingLaws(spec, candidates, pump) {
    const [candidate] = candidates
    const active = pump.laws.active()
    const prior = candidates.length === 1 && spec.drivers?.[0]?.law
    const replacing = prior && prior.address === candidate.address ? active.indexOf(prior) : -1
    if (replacing >= 0) {
        const surviving = active.slice()
        surviving.splice(replacing, 1)
        return surviving
    }
    if (candidates.length === 1) return active.filter(law => addressOf(law) !== candidate.address)
    return active.filter(law => !candidates.some(c => c.address === addressOf(law)))
}

const noHeldInputs = Object.freeze([])

function realizeReach(spec, candidates, pump, world, run) {
    const [candidate] = candidates
    const methods = methodEpoch
    const row = AUTHORED[candidate.feature]
    const references = candidate.expression?.references ?? candidate.endpoints
    const admitted = references.filter(isLiveInput)
    if (spec.target != null && admitted.length > 0 && !admitted.includes(spec.target.id)) {
        return { kind: 'relation', message: "the operation's target is not among the law's bound participants", span: spec.owner }
    }

    for (const current of candidates) {
        if (!predicateOk(current.feature, boundTerm(current)?.radius ?? current.predicate)) {
            return { kind: 'relation', span: current.owner ?? spec.owner,
                message: `a ${current.feature} payload must be finite${current.guards?.nonNegative ? ' and non-negative' : ''}` }
        }
    }
    const pins = run && !run.mixed && candidates.length === 1 ? pinProposal(spec, candidate, pump, run, methods) : null
    const surviving = pins?.background ?? survivingLaws(spec, candidates, pump)
    const scope = [...surviving, ...candidates]
    if (spec.drivers && !spec.target.done) {
        if (lawViolation(scope, null, pump.registry, world).status !== 'valid') return { kind: 'rejected' }
        return { kind: 'commit', poses: [], laws: candidates, address: candidate.address, span: spec.owner }
    }
    if (pins && spec.operation == null && spec.privateMovers == null &&
        candidate.endpoints === spec.drivers[0].law.endpoints && pins.current()) {
        const operation = Object.freeze({
            policy: 'target-only', movable: candidate.endpoints, held: noHeldInputs,
            request: candidate.predicate, explicit: false,
        })
        return finishReach({ ...spec, operation }, candidates, pump, scope, world,
            { world: candidate.predicate }, operation, pins)
    }
    const requested = reachOperation(spec, row, candidate)
    if (requested.kind) return requested
    const pinWorld = (id) => pump.registry.get(id) ? pinPosition(pinnedLaw(surviving, id)) : null
    for (const current of candidates) {
        const others = candidates.length > 1 ? scope.filter(law => law !== current) : surviving
        const contract = AUTHORED[current.feature]
        const fact = contract.staticVerdict?.(current) ?? contract.fixedVerdict?.(current, pinWorld, others)
        if (fact?.status === 'contradiction') {
            return { kind: 'contradiction', message: fact.reason, guides: fact.guides, residual: fact.residual ?? null,
                span: current.owner ?? spec.owner, members: affectedMembers(pump.registry, scope, references) }
        }
    }
    let siblings = siblingReach(spec, candidate, scope, pump, requested)
    let operation = siblings?.operation ?? requested
    spec = { ...spec, operation }
    if (operation.policy === 'balanced') {
        const current = lawViolation(scope, new Map(), pump.registry, world)
        if (current.status === 'valid' && !siblings?.input) {

            const retained = (id) => pump.hands?.hasInput(pump.registry.get(id)) === true
            if ((operation.movable ?? []).some(retained)) {
                const leaf = isolatedLeaf(spec, candidate, pump, scope, world, references, surviving,
                    operation, retained)
                if (leaf !== INAPPLICABLE) return leaf
                const meetScope = componentOf(scope, references)
                if (meetScope.laws.length > 1) {
                    const meet = componentMeetCandidate(spec, candidate, meetScope, pump, scope, world, retained)
                    if (meet !== INAPPLICABLE) return meet
                }
            }
            return { kind: 'commit', poses: [], address: candidate.address,
                law: candidate, span: spec.owner }
        }
        if (current.status === 'cannot-measure' && current.law !== candidate) return unsupported(spec, current.reason)
        const comp = componentOf(scope, references)
        const geometric = comp.laws.filter((law) =>
            AUTHORED[law.feature]?.staticVerdict?.(law)?.status !== 'tautology')
        const scalesAlongTilt = candidate.feature === 'distance' && references.length === 2 && references[0] !== references[1] &&
            geometric.every(law => law === candidate || (law.feature === 'tilt' && law.endpoints.every(id => references.includes(id))))
        if (geometric.length > 1 && !scalesAlongTilt) {

            const anchors = [...comp.frames].filter((id) => {
                const frame = pump.registry.get(id)
                const e = frame && eligibilityOf(frame, scope, pump.registry)

                return !!e && (!(e.exposed && e.seated && e.settled && !e.owned && !e.broken) || e.held || e.pinned)
            })

            const leaf = isolatedLeaf(spec, candidate, pump, scope, world, references, surviving, operation)
            if (leaf !== INAPPLICABLE) return leaf
            if (candidate.feature === 'distance') {
                const free = operation.movable.filter(id => !anchors.includes(id) && !placementPoint(comp.laws, id))
                const meet = anchoredMeet(spec, candidate, free, pump, scope, world)
                if (meet !== INAPPLICABLE) return meet
            }
            if (anchors.length === 1) {
                const joint = componentCandidate(spec, candidate, pump, scope, world, anchors[0])
                if (joint !== INAPPLICABLE) return joint
            }
            const seeded = [...comp.frames].map((id) => pump.registry.get(id)).filter((f) => f?.handBase)
            if (seeded.length > 0) {
                const bases = new Map(seeded.map((f) => [f, f.handBase]))
                if (lawViolation(scope, bases, pump.registry, world).status === 'valid') {
                    return {
                        kind: 'commit',
                        poses: seeded.map((frame) => ({ frame, pose: frame.handBase })),
                        address: candidate.address,
                        law: candidate,
                        span: spec.owner,
                    }
                }
            }
            siblings = siblingReach(spec, candidate, scope, pump, requested, comp)
            if (!siblings) return unsupported(spec, 'free-pair initialization cannot reconfigure coupled obligations yet')
            operation = siblings.operation
            spec = { ...spec, operation }
        }
    }
    const envelope = pins
        ? { law: candidate, target: spec.target, observer: spec.observer, owner: spec.owner, operation }
        : proposalEnvelope(spec, candidates, scope, siblings, pinWorld, pump, world, row, references)
    const proposal = reachProposal(row, envelope, candidates, siblings, pump.registry, scope)
    if (!proposal.ok) return proposal
    return finishReach(spec, candidates, pump, scope, world, proposal, envelope.operation, pins, siblings)
}

function finishReach(spec, candidates, pump, scope, world, proposal, operation, pins, siblings) {
    const [candidate] = candidates
    const { policy } = operation
    const references = candidate.expression?.references ?? candidate.endpoints
    const worlds = proposal.worlds ?? new Map([[operation.movable[0], proposal.world]])
    if (policy === 'balanced' && (worlds.size !== new Set(references).size ||
        [...worlds.keys()].some((id) => !references.includes(id)))) {
        return { kind: 'relation', message: 'a free-pair proposal must name only its bound participants', span: spec.owner }
    }

    const outcome = settle(spec, candidate, worlds, pump, scope, world, {

        pins,
        plan: proposal.plan,
        permitted: [...operation.movable, ...(spec.privateMovers ?? [])],
        fail: siblings?.operation ? null : (gate, poses) => {
            if (pins?.background) scope = [...survivingLaws(spec, candidates, pump), candidate]
            if (candidate.feature === 'affine') return unsupported(spec, conflictMessage(gate.law, candidate))
            if (policy === 'balanced') return { kind: 'relation', message: 'the free-pair proposal failed its original predicates', span: spec.owner }

            if (gate.law.feature === 'affine' && revisesPlace(spec, candidate, pump.laws)) {
                return affineRevision(spec, candidate, worlds, pump, scope, world)
            }
            const joint = componentCandidate(spec, candidate, pump, scope, world)
            if (joint !== INAPPLICABLE) return joint
            return { kind: 'obstructed', message: conflictMessage(gate.law, candidate), span: spec.owner,
                candidate: plainPoses(poses), residual: gate.residual,
                members: affectedMembers(pump.registry, scope, candidate.endpoints,
                    [spec.target, spec.observer]) }
        },
    })
    return { ...outcome, ...(candidates.length > 1 && outcome.kind === 'commit' ? { laws: candidates } : {}),
        operation,
        ...(proposal.selection ? { selection: proposal.selection } : {}) }
}
