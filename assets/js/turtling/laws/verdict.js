import { measure } from "./relations.js"
import { meetAll, nearest as meetNearest } from "./meet.js"
import { ACCEPT_TOL } from "./realize.js"
import { AUTHORED, bindWorld, boundTerm, indexByIdentities, isLiveInput, inputPosition, pointQuery, pointSubjects, payloadOf, affineEdits } from "./authored.js"
import { componentOf, realizeDistanceTree } from "./component.js"
import { finite3 } from "./vec3.js"
import { addressOf, bindLaw } from "./replacement.js"
import { predicateOk } from "./expression.js"
import { exposed } from "./batch.js"
import { canMove, lawContext as lawCtx, pinnedLaw, positionPose } from "./candidate.js"
import { affineHandWitness } from '../participation.js'
import { nearestChild } from "./following.js"
import { heldIdentity, coincidentPartners, heldFrame, hasBody } from "./constraints.js"

export { heldFrame }
import { conditionOf, FINITE } from "../numerics.js"
import { SE3 } from "../se3.js"
import { toLocalPoint } from "../localize.js"

const LAWFUL = Object.freeze({ status: 'valid' })
const cannotMeasure = (law, reason) => ({ status: 'cannot-measure', law, reason })

export function lawViolation(activeLaws, overrides, registry, world) {
    if (!activeLaws || activeLaws.length === 0) return LAWFUL
    const ctx = lawCtx(registry, overrides, world)
    for (const law of activeLaws) {
        const row = AUTHORED[law.feature]
        if (!row?.measure) return cannotMeasure(law, `the whole-law gate does not recognize '${law.feature}'`)
        const check = row.measure(law, ctx)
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
    for (const law of laws.active()) {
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

function settle(spec, candidate, worlds, pump, scope, world, { permitted, fail = null, stale = STALE_OUTCOME(spec), heads = null } = {}) {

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
    poses = pump.hands?.prepare(poses, scope) ?? poses
    const check = lawViolation(scope, new Map(poses.map(({ frame, pose }) => [frame, pose])), pump.registry, world)
    if (check.status === 'cannot-measure') return { kind: 'unresolved', message: check.reason, span: spec.owner }
    if (check.status !== 'valid') {

        return fail ? fail(check, poses) : { kind: 'rejected', message: 'the candidate fails its original truths', span: spec.owner }
    }
    return { kind: 'commit', poses, address: candidate.address, law: candidate, heads: heads ?? poses, span: spec.owner }
}

const CONTINUATION_STEP_TOL = 1e-9

const CONTINUATION_EDIT_TOL = 1e-9

export function continueLaws(verdict, writer, registry, laws, world) {
    if (!laws || verdict.kind !== 'accept') return verdict
    const requested = new Map([[writer, verdict.pose], ...verdict.component.map((m) => [m.frame, m.pose])])
    const activeLaws = laws.active()
    const component = componentOf(activeLaws, [writer.id])
    const pointIncidence = indexByIdentities(component.laws, pointSubjects)

    const bound = component.laws.filter((law) => {
        const others = (law.endpoints ?? []).filter((id) => id !== writer.id)
        return others.length === 0 || others.every((id) => !canMove(registry.get(id), activeLaws))
    })
    const wish = world.read(writer, requested).position

    if (!finite3(wish)) return verdict
    const committed = world.read(writer, null).position
    const displaced = (was, next) => was === undefined ||
        Math.hypot(...next.position.map((v, i) => v - was.position[i])) > CONTINUATION_STEP_TOL

    const solve = (writerWorld) => {
        const work = new Map()

        const writerLocal = (at) => ({ rotation: verdict.pose.rotation,
            position: toLocalPoint(world.transform(writer), at) })
        const ctx = lawCtx(registry, work, world, { writerId: writer.id })

        const place = (frame, from, reference, keep) => {
            const query = pointQuery(frame.id, from, { ...ctx, writerId: frame.id })
            const sets = query.setBearing.map((c) => c.set)
            if (sets.length === 0 || sets.some((set) => !set)) return null
            const met = meetAll(sets)
            if (met.kind !== 'empty') {
                const near = meetNearest(met, reference, { keep })
                if (near.ok) return near.at
            }

            let at = null
            let gap = -1
            for (const set of sets) {
                const near = meetNearest(set, reference, { keep })
                if (!near.ok) continue
                const d = Math.hypot(...near.at.map((v, i) => v - reference[i]))
                if (d > gap) { gap = d; at = near.at }
            }
            return at
        }
        work.set(writer, writerLocal(writerWorld))

        if (bound.length > 0) {
            const at = place(writer, bound, writerWorld, world.read(writer, null).position)
            if (at) work.set(writer, writerLocal(at))
        }
        if (component.laws.some((law) => law.feature === 'affine')) {
            const edits = affineEdits(component.laws, [writer.id], ctx, (id) => {
                const frame = registry.get(id)
                return !!frame && frame !== writer && (frame.parent === writer.parent || affineHandWitness(writer, frame, component.laws)) && canMove(frame, activeLaws)
            })
            if (edits?.size) {
                const candidate = new Map(work)
                for (const [id, at] of edits) {
                    const frame = registry.get(id)
                    candidate.set(frame, positionPose(world, frame, at))
                }
                if (lawViolation(component.laws, candidate, registry, world).status === 'valid') return candidate
            }
        }
        if (component.laws.some(law => law.witnesses?.length)) return work
        let changed = true
        for (let sweep = 0; changed && sweep <= 2 * component.frames.size + 2; sweep++) {
            changed = false
            for (const id of component.frames) {
                const frame = registry.get(id)
                if (!frame || frame === writer) continue
                if (!canMove(frame, activeLaws)) continue
                const here = world.read(frame, work).position
                const at = place(frame, pointIncidence, here, world.read(frame, null).position)
                if (!at) continue
                const next = positionPose(world, frame, at)
                if (!displaced(work.get(frame), next)) continue
                work.set(frame, next)
                changed = true
            }
        }
        return work
    }

    const feasible = (work) => lawViolation(laws.active(), work, registry, world).status === 'valid'

    let chosen = solve(wish)
    if (!feasible(chosen) && feasible(solve(committed))) {

        let lo = 0
        let hi = 1
        for (let step = 0; step < 16; step++) {
            const mid = (lo + hi) / 2
            const candidate = solve(committed.map((v, i) => v + (wish[i] - v) * mid))
            if (feasible(candidate)) { lo = mid; chosen = candidate } else hi = mid
        }
        if (lo === 0) chosen = solve(wish)
    }

    verdict.pose = chosen.get(writer)
    for (const id of component.frames) {
        const frame = registry.get(id)
        if (!frame || frame === writer) continue
        const pose = chosen.get(frame)
        if (!pose) continue
        const member = verdict.component.find((m) => m.frame === frame)
        if (member) { member.pose = pose; continue }
        const at = SE3.compose(world.transform(frame), pose).position
        if (Math.hypot(...at.map((v, i) => v - world.read(frame, null).position[i])) > CONTINUATION_EDIT_TOL)
            verdict.component.push({ frame, pose })
    }
    return verdict
}

function componentMeetCandidate(spec, candidate, comp, pump, scope, world, retained = null) {
    const meeters = comp.laws.filter((law) => AUTHORED[law.feature]?.meet)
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
    const ctx = lawCtx(pump.registry, null, world, { writerId: p })

    const query = pointQuery(p, comp.laws, ctx)
    const failed = query.setBearing.find((c) => c.set == null)
    if (failed) return unsupported(spec, `cannot form the ${failed.feature}`)
    const met = meetAll(query.sets)
    if (met.kind === 'empty') {
        if (query.laws.some((law) => law.feature === 'affine'))
            return unsupported(spec, 'the conditional affine meet is empty with other points held')

        const movers = new Map()
        for (const { law } of query.setBearing) {
            if (law.feature !== 'distance') continue
            const other = law.endpoints.find((id) => id !== p)
            const frame = other != null ? pump.registry.get(other) : null

            if (frame && !pinnedLaw(pump.laws, frame.id)) movers.set(frame.id, frame)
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

function componentCandidate(spec, candidate, pump, scope, world, anchorHint = null) {
    const comp = componentOf(scope, candidate.endpoints)
    if (comp.laws.length < 2) return INAPPLICABLE

    if (comp.laws.some((law) => AUTHORED[law.feature]?.meet)) {
        return componentMeetCandidate(spec, candidate, comp, pump, scope, world)
    }

    return treeCandidate(spec, candidate, comp, pump, scope, world, anchorHint)
}

function treeCandidate(spec, candidate, comp, pump, scope, world, anchorHint) {

    const anchorId = anchorHint ?? (comp.frames.has(spec.observer.id) ? spec.observer.id : spec.target?.id)
    if (anchorId == null || !comp.frames.has(anchorId)) return unsupported(spec, 'a component outside the declaring frame')

    const anchorPin = comp.laws.find((law) => law.feature === 'position' && law.endpoints[0] === anchorId)
    if (comp.laws.some((law) => law.feature !== 'distance' && law !== anchorPin)) {
        return unsupported(spec, 'a non-distance member is outside the analytic tree')
    }

    for (const id of comp.frames) {
        if (id === anchorId) continue
        const frame = pump.registry.get(id)

        if (!frame || !frame.done) return unsupported(spec, 'a component member is not settled')
        if (heldFrame(frame)) return INAPPLICABLE
        if (pinnedLaw(pump.laws, id)) return unsupported(spec, 'a pinned component member cannot be reconfigured yet')
    }

    const anchorFrame = pump.registry.get(anchorId)
    const anchorWorld = anchorPin ? pinPosition(anchorPin)
        : (anchorFrame ? world.read(anchorFrame, null).position : null)
    if (!anchorWorld) return unsupported(spec, 'the held anchor has no world')
    const worldAt = (id) => {
        if (id === anchorId) return anchorWorld
        const frame = pump.registry.get(id)
        return frame ? world.read(frame, null).position : null
    }
    const distances = comp.laws.filter((law) => law.feature === 'distance')
    const positions = realizeDistanceTree(distances, anchorId, worldAt, (law) => boundTerm(law)?.radius)
    if (!positions) return unsupported(spec, 'a cyclic or unanchored component')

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

function reachEnvelope(spec, candidate, scope, ctx, operation, registry, accepted = null) {
    const copyPose = (pose) => {
        if (!pose) return null
        const copy = SE3.clone(pose)
        return Object.freeze({ ...pose, rotation: Object.freeze(copy.rotation),
            position: Object.freeze(copy.position) })
    }
    const ids = new Set([spec.observer.id, ...scope.flatMap((law) =>
        [...(law.sourceIds ?? law.endpoints ?? []), boundTerm(law)?.frame ?? law.frame])])
    const snapshot = Object.freeze([...ids].filter((id) => id != null).map((id) =>
        Object.freeze({ id, live: copyPose(ctx.livePoseOf(id)), placement: copyPose(ctx.placementOf(id)),
            accepted: accepted ? copyPose(accepted.livePoseOf(id)) : null })))
    const byId = new Map(snapshot.map((entry) => [entry.id, entry]))
    const readers = bindWorld((id) => registry.get(id), {
        live: (frame) => byId.get(frame.id)?.live ?? null,
        placement: (frame) => byId.get(frame.id)?.placement ?? null,
    })
    return {
        ...spec, ...ctx, ...readers,
        law: candidate, retained: scope,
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

    const admitted = references.filter(isLiveInput)
    if (spec.target != null && admitted.length > 0 && !admitted.includes(spec.target.id)) {
        return { kind: 'relation', message: `the operation's target is not among the law's bound participants`, span: spec.owner }
    }
    const candidate = bindLaw({
        feature: spec.feature,
        endpoints: references,
        scope: spec.observer.id,
        witnesses: spec.witnesses,
        sourceIds: spec.sources,
        frame: row.reference === 'placement' && spec.observer.installation === true
            ? spec.observer.receiver.id : spec.observer.id,

        predicate: spec.term ? (payloadOf(spec.feature, spec.term) ?? spec.value) : spec.value,
        owner: spec.owner,
        source: spec.source ?? spec.expression ?? null,
        ...(spec.term ? { expression: spec.term } : {}),
        axis: spec.axis,
    })

    if (!predicateOk(candidate.feature, boundTerm(candidate)?.radius ?? candidate.predicate)) {
        return { kind: 'relation', span: spec.owner,
            message: `a ${candidate.feature} payload must be finite${candidate.guards?.nonNegative ? ' and non-negative' : ''}` }
    }
    const surviving = pump.laws.active().filter((law) => addressOf(law) !== addressOf(candidate))
    const scope = [...surviving, candidate]
    const operation = reachOperation(spec, row, candidate)
    if (operation.kind) return operation
    const policy = operation.policy
    spec = { ...spec, operation }
    const pinWorld = (id) => pump.registry.get(id) ? pinPosition(pinnedLaw(surviving, id)) : null
    const fact = row.staticVerdict?.(candidate) ?? row.fixedVerdict?.(candidate, pinWorld)
    if (fact?.status === 'contradiction') {
        return { kind: 'contradiction', message: fact.reason, guides: fact.guides, residual: fact.residual ?? null, span: spec.owner,
            members: affectedMembers(pump.registry, scope, references) }
    }
    if (policy === 'balanced') {
        const current = lawViolation(scope, new Map(), pump.registry, world)
        if (current.status === 'valid') {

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
        if (geometric.length > 1) {

            const anchors = [...comp.frames].filter((id) => {
                const frame = pump.registry.get(id)
                const e = frame && eligibilityOf(frame, scope, pump.registry)

                return !!e && (!(e.exposed && e.seated && e.settled && !e.owned && !e.broken) || e.held || e.pinned)
            })

            const leaf = isolatedLeaf(spec, candidate, pump, scope, world, references, surviving, operation)
            if (leaf !== INAPPLICABLE) return leaf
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
            return unsupported(spec, 'free-pair initialization cannot reconfigure coupled obligations yet')
        }
    }
    const selection = policy === 'target-only' ? (pump.hands?.selectionWorld(spec.target) ?? world) : world
    const ctx = lawCtx(pump.registry, null, selection, {
        pinWorld,
        conflictAt: (target, worldPos) => conflictAt(target, worldPos, pump.laws, pump.registry, world),
        ownerOf: ownerLabel,
        tie: world.transform(spec.observer).rotation.rotateVec(policy === 'balanced' && references[0] > references[1] ? -1 : 1, 0, 0),
    })
    const envelope = reachEnvelope(spec, candidate, scope, ctx, operation, pump.registry,
        lawCtx(pump.registry, null, world))
    const placed = row.propose(envelope)
    if (!placed.ok) {
        if (placed.kind === 'obstructed' || placed.kind === 'contradiction') {
            return { kind: placed.kind, message: placed.reason, span: spec.owner,
                guides: placed.guides,
                candidate: placed.world ? { frame: spec.target.id, world: placed.world } : null,
                residual: placed.residual ?? null,
                members: affectedMembers(pump.registry, scope,
                    candidate.endpoints, [spec.target, spec.observer]) }
        }
        return { kind: placed.kind ?? 'relation', message: placed.reason, span: spec.owner }
    }
    const check = row.validate({ ...envelope, world: placed.world, worlds: placed.worlds })
    if (!check.ok) return { kind: check.kind ?? 'relation', message: check.reason, span: spec.owner }

    const worlds = placed.worlds ?? new Map([[operation.movable[0], placed.world]])
    if (policy === 'balanced' && (worlds.size !== new Set(references).size ||
        [...worlds.keys()].some((id) => !references.includes(id)))) {
        return { kind: 'relation', message: 'a free-pair proposal must name only its bound participants', span: spec.owner }
    }

    const outcome = settle(spec, candidate, worlds, pump, scope, world, {

        permitted: [...operation.movable, ...(spec.privateMovers ?? [])],
        fail: (gate, poses) => {
            if (candidate.feature === 'affine') return unsupported(spec, conflictMessage(gate.law, candidate))
            if (policy === 'balanced') return { kind: 'relation', message: 'the free-pair proposal failed its original predicates', span: spec.owner }

            const joint = componentCandidate(spec, candidate, pump, scope, world)
            if (joint !== INAPPLICABLE) return joint
            return { kind: 'obstructed', message: conflictMessage(gate.law, candidate), span: spec.owner,
                candidate: plainPoses(poses), residual: gate.residual,
                members: affectedMembers(pump.registry, [...surviving, candidate], candidate.endpoints,
                    [spec.target, spec.observer]) }
        },
    })
    return { ...outcome, operation: envelope.operation,
        ...(placed.selection ? { selection: placed.selection } : {}) }
}
