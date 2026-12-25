import { createFrame, frameAt, frameExtent, isBeing, isLiveBeing, liveIn, ownedFrames } from "./frame.js"
import { Drawing, recordSource, valueSource } from "./bindings.js"
import {
    visitPostOrder, allDone, sumCounts, frameAddress, metaRootFrame, topLevelFrame, resolveReserved,
    findInTree, findFrame, findReferenceFrame, localPoseAt, placementChain, placementHeads,
    coherentPose, committedPose, hasFlyingAncestor, worldTransform, relativeTransform, inkBasisOf,
    inkWorldTransform, frameWorldTransform, ancestorMovedDuring, basisAt,
    atRest, headPoseAt,
} from "./frame_tree.js"
import { facingOf, positionOf, retainFacing, refreshFacings, releaseFacings } from "./facing.js"
import { archiveFlowSegment } from "./epoch.js"
import { rememberPlacement } from "./placement_passage.js"
import { isWithinRegion, isSuppliedParticipant, mayAddressParticipant, affineHome, affineScope, localToAffine, affineForwarded, affineWitness, affineHandWitness } from "./participation.js"
import { createExecution } from "./execution.js"
import { createAmbientStore } from "./ambient_beings.js"
import { installAmbientDoor } from "./ambient.js"
import { report, notice as noticeWire } from "./report.js"
import { matchPattern } from "./match.js"
import { execute, createActorState, headEventOf, timedRunOf, mayAffectBindings } from "./executor.js"
import { contractOf } from "./commands.js"
import { sameStartingStyle } from "./instruments.js"
import { cuesOf, attachCue, inkPath } from "./stroke.js"
import { tagRun } from "./ink.js"
import { createCueLedger, inkCue, recordFlightCue } from "./cue_ledger.js"
import { traceEvidence, sourceAdmission, walkRunsAt, recordFlowTrace } from './trace_evidence.js'
import { deriveBatch, exposed, freePoint } from "./laws/batch.js"
import { createHandState } from "./laws/hand_state.js"
import { handPassage } from "./laws/hand.js"
import { displacement, motionEffect } from "./laws/outcome.js"
import { copyChoices } from "./laws/hand_choices.js"
import { resolveTarget, reservedUnreached } from "./laws/resolution.js"
import { addressOf, awaitingPlacement, bindLaw, createLawStore, incidentLaws } from "./laws/replacement.js"
import { lawViolation, brokenLaw, heldFrame, continueLaws, certifyLiveAffine, conflictMessage, affectedMembers, plainPoses, applyLaw, revisionInputs, placementRevisions, responseProducers } from "./laws/verdict.js"
import { programFollowing } from "./laws/program_following.js"
import { coupledPath } from "./laws/coupled_path.js"
import { walkOnGround } from "./laws/stride.js"
import { hasTurns, linkTurns, turnRatios } from "./laws/turns.js"
import { motionScope } from "./laws/component.js"
import { canMove } from "./laws/candidate.js"
import { predicateOk } from "./laws/expression.js"
import { AUTHORED, axisMask, bindWorld, boundReferences, driveOf, mayEstablishOf, makeLengthTerm, makeAffineTerm, placementPoint } from "./laws/authored.js"
import { meetAll, nearest } from "./laws/meet.js"
import { measure, headingOf, elevationOf } from "./laws/relations.js"
import { createReadouts, same as sameValue } from "./laws/readout.js"
import { sameFactorValues } from "./laws/reactive.js"
import { sameUse, useFrames } from "./laws/use.js"
import { identicalPose, SE3, SO3, cloneQuat } from "./se3.js"
import { Versor } from "./mafs/versors.js"
import { storageSpace } from "./localize.js"
import {
    expressPose, isThenable, interpretReply, motionDestination, motionAttempt,
    requestShell, verdictEntries, normalizeDeclared, certifyFinal, refuseMalformedProposal, checkMotion,
} from "./motion_cert.js"
import { frameLabel, snapshotFact } from "./observation.js"
import { keyedSeed, keyedStream } from "./mafs/keyed_stream.js"
import { ratioNumber } from "./mafs/rational.js"
import { chargeInk, woundInk, enforceResidency, resetInk, createStock } from "./ledger.js"
import { toSpace } from "./space.js"
import { geometryCall, isPath, snapshotPath } from "./geometry.js"
import { mountPath, StandingTrace, passageReadings, interruptReadings, projectRoads, recordTravel, retireTraces, observeFlight, cutCarriage, finishReadings, finishLandings, observeSample } from "./standing_trace.js"
import { ABSENT, createValueBindings } from "./value_bindings.js"
import { createCarrierStore } from "./carrier.js"
import { createGhostLedger } from "./ghost_ledger.js"
import { paceMotion, connectedPassage, sweepGrid, flowPoseAt, flowStateAt, readFlowState, flowPassage, flowPolylines, splitFlow, splitCoupledFlow, turnRotation, turnPassage } from "./flow.js"
import { captureInterval, sameInterval, remainderRecord } from "./motion_interval.js"

const driveBlocked = (pump) => pump.held && !pump.drivePermit

const LENS_NAMES = new Set(["eye"])
export function isLensName(name) {
    return LENS_NAMES.has(name)
}

function lensOutput(frame, event) {
    if (frame.isLens && event.type === "head") {
        const world = frameWorldTransform(frame)
        return { type: "view", position: world.position, rotation: world.rotation, fov: event.fov }
    }
    return event
}

function orderExecution(parent, child, prior = null) {
    child.executionOrder = prior?.executionOrder ??
        (parent.nextExecutionOrder = (parent.nextExecutionOrder ?? 0) + 1)
}

function hasMotionOrder(ctx) {
    if (ctx.midInstant || ctx.installations?.size) return true
    for (const child of ctx.children.values()) {
        if (hasMotionOrder(child)) return true
    }
    return false
}

function findFrontier(ctx, limit, execution, best) {
    for (const child of ctx.children.values()) {
        best = findFrontier(child, limit, execution, best)
    }
    if (ctx.installations?.size) {
        for (const record of ctx.installations.values()) {
            best = findFrontier(record.frame, limit, execution, best)
        }
    }
    if (!atRest(ctx) && ctx.resumeAt <= limit && ctx.resumeAt < best && execution.permits(ctx)) {
        best = ctx.resumeAt
    }
    if (ctx.inFlight && ctx.inFlight.t1 <= limit && ctx.inFlight.t1 < best &&
        execution.permits(ctx.inFlight.owner ?? ctx)) {
        best = ctx.inFlight.t1
    }
    return best
}

function visitPostOrderMotionFirst(ctx, fn) {
    if (!hasMotionOrder(ctx)) {
        visitPostOrder(ctx, fn)
        return
    }
    const order = (frame) => {
        const children = [...frame.children.values()]
        for (const record of frame.installations?.values() ?? []) children.push(record.frame)
        if (frame.installations?.size) children.sort((a, b) => a.executionOrder - b.executionOrder)
        const branches = children.map(order)
        branches.sort((a, b) => Number(b.open) - Number(a.open))
        return { frame, branches, open: !!frame.midInstant || branches.some((branch) => branch.open) }
    }
    const visit = ({ frame, branches }) => {
        for (const branch of branches) visit(branch)
        fn(frame)
    }
    visit(order(ctx))
}

function clearGroupFlows(group) {
    if (!group) return
    for (const member of group.members) {
        if (member.target?.inFlight === member) member.target.inFlight = null
        if (member.owner?.awaitingFlow === member) member.owner.awaitingFlow = null
    }
}

function bumpContinuation(frame) {
    const root = metaRootFrame(frame)
    root._continuationRevision = (root._continuationRevision || 0) + 1
}

function cancelFrameFlows(ctx) {
    const hadOutcome = ctx._flowOutcome != null
    const outgoing = ctx.awaitingFlow
    const incoming = ctx.inFlight
    finishReadings(outgoing?.group?.members[0] ?? outgoing)
    finishReadings(incoming?.group?.members[0] ?? incoming)
    clearGroupFlows(outgoing?.group)
    clearGroupFlows(incoming?.group)
    if (outgoing && outgoing.target?.inFlight === outgoing) outgoing.target.inFlight = null
    if (incoming && incoming.owner?.awaitingFlow === incoming) incoming.owner.awaitingFlow = null
    ctx.awaitingFlow = null
    ctx.inFlight = null
    ctx._flowOutcome = null
    ctx._flowResolvedAt = 0
    if (hadOutcome) bumpContinuation(ctx)
}

function terminateAmbient(ctx) {
    unwireWorldCache(ctx)
    cancelFrameFlows(ctx)
    ctx.observation = null
    ctx.done = true
    clearSuspension(ctx)
    ctx.channel.close()
}

function hasAnyInFlight(registry) {
    for (const frame of registry.values()) {
        if (frame.inFlight) return true
    }
    return false
}

const playheadOf = (root) => root._obsTime ?? root._frontier ?? 0

function owesComparison(ctx) {
    const stack = [ctx]
    while (stack.length > 0) {
        const node = stack.pop()
        if (node.compareOwed === true) return true
        for (const child of node.children.values()) stack.push(child)
        for (const record of node.installations?.values() ?? []) stack.push(record.frame)
    }
    return false
}

const ROOT_NAME = "origin"

function transformEvent(event, t, sourceId) {
    switch (event.type) {
        case 'face':
        case 'path':
            return { ...event, sourceId, points: event.points.map(p => SE3.apply(t, p)) }
        case 'label':
            return { ...event, sourceId, position: SE3.apply(t, event.position) }
        case 'grid':
            return { ...event, sourceId, position: SE3.apply(t, event.position), rotation: t.rotation.multiply(event.rotation) }
        default:
            return event
    }
}

export function worldPaths(sheet, events, t) {
    const paths = events.filter(event => event.type === 'path' || event.type === 'face')
    if (!paths.length) return paths
    const basis = inkWorldTransform(sheet, t)
    return paths.map(path => transformEvent(path, basis, path.sourceId ?? sheet.id))
}


const isMotionDestination = (frame, registry) =>
    isLiveBeing(frame, registry) && frame.parent != null && !frame.isLens && !frame.error

const usesDefaultMotion = (pump) => pump.motionAdmission == null && pump.motionAdmissionAsync == null

export function createCohortCache(laws) {
    let version
    let byId = new Map()
    return id => {
        const now = laws.version
        if (now === undefined) return cohortOf(laws, id)
        if (now !== version) {
            version = now
            byId = new Map()
        }
        if (byId.has(id)) return byId.get(id)
        const cohort = cohortOf(laws, id)
        byId.set(id, cohort)
        return cohort
    }
}

function cohortOf(laws, id) {
    const frames = motionScope(laws.active(), [id]).frames
    return frames.size > 1 ? frames : null
}

function executionDepends(frame, input, cohort) {
    for (let node = frame; node; node = node.parent) {
        if (node === input || node.receiver === input) return true
        for (const entry of node.consumed?.values() ?? []) if (entry.target === input) return true
    }
    const remainder = frame._flowOutcome?.remainder
    if (remainder && (remainder.focusId === input.id || remainder.cohortCut?.[input.id])) return true
    const group = input.inFlight?.group
    if (group) {
        for (const m of group.members) {
            if (m.owner === frame || m.target === frame) return true
        }
    }
    for (let anc = input.parent; anc; anc = anc.parent) {
        if (anc.inFlight && (anc === frame || anc.inFlight.owner === frame)) return true
    }
    const comp = cohort(input.id)
    if (comp) {
        for (let node = frame; node; node = node.parent) {
            if (comp.has(node.id) || (node.receiver && comp.has(node.receiver.id))) return true
        }
    }
    return false
}


function projectHead(headEvent, frameTarget, frameTransform) {
    if (!frameTarget) return headEvent
    return {
        ...headEvent,
        position: SE3.apply(frameTransform, headEvent.position),
        rotation: frameTransform.rotation.multiply(headEvent.rotation),
    }
}

function putSync(ctx, event, key = event.type) {

    ctx.sync[key] = event
    if (event.type === 'vector' || event.type === 'pathmark') {
        if (event.tag > 0 && event.tagSpace) {
            ;(ctx.cueMarks ??= new Map()).set(key, event)
        } else if (!ctx.cueMarks?.delete(key)) return
        ctx.cueMarkRevision = (ctx.cueMarkRevision ?? 0) + 1
    }
}

export function takeSync(frame) {
    const slot = frame.sync
    let taken = null
    for (const type in slot) {
        if (!slot[type]) continue
        ;(taken ??= []).push(slot[type])
        slot[type] = null
    }
    return taken ?? EMPTY_SYNC
}

const EMPTY_SYNC = Object.freeze([])

function deliverDeposit(ctx, value, frameTarget, frameTransform, stock, destination = ctx) {

    if (value.type === "head") {

        if (destination === ctx) {
            destination.transform.swap(() => ({ rotation: SO3.canonical(value.rotation), position: [...value.position] }))
        }
        putSync(destination, lensOutput(destination, projectHead(value, frameTarget, frameTransform)))
        return null
    }

    if (stock?.full && value.type === 'path') return 'residency'

    const sheet = frameTarget ?? destination
    const sink = sheet.channel
    if (sink.full || (ctx.pendingClear && sheet !== ctx && ctx.channel.full)) return 'credit'

    if (value.type === 'path' && value.points?.length) tagRun(ctx.ink, value, ctx.installation ? ctx.id : null)
    const projected = frameTarget
        ? transformEvent(value, frameTransform, ctx.id)
        : lensOutput(destination, value)
    if (destination !== ctx && projected.tags) {
        projected.tagSpace = (ctx.batch ?? ctx.actorState)?.sourceAdmission?.provenance
    }
    if (ctx.pendingClear && sheet !== ctx) {
        if (!ctx.channel.put({ type: 'clear' })) return 'credit'
        ctx.pendingClear = false
    }
    if (sheet.pendingClear) {
        if (!sink.putPair({ type: 'clear' }, projected)) return 'credit'
        sheet.pendingClear = false
    } else if (!sink.put(projected)) return 'credit'
    const cues = value?.type === 'path' ? cuesOf(value) : null
    if (cues) recordSinkCue(ctx, sheet, projected, frameTransform, cues)
    return null
}

function retainCueSink(state, sink) {
    const counts = state.cueSinks ??= new Map()
    counts.set(sink, (counts.get(sink) ?? 0) + 1)
}

function releaseCueSink(state, sink) {
    const counts = state?.cueSinks
    const n = counts?.get(sink)
    if (n === 1) counts.delete(sink)
    else if (n > 1) counts.set(sink, n - 1)
}
function sinkLedgerFor(sink, writer) {
    const map = sink.sinkCueLedgers ??= new Map()
    let ledger = map.get(writer)
    if (!ledger) {
        const writerState = writer.batch ?? writer.actorState
        ledger = createCueLedger(writerState?.sourceAdmission?.provenance ?? null)
        map.set(writer, ledger)
        if (writerState) retainCueSink(writerState, sink)
    }
    return ledger
}

function recordSinkCue(ctx, sink, { points, tags }, projection, cues) {
    const state = ctx.batch ?? ctx.actorState
    if (!state?.cueLedger) return
    const ledger = sink === ctx ? state.cueLedger : sinkLedgerFor(sink, ctx)
    for (let i = 0; i < cues.length; i++) {
        const { edge, rot, step, breakBefore } = cues[i]
        const end = cues[i + 1]?.edge ?? points.length - 1
        const rotation = projection ? projection.rotation.multiply(rot) : rot
        for (let j = edge; j < end; j++) {
            ledger.recordStroke(points[j], points[j + 1], tags?.[j] ?? 0, rotation, j === edge ? breakBefore : null, step)
        }
    }
}

function offerDeposit(ctx, value, frameTarget, frameTransform, stock, destination = ctx) {
    if (!chargeInk(ctx, value, stock)) return 'ceiling'
    return deliverDeposit(ctx, value, frameTarget, frameTransform, stock, destination)
}

const SUSPENSIONS = {
    breath:    { owns: false, unwinds: true },
    credit:    { owns: true,  unwinds: true },
    residency: { owns: true,  unwinds: true },
    dataflow:  { owns: true,  unwinds: false },
    presence:  { owns: false, unwinds: false },
    admission: { owns: true,  unwinds: true },
    breakpoint:{ owns: true,  unwinds: true },
}

function suspend(frame, kind, parts) {
    if (!SUSPENSIONS[kind]) throw new Error(`Unknown suspension: ${kind}`)
    clearSuspension(frame)
    frame.suspension = { kind, owed: null, ...parts }
    if (frame.profile === 'derived') frame._constructionWitnessed = true
}

function markConstructionFailure(frame) {
    if (frame?.profile === 'derived' && !frame._constructionHealthy && !frame._constructionWitnessed)
        frame._constructionUnavailable = true
}

function clearSuspension(frame) {
    frame.suspension?.cancel?.()
    frame.suspension = null
}

function openInstant(frame) { frame.midInstant = true }
function closeInstant(frame) { frame.midInstant = false }

const dataflowTarget = (frame) =>
    frame.suspension?.kind === 'dataflow' ? frame.suspension.on : null

export function parkBreath(ctx) {
    if (ctx.suspension?.owed || ctx.suspension?.completion) return
    if (ctx.suspension?.kind === 'breath') return
    suspend(ctx, 'breath')
}

export function parkOwing(ctx, cause, deposit) {
    suspend(ctx, cause, { owed: deposit, since: null })
}

function clearSpentPark(ctx) {
    if (ctx.suspension?.kind === 'breath') clearSuspension(ctx)
}

function bumpTree(frame) {
    const root = metaRootFrame(frame)
    root._treeGen = (root._treeGen || 0) + 1
    root._configurationRevision = (root._configurationRevision || 0) + 1
    root._spatialRevision++
}

function markWorldDirty(frame) {
    frame._worldDirty = true
    for (const child of ownedFrames(frame)) markWorldDirty(child)
}

function dirtyWorldSubtree(frame) {
    markWorldDirty(frame)
    bumpTree(frame)
}

function ownsInstant(frame) {
    return frame.midInstant === true || SUSPENSIONS[frame.suspension?.kind]?.owns === true
}

const poseOwnedExternally = (frame, store) => store?.has(frame) === true

function atCut(frame) {

    if (!atRest(frame)) {
        if (frame.midInstant) return false
        if (frame.suspension) return false
    }
    for (const child of frame.children.values()) {

        if (!atCut(child)) return false
    }
    return true
}

const pendingAcceptedWork = (root, pump) => pump.drainingDerived || root._derivedMoves.length > 0 ||
    pump.readouts.hasWork(owner => pump.execution.permits(owner))

function poseScopeSettled(root, members, pump) {
    if (pendingAcceptedWork(root, pump)) return false
    for (const frame of members) {
        for (let node = frame; node; node = node.parent) if (ownsInstant(node)) return false
    }
    return true
}

function capturePoseScope(root, path, pump) {
    const scope = frameAt(root, path)
    if (!scope) return null
    const places = [...scope.children.values()].filter(frame => frame.isPlace === true)
    places.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    const subject = frame => Object.freeze({ frameId: frame.id, runIncarnation: frame.runIncarnation ?? 0 })
    const source = scope.batch?.sourceAdmission?.source ?? scope.actorState?.sourceAdmission?.source ?? null
    const entries = places.map(frame => Object.freeze({
        key: frame.id,
        name: frame.name,
        subject: subject(frame),
        position: committedPose(frame),
        isPlace: true,
        source,
        span: null,
    }))
    return Object.freeze({
        motionRevision: root._motionRevision,
        basis: 'scheduler-embedding',
        coverage: poseScopeSettled(root, [scope, ...places], pump) ? 'settled' : 'unsettled',
        scope: Object.freeze({ ...subject(scope), extent: frameExtent(scope) }),
        entries: Object.freeze(entries),
    })
}

function settledThrough(registry, root, H, pump) {
    if (pendingAcceptedWork(root, pump)) return false
    for (const frame of registry.values()) {
        if (frame.inFlight && frame.inFlight.t1 <= H) return false
        if (frame === root || atRest(frame)) continue

        if (frame.suspension || frame.midInstant || frame.resumeAt <= H) {
            if (ownsInstant(frame) || pump.execution.permits(frame)) return false
        }
    }
    return true
}

function subtreeUnsettled(frame) {
    if (ownsInstant(frame)) return true
    if (frame.children.size === 0) return false
    for (const child of frame.children.values()) {
        if (subtreeUnsettled(child)) return true
    }
    return false
}

function isAncestorOf(ancestor, frame) {
    let node = frame
    while (node) {
        if (node === ancestor) return true
        node = node.parent
    }
    return false
}

function waitsOn(root, reader) {
    let node = dataflowTarget(root)
    const seen = new Set()
    while (node) {
        if (node === reader) return true
        if (seen.has(node)) break
        seen.add(node)
        node = dataflowTarget(node)
    }
    for (const child of root.children.values()) {
        if (waitsOn(child, reader)) return true
    }
    return false
}

function hasChildNamed(frame, name) {
    for (const child of frame.children.values()) if (child.name === name) return true
    return false
}

function lexicalBindingSite(frame, name) {
    const bindings = metaRootFrame(frame)._bindings
    if (!bindings) return null
    for (let owner = frame; owner; owner = owner.parent) {
        if (bindings.has(owner, name)) return { owner, capture: false }
        if (owner === frame ? resolveReserved(frame, name) : owner.name === name) return null
        if ((owner === frame || owner === frame.parent) && hasChildNamed(owner, name)) return null
        if (owner.capture) return owner.capture.has(name) ? { owner, capture: true } : null
    }
    return null
}

function readLexicalSite(frame, site, name, reads = frame.deps?.mathEvaluator?.reads) {
    if (!site.capture) return metaRootFrame(frame)._bindings.readOwn(site.owner, name, reads)
    const value = site.owner.capture.get(name)
    if (reads) {
        reads.hasCapture = true
        recordSource(reads, valueSource(name, value, site.owner.capture.binding?.(name)))
    }
    return value
}

function boundName(frame, name, reads = frame.deps?.mathEvaluator?.reads) {
    const site = lexicalBindingSite(frame, name)
    return site ? readLexicalSite(frame, site, name, reads) : ABSENT
}

function resolveBinding(frame, name, args, at, expression = false) {
    if (at !== undefined) {
        return withPlayhead(metaRootFrame(frame), at, () => resolveBinding(frame, name, args))
    }
    if (typeof name === 'string' && name.includes('.')) {

        const dot = name.indexOf('.')
        const subject = name.slice(0, dot)
        if (subject === 'me') throw new Error("Use 'my' before a property, for example 'my.x'")
        const targetName = subject === 'my' ? 'me' : subject
        const property = name.slice(dot + 1)
        const root = metaRootFrame(frame)

        const ambient = root._ambients?.observe(targetName)
        if (ambient) {
            if (!mayAddressParticipant(frame, ambient, root._registry)) {
                throw new Error(`closed region has no world read: ${targetName}.${property}`)
            }
            if (property === 'present') return ambient.present === true
            if (!ambient.present) {
                if (!expression || !(POSITION[property] || ORIENTATION[property] || RELATIONAL[property] || args)) return false
                const reads = frame.deps?.mathEvaluator?.reads
                if (reads) reads.waiting = ambient
                return null
            }
            return resolveFacet(frame, ambient, targetName, property, args)
        }

        if (frame.declared?.has(targetName) && !frame.children.has(targetName)) {
            throw new Error(`Use before introduction: ${targetName}`)
        }

        const held = boundName(frame, targetName)
        if (property === 'path' && isPath(held)) return held
        if (held !== ABSENT) {
            if (isBeing(held)) return resolveBeingFacet(frame, held, property, args)
            if (typeof held !== 'string') return null
        }

        const target = findFrame(frame, targetName)

        return resolveFacet(frame, target, subject === 'my' ? 'my' : targetName, property, args)
    } else {

        const held = boundName(frame, name)
        if (held !== ABSENT) return held
        const root = metaRootFrame(frame)
        const ambient = root._ambients?.observe(name)
        if (ambient) {
            if (!mayAddressParticipant(frame, ambient, root._registry)) {
                throw new Error(`closed region has no world read: ${name}`)
            }
            return ambient.present ? ambient : false
        }
        const arity = args ? args.length : 0
        let ancestor = frame.parent
        while (ancestor) {
            const result = lookupFn(ancestor, name, arity, args)
            if (result !== undefined) return result
            ancestor = ancestor.parent
        }

        if (args) return geometryCall(name, args)
        return undefined
    }
}

function resolveFacet(frame, target, reference, property, args) {
    recordRead(frame.deps?.mathEvaluator, target, reference, property, args)

    metaRootFrame(frame)._readouts?.readsink(target, axisMask(!args && !target?.isAmbient && property))
    const registry = metaRootFrame(frame)._registry
    if (!mayAddressParticipant(frame, target, registry)) {
        throw new Error(`closed region has no world read: ${reference ? `${reference}.${property}` : `${target.name}.${property}`}`)
    }
    if (!isBeing(target)) {

        if (reference !== 'parent' && (frame.inlineAdvancing || (frame.parent && !frame.parent.done))) {
            const err = new Error(`Blocked on assistant: ${reference}`)
            err.blocked = true
            err.blockedRef = reference
            throw err
        }
        throw new Error(`Undefined assistant: ${reference}`)
    }

    if (!isLiveBeing(target, registry) && reference == null) throw new Error(`retired subject: ${target.name}`)

    if (subtreeUnsettled(target) && !isAncestorOf(target, frame)) {
        if (waitsOn(target, frame)) {
            markCycle(frame, target)
        } else {
            const err = new Error(`Blocked on assistant: ${reference ?? target.name} (mid-instant)`)
            err.blocked = true
            err.blockedFrame = target
            throw err
        }
    }

    const isWorld = reference === 'world'
    const isOrigin = reference === 'origin'
    const contains = target !== frame && isAncestorOf(target, frame)
    const ground = isWorld ? false : (isOrigin ? true : !contains)
    const active = (frame.batch ?? frame.actorState)?.activeWitness
    const reader = active && !args && (POSITION[property] || ORIENTATION[property] || property === 'distance')
        ? frame.deps?.mathEvaluator : null
    const sample = reader?.site ? {
        property, step: target !== frame ? target._lastWitnessStep : null, atMs: frameTimeMs(frame),
    } : null
    const result = resolveProperty(target, property, args, frame, ground, true, null, sample)
    if (sample) reader.facet = sample
    if (active?.blockedOn && !active.blockedOn.resolved) {
        const targetRun = (target.batch ?? target.actorState)?.witnessRun ?? null
        const targetName = target.name ?? reference ?? null
        const matched = active.blockedOn.target
            ? active.blockedOn.target === targetRun
            : (active.blockedOn.name != null &&
                (active.blockedOn.name === reference || active.blockedOn.name === targetName))
        if (matched) {
            active.blockedOn.target = targetRun
            if (targetName) active.blockedOn.name = targetName
            active.blockedOn.wakeMs = frameTimeMs(frame)
            active.blockedOn.wakeStep = target._lastWitnessStep ?? null
            active.blockedOn.resolved = true
        }
    }
    return result
}

function resolveBeingFacet(frame, being, property, args) {
    return resolveFacet(frame, being, null, property, args)
}

const headingFromQuaternion = headingOf

function readLocal(frame, t) {
    const root = metaRootFrame(frame)
    if (t === undefined || t === root._frontier) {
        const cyc = frame._cycleLocal
        if (cyc !== undefined && frame._cycleEpoch === root._obsEpoch) return cyc
    }
    return headPoseAt(frame, t)
}

function capturePose(frame) {
    const birth = worldTransform(frame)
    const local = readLocal(frame)
    return { birth, world: SE3.compose(birth, local ?? localPoseAt(frame)), directed: local != null }
}

function readWorldTransform(frame, observer, frozen = true, t, direction = false) {

    const view = frozen ? questionViewOf(observer) : null
    if (view && view.readings.has(frame) && !isLiveReceiver(view, frame)) {
        const entry = view.readings.get(frame)
        return direction && entry.directed === false ? null : entry.world
    }
    const capture = observer?.observation
    if (capture) {
        const entry = capture.poses.get(frame)
        if (!entry) {
            const error = new Error(`New ambient during observation: ${frame.name}`)
            error.blocked = true
            error.blockedFrame = frame
            throw error
        }
        return direction && entry.directed === false ? null : entry.world
    }
    const local = readLocal(frame, t)
    if (direction && !local) return null
    return SE3.compose(worldTransform(frame, t), local ?? localPoseAt(frame, t))
}

function questionViewOf(observer) {
    for (let node = observer; node; node = node.parent) {
        if (node.questionView) return node.questionView
    }
    return null
}

function isLiveReceiver(view, target) {
    return view?.owner?.consumed?.get(receiverKey(target))?.receiver === true
}

const poseVector = (pose) => [pose.rotation.w, pose.rotation.x, pose.rotation.y, pose.rotation.z,
    pose.position[0], pose.position[1], pose.position[2]]
const receiverKey = (receiver) => `rx:${receiver.id}`
const captureReceiver = (receiver) => poseVector(frameWorldTransform(receiver))

function reachesReader(start, reader) {
    let node = dataflowTarget(start)
    const seen = new Set()
    while (node) {
        if (node === reader) return true
        if (seen.has(node)) break
        seen.add(node)
        node = dataflowTarget(node)
    }
    return false
}

function markCycle(reader, target) {
    const root = metaRootFrame(reader)
    const epoch = root._obsEpoch
    const mark = (frame) => {
        if (frame._cycleEpoch !== epoch) {
            frame._cycleLocal = readLocal(frame, root._playheadTime)
            frame._cycleEpoch = epoch
        }
    }
    mark(reader)
    const visit = (frame) => {
        if (reachesReader(frame, reader)) mark(frame)
        for (const child of frame.children.values()) visit(child)
    }
    visit(target)
}

function observerBirth(observer, frozen = true, t) {
    const basis = observer.installation === true ? observer.receiver : observer
    if (observer.installation === true && !isLiveBeing(basis, metaRootFrame(observer)._registry)) {
        throw new Error('the retained receiver has left the world')
    }
    const view = frozen ? questionViewOf(observer) : null

    const captured = isLiveReceiver(view, basis) ? null : view?.readings.get(basis)?.birth
    return captured
        ?? observer.observation?.poses.get(basis)?.birth ?? worldTransform(basis, t)
}


const POSITION = {
    x: (t) => t.position[0],
    y: (t) => t.position[1],
    z: (t) => t.position[2],
    position: (t) => t.position,
}
const POSITION_AXIS = { x: 0, y: 1, z: 2 }

const ORIENTATION = {
    heading: (t) => headingFromQuaternion(t.rotation),
    elevation: (t) => elevationOf(t.rotation),
}

const TEMPORAL = {
    time: (frame, t) => {
        const base = frame.elapsedTime || 0
        const flow = frame.awaitingFlow
        if (t === undefined || !flow) return base
        return base + Math.max(0, Math.min(t, flow.t1) - flow.t0) / 1000
    },
    birthtime: (frame) => frame.birthtime || 0,
    done:     (frame) => frame.done ? 1 : 0,
    commands: (frame) => frame.commandCount,
}

const RELATIONAL = {
    distance: (target, observer, t, sample) => measure("distance", target, observer, frame => {
        const world = worldReading(frame, observer, null, t)
        if (sample) {
            if (frame === target) captureWitnessSample(sample, target, world)
            if (frame === observer) sample.observer = world.position
        }
        return world
    }),
    bearing: (target, observer, t) => measure("bearing", target, observer, (f) => worldReading(f, observer, null, t)),
    sync: (target, observer, t) => measure("sync", target, observer, (f) => worldReading(f, observer, null, t)),
}

function readable(property, value, target) {

    if (value == null) return null
    if (predicateOk(property, value)) return value
    throw new Error(`No ${property}: ${target.name} answers outside its domain`)
}

function readsAxis(frame) {
    return frame._root?._laws?.active().some(law =>
        boundReferences(law).some(r => r.id === frame.id && r.aspect === 'orientation'))
}

const hasOrientation = frame => !freePoint(frame) || facingOf(frame) != null || readsAxis(frame)
function captureWitnessSample(sample, target, world) {
    if (!sample) return
    sample.position = world?.position
    if (world?.rotation && hasOrientation(target)) sample.rotation = world.rotation
    const actor = target.batch ?? target.actorState
    if (actor) sample.headSize = actor.headSize
}
function resolveProperty(target, property, args, observer, ground = false, frozen = true, interpretation = null, sample = null) {

    const root = metaRootFrame(observer ?? target)
    root._readouts?.readsink?.(target, axisMask(!args && !target?.isAmbient && property))
    const t = root._playheadTime

    if (target.isAmbient === true) {
        if (property === 'present') return target.present === true
        if (!target.present) return false
        const delegate = root._ambients?.delegateOf(target) ?? null
        const custom = target.facets?.[property]
        if (typeof custom === 'function') {
            return custom({
                extra: target.extra,
                delegate,
                args,
                mayAddress: (being) => !observer || mayAddressParticipant(observer, being, root._registry),
            })
        }
        if (delegate && (!observer || mayAddressParticipant(observer, delegate, root._registry))) {
            if (args || !ORIENTATION[property] || hasOrientation(delegate)) {
                return resolveProperty(delegate, property, args, observer, ground, frozen, interpretation)
            }
        }
    }

    if (!args && ORIENTATION[property] && !hasOrientation(target)) {
        throw new Error(`No ${property}: ${target.name} is a free point`)
    }
    if (!args && POSITION[property]) {
        const world = readWorldTransform(target, observer, frozen, t)
        captureWitnessSample(sample, target, world)
        const read = POSITION[property](world)
        if (frozen) recordQuestionRead(observer, target, property, args, ground, read)
        return readable(property, read, target)
    }
    if (!args && ORIENTATION[property]) {
        for (const input of facingOf(target)?.frames ?? []) root._readouts?.readsink?.(input)
        const birth = ground ? interpretation ?? (observer ? observerBirth(observer, frozen, t) : null) : null
        const world = readWorldTransform(target, observer, frozen, t, true)
        captureWitnessSample(sample, target, world)
        const read = world && ORIENTATION[property](birth ? SE3.compose(SE3.invert(birth), world) : world)
        if (frozen) recordQuestionRead(observer, target, property, args, ground, read, birth)
        return readable(property, read, target)
    }
    if (!args && TEMPORAL[property]) {
        const view = frozen ? questionViewOf(observer) : null
        if (view && view.readings.has(target) && !isLiveReceiver(view, target)) {
            const read = TEMPORAL[property](view.readings.get(target))
            if (frozen) recordQuestionRead(observer, target, property, args, ground, read)
            return readable(property, read, target)
        }
        return readable(property, TEMPORAL[property](target, t), target)
    }

    if (!args && property === 'path') {
        if (ownsInstant(target)) {
            throw new Error(`No path: ${target.name} is mid-instant, so its trace has no accepted cut`)
        }
        const state = target.batch ?? target.actorState
        if (!state) throw new Error(`No path: ${target.name} is a place, not a walk`)

        if (!state.traceBuilder) {
            throw new Error(`No path: ${target.name} keeps no accepted trace — this world does not retain geometry`)
        }
        if (state.traceBuilder.truncatedAtTail) {
            throw new Error(`No path: ${target.name} walked past its trace bound of ${state.traceMax} places`)
        }
        return readable(property, snapshotPath(walkRunsAt(target, state, t)), target)
    }
    if (!args && observer && RELATIONAL[property]) {
        return readable(property, RELATIONAL[property](target, observer, t, sample), target)
    }

    const arity = args ? args.length : 0
    const result = lookupFn(target, property, arity, args)
    if (result !== undefined) return result

    if (property === 'turn') throw new Error("A turn links actions, not headings. Try 'let wrist.turn = -rider.turn'.")
    throw new Error(`Undefined property: ${property} on assistant ${target.name}`)
}

let readingQuestion = false

function recordQuestionRead(observer, target, property, args, ground, value, birth = null) {
    if (readingQuestion) return
    const view = questionViewOf(observer)
    if (!view || !view.readings.has(target) || isLiveReceiver(view, target)) return

    const root = metaRootFrame(observer)
    if (!root._registry || !liveIn(root._registry, observer)) return
    const reading = view.readings.get(target)
    let owner = view.owner
    for (let up = questionViewOf(owner.parent); up && up.readings.get(target) === reading; up = questionViewOf(owner.parent)) {
        owner = up.owner
    }
    if (!owner || !root._registry.has(owner.id)) return
    const reads = observer.deps?.mathEvaluator?.reads
    if (reads) (reads.consumed ??= new Set()).add(target)
    if (!owner.consumed) owner.consumed = new Map()

    const rotation = birth?.rotation
    const key = rotation
        ? `${target.id}|${property}|g|${rotation.w},${rotation.x},${rotation.y},${rotation.z}`
        : `${target.id}|${property}`
    if (owner.consumed.has(key)) return
    const interpretation = birth ? SE3.clone(birth) : null
    owner.consumed.set(key, {
        target, property, args, ground,
        baseline: value,
        live: () => resolveProperty(target, property, args, null, ground, false, interpretation),
    })
    touchGuardIncidence(owner)

    owner.compareOwed = true
}

function lookupFn(frame, name, arity, args) {
    if (!frame.deps?.mathParser?.userspace) return undefined
    const key = name + ':' + arity
    if (!frame.deps.mathParser.userspace.has(key)) return undefined
    const [body, params] = frame.deps.mathParser.userspace.get(key)
    const ctx = {}
    if (params) params.forEach((p, i) => { ctx[p] = args[i] })
    return frame.deps.mathEvaluator.run(body, ctx)
}

function hears(frame, name) {
    if (frame.listensFor === null || frame.listensFor === undefined) return true
    for (const pattern of frame.listensFor) {
        if (matchPattern(pattern, name) !== null) return true
    }
    return false
}

function pushMailbox(frame, msg) {
    if (!hears(frame, msg.name)) return
    frame.mailbox.push(msg)
    if (frame.mailbox.length <= frame.maxMailbox) return

    frame.mailbox.pop()
    if (!frame.error) {
        woundInk(frame, `this one is hearing more than it can hold — ${frame.maxMailbox} letters are already waiting`)
    }
}

const addrOf = (frame) => frame.address ?? frame.id

function woundMissingReference(ctx) {
    if (ctx.error) return
    const label = typeof ctx.targetFrame === 'string'
        ? ctx.targetFrame : (ctx.targetFrame?.missing ?? ctx.targetFrame?.name ?? 'frame')
    ctx.error = report({
        kind: 'walk',
        message: `there is no '${label}' to draw in — this one drew in its own frame`,
    })
    ctx.channel.put({ type: 'error', ...ctx.error, ambientId: ctx.id })
}

const errorRecord = (error) =>
    report({ kind: error.kind ?? 'walk', message: error.message, span: error.span ?? null })

function foldBatch(ctx) {
    if (!ctx.batch) return
    ctx.commandCount += ctx.batch.commandCount || 0
    ctx.actorState = ctx.batch
    ctx.batch = null
}

export function deliverShout(shout, target) {
    const addr = addrOf(target)
    const fromAddr = shout.from ? addrOf(shout.from) : null
    if (target === shout.from || addr === fromAddr) return

    if (shout.from && !sameRegion(shout.from, target)) return
    if (!shout._delivered) shout._delivered = new Set()
    if (shout._delivered.has(addr)) return
    shout._delivered.add(addr)
    pushMailbox(target, { name: shout.name, payload: shout.payload })
}

function deliverDeferredToFrame(shouts, frame) {
    for (const shout of shouts) {
        deliverShout(shout, frame)
    }
}

function flushDeferredShouts(shouts, registry) {
    for (const shout of shouts) {
        for (const [id, target] of registry) {
            deliverShout(shout, target)
        }
    }
    shouts.length = 0
}

function closedRoot(frame) {
    let root = null
    for (let node = frame; node; node = node.parent) if (node.closed) root = node
    return root
}
const sameRegion = (a, b) => closedRoot(a) === closedRoot(b)

function interceptShout(frame, value, registry, deferredShouts, onShout) {
    pushMailbox(frame, { name: value.name, payload: value.payload })
    if (deferredShouts) {
        deferredShouts.push({ from: frame, name: value.name, payload: value.payload })
    } else {

        const letter = { from: frame, name: value.name, payload: value.payload }
        for (const [id, t] of registry) deliverShout(letter, t)
    }

    if (onShout && !closedRoot(frame)) onShout(frame.name, value.name, value.payload)
}

const DERIVED_BUDGET = 200_000

function captureEnvironment(frame, declared = []) {
    const root = metaRootFrame(frame)
    return root._bindings?.capture(frame, declared) ?? new Map(declared)
}

function declaredInputs(value) {
    const bound = new Map()
    bound.set('count', value.env?.loopCounter ?? 0)
    for (const [name, held] of Object.entries(value.env?.scope ?? {})) {
        if (name.startsWith('__')) continue
        bound.set(name, held)
    }
    return bound
}

function captureFor(frame, value) {
    return captureEnvironment(frame, declaredInputs(value))
}

function resolveScopeValue(frame, name, reads = null) {
    const value = boundName(frame, name, reads)
    return value === ABSENT ? undefined : value
}

function evaluateArgs(frame, readers, declared, seed, args, argUses = null) {
    if (!readers?.length) return seed ? [...seed] : []
    const { mathParser, mathEvaluator } = frame.deps ?? {}
    if (!mathParser || !mathEvaluator) return seed ? [...seed] : readers.map(() => undefined)

    mathEvaluator.parser = mathParser
    const scope = Object.fromEntries(declared ?? [])
    const values = readers.map((read, index) => {
        const previous = seed?.[index]
        if (isBeing(previous) || previous instanceof Drawing) return previous
        const arg = args?.[index]
        let value
        if (read.readingWithUse) {
            const res = read.readingWithUse(scope, frame.deps)
            value = res.value
            if (arg) arg.use = res.use
            if (argUses && !Array.isArray(argUses)) argUses[index] = res.use
            else if (argUses && Array.isArray(argUses)) argUses[index] = res.use
        } else {
            value = read(scope, frame.deps)
        }
        return isPath(value) && isPath(previous) && sameValue(value.runs, previous.runs) ? previous : value
    })
    for (let index = readers.length; index < (seed?.length ?? 0); index++) values.push(seed[index])
    return values
}

function encounterDoor(frame, deps) {

    const wiredDeps = deps ?? null
    return {
        observe(command) {

            if (command === 'faceto' && frame.installation !== true) return undefined
            const root = metaRootFrame(frame)
            const poses = new Map()
            visitPostOrder(root, member => {
                poses.set(member, capturePose(member))
            })
            root._ambients?.forEachPresent((ambient) => {
                const birth = worldTransform(ambient)
                poses.set(ambient, { birth, world: SE3.compose(birth, ambient.transform.deref()) })
            })
            frame.observation = { poses, revision: root._configurationRevision }
            return frame.observation.revision
        },
        unobserved() { frame.observation = null },

        subject(name) {
            if (ownsName(frame, name)) return undefined
            if (reservedUnreached(frame.declared?.has(name), frame.children.has(name))) return undefined
            return findFrame(frame, name, 'world') ?? undefined
        },

        own(name, reads) {
            return resolveScopeValue(frame, name, reads)
        },
        isSubject: isBeing,

        owns(name) { return ownsName(frame, name) },

        facet(being, property, args) {
            if (wiredDeps && wiredDeps !== frame.deps) return undefined
            return resolveBeingFacet(frame, being, property, args)
        },
    }
}

function installEncounter(evaluator, frame, deps) {
    const door = encounterDoor(frame, deps)
    evaluator.beginObservation = door.observe
    evaluator.endObservation = door.unobserved
    evaluator.resolveSubject = door.subject
    evaluator.ownSubject = door.own
    evaluator.isSubject = door.isSubject
    evaluator.owns = door.owns
    evaluator.resolveSubjectFacet = door.facet
}

function closeDerivedDeps(deps, frame) {
    frame.capture = deps.capture ?? captureEnvironment(frame.parent ?? frame)
    deps.mathEvaluator.resolveExternal = (name, args) => {

        recordRead(deps.mathEvaluator)
        if (typeof name === 'string' && name.includes('.')) return resolveBinding(frame, name, args)

        return resolveScopeValue(frame, name, deps.mathEvaluator.reads)
    }
    if (deps.mathEvaluator.constants) {

        deps.mathEvaluator.constants.random =
            deps.figureRandom ?? keyedStream(keyedSeed(frame.address ?? frame.name))
    }
    installEncounter(deps.mathEvaluator, frame, deps)
    installStorage(deps, frame)
}

function recordRead(evaluator, target, reference, property, args) {
    const reads = evaluator?.reads
    if (!reads) return
    reads.live = true
    if (target) reads.frames.add(target)
    if (target && !args && ORIENTATION[property]) {
        for (const input of facingOf(target)?.frames ?? []) reads.frames.add(input)
    }
    if (target && !args && POSITION[property] && !target.facets?.[property]) {
        const name = reference ?? `@${target.id}`
        const axis = POSITION_AXIS[property]
        recordSource(reads, axis !== undefined
            ? { kind: 'facet', key: `${name}.${property}`, target, read: POSITION[property], axis }
            : { kind: 'facet', key: `${name}.${property}`, target, read: POSITION[property] })
    }
}

function ownsName(frame, name) {
    return lexicalBindingSite(frame, name) !== null
}

function installStorage(deps, frame) {
    const root = metaRootFrame(frame)
    const registry = root._registry
    deps.isFrameLive = target => liveIn(registry, target)
    deps.departure = pose => {
        const receiver = motionDestination(frame, registry)
        return receiver ? headPoseAt(receiver, root._playheadTime, pose) : null
    }
    deps.readouts = root._readouts
    deps.bindingVersion = () => root._bindings?.versionOf(frame) ?? 0
    deps.bindingsChanged = () => refreshFacings(root)
    deps.frameScope = {}
    if (root._guards.delete(frame)) root._guardIndex = null
    deps.guardConstruction = guard => registerConstructionGuard(frame, guard)
    deps.inFigure = frame.profile === 'derived'
    deps.isLocalFrame = deps.inFigure ? (f => !!f && typeof f === 'object' && isWithinRegion(frame, f)) : null
    if (deps.inFigure) deps.bindDecision = guard => bindPrivateDecision(frame, guard, root._laws)
    deps.space = storageSpace(() => {
        const receiver = motionDestination(frame, registry)
        if (!receiver) throw new Error('the retained receiver has left the world')
        return worldTransform(receiver, metaRootFrame(receiver)._playheadTime)
    })
}

function bindResolve(deps, frame) {

    const door = {
        resolve(v, a) {
            const result = resolveBinding(frame, v, a, undefined, true)
            recordRead(deps.mathEvaluator)
            if (typeof v === 'string' && v.includes('.')) deps.mathEvaluator._observedSibling = true
            return result
        },
        ...encounterDoor(frame, deps),
    }
    installAmbientDoor(deps.mathEvaluator, door)
    installStorage(deps, frame)
}

function createChildGenerator(value, createDeps, execOpts) {
    const childDeps = createDeps()
    if (value.env?.userspace) {
        for (const [k, v] of value.env.userspace) {
            childDeps.mathParser.userspace.set(k, v)
        }
    }

    const closed = value.closed === true
    let figureRandom = null
    if (closed) {
        figureRandom = keyedStream(keyedSeed(value.figureSeed ?? value.name))
        childDeps.figureRandom = figureRandom

        childDeps.capture = value.capture
    }

    const mailbox = []
    const opts = {

        fallbackColor: execOpts.color,
        style: value.style,

        maxRecurseDepth: execOpts.maxRecurseDepth,
        recurseCeiling: execOpts.recurseCeiling,
        maxRecurses: execOpts.maxRecurses,
        maxCommands: execOpts.maxCommands,
        commandCeiling: execOpts.commandCeiling,
        trialBudget: execOpts.trialBudget,
        breathEvery: execOpts.breathEvery,
        flushOnBreath: execOpts.flushOnBreath,
        strokeMax: execOpts.strokeMax,
        motionProtocol: execOpts.motionProtocol,
        observePureGoto: execOpts.observePureGoto,

        touch: null,

        traceGeometry: execOpts.traceGeometry === true,
        recordCues: execOpts.recordCues,
        traceOccurrences: execOpts.traceOccurrences,
        occurrenceMax: execOpts.occurrenceMax,
        sourceAdmission: value.sourceAdmission,
        parentTag: value.parentTag ?? 0,
        traceMax: execOpts.traceMax,
        functions: value.code.functions,
        loopCounter: value.env?.loopCounter,
        birthtime: value.env?.birthtime,
        scope: value.env?.scope,
        transform: value.env?.transform,
        random: execOpts.random,
        frameName: value.name ?? null,
        witnessObserver: execOpts.witnessObserver ?? null,
        witnessReturn: execOpts.witnessReturn,
        readingsOnly: execOpts.readingsOnly === true,
        observeEmpty: execOpts.observeEmpty === true,
        launchedBy: value.launchedBy,
        lens: value.lens ?? isLensName(value.name),

        strict: closed,
        ...(closed ? {
            maxRecurseDepth: DERIVED_BUDGET,
            maxReductions: DERIVED_BUDGET,
            maxRecurses: DERIVED_BUDGET, breathEvery: 256,
            random: figureRandom,
        } : {}),
        mailbox,
    }

    const batch = createActorState(opts, closed ? null : value.env?.limits)
    batch.ambientBody = value.type === 'spawn' && !value.profile && !value.receiver
    batch.presentationOnly = batch.ambientBody && value.code.ast.every(node => node.type === 'Empty' ||
        (node.type === 'Call' && !value.code.functions?.[node.value] && contractOf(node.value)?.appearance))

    const relationshipBatch = deriveBatch(value.code.ast)

    const body = Array.isArray(value.question) && value.question.some((v) => v == null)
        ? []
        : relationshipBatch.body
    return {
        generator: execute(body, childDeps, { ...opts, actorState: batch }),
        deps: childDeps,
        mailbox,
        batch,
        relationshipBatch,
    }
}

export function commandsOf(frame) {
    return (frame.commandCount || 0) + (frame.batch?.commandCount || 0)
}

const LISTEN_MEMO = new WeakMap()

const NO_PATTERNS = Object.freeze([])

function heardIn(nodes) {
    if (!Array.isArray(nodes)) return NO_PATTERNS
    const hit = LISTEN_MEMO.get(nodes)
    if (hit) return hit

    const heard = []
    const walk = (ns) => {
        if (!Array.isArray(ns)) return
        for (const node of ns) {
            if (!node) continue
            if (node.type === 'When' && node.meta?.event && typeof node.value === 'string') {
                heard.push(node.value.slice(1, -1))
            }
            walk(node.children)
        }
    }
    walk(nodes)
    LISTEN_MEMO.set(nodes, heard)
    return heard
}

function listenPatterns(ast, functions) {
    if (!Array.isArray(ast)) return null
    const own = heardIn(ast)
    if (!functions) return own

    let all = null
    for (const fn of Object.values(functions)) {
        const more = heardIn(fn?.body)
        if (more.length === 0) continue
        if (!all) all = [...own]
        all.push(...more)
    }
    return all ?? own
}

function setListensFor(child, code) {
    child.listensFor = listenPatterns(code?.ast, code?.functions)
}

let RUNS = 0

const RUN_SEED = {
    observation: null,
    cueMarks: null,
    cueMarkRevision: 0,
    error: null,
    lastEventAt: null,
    notices: () => [],
    unresolved: null,
    executionTruncated: false,
    sync: () => ({}),
    midInstant: false,
    turnLinks: null,
    _flowHistory: null,
    _flowHistoryTruncated: false,
    _poseCuts: null,
}

function resetRunState(frame, stock) {
    clearSuspension(frame)
    metaRootFrame(frame)?._bindings?.clear(frame)
    for (const [field, seed] of Object.entries(RUN_SEED)) {
        frame[field] = typeof seed === "function" ? seed() : seed
    }
    frame.run = ++RUNS
    resetInk(frame, stock)
}

function attachMeta(frame, targetFrame, stock, { lens = isLensName(frame.name) } = {}) {
    frame.targetFrame = targetFrame || null
    frame.isLens = Boolean(lens)
    frame.commandCount = 0
    frame.elapsedTime = 0
    frame.birthtime = 0
    frame.actorState = null
    frame.maxMailbox = 8192
    frame.seed = null

    frame.batch = null
    frame.listensFor = null
    frame.motionSeq = 0
    resetRunState(frame, stock)
    return frame
}

function seedOf(spec) {
    return {
        ast: [...(spec.code?.ast ?? [])],
        functions: spec.code?.functions ?? null,
        userspace: spec.env?.userspace ?? null,
        recipe: spec.recipe ?? null,
        question: spec.question?.slice() ?? null,
        style: { ...spec.style },
        bindings: new Map(Object.entries(spec.env?.scope ?? {}).filter(([name]) => !name.startsWith('__'))),
    }
}

function sameBindings(a, b) {
    const left = a instanceof Map ? a : new Map(Object.entries(a ?? {}))
    const right = b instanceof Map ? b : new Map(Object.entries(b ?? {}))
    return left.size === right.size && [...left].every(([key, value]) =>
        right.has(key) && sameValue(value, right.get(key)))
}

function figureMayAffectBindings(value) {
    const fn = value.code?.functions?.[value.recipe]
    if (!fn || !Array.isArray(fn.body)) return true
    return mayAffectBindings(fn.body, value.env?.scope ?? {}, { functions: value.code?.functions })
}


function sameSeed(seed, spec, defaultColor) {
    if (!seed || !sameStartingStyle(seed.style, spec.style, defaultColor)) return false
    if (spec.profile === 'derived') {
        const next = seedOf(spec)
        return seed.recipe === next.recipe && sameValue(seed.question, next.question)
            && sameBindings(seed.functions, next.functions)
            && sameBindings(seed.userspace, next.userspace)
            && sameBindings(seed.bindings, next.bindings)
    }
    const next = spec.code?.ast ?? []
    if (seed.ast.length !== next.length) return false
    for (let i = 0; i < next.length; i++) {
        if (seed.ast[i] !== next[i]) return false
    }
    return seed.functions === (spec.code?.functions ?? null)
        && seed.userspace === (spec.env?.userspace ?? null)
}

function wireWorldCacheInvalidation(child) {
    const root = metaRootFrame(child)
    child.transform.watch('configurationRevision', (before, after) => {
        if (!identicalPose(before, after)) {
            root._spatialRevision++
            rememberPlacement(child, playheadOf(root), before)
        }
        root._configurationRevision = (root._configurationRevision || 0) + 1
    })

    if (child.parent) {
        child.parent.transform.watch(`child:${child.id}`, (before, after) => {
            if (!child.origin && !identicalPose(before, after)) markWorldDirty(child)
        })
    }
    child._worldWatched = true
}

function unwireWorldCache(child) {
    child.transform.unwatch('configurationRevision')
    if (child.parent) {
        child.parent.transform.unwatch(`child:${child.id}`)
    }
}

function seatPlace(parent, name, pump, pose = null) {
    const place = attachMeta(
        createFrame(name, null, {
            parent,

            origin: pose ? SE3.clone(pose) : SE3.identity(),
            ...pump.channelOpts,
            logicalBirth: parent.resumeAt > 0 ? parent.resumeAt : (parent.logicalBirth ?? 0),
        }),
        null,
        pump.stock,
        { lens: false }
    )
    place.birthtime = parent.birthtime || 0

    place.done = true

    place.isPlace = true

    place.birthPose = SE3.clone(pose ?? SE3.identity())
    orderExecution(parent, place)
    parent.children.set(name, place)
    bumpTree(parent)
    wireChild(place, pump.createDeps(), [], pump.registry, { ast: [], functions: {} }, null, null)
    pump.hands?.seed(place)
    return place
}

function withdrawPlace(parent, place, pump) {
    parent.children.delete(place.name)
    bumpTree(parent)
    retireFrames([place], pump)
}

function wireRun(child, deps, mailbox, executionState, code, relationshipBatch, pump = null, birthCut = null) {
    child.deps = deps

    if (executionState) child.runIncarnation = (child.runIncarnation ?? 0) + 1
    child.mailbox = mailbox

    if (executionState?.traceBuilder && child._traceKey === undefined) {
        const parent = child.parent
        const path = parent === metaRootFrame(child) ? [child.address]
            : parent._tracePath && !child.installation ? [...parent._tracePath, child.name] : null
        child._tracePath = path
        child._traceKey = path ? JSON.stringify(path) : null
    }
    child.batch = executionState
    if (executionState && pump?.execOpts.reuseStrokes && !child.plots?.size && !child.isPlace && !child.isLens &&
        !child.targetFrame && !child.installation && !child.closed && child.parent?.batch &&
        (child.parent.batch.loop || child.runIncarnation > 1)) {
        executionState.reuseStroke = true
        executionState.previousStroke = child.actorState?.localStroke
    }
    child._lastWitnessStep = null
    if (executionState?.witnessObserver && !executionState.readingsOnly) {
        const innerObserver = executionState.witnessObserver
        const root = metaRootFrame(child)
        let seat = child
        while (seat.parent && seat.parent !== root) seat = seat.parent
        const seatBirth = Number.isFinite(seat.logicalBirth) ? seat.logicalBirth : 0
        if (executionState.witnessRun) {
            const birth = Number.isFinite(birthCut) ? birthCut : child.logicalBirth
            const birthMs = Number.isFinite(birth)
                ? Math.max(0, birth - seatBirth) : 0
            executionState.witnessRun = Object.freeze({ ...executionState.witnessRun, birthMs })
        }
        executionState.witnessObserver = (entry) => {
            const cut = root._causalCut
            if (Number.isFinite(cut)) {
                const birth = Number.isFinite(seat.logicalBirth) ? seat.logicalBirth : 0
                entry.atMs = Math.max(0, cut - birth)
            } else {
                entry.atMs = null
            }
            const stepToken = Object.freeze({})
            entry.stepToken = stepToken
            const recorded = innerObserver(entry)
            if (recorded) child._lastWitnessStep = stepToken
            return recorded
        }
    }

    child.declared = relationshipBatch?.declared ?? new Set()

    child.reached = new Set()
    if (child.closed) closeDerivedDeps(deps, child)
    else bindResolve(deps, child)
    if (pump) deps.walk = (from, goal) => {
        const receiver = motionDestination(child, pump.registry)
        if (!receiver) return { reason: 'the retained receiver has left the world' }
        return walkOnGround(receiver, from, goal, pump.laws.active(), pump.registry, lawWorld)
    }
    setListensFor(child, code)

}

function wireChild(child, deps, mailbox, registry, code, executionState = null, relationshipBatch = null, pump = null) {
    child.address = frameAddress(metaRootFrame(child), child)
    wireRun(child, deps, mailbox, executionState, code, relationshipBatch, pump)
    wireWorldCacheInvalidation(child)
    registry.set(child.id, child)
    metaRootFrame(child)._evidence?.cut(child)
}

function rewireChild(child, value, pump, cut = pump.now ?? 0) {
    return metaRootFrame(child)._evidence.batch(() => replaceChildRun(child, value, pump, cut))
}

function replaceChildRun(child, value, pump, cut = pump.now ?? 0) {
    const root = metaRootFrame(child)
    cancelFrameFlows(child)
    pump.carriers?.unbind(child, { cancel: true })
    releaseFacings(root, head => head.parent === child)
    resetRunState(child, pump.stock)
    releaseSourceAttempts(root, child.id)
    pump.laws?.retractScope(child.id)
    releaseRunReadouts(pump.readouts, child.id)
    purgeDerivedMoves(root, new Set([child.id]))
    if (child.closed) releaseRegion(child, pump)
    else retireInstallationsUnder(child, pump)

    if (value.closed) value.figureSeed = child.address ?? value.figureSeed
    const re = createChildGenerator({ ...value, lens: child.isLens }, pump.createDeps, pump.execOpts)

    if (child.isPlace === true) {

        if (value.profile === 'derived') {
            if (!identicalPose(child.origin, value.origin)) {
                child.origin = SE3.clone(value.origin)
                dirtyWorldSubtree(child)
            }
            re.batch.transform = SE3.identity()
        } else {
            re.batch.transform = child.transform.deref()
        }
    }
    child.profile = value.profile ?? null
    child.closed = value.closed === true
    child.generator = re.generator
    child.done = false
    wireRun(child, re.deps, re.mailbox, re.batch, value.code, re.relationshipBatch, pump, cut)
    child.seed = seedOf(value)
    root._evidence?.cut(child)

    child.resumeAt = cut
    child.logicalBirth = cut
    child.channel.drain()

    child.pendingClear = true
}

function advanceChild(initialChild, now, pump, deferredShouts) {
    const stack = [initialChild]

    while (stack.length > 0) {
        const child = stack[stack.length - 1]
        const spawned = drainUntilPause(child, now, pump, deferredShouts)
        if (spawned) {
            stack.push(spawned)
        } else {
            child.inlineAdvancing = false
            stack.pop()

            if (child.suspension && SUSPENSIONS[child.suspension.kind].unwinds) {
                for (const f of stack) f.inlineAdvancing = false
                return true
            }
        }
    }
    return false
}

function breath(ctx, value, _route, pump) {

    if (pump.outOfTime()) {
        parkBreath(ctx)
        pump.timeYield = value.ambientTurn ? 'ambient-turn' : 'breath'
        return { verdict: 'parked' }
    }
    return { verdict: 'continue' }
}

function frameTimeMs(frame) {
    const root = metaRootFrame(frame)
    let seat = frame
    while (seat.parent && seat.parent !== root) seat = seat.parent
    const seatBirth = Number.isFinite(seat.logicalBirth) ? seat.logicalBirth : 0
    const cut = root._causalCut
    return Number.isFinite(cut) ? Math.max(0, cut - seatBirth) : null
}

function blocked(ctx, value) {
    const on = value.target
    const entry = (ctx.batch ?? ctx.actorState)?.activeWitness
    if (entry) {
        const targetRun = (on?.batch ?? on?.actorState)?.witnessRun ?? null
        const targetName = on?.name ?? value.ref ?? null
        if (targetRun || targetName) {
            if (!entry.blockedOn || entry.blockedOn.resolved) {
                entry.blockedOn = {
                    target: targetRun,
                    name: targetName,
                    startMs: frameTimeMs(ctx),
                    wakeMs: null,
                    wakeStep: null,
                    resolved: false,
                }
            } else if (!entry.blockedOn.target && targetRun && (!entry.blockedOn.name || entry.blockedOn.name === targetName)) {
                entry.blockedOn.target = targetRun
            }
        }
    }
    if (on?.isAmbient) closeInstant(ctx)
    suspend(ctx, on?.isAmbient ? 'presence' : 'dataflow', { on: on ?? null })
    return { verdict: 'paused' }
}

function wait(ctx, value, route) {

    closeInstant(ctx)
    if (ctx.profile === 'derived') ctx._constructionWitnessed = true
    const { now, frameTarget, frameTransform, destination } = route
    if (destination === null) return endUnresolved(ctx, 'the retained receiver has left the world')
    ctx.resumeAt = (ctx.resumeAt > 0 ? ctx.resumeAt : (ctx.logicalBirth ?? now)) + value.duration
    ctx.elapsedTime += value.duration / 1000

    if (value.position && destination === ctx) {
        ctx.transform.swap(() => ({ rotation: SO3.canonical(value.rotation), position: [...value.position] }))
        putSync(ctx, lensOutput(ctx, projectHead({
            type: "head",
            position: value.position,
            rotation: value.rotation,
            color: value.color,
            headSize: value.headSize
        }, frameTarget, frameTransform)))
    }

    if (ctx.installation) rememberReceiver(ctx, destination, route.instant ?? now)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    return { verdict: 'paused', produced: true }
}

function rememberReceiver(writer, target, t) {
    const pose = target.transform.deref(), basis = worldTransform(target, t)
    const carriers = Array.from(placementHeads(target), head => ({
        head, origin: head.origin, run: timedRunOf(head.batch ?? head.actorState),
    }))
    writer.receiverChanged = now => pose !== target.transform.deref() ||
        !identicalPose(basis, worldTransform(target, now)) ||
        carriers.some(({ head, origin, run }) => head.origin !== origin || ((head.batch ?? head.actorState)?.timedRun ?? null) !== run) ||
        (now > t && ancestorMovedDuring(target, t, now))
}

function syncReceiverBaseline(writer) {
    const target = writer.receiver
    for (let node = writer; node; node = node.parent) {
        const entry = node.consumed?.get(receiverKey(target))
        if (entry) entry.baseline = captureReceiver(target)
    }
}

function syncFlowReceiverBaseline(owner, target) {
    if (owner.installation && owner.receiver === target) syncReceiverBaseline(owner)
    if (!target.done && target.batch && owner !== target) {
        target.batch.rebase = SE3.clone(target.transform.deref())
    }
}

function observePassage(owner, target, writer, passage, pump) {
    const { flow, tEnd, pose } = passage
    const coverage = recordFlowTrace(writer, target, passage)
    archiveFlowSegment(target, flow, tEnd, coverage)
    if (coverage) metaRootFrame(target)._evidence?.cut(owner)

    if (target.plots?.size) {
        const connected = connectedPassage(flow)
        if (connected || flow.plotPath || flow.q0.some((x, i) => x !== pose.position[i])) {
            recordTravel(target.plots, flow.q0, pose.position, connected, connected ? passage.points : null, null, passage)
        }
    }
    if (flow.draw) {
        const path = inkPath(flow, passage.points, flow.strand)
        if (flow.tag) path.tags = Array(path.points.length - 1).fill(flow.tag)
        const cue = inkCue(writer, pose.rotation)
        if (cue) attachCue(path, cue)
        const refusal = offerDeposit(owner, path, flow.frameTarget, flow.frameTransform, pump.stock, target)
        if (refusal && refusal !== 'ceiling') parkOwing(owner, refusal, path)
    } else if (writer?.cueLedger) {
        recordFlightCue(writer, passage, flow.frameTarget ?? target)
    }
    return null
}

function commitFlowKnot(frame, tEnd, split, pump, opts = null) {
    const flow = frame.inFlight
    if (!flow) return null
    if (!flow.group) finishReadings(flow, tEnd)
    const target = flow.target ?? frame
    const owner = flow.owner ?? target
    const state = opts?.state ?? flowStateAt(flow, tEnd)
    const knot = opts?.knot ?? state.position
    const rotation = SO3.canonical(state.rotation)
    target.inFlight = null
    if (Number.isFinite(tEnd)) {
        target.lastEventAt = target.lastEventAt == null ? tEnd : Math.max(target.lastEventAt, tEnd)
    }
    if (owner.awaitingFlow === flow) owner.awaitingFlow = null
    const pose = { rotation, position: knot }
    if (opts?.cohortCut) opts.cohortCut[target.id] = Object.freeze(pose)
    if (opts?.deferNotify) {
        opts.deferNotify.push(target.transform.swapDeferred(() => pose))
    } else {
        target.transform.swap(() => pose)
    }
    syncFlowReceiverBaseline(owner, target)
    const root = metaRootFrame(target)
    if (!flow.group) root._motionRevision = (root._motionRevision || 0) + 1
    const resumes = !opts?.sharedOwner && flow.suspendOwner !== false
    if (resumes) owner.elapsedTime = (owner.elapsedTime || 0) + (tEnd - flow.t0) / 1000
    const passage = flowPassage(flow, tEnd, pose, opts?.points)
    if (passage) observePassage(owner, target, opts?.sharedOwner ? null : owner.batch ?? owner.actorState, passage, pump)
    if (!opts?.skipHead) {
        putSync(target, lensOutput(target, projectHead({
            type: 'head',
            position: knot,
            rotation,
            color: flow.color,
            headSize: flow.headSize,
        }, flow.frameTarget, flow.frameTransform)))
    }
    if (resumes) {
        if (owner.installation) rememberReceiver(owner, target, tEnd)
        owner._flowOutcome = {
            pose,
            durationMs: tEnd - flow.t0,
            phase: state.phase,
            points: flow.draw ? passage?.points : null,
            split,
            remainder: remainderRecord(opts?.remainder, pose, flow, opts?.cohortCut ?? null, opts?.focusId ?? null),
        }
        if (split) owner.resumeAt = tEnd
        bumpContinuation(owner)
    }
}

function commitGroupAt(group, tEnd, split, pump, splits = null, keepRemainder = false, focusId = null) {
    const cohortCut = keepRemainder ? {} : null
    const owners = new Set()
    const deferredNotify = []
    const [driver] = group.members
    const pencils = group.members.filter(m => m.plotPath && m.target?.plots?.size && connectedPassage(m))
    const grid = finishReadings(driver, tEnd)
    const lines = pencils?.length ? flowPolylines([driver, ...pencils], tEnd, grid) : null
    let root = null
    for (let i = 0; i < group.members.length; i++) {
        const member = group.members[i]
        const target = member.target
        if (!target || target.inFlight !== member) continue
        const owner = member.owner ?? target
        const memberSplit = splits?.[i] ?? null
        const sharedOwner = owners.has(owner)
        commitFlowKnot(target, tEnd, split, pump, {
            deferNotify: deferredNotify,
            sharedOwner,
            skipHead: i > 0 && !member.headSize && exposed(target),
            knot: memberSplit?.knot,
            state: memberSplit?.state ?? (sharedOwner ? flowPoseAt(member, tEnd) : null),
            points: lines?.get(member),
            remainder: keepRemainder && i === 0 ? memberSplit?.remainder ?? null : null,
            cohortCut,
            focusId,
        })
        if (owner.awaitingFlow?.group === group) owner.awaitingFlow = null
        owners.add(owner)
        root ??= metaRootFrame(target)
    }
    if (cohortCut) Object.freeze(cohortCut)
    if (root) root._motionRevision = (root._motionRevision || 0) + 1
    for (const send of deferredNotify) {
        if (send) send()
    }
}

function closeFlow(frame, pump) {
    const flow = frame.inFlight
    if (!flow) return false
    if (flow.group) {
        commitGroupAt(flow.group, flow.t1, false, pump)
        return true
    }
    commitFlowKnot(frame, flow.t1, false, pump)
    return true
}

function splitFlowOnFrame(frame, tSplit, pump, opts = null) {
    const flow = frame.inFlight
    if (!flow) return null
    const keepRemainder = opts?.continue !== false
    if (flow.group) {
        const group = flow.group
        const target = flow.target ?? frame
        const idx = group.members.findIndex((m) => m.target === target)
        const groupSplit = splitCoupledFlow(group, tSplit)
        if (tSplit >= group.t1) {
            closeFlow(frame, pump)
        } else {
            commitGroupAt(group, Math.max(group.t0, tSplit), true, pump, groupSplit.splits, keepRemainder, opts?.focusId ?? null)
        }
        const memberSplit = idx >= 0 ? groupSplit.splits[idx] : groupSplit.splits[0]
        return { ...groupSplit, knot: memberSplit.knot, rotation: memberSplit.rotation, velocity: memberSplit.velocity, state: memberSplit.state }
    }
    if (tSplit <= flow.t0) {
        const split = splitFlow(flow, flow.t0)
        commitFlowKnot(frame, flow.t0, true, pump, { knot: split.knot, state: split.state, remainder: keepRemainder ? split.remainder : null, focusId: opts?.focusId ?? null })
        return split
    }
    if (tSplit >= flow.t1) {
        closeFlow(frame, pump)
        return splitFlow(flow, flow.t1)
    }
    const split = splitFlow(flow, tSplit)
    commitFlowKnot(frame, tSplit, true, pump, { knot: split.knot, state: split.state, remainder: keepRemainder ? split.remainder : null, focusId: opts?.focusId ?? null })
    return split
}

function cutEpochOnFrame(frame, t, pump, opts = null) {
    if (!liveIn(pump.registry, frame) || poseOwnedExternally(frame, pump.carriers)) return null
    const root = metaRootFrame(frame)
    const tSplit = Number.isFinite(t) ? t : playheadOf(root)
    const cut = []
    const seenGroups = new Set()
    const cutOne = (target) => {
        const flow = target?.inFlight
        if (!flow || poseOwnedExternally(target, pump.carriers)) return
        if (flow.group) {
            if (seenGroups.has(flow.group)) return
            seenGroups.add(flow.group)
        }
        const split = splitFlowOnFrame(target, tSplit, pump, { ...(opts ?? {}), focusId: frame.id })
        if (split) cut.push({ frame: target, split })
    }
    cutOne(frame)
    if (pump.readouts.producerKeys(frame).next().done) {
        for (const head of placementHeads(frame)) cutOne(head)
    } else {
        for (let node = frame.parent; node; node = node.parent) cutOne(node)
    }
    const comp = motionScope(pump.laws.active(), [frame.id]).frames
    if (comp.size > 1) {
        for (const id of comp) cutOne(pump.registry.get(id))
    }
    if (!cut.length) return null
    if (root._readouts?.size > 0) causalRecompute(root)
    return cut
}

function activateFlowMember(member) {
    const target = member.target
    const owner = member.owner ?? target
    const s0 = flowStateAt(member, member.t0)
    if (!identicalPose(target.transform.deref(), { rotation: s0.rotation, position: s0.position })) {
        target.transform.swap(() => ({ rotation: SO3.canonical(s0.rotation), position: s0.position }))
        syncFlowReceiverBaseline(owner, target)
    }
    target.inFlight = member
    if (owner && member.suspendOwner !== false) {
        const isPrimary = !member.group || member === member.group.members[0] || owner.awaitingFlow?.group !== member.group
        if (isPrimary) owner.awaitingFlow = member
        owner.resumeAt = member.group ? Math.max(owner.resumeAt || 0, member.t1) : member.t1
    }
    const skipHead = member.group && member !== member.group.members[0] && !member.headSize && exposed(target)
    if (!skipHead) {
        putSync(target, lensOutput(target, projectHead({
            type: 'head',
            position: s0.position,
            rotation: s0.rotation,
            color: member.color,
            headSize: member.headSize,
        }, member.frameTarget, member.frameTransform)))
    }
}

function followerStyle(frame, color) {
    const actor = frame.batch ?? frame.actorState
    return { color: actor?.pen?.color ?? color, headSize: actor?.headSize ?? 0 }
}

function flowEffect(ctx, value, route, pump) {
    closeInstant(ctx)
    const { frameTarget, frameTransform, destination } = route
    if (destination === null) return endUnresolved(ctx, 'the retained receiver has left the world')
    if (poseOwnedExternally(destination, pump?.carriers)) {
        return woundRelation(ctx, 'a carried body keeps its own physics', 'relation')
    }
    const frontier = metaRootFrame(ctx)._frontier ?? 0
    const resolvedAt = ctx._flowResolvedAt ?? 0
    ctx._flowResolvedAt = 0
    const t0 = Math.max(ctx.resumeAt || 0, ctx.logicalBirth ?? 0, frontier, resolvedAt)
    const t1 = t0 + value.duration
    if (!Number.isFinite(t1) || !(t1 > t0)) return endUnresolved(ctx, 'the clock cannot represent this movement interval')
    const interval = value.interval ?? (value.walk != null
        ? captureInterval([{ frame: destination, pose: { position: value.to, rotation: value.rotation } }], pump) : null)
    const driver = { t0, t1, frameTarget, frameTransform, owner: ctx, target: destination, interval }
    const members = paceMotion(value, driver, followerStyle)
    if (members.some(m => m.target.inFlight)) return endUnresolved(ctx, 'a member of this movement is already moving')
    cutCarriage(members, t0)
    for (const member of members) activateFlowMember(member)
    observeFlight(pump, members)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    return { verdict: 'paused', produced: true }
}

function yieldEffect(ctx, value, route) {
    closeInstant(ctx)
    if (value.position) {
        ctx.transform.swap(() => ({
            rotation: SO3.canonical(value.rotation),
            position: [...value.position]
        }))
    }

    metaRootFrame(ctx)._obsEpoch++
    metaRootFrame(ctx)._evidence?.cut(ctx)
    return { verdict: 'paused', produced: true }
}

function limitMailbox(ctx, value) {
    ctx.maxMailbox = value.limit
    return { verdict: 'continue' }
}

function woundMotion(ctx, message) {
    foldBatch(ctx)
    ctx.observation = null
    ctx.done = true
    ctx.generator = null
    closeInstant(ctx)
    clearSuspension(ctx)
    ctx.error = report({ kind: 'motion', message })
    metaRootFrame(ctx)._evidence?.cut(ctx)
    ctx.channel.put({ type: 'error', ...ctx.error, ambientId: ctx.id })
    return { verdict: 'ended', produced: true }
}

const installOf = (outcome, pump) => outcome.install ?? (outcome.laws
    ? () => pump.laws.applyAll(outcome.laws)
    : outcome.law ? () => pump.laws.apply(outcome.law) : null)

function raiseFailures(failures) {
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'publication subscribers failed')
}

function notifyAccepted(root) {
    const watchers = root._acceptedWatchers
    if (!watchers?.size) return
    const failures = []
    const wasNotifying = root.notifyingCommit === true
    root.notifyingCommit = true
    try {
        for (const listen of [...watchers]) {
            if (!watchers.has(listen)) continue
            try { listen() } catch (error) { failures.push(error) }
        }
    } finally {
        root.notifyingCommit = wasNotifying
    }
    raiseFailures(failures)
}

function publish(writer, ...args) {
    return metaRootFrame(writer)._evidence.batch(() => publishAccepted(writer, ...args))
}

function publishAccepted(writer, entries, registry, install = null, project = null, obligations, travel = null) {

    if (writer.installation === true) {
        const record = writer.installationRecord
        if (!record || !liveIn(registry, record.source) || record.source.installations?.get(record.site) !== record) {
            return { kind: 'conflict', message: 'the installation no longer holds publication rights' }
        }
    }
    const seen = new Set()

    const settledOnly = metaRootFrame(writer)._settledOnly !== false
    const prepared = []
    for (const { frame, pose, stated, ref, handBase, handBaseWorld } of entries) {
        if (!mayAddressParticipant(writer, frame, registry)) {
            return { kind: 'conflict', message: 'a closed construction cannot publish outside its region' }
        }
        if (!frame || seen.has(frame) || !liveIn(registry, frame)) {
            return { kind: 'conflict', message: 'a publication target is duplicated or no longer in this world' }
        }
        seen.add(frame)

        if (frame !== writer && (!frame.done || frame.inFlight)) {
            if (ownsInstant(frame)) {
                return { kind: 'conflict', message: `publication target '${frame.name}' is mid-instant; the transaction cannot be atomic` }
            }

            const ownedValue = stated && frame.closed && frame.profile === 'derived' && frame.parent === writer
            if (settledOnly && !ownedValue) {
                return { kind: 'unsupported', message: `publication target '${frame.name}' is a running member; settled configurations only` }
            }
        }
        if (!pose || !Array.isArray(pose.position)) return { kind: 'conflict', message: 'a publication entry needs a pose' }

        if (!stated) {

            const world = expressPose(frame, 'own', pose)
            if (!SE3.isValid(world)) return { kind: 'unsupported', message: `'${frame.name}' would hold an invalid pose` }
            const from = frame === travel?.destination ? travel.request.from : frame.transform.deref()
            prepared.push({ frame, pose, handBase, from: from.position })
            continue
        }
        const world = expressPose(frame, ref ?? 'own', pose)
        if (!SE3.isValid(world)) return { kind: 'unsupported', message: `'${frame.name}' states a pose its frame cannot hold` }
        const motion = frame.transform.deref()
        const chainTarget = SE3.compose(world, SE3.invert(motion))
        const base = frame.parent ? worldTransform(frame.parent) : SE3.identity()
        const origin = SE3.compose(SE3.invert(base), chainTarget)
        if (!SE3.isValid(origin)) return { kind: 'unsupported', message: `'${frame.name}' states a pose whose origin is invalid` }
        const baseline = handBaseWorld ? SE3.compose(SE3.invert(chainTarget), handBaseWorld) : handBase
        if (baseline && !SE3.isValid(baseline)) return { kind: 'unsupported', message: 'the hand baseline is not representable' }
        prepared.push({ frame, stated: true, motion, origin, handBase: baseline,
            from: motion.position, departureBasis: frame.plots?.size ? worldTransform(frame) : null })
    }
    if (!Array.isArray(obligations)) return { kind: 'unsupported', message: 'publication needs retained obligations' }
    if (prepared.some(entry => entry.stated)) {
        const check = lawViolation(obligations, null, registry, posedWorld(prepared))
        if (check.status !== 'valid') return {
            kind: check.status === 'violation' ? 'refuse' : 'unsupported',
            message: check.status === 'violation' ? `the placement conflicts with the ${check.law.feature} law` : check.reason,
        }
    }

    const write = (entry) => {
        const { frame } = entry
        if (entry.handBase) frame.handBase = entry.handBase
        if (!entry.stated) {
            if (identicalPose(frame.transform.deref(), entry.pose)) return null
            markWorldDirty(frame)
            return frame.transform.swapDeferred(() => ({ rotation: SO3.canonical(entry.pose.rotation), position: entry.pose.position }))
        }

        if (identicalPose(frame.origin, entry.origin)) return null
        frame.origin = { rotation: SO3.canonical(entry.origin.rotation), position: entry.origin.position }
        dirtyWorldSubtree(frame)
        return frame.transform.swapDeferred(() => ({ rotation: SO3.canonical(entry.motion.rotation), position: entry.motion.position }))
    }
    const root = metaRootFrame(writer)
    const notify = prepared.map(write)
    const changed = notify.some(Boolean)

    if (writer.installation && writer.receiver) syncReceiverBaseline(writer)
    if (changed) {
        for (const { frame } of entries) {
            if (frame !== travel?.writer && !frame.done && frame.batch) frame.batch.rebase = SE3.clone(frame.transform.deref())
        }
    }

    if (install) install()

    const roads = travel?.readings?.length || travel?.passage || travel?.road
        ? projectRoads(prepared, travel) : null
    for (const [i, { frame, from, departureBasis }] of prepared.entries()) {
        if (!frame.plots?.size) continue
        const road = roads?.get(frame.id)
        if (notify[i] || road || travel?.jump) {
            recordTravel(frame.plots, from, frame.transform.deref().position, !!travel && !travel.jump,
                road, departureBasis, travel)
        }
    }
    if (!changed && !install) return null
    root._evidence.cut(writer)

    root._motionRevision = (root._motionRevision || 0) + 1
    const wasNotifying = root.notifyingCommit === true
    root.notifyingCommit = true

    const failures = []
    try {

        if (root._readouts?.size > 0) {
            try { causalRecompute(root) } catch (error) { failures.push(error) }
        }
        for (const send of notify) {
            if (!send) continue
            try { send() } catch (error) { failures.push(error) }
        }

        if (project) {
            try { project() } catch (error) { failures.push(error) }
        }
        try { notifyAccepted(root) } catch (error) { failures.push(error) }
    } finally {
        root.notifyingCommit = wasNotifying
    }
    raiseFailures(failures)
    return null
}

function commitTransaction(verdict, attempt, pump, project = null, install = null, obligations = pump.laws.active()) {
    return publish(attempt.writer, verdictEntries(attempt, verdict), pump.registry, install, project, obligations, attempt)
}

const motionBaseChanged = ({ writer, request, groundVersion }, pump) =>
    (request.baseRevision !== undefined && request.baseRevision !== metaRootFrame(writer)._configurationRevision) ||
    (groundVersion !== undefined && groundVersion !== pump.laws.version)

function questionMoved(frame) {
    const store = metaRootFrame(frame)._readouts
    for (let node = frame; node; node = node.parent) {
        const owner = node.questionView?.owner
        if (owner?.token && !store.accepts(owner.parent?.id, owner.name, owner.token)) return true
    }
    return false
}

function worldReading(frame, observer, overrides, t) {
    const time = (frame.birthtime || 0) + TEMPORAL.time(frame, t)
    if (overrides?.has(frame)) {
        const world = SE3.compose(worldTransform(frame, t), overrides.get(frame))
        return { position: world.position, rotation: world.rotation, time }
    }
    const world = readWorldTransform(frame, observer, true, t)
    return { position: world.position, rotation: world.rotation, time }
}

export const lawWorld = {
    read: (frame, overrides) => worldReading(frame, null, overrides),
    transform: (frame) => worldTransform(frame),
}

function withPlayhead(root, t, fn) {
    const prev = root._playheadTime
    root._playheadTime = t
    try { return fn() } finally { root._playheadTime = prev }
}

function causalRecompute(root) {
    if (!root._readouts?.size) return
    withPlayhead(root, undefined, () => root._readouts.recompute(committedSnapshot()))
}

function committedSnapshot() {
    const read = (frame) => worldReading(frame, null, null)
    return {
        read, coherentPose,
        world: (frame) => read(frame).position,
        measure: (relation, a, b) => measure(relation, a, b, read),
    }
}

function retractMark({ kind, spec }) {
    if (kind === 'vector') retractVector(spec.frame, spec.name)
    else if (kind === 'path') retractPath(spec)
}

function releaseRunReadouts(readouts, source) {
    for (const drive of readouts.drivesForSource(source)) retractMark(drive)
    readouts.release(source)
}

function retireSinkCues(frame) {
    const state = frame.batch ?? frame.actorState
    if (state?.cueSinks) {
        for (const sink of state.cueSinks.keys()) sink.sinkCueLedgers?.delete(frame)
        state.cueSinks.clear()
    }
    clearForeignCues(frame)
}

function clearForeignCues(sink) {
    if (!sink.sinkCueLedgers) return
    for (const [writer, ledger] of sink.sinkCueLedgers) {
        ledger.clear()
        releaseCueSink(writer.batch ?? writer.actorState, sink)
    }
    sink.sinkCueLedgers.clear()
}

function purgeDerivedMoves(root, retiredIds) {
    if (!root?._derivedMoves?.length) return
    root._derivedMoves = root._derivedMoves.filter(({ spec }) =>
        !retiredIds.has(spec.source) && !retiredIds.has(spec.observer?.id) && !retiredIds.has(spec.target?.id))
}

function retireFrames(roots, pump) {
    const ids = new Set(), members = []
    const collect = (frame) => {
        if (ids.has(frame.id) || !liveIn(pump.registry, frame)) return
        ids.add(frame.id)
        for (const child of ownedFrames(frame)) collect(child)
        members.push(frame)
    }
    for (const frame of roots) collect(frame)
    if (members.length === 0) return

    const root = metaRootFrame(members[0])
    releaseFacings(root, (head, inputs) => ids.has(head.id) || inputs.some(f => ids.has(f.id)))
    root._guardIndex = null
    for (const frame of members) retireTraces(frame)
    pump.carriers?.retire(ids)
    pump.ghosts?.retireSubjects(ids)
    for (const frame of members) {
        root._guards.delete(frame)
        pump.registry.delete(frame.id)
        frame.installations?.clear()
    }
    for (const frame of members) {
        retireSinkCues(frame)
        terminateAmbient(frame)
        resetInk(frame, pump.stock)
        root._bindings?.clear(frame)
        frame.questionView = null
        frame.consumed = null
        frame.token = null
        frame.compareOwed = false
        frame._pendingToken = null
        frame._demandCut = undefined
        root._evidence.retire(frame)
    }
    releaseAttemptsFor(root, ids)
    pump.laws?.retractIdentities(ids)
    purgeDerivedMoves(root, ids)
    for (const frame of members) releaseRunReadouts(pump.readouts, frame.id)
    for (const frame of members) pump.readouts.releaseProducing(frame)
}

function releaseRegion(frame, pump) {
    const roots = [...ownedFrames(frame)]
    frame.children.clear()
    frame.installations?.clear()
    if (roots.length) bumpTree(frame)
    retireFrames(roots, pump)
}

function recordAttempt(root, entry) {
    if (!root) return
    root._lastAttempt = snapshotFact({ ...entry, revision: root._motionRevision ?? 0 })
}


function registerAttempt(root, info) {
    if (!root._attempts) { root._attempts = new Map(); root._attemptSeq = 0 }
    const id = ++root._attemptSeq
    const record = { id, source: info.source ?? null, kind: info.kind, message: info.message,
        span: info.span ?? null, members: [], guides: info.guides ?? [] }
    for (const frame of info.members) {
        if (!frame) continue
        if (!frame.heldAttempts) frame.heldAttempts = new Set()
        frame.heldAttempts.add(id)
        frame.held = { attemptId: id, kind: record.kind, message: record.message,
            span: record.span, source: record.source }
        record.members.push(frame)
    }
    root._attempts.set(id, record)
    return id
}

function releaseAttempt(root, id) {
    const attempt = root?._attempts?.get(id)
    if (!attempt) return false
    root._attempts.delete(id)
    for (const frame of attempt.members) {
        frame.heldAttempts?.delete(id)
        if (!frame.heldAttempts || frame.heldAttempts.size === 0) {
            frame.heldAttempts = null
            frame.held = null
        } else {

            const next = root._attempts.get([...frame.heldAttempts][0])
            frame.held = next
                ? { attemptId: next.id, kind: next.kind, message: next.message, span: next.span, source: next.source }
                : null
        }
    }
    return true
}

function releaseSourceAttempts(root, source) {
    for (const [id, attempt] of root._attempts ?? []) {
        if (attempt.source === source) releaseAttempt(root, id)
    }
}

function releaseAttemptsFor(root, ids) {
    if (!root?._attempts) return
    const set = ids instanceof Set ? ids : new Set(ids)
    for (const id of [...root._attempts.keys()]) {
        const attempt = root._attempts.get(id)
        if (set.has(attempt.source) || attempt.members.some((f) => set.has(f.id))) releaseAttempt(root, id)
    }
}

function publishReach(writer, outcome, pump, project, travel = null) {
    const next = outcome.laws ?? (outcome.law ? [outcome.law] : [])
    for (const law of next) {
        for (const id of law.endpoints) {
            const frame = pump.registry.get(id)
            if (frame?.inFlight) return { kind: 'unsupported',
                message: `'${frame.name}' is still moving; wait for it to land before adding this relationship` }
        }
        for (const { id } of boundReferences(law)) {
            for (let f = pump.registry.get(id); f?.parent; f = f.parent) {
                if (!f.origin) return { kind: 'unsupported',
                    message: `'${f.name}' rides a moving head; a carried drawing cannot hold a relationship yet` }
            }
        }
    }
    return publish(writer, outcome.poses, pump.registry, installOf(outcome, pump), project, publicationLaws(pump, next), travel)
}

function settleAttempt(ctx, pump, outcome) {

    const record = (kind, message = outcome.message ?? null) => recordAttempt(metaRootFrame(ctx), {
        path: 'reach', owner: ctx.id, outcome: kind,
        span: outcome.span ?? null, message,
        candidate: plainPoses(outcome.candidate ?? outcome.poses), residual: outcome.residual ?? null,
    })
    if (outcome.kind === 'commit') {
        const conflict = publishReach(ctx, outcome, pump, () => {
            if (outcome.head) emitHead(outcome.head.frame, outcome.head.pose)
            for (const h of outcome.heads ?? []) emitHead(h.frame, h.pose)
        })
        if (conflict) {
            const kind = conflict.kind === 'unsupported' ? 'unsupported' : 'relation'
            record(kind, conflict.message)
            return woundRelation(ctx, conflict.message, kind, outcome.span ?? null)
        }
        record('commit')
        return null
    }
    record(outcome.kind)
    if (outcome.kind === 'contradiction' || outcome.kind === 'obstructed') {

        if (!liveIn(pump.registry, ctx) || ctx.done) return { verdict: 'continue', produced: true }
        registerAttempt(metaRootFrame(ctx), {
            source: ctx.id, kind: outcome.kind, message: outcome.message,
            span: outcome.span ?? null, members: outcome.members, guides: outcome.guides,
        })
        return woundRelation(ctx, outcome.message, outcome.kind, outcome.span ?? null)
    }
    if (outcome.kind === 'unresolved' || outcome.kind === 'stale' || outcome.kind === 'busy') {

        return endUnresolved(ctx, outcome.message ?? outcome.kind)
    }

    return woundRelation(ctx, outcome.message, outcome.kind ?? 'relation', outcome.span ?? null)
}

function proposedOverrides(writer, verdict) {
    return new Map([[writer, verdict.pose], ...verdict.component.map((m) => [m.frame, m.pose])])
}

function parkOnVerdict(ctx, verdict, pump, attempt) {
    let step
    if (!driveBlocked(pump) && pump.execution.run(ctx, () => { step = acceptVerdict(ctx, verdict, pump, attempt) })) return step
    openInstant(ctx)
    suspend(ctx, 'admission', { seq: ++ctx.motionSeq, verdict: null,
        reply: { verdict, attempt } })
    return { verdict: 'parked', produced: true }
}

function guardedBarrier(verdict, attempt, pump) {
    const { writer, destination, request } = attempt
    if (!usesDefaultMotion(pump)) {
        return { kind: 'refuse', ink: 'break', message: 'a guarded step needs the default producer' }
    }
    if (writer !== destination || writer.installation === true) {
        return { kind: 'refuse', ink: 'break', message: 'a guarded step cannot go through a receiver' }
    }
    if (verdict.kind !== 'accept') return null
    if (verdict.component.length > 0) {
        return { kind: 'refuse', ink: 'break', message: 'a guarded step cannot certify a coupled candidate' }
    }

    if (verdict.pose !== request.requested) {
        return { kind: 'refuse', ink: 'break', message: 'the guarded candidate changed under admission' }
    }
    return null
}

function followOffer(verdict, writer, destination, pump, travel = false) {
    const produced = programFollowing(verdict, destination, pump.registry, pump.laws, lawWorld, travel)
    return produced?.component.every(({ frame }) => mayAddressParticipant(writer, frame, pump.registry))
        ? produced : verdict
}

function readyForPacing(writer, destination, entries, pump) {
    const registry = pump.registry
    if (writer.installation === true) {
        const record = writer.installationRecord
        if (!record || !liveIn(registry, record.source) || record.source.installations?.get(record.site) !== record) return false
    }
    const settledOnly = metaRootFrame(writer)._settledOnly !== false
    const seen = new Set()
    for (const { frame, pose } of entries) {
        if (!liveIn(registry, frame) || seen.has(frame) || !mayAddressParticipant(writer, frame, registry)) return false
        seen.add(frame)
        if (frame !== writer && !frame.done && (ownsInstant(frame) || settledOnly)) return false
        if (frame !== destination && frame.inFlight) return false
        if (!pose || !Array.isArray(pose.position) || !SE3.isValid(expressPose(frame, 'own', pose))) return false
    }
    return true
}

function canResume(writer, remainder, pump) {
    if (!sameInterval(remainder, pump) || questionMoved(writer) || heldFrame(writer)) return false
    const { entries, inputs } = remainder.interval
    const destination = motionDestination(writer, pump.registry)
    return destination === entries[0].frame && readyForPacing(writer, destination, entries, pump) &&
        inputs.every(({ frame }) => !frame.inFlight && !heldFrame(frame) && !frame.error &&
            !frame.unresolved && !poseOwnedExternally(frame, pump.carriers))
}

function observedStep({ destination, request }, verdict, pump) {
    const path = coupledPath(destination, request.from, verdict, null, pump.registry, pump.laws.active(), lawWorld)
    if (path.status === 'valid') return { kind: 'path', space: 'local', sampleAtU: path.sampleAtU,
        basis: verdict.stated ? path.basis : undefined }
    return observedVisits({ destination, request }, verdict)
}

function observedVisits({ destination, request }, verdict) {
    const members = [{ frame: destination, pose: verdict.pose }, ...verdict.component]
    const project = (frame, pose) => SE3.apply(worldTransform(frame), pose.position)
    return {
        kind: 'visits',
        before: members.map(({ frame }) => project(frame, frame === destination ? request.from : frame.transform.deref())),
        after: members.map(({ frame, pose }) => project(frame, pose)),
    }
}

function busyMember(frame, writer, pump) {
    return frame.inFlight || reservedMember([frame], writer, pump)
}

function reservedMember(frames, writer, pump) {
    for (const owner of pump.registry.values()) {
        if (owner === writer) continue
        const cut = owner._flowOutcome?.remainder?.cohortCut
        if (cut) for (const frame of frames) if (cut[frame.id]) return frame
    }
    return null
}
function linkedTurn(verdict, { destination, request, yaw, axial, writer }, pump) {
    if (verdict.component.length || !identicalPose(verdict.pose, request.requested))
        return { kind: 'unresolved', message: 'a different motion cannot stand in for a linked turn' }
    if (destination.parent?.turnLinks?.has(destination))
        return { kind: 'unresolved', message: `'${destination.name}' already follows a turn; drive its input instead` }
    const component = []
    const ratios = turnRatios(destination)
    const held = reservedMember([...ratios.keys()], writer, pump)
    if (held) return { kind: 'unresolved', message: `'${held.name}' must finish its held turn first` }
    for (const [frame, ratio] of ratios) {
        if (!liveIn(pump.registry, frame) || !frame.done || frame.inFlight || frame.error || frame.unresolved ||
            heldFrame(frame) || poseOwnedExternally(frame, pump.carriers))
            return { kind: 'unresolved', message: `'${frame.name}' must finish before it can turn with '${destination.name}'` }
        const angle = yaw * ratioNumber(ratio)
        if (!Number.isFinite(angle)) return { kind: 'unresolved', message: 'a linked turn must be finite' }
        const { position, rotation } = frame.transform.deref()
        component.push({ frame, ratio, pose: { position, rotation: turnRotation(rotation, [0, 0, angle], 1, axial, ratio) } })
    }
    if (readsAxis(destination) || component.some(({ frame, ratio }) => ratio && readsAxis(frame)))
        return { kind: 'unresolved', message: 'cannot certify a changing reference axis throughout a linked turn' }
    if (request.paced) {
        const moving = new Set([destination.id, ...component.map(m => m.frame.id)])
        for (const law of pump.laws.active()) {
            if (law.expression?.references?.some(r => r?.relative && moving.has(r.frame) && (r.value[0] || r.value[1])))
                return { kind: 'unresolved', message: 'cannot certify a rotating offset throughout a linked turn' }
        }
    }
    return { ...verdict, component }
}

const rollOnly = turn => turn && !turn[1] && !turn[2]

function ownPoseNumbers(pose) {
    if (!pose) return pose
    const q = pose.rotation
    return {
        ...pose,
        position: [...pose.position],
        rotation: q && cloneQuat(q),
    }
}

function ownProgramRequest(attempt) {
    const request = attempt.request
    const screw = request.screw
    return {
        ...request,
        from: ownPoseNumbers(request.from),
        requested: ownPoseNumbers(request.requested),
        screw: screw && {
            ...screw,
            omegaRad: [...screw.omegaRad],
            vDisp: [...screw.vDisp],
        },
    }
}

function admittedAttempt(attempt, verdict) {
    const { request } = attempt
    if (verdict.kind !== 'accept' || (attempt.turn == null && request.screw == null)) return attempt
    if (identicalPose(verdict.pose, request.requested)) return attempt
    return { ...attempt, request: { ...request, paced: false } }
}
function preparePassage(attempt, verdict, pump) {
    const { writer, destination, request } = attempt
    if (attempt.groundVersion !== undefined && (verdict.component.length || !identicalPose(verdict.pose, request.requested))) {
        return { status: 'cannot-measure', reason: 'cannot substitute a different journey on this ground' }
    }
    const turning = attempt.turn && !rollOnly(attempt.turn) && readsAxis(destination)
    const twist = request.screw ?? (turning ? { omegaRad: attempt.turn, vDisp: [0,0,0] } : null)
    const screw = twist && identicalPose(verdict.pose, request.requested) ? twist : null
    const paced = request.paced && (attempt.yaw || screw || request.from.position.some((x, i) => x !== verdict.pose.position[i]))
    if (!screw && !paced) return { status: 'valid' }
    const road = screw && attempt.points
    const coupled = paced && verdict.component.length > 0
    if (!coupled && !pump.laws.count() && !(road && destination.carriedPlots?.size)) return { status: 'valid', road }
    const path = attempt.yaw ? { status: 'valid' }
        : coupledPath(destination, request.from, verdict, screw, pump.registry, pump.laws.active(), lawWorld)
    if (path.status !== 'valid' || !paced || (!coupled && attempt.groundVersion === undefined)) return { ...path, road }
    const entries = verdictEntries(attempt, verdict)
    if (coupled && !readyForPacing(writer, destination, entries, pump)) {
        return { status: 'cannot-measure', reason: 'the mechanism is not ready for continuous movement' }
    }
    const turns = attempt.yaw ? verdict.component : null
    const interval = captureInterval(entries, pump, turns)
    if (!coupled) return { ...path, interval }
    const coupledFlow = turns ? { turns } : {
        component: verdict.component, sampleAtU: path.sampleAtU, plotPath: Boolean(verdict.links || screw),
    }
    return { ...path, interval, coupledFlow }
}

function acceptVerdict(ctx, verdict, pump, attempt) {
    const offered = verdict

    const { writer, destination, request } = attempt
    if (destination === null || !liveIn(pump.registry, destination)) {
        return woundMotion(ctx, 'the retained receiver has left the world')
    }
    if (motionBaseChanged(attempt, pump) || questionMoved(writer)) verdict = { kind: 'stale' }
    else {
        if (attempt.groundVersion === undefined && usesDefaultMotion(pump) && request.command !== 'hand' &&
            (!rollOnly(attempt.turn) || !readsAxis(destination)) &&
            isMotionDestination(destination, pump.registry)) {
            verdict = followOffer(verdict, writer, destination, pump, attempt.jump || request.screw != null)
        }

        if (writer.installation && verdict.kind === 'accept' && busyMember(destination, writer, pump))
            verdict = { kind: 'unresolved', message: `'${destination.name}' is already moving` }
        if (attempt.yaw && verdict.kind === 'accept') verdict = linkedTurn(verdict, attempt, pump)
        const barrier = attempt.guarded ? guardedBarrier(verdict, attempt, pump) : null
        verdict = barrier ?? checkMotion({ ...verdict }, attempt, pump.registry, pump.motionValidate)
    }

    let gate = null
    const contact = admittedAttempt(attempt, verdict)
    if (verdict.kind === 'accept') {
        gate = brokenLaw(proposedOverrides(destination, verdict), pump.registry, pump.laws, lawWorld)
        if (gate.status === 'valid') gate = preparePassage(contact, verdict, pump)
        if (gate.status === 'cannot-measure') verdict = { kind: 'unresolved', message: gate.reason }
        else if (heldFrame(ctx) || gate.status === 'violation') {
            verdict = { kind: 'refuse', ink: pump.execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
        }
    }
    const coupledFlow = gate?.coupledFlow
    if (driveBlocked(pump) || !pump.execution.permits(ctx)) return parkOnVerdict(ctx, offered, pump, attempt)
    if (motionBaseChanged(attempt, pump) || questionMoved(writer)) verdict = { kind: 'stale' }
    recordAttempt(metaRootFrame(ctx), {
        path: 'program-motion', command: request?.command ?? null, owner: ctx.id,
        from: request?.from?.position ?? null, requested: request?.requested?.position ?? null,
        candidate: verdict.pose?.position ?? null, verdict: verdict.kind,
        gate: gate ? { status: gate.status, law: gate.law?.address ?? null, residual: gate.residual ?? null, reason: gate.reason ?? null } : null,
        baseRevision: request?.baseRevision ?? null,
    })
    if (verdict.kind === 'fault') return woundMotion(ctx, verdict.message)
    if (verdict.kind === 'unresolved') return endUnresolved(ctx, verdict.message)
    let componentMoved = false
    if (verdict.kind === 'accept' && !coupledFlow) {
        let travel = contact
        if (gate.road || (!contact.request.paced && (contact.segment || contact.jump || contact.turn ||
            !identicalPose(verdict.pose, request.requested)))) {
            const frames = [destination, ...verdict.component.map(m => m.frame)]
            const readings = passageReadings(frames, pump, contact.request.paced ? undefined : metaRootFrame(ctx)._frontier)
            const observed = readings.length || frames.some(frame => frame.carriedPlots?.size || (frame !== destination && frame.plots?.size))
            if (attempt.turn && observed) {
                const passage = gate.sampleAtU
                    ? { kind: 'path', space: 'local', sampleAtU: gate.sampleAtU, plotPath: true, ...sweepGrid([attempt.turn]) }
                    : identicalPose(verdict.pose, request.requested) && (!verdict.component.length || attempt.yaw)
                        ? turnPassage(destination, request.from, attempt.turn, verdict.component, attempt.axial)
                        : observedVisits(attempt, verdict)
                travel = { ...contact, passage, readings }
            } else if (gate.road) {
                const passage = { kind: 'path', space: 'local', sampleAtU: gate.sampleAtU, segments: gate.road.length }
                travel = { ...contact, road: gate.road, passage, readings }
            } else if (observed || (!attempt.jump && frames.some(f => f.plots?.size))) {
                const passage = attempt.segment && identicalPose(verdict.pose, request.requested)
                    ? observedStep(attempt, verdict, pump) : observedVisits(attempt, verdict)
                travel = { ...contact, readings, passage }
            }
        }
        if ((writer.installation === true && !contact.request.paced) || verdict.component.length > 0) {
            const heads = verdict.component.length ? () => {
                for (const { frame, pose } of verdict.component) if (frame.actorState) emitHead(frame, pose)
            } : null
            const conflict = commitTransaction(verdict, travel, pump, heads)
            if (conflict) return woundMotion(ctx, conflict.message)
            componentMoved = verdict.component.length > 0
        } else if (travel.passage && !contact.request.paced) {
            projectRoads([{ frame: destination }], travel)
        }
    }
    openInstant(ctx)
    const admitted = gate?.interval
        ? { ...verdict, coupledFlow, interval: gate.interval }
        : componentMoved
            ? { ...verdict, componentMoved: true }
            : verdict
    suspend(ctx, 'admission', { seq: ++ctx.motionSeq, verdict: admitted })

    if (ctx.closed) return { verdict: 'continue', produced: true }
    return { verdict: 'parked', produced: true }
}

function motion(ctx, value, _route, pump) {
    ctx._flowResolvedAt = 0
    const destination = motionDestination(ctx, pump.registry)
    if (destination === null) return woundMotion(ctx, 'the retained receiver has left the world')
    if (facingOf(destination) != null && !value.grounded && (value.turn || value.screw)) return woundMotion(ctx, 'a standing direction already determines this turn')
    const attempt = motionAttempt(ctx, destination, {
        command: value.command, from: value.from, requested: value.requested, baseRevision: value.baseRevision, paced: value.paced === true, screw: value.screw ?? null })
    attempt.turn = value.turn
    attempt.axial = value.axial
    if (hasTurns(destination) && value.turn && !value.turn[0] && !value.turn[1]) attempt.yaw = value.turn[2]
    if (value.grounded) {
        attempt.groundVersion = pump.laws.version
        attempt.request.baseRevision ??= metaRootFrame(ctx)._configurationRevision
    }
    attempt.guarded = value.guarded === true
    attempt.jump = value.jump === true
    attempt.segment = value.segment === true
    attempt.points = value.points

    if (attempt.guarded && !usesDefaultMotion(pump)) {
        return parkOnVerdict(ctx, { kind: 'refuse', ink: 'break', message: 'a guarded step needs the default producer' }, pump, attempt)
    }
    if (pump.motionAdmissionAsync) return delayedMotion(ctx, attempt, pump)
    let raw
    try {
        raw = pump.motionAdmission ? pump.motionAdmission(ownProgramRequest(attempt))
            : { accepted: true, transform: value.requested }
    } catch (error) {
        return woundMotion(ctx, `motion responder failed: ${error.message}`)
    }
    if (isThenable(raw)) {
        return woundMotion(ctx, 'motion responder returned a Promise; use motionAdmissionAsync for delayed replies')
    }
    return parkOnVerdict(ctx, interpretReply(raw, pump.execOpts.refusalStroke), pump, attempt)
}

function subscribeReply(promise, receive) {
    const finish = (fulfilled, value) => {
        const reply = receive
        receive = null
        reply?.(fulfilled, value)
    }
    Promise.resolve(promise).then(value => finish(true, value), error => finish(false, error))
    return () => { receive = null }
}

function delayedMotion(ctx, attempt, pump) {
    const run = ctx.run
    const seq = ++ctx.motionSeq

    let raw
    try {
        raw = pump.motionAdmissionAsync(ownProgramRequest(attempt))
    } catch (error) {
        return woundMotion(ctx, `motion responder failed: ${error.message}`)
    }

    if (!isThenable(raw)) return parkOnVerdict(ctx, interpretReply(raw, pump.execOpts.refusalStroke), pump, attempt)

    openInstant(ctx)
    suspend(ctx, 'admission', { seq, verdict: null })

    const stale = () => ctx.done || ctx.run !== run || ctx.suspension?.kind !== 'admission' || ctx.suspension.seq !== seq
    ctx.suspension.cancel = subscribeReply(raw, (fulfilled, value) => {
        if (stale()) return
        if (attempt.request.paced) ctx._flowResolvedAt = pump.now ?? 0
        const verdict = !fulfilled
            ? { kind: 'fault', message: `motion responder failed: ${value?.message ?? value}` }
            : isThenable(value)
                ? { kind: 'fault', message: 'delayed motion responder resolved to another Promise' }
                : interpretReply(value, pump.execOpts.refusalStroke)
        parkOnVerdict(ctx, verdict, pump, attempt)
    })
    return { verdict: 'parked', produced: true }
}
function shout(ctx, value, route, pump) {
    interceptShout(ctx, value, pump.registry, route.deferredShouts, pump.onShout)
    return { verdict: 'continue', produced: true }
}

function birth(ctx, value, _route, pump) {

    const resolution = resolveTarget('declare', { local: ctx.children.has(value.name) })
    if (resolution.kind === 'adopt') {
        const existing = ctx.children.get(value.name)

        const placesFigure = value.profile === 'derived' && existing.profile === 'derived'
        const motion = existing.transform.deref()
        const base = SE3.compose(worldTransform(ctx), value.origin)
        const here = placesFigure ? SE3.compose(base, motion) : base
        const next = SE3.compose(SE3.invert(worldTransform(existing)), here)
        const laws = pump.laws.active()
        let edits = placesFigure ? [{ frame: existing, pose: next, stated: true }]
            : pump.hands.prepare([{ frame: existing, pose: next }], laws)
        const checkEdits = () => lawViolation(laws, new Map(edits.map(e => [e.frame, e.pose])), pump.registry, lawWorld)
        let check = placesFigure ? checkPlacement(existing, value.origin, pump) : checkEdits()

        if (!value.profile && check.status === 'violation' && canMove(existing, laws)) {
            const offer = { kind: 'accept', pose: edits[0].pose, component: [] }
            const following = followOffer(offer, ctx, existing, pump)
            if (following !== offer) {
                edits = [...edits, ...following.component]
                check = checkEdits()
            }
        }
        const outcome = check.status === 'cannot-measure'
            ? { kind: 'unresolved', message: check.reason, span: value.owner }
            : check.status === 'violation'
                ? { kind: 'obstructed', span: value.owner, candidate: edits, residual: check.residual,
                    message: conflictMessage(check.law, { feature: 'being act', owner: value.owner }),
                    members: affectedMembers(pump.registry, laws, check.law.endpoints, [existing, ctx]) }
                : { kind: 'commit', poses: edits,
                    install: () => {
                        existing.birthPose = SE3.clone(placesFigure ? value.origin : next)
                        existing.pinCue = value.cue
                    },
                    heads: placesFigure ? [{ frame: existing, pose: motion }] : edits,
                    span: value.owner }
        const settled = settleAttempt(ctx, pump, outcome)
        if (settled) return settled
    } else {
        if (!pump?.createDeps) return { verdict: 'continue' }
        seatPlace(ctx, value.name, pump, value.origin).pinCue = value.cue
    }
    if (isBeing(pump.bindings.raw(ctx, value.name))) pump.bindings.remove(ctx, value.name)
    ctx.reached?.add(value.name)
    return { verdict: 'continue', produced: true }
}

function emitHead(member, pose) {
    if (!member.done) return
    const head = headEventOf(member.actorState, pose)
    const target = member.targetFrame ? findReferenceFrame(member, member.targetFrame) : null
    putSync(member, target ? projectHead(head, target, relativeTransform(member, target)) : head)
}

const REDRAWN = { vector: redrawVector, place: queueDerived, path: redrawConstruction }

function redrawConstruction(spec, value) {
    if (value) redrawPath(spec, spec.trace.onPaper(value))
    else hidePath(spec)
}

function queueDerived(spec, raw, node) {

    metaRootFrame(spec.observer)._derivedMoves.push({ spec, raw, node })
}

function redrawVector(spec, raw) {
    const d = toSpace(raw)
    if (!d) return
    const frame = spec.frame
    if (!frame?.sync) return
    const [dx, dy, dz] = spec.rotation.rotateVec(d[0], d[1], d[2])
    const to = [spec.from[0] + dx, spec.from[1] + dy, spec.from[2] + dz]

    const event = { type: 'vector', name: spec.name, from: spec.from, rotation: spec.rotation,
        color: spec.color, thickness: spec.thickness, textSize: spec.textSize, tag: spec.tag, tagSpace: spec.tagSpace, to }
    putSync(frame, event, `vector:${spec.name}`)
}

function retractVector(frame, name) {
    if (!frame?.sync || !name) return
    putSync(frame, { type: 'vector', name, removed: true }, `vector:${name}`)
}

const pathMarkKey = (spec) => `mark:${spec.source}:${spec.name}`

function redrawPath(spec, geometry = spec) {
    const frame = spec.frame
    if (!frame?.sync) return
    putSync(frame, { type: 'pathmark', key: pathMarkKey(spec), name: spec.name,
        get runs() { return geometry.runs }, color: spec.color, thickness: spec.thickness, tag: spec.tag, tagSpace: spec.tagSpace }, pathMarkKey(spec))
}

function retractPath(spec) {
    if (spec.trace?.detach() && spec.cueOwner) releaseCueSink(spec.cueOwner, spec.frame)
    hidePath(spec)
}

function hidePath(spec) {
    if (!spec?.frame?.sync) return
    putSync(spec.frame, { type: 'pathmark', key: pathMarkKey(spec), name: spec.name, removed: true },
        pathMarkKey(spec))
}


function scalarReadout(ctx, value, _route, pump) {
    const drives = value.vector
        ? { kind: 'vector', source: ctx.id, spec: { frame: ctx, ...value.vector } } : null

    pump.bindings.bindReadout(ctx, value.name, value.read, drives, null, value.use ?? null, value.useProvider ?? null)
    if (drives) redrawVector(drives.spec, value.initial)
    return { verdict: 'continue', produced: true }
}

function redrawDerivedLaw(revision, pump) {
    const { spec } = revision
    if (spec.feature === 'position' && !revision.position) return interruptReadings(spec, null, pump)
    const outcome = revision.propose(lawWorld)
    if (outcome.kind !== 'commit') return
    if (outcome.poses.some(({ frame }) => poseOwnedExternally(frame, pump.carriers))) return
    const returns = revision.position && frameWorldTransform(spec.target).position.every((x, i) => x === revision.position[i])
    publishReach(spec.observer, outcome, pump, () => {
        if (returns) interruptReadings(spec, revision.position, pump)
        for (const h of outcome.heads ?? []) emitHead(h.frame, h.pose)
    }, { jump: false, reading: spec, landings: pump.landings })
}

function drainDerivedMoves(root, pump, limit) {
    const moves = root._derivedMoves
    root._derivedMoves = []
    const pending = new Set(moves.map(move => move.node))
    const revisionOrder = pump.readouts.revisionOrder(pending, responseProducers(pump),
        frame => !frame.done && frame.resumeAt <= limit && pump.execution.permits(frame))
    const handled = new Set(), failures = []

    pump.drainingDerived = true
    try {
        for (const move of moves) {
            if (handled.has(move.node)) continue
            try {
                const revision = revisionInputs(move, pump)
                if (!revision) continue
                const order = revisionOrder(revision.nodes)
                if (order === 'cycle') continue
                if (order === 'wait') {
                    handled.add(move.node)
                    root._derivedMoves.push(move)
                } else {
                    for (const node of revision.nodes) handled.add(node)
                    redrawDerivedLaw(revision, pump)
                }
            } catch (error) { failures.push(error) }
        }
    } finally { pump.drainingDerived = false }
    raiseFailures(failures)
}

function traceReadout(ctx, value, route, pump) {
    const point = ref => isBeing(ref) ? ref : findFrame(ctx, ref, 'world')
    const mounted = value.target === false && metaRootFrame(ctx)._ambients.get(value.subject)
    const target = mounted ? mounted.frame : point(value.target)
    const pendingLens = !target && isLensName(value.target)
    const frame = value.sink == null ? route.frameTarget ?? ctx : point(value.sink)
    const accessible = f => liveIn(pump.registry, f) && mayAddressParticipant(ctx, f, pump.registry)
    const observable = mounted ? mayAddressParticipant(ctx, target, pump.registry) : pendingLens || accessible(target)
    if (!observable || !accessible(frame)) {
        return woundRelation(ctx, 'trace needs an introduced point and a reachable receiving frame', 'relation', value.owner)
    }
    const name = value.name ?? `trace:${value.owner?.line}:${target?.id ?? value.target}:${frame.id}`
    const spec = { ...value, name, frame, target, source: ctx.id }
    const clearTrace = () => {
        if (pump.readouts.drivesOf(ctx.id, name)?.spec === spec) pump.bindings.remove(ctx, name)
    }
    if (value.tagSpace && frame !== ctx) {
        spec.cueOwner = ctx.batch
        retainCueSink(ctx.batch, frame)
    }
    const mark = { kind: 'path', source: ctx.id, spec }
    const publish = (path, count) => {
        if (path) return redrawPath(spec, path)
        retractPath(spec)
        noticeEffect(ctx, { message: `trace exceeded its bound of ${count} places`, span: value.owner })
    }
    const pending = pendingLens ? (ctx.lensPlots ??= new Set()) : null
    spec.trace = new StandingTrace(target, frame, ctx.batch.traceMax, publish, clearTrace, pathMarkKey(spec), pending)
    spec.trace.through = route.instant ?? Math.max(ctx.resumeAt ?? 0, ctx.logicalBirth ?? 0)
    pump.bindings.bindTrace(ctx, name, value.name && spec.trace, mark)
    spec.trace.show()
    return { verdict: 'continue', produced: true }
}
function parameterReadout(ctx, value, route, pump) {
    if (isBeing(value.value)) {
        const subject = value.value
        if (!isLiveBeing(subject, pump.registry) || !mayAddressParticipant(ctx, subject, pump.registry) ||
            subject.isLens || subject.isAmbient)
            return woundRelation(ctx, 'a binding needs a reachable being', 'relation', value.owner)
    }
    const frame = route.frameTarget ?? ctx
    const spec = value.path && { frame, source: ctx.id, ...value.path }
    const mark = spec && { kind: 'path', source: ctx.id, spec }
    if (spec && value.read) {
        spec.trace = mountPath(frame, () => {
            if (pump.readouts.drivesOf(ctx.id, value.name)?.spec === spec) pump.bindings.remove(ctx, value.name)
        })
        if (spec.tagSpace && frame !== ctx) {
            spec.cueOwner = ctx.batch
            retainCueSink(ctx.batch, frame)
        }
        pump.bindings.bindReadout(ctx, value.name, value.read, mark, spec.trace.read, value.use ?? null, value.useProvider ?? null)
        redrawConstruction(spec, value.value)
    } else {
        pump.bindings.bindStatic(ctx, value.name, value.value, mark, value.use ?? null, value.useProvider ?? null)
        if (spec) redrawPath(spec, value.value)
    }
    return { verdict: 'continue', produced: true }
}

function hasDerivedExternalScope(ctx, participants) {
    if (!participants?.length) return false
    for (let node = ctx; node; node = node.parent) {
        if (node.profile === 'derived' && participants.some(f => !isWithinRegion(node, f))) return true
    }
    return false
}

function drivenReach(seeds, readouts, laws, registry, borrowed = null) {
    if (!readouts?.hasDriven?.()) return { hasDriven: false, frames: new Set(seeds) }
    const fixedPin = frame => !readouts.isDriven(frame) && !!placementPoint(incidentLaws(laws, frame.id), frame.id)
    const out = new Set()
    const seen = new Set()
    const work = []
    const enqueue = f => {
        if (!f || typeof f !== 'object' || f.id == null || seen.has(f)) return
        seen.add(f)
        out.add(f)
        work.push(f)
    }
    for (const f of seeds) enqueue(f)
    let hasDriven = false
    while (work.length) {
        const frame = work.pop()
        if (readouts.isDriven(frame)) {
            hasDriven = true
            const sources = borrowed?.get(frame) ?? readouts.drivenSources(frame)
            borrowed?.set(frame, sources)
            for (const src of sources) enqueue(src)
        }
        if (fixedPin(frame)) continue
        for (const law of incidentLaws(laws, frame.id)) {
            for (const id of law.endpoints ?? []) {
                const other = registry.get(id)
                if (other && !fixedPin(other)) enqueue(other)
            }
            for (const ref of law.expression?.references ?? []) {
                if (typeof ref !== 'number') continue
                const other = registry.get(ref)
                if (other && !fixedPin(other)) enqueue(other)
            }
            for (const f of law.expression?.live?.baseFactorFrames ?? []) {
                if (f && !fixedPin(f)) enqueue(f)
            }
        }
    }
    return { hasDriven, frames: out }
}

const participatingWitness = (target, rows) =>
    rows.some(row => row.witnesses?.includes(target.id) && row.endpoints.includes(target.id))

function relationalWitness(target, laws) {
    const rows = incidentLaws(laws, target.id)
    return participatingWitness(target, rows) && rows.every(row => row.feature === 'affine')
}

function bindPrivateDecision(owner, guard, laws) {
    if (![...guard.frames].some(f => isWithinRegion(owner, f))) return guard
    const frames = new Set(), witnesses = new Set()
    const points = new Map(), visiting = new Set()
    const bindAll = targets => {
        let supported = true
        for (const target of targets) if (!bind(target)) supported = false
        return supported
    }
    const bind = target => {
        if (!isWithinRegion(owner, target)) {
            frames.add(target)
            return true
        }
        if (points.has(target)) return true
        if (localToAffine(target, owner) && relationalWitness(target, laws)) {
            frames.add(target)
            witnesses.add(target)
            return true
        }
        if (target.parent !== owner || visiting.has(target)) return false
        const address = addressOf({ feature: 'position', endpoints: [target.id], frame: owner.id, scope: owner.id })
        const law = laws.lawAt(address)
        const use = law?.expression?.use
        if (!use) return false
        visiting.add(target)
        const supported = bindAll(use.frames)
        visiting.delete(target)
        if (!supported || use.unprojectable || !use.current()) return false
        points.set(target, law)
        return true
    }
    if (!bindAll(guard.frames)) return { ...guard, frames: new Set([...guard.frames, ...frames]) }

    const stableAt = poseOf => {
        const poses = new Map(), seen = new Map()
        const at = target => poses.get(target) ?? poseOf(target)
        for (const [target, law] of points) {
            if (laws.lawAt(law.address) !== law || !law.expression.use.current()) return false
            if (incidentLaws(laws, target.id).length !== 1) return false
            const result = law.expression.use.evaluate(at, seen)
            const position = result.ok && toSpace(result.value)
            if (!position) return false
            poses.set(target, { position })
        }
        return guard.stableAt(at)
    }
    return frames.size ? { frames, stableAt, witnesses }
        : { frames: guard.frames, current: () => stableAt(() => null) }
}
function constructionInputs(owner, frames) {
    const inputs = new Set(frames)
    for (let node = owner; node; node = node.parent) {
        if (node.profile !== 'derived') continue
        for (const arg of node.seed?.ast?.[0]?.children ?? []) useFrames(arg.use, inputs)
        for (const entry of node.consumed?.values() ?? []) inputs.add(entry.target)
    }
    return inputs
}

function touchGuardIncidence(frame) {
    metaRootFrame(frame)._guardIndex = null
}

function registerConstructionGuard(frame, guard) {
    const root = metaRootFrame(frame)
    if (!root._guards.has(frame)) root._guards.set(frame, new Set())
    root._guards.get(frame).add(guard)
    root._guardIndex = null
}

function sameDrivenSources(borrowed, readouts) {
    for (const [target, prior] of borrowed) {
        const next = readouts.drivenSources(target)
        if (next.size !== prior.size) return false
        for (const frame of next) if (!prior.has(frame)) return false
    }
    return true
}

function constructionGuardIndex(root, registry, readouts, laws) {
    const cached = root._guardIndex
    if (cached && cached.generation === readouts.generation && cached.version === laws.version &&
        sameDrivenSources(cached.borrowed, readouts)) return cached.index
    const index = new Map(), borrowed = new Map()
    const add = (frame, entry) => {
        if (!frame || typeof frame !== 'object' || frame.id == null) return
        let list = index.get(frame)
        if (!list) { list = []; index.set(frame, list) }
        list.push(entry)
    }
    for (const [owner, guards] of root._guards) {
        for (const guard of guards) {
            const opaque = !guard.frames.size || [...guard.frames].some(f =>
                isWithinRegion(owner, f) && !(guard.witnesses?.has(f) && relationalWitness(f, laws)))
            const inputs = opaque ? constructionInputs(owner, guard.frames) : guard.frames
            if (opaque && guard.witnesses?.size) {
                for (const subject of owner.seed.question) if (isBeing(subject)) inputs.add(subject)
            }
            const reach = drivenReach(inputs, readouts, laws, registry, borrowed)
            const entry = { owner, guard, opaque, driven: reach.hasDriven }
            for (const frame of reach.frames) add(frame, entry)
        }
    }
    root._guardIndex = { generation: readouts.generation, version: laws.version, index, borrowed }
    return index
}

function checkConstruction(overrides, { registry, readouts, laws }, live) {
    const first = overrides.keys().next().value
    if (!first) return { ok: true, touched: false }
    const root = metaRootFrame(first)
    if (!root._guards.size) return { ok: true, touched: false }
    const poseOf = frame => lawWorld.read(frame, overrides)
    const moved = frame => overrides.has(frame) &&
        !sameValue(poseVector(poseOf(frame)), poseVector(lawWorld.read(frame, null)))
    const movedFrames = []
    for (const frame of overrides.keys()) if (moved(frame)) movedFrames.push(frame)
    if (!movedFrames.length) return { ok: true, touched: false }
    const index = constructionGuardIndex(root, registry, readouts, laws)
    const candidates = new Set()
    for (const frame of movedFrames) for (const entry of index.get(frame) ?? []) candidates.add(entry)
    let touched = false, unresolved = false
    for (const [before, after] of live.replacements ?? []) {
        for (const id of before.witnesses ?? []) {
            if (!before.endpoints.includes(id) || after.endpoints.includes(id)) continue
            const witness = registry.get(id)
            if (!index.get(witness)?.some(entry => entry.guard.witnesses?.has(witness))) continue
            if (!participatingWitness(witness, live.effectiveLaws)) unresolved = true
        }
    }
    for (const entry of candidates) {
        const { owner, guard, opaque, driven } = entry
        if (owner._constructionUnavailable) continue
        if (owner._constructionWitnessed && (owner.error || owner.unresolved)) continue
        const current = typeof guard.current === 'function' ? guard.current() : null
        if (current === true) continue
        if (current === false) return { ok: false, kind: 'stale', message: 'a captured binding was replaced' }
        touched = true
        if (!unresolved && (opaque || driven || !guard.stableAt?.(poseOf))) unresolved = true
    }
    if (unresolved) return { ok: false, kind: 'unresolved', message: 'the move may change which relationships are constructed' }
    return { ok: true, touched }
}

function bindLiveAffine(ctx, rawLive, pump) {
    if (!rawLive) return null
    const { registry, readouts, laws } = pump
    const chain = []
    for (let node = ctx; node; node = node.parent) {
        if (node.profile === 'derived') {
            chain.push([node, node.runIncarnation ?? 0, node.questionView ?? null])
        }
    }
    const factors = Object.freeze([...rawLive.factors])
    const values = Object.freeze([...rawLive.values])
    const deadAtInstallation = factors.some(factor => typeof factor.current === 'function' && !factor.current(new Set()))
    const frameSet = new Set()
    const questionUse = factor => {
        const uses = []
        const seen = new Set()
        const addFrame = frame => {
            if (!frame || seen.has(frame)) return
            seen.add(frame)
            for (const arg of frame.seed?.ast?.[0]?.children ?? []) if (arg?.use) uses.push(arg.use)
        }
        for (const target of factor?.facetTargets ?? []) {
            if (!target) continue
            addFrame(target)
            for (let node = target; node; node = node.parent) {
                if (node.profile === 'derived') addFrame(node)
                else if (node !== target) break
            }
        }
        return uses
    }
    const replacementUses = factor => {
        const out = []
        for (const token of factor?.tokens ?? []) {
            let current = token?.replacedBy
            for (let guard = 0; current && guard < 32; guard++) {
                if (current.use) out.push(current.use)
                current = current.token?.replacedBy
            }
        }
        return out
    }
    const questionUses = new Map()
    for (const factor of factors) {
        const uses = [...questionUse(factor), ...replacementUses(factor)]
        questionUses.set(factor, uses)
        useFrames(factor, frameSet)
        for (const use of uses) useFrames(use, frameSet)
    }
    const baseFactorFrames = Object.freeze([...frameSet])
    const hasLocalRead = baseFactorFrames.some(f => chain.some(([node]) => isWithinRegion(node, f)))
    let drivenCacheKey = null
    let drivenCache = null
    const readDrivenReach = () => {
        if (!readouts?.hasDriven?.()) return { hasDriven: false, frames: null }
        const key = `${laws.version}:${readouts.generation}`
        if (drivenCacheKey === key) return drivenCache
        drivenCacheKey = key
        drivenCache = drivenReach(baseFactorFrames, readouts, laws, registry)
        return drivenCache
    }
    const isUnprojectable = () => {
        if (deadAtInstallation) return true
        if (hasLocalRead) return true
        if (readDrivenReach().hasDriven) return true
        if (hasDrivenFactor()) return true
        return factors.some(f => f.unprojectable === true)
    }
    const hasDrivenFactor = () => {
        if (!readouts?.isDriven) return false
        const active = laws?.active?.() ?? []
        const isDrivenId = id => {
            const frame = registry.get(id)
            return !!frame && readouts.isDriven(frame)
        }
        return baseFactorFrames.some(f => readouts.isDriven(f) || active.some(law =>
            law.endpoints?.includes(f.id) && law.endpoints.some(id => id !== f.id && isDrivenId(id))))
    }
    const baseFrames = [...baseFactorFrames]
    const readIds = () => {
        const out = new Set()
        for (const factor of factors) {
            for (const id of factor.readIds?.() ?? []) out.add(id)
            for (const use of questionUses.get(factor) ?? []) for (const id of use.readIds?.() ?? []) out.add(id)
        }
        return [...out]
    }
    const pendingReadIds = () => {
        const out = new Set()
        for (const [node] of chain) {
            if (node._pendingSupportReads === 'unknown') return 'unknown'
            for (const id of node._pendingSupportReads ?? []) out.add(id)
        }
        return out.size ? [...out] : null
    }
    const supportIds = () => {
        const out = new Set()
        for (const factor of factors) for (const id of factor.readIds?.() ?? []) out.add(id)
        for (const f of baseFactorFrames) if (f?.id != null) out.add(f.id)
        const reach = readouts?.hasDriven?.() ? drivenReach(baseFactorFrames, readouts, laws, registry) : null
        for (const f of reach?.frames ?? []) if (f?.id != null) out.add(f.id)
        return [...out]
    }
    const blocks = ids => {
        if (!isUnprojectable()) return false
        const support = new Set(supportIds())
        if (deadAtInstallation || hasLocalRead || factors.some(f => f.unprojectable === true)) {
            return support.size === 0 || ids.some(id => support.has(id))
        }
        for (const id of ids) if (support.has(id)) return true
        return false
    }
    const current = () => {
        for (const [node, run, view] of chain) {
            if (!liveIn(registry, node) || (node.runIncarnation ?? 0) !== run || (node.questionView ?? null) !== view) return false
        }
        for (const f of baseFrames) if (!liveIn(registry, f)) return false
        const seen = new Set()
        for (const factor of factors) if (!factor.current(seen)) return false
        return true
    }
    const evaluate = worldById => {
        if (isUnprojectable()) return { ok: false, kind: 'unprojectable' }
        if (!current()) return { ok: false, kind: 'stale' }
        const out = []
        const poseOf = target => {
            const id = target && typeof target === 'object' ? target.id : target
            const position = worldById(id)
            return position ? { position } : null
        }
        for (const factor of factors) {
            const res = factor.evaluate(poseOf)
            if (!res.ok) return res
            out.push(res.value)
        }
        return { ok: true, values: out }
    }
    return Object.freeze({
        form: rawLive.form,
        factors,
        values,
        baseFactorFrames,
        supportIds,
        blocks,
        get unprojectable() { return isUnprojectable() },
        readIds,
        pendingReadIds,
        current,
        evaluate,
        stableAt: worldById => {
            const res = evaluate(worldById)
            return res.ok && sameFactorValues(res.values, values)
        },
    })
}

function bindFacing(ctx, value, pump) {
    const root = metaRootFrame(ctx)
    const resolve = ref => {
        if (isBeing(ref)) return ref
        if (reservedUnreached(ctx.declared?.has(ref) === true, ctx.children.has(ref))) return null
        return root._ambients?.observe(ref) ?? findFrame(ctx, ref, 'world')
    }
    const head = resolve(value.target)
    const refuse = message => woundRelation(ctx, message, 'relation', value.owner)
    if (!isLiveBeing(head, pump.registry) || head.parent !== ctx || ctx.children.get(head.name) !== head ||
        head.isLens || head.isAmbient || head.closed || ctx.installation)
        return refuse('facing needs an ordinary local being to turn')
    const reachable = input => (liveIn(pump.registry, input) || root._ambients?.get(input.name)?.frame === input) &&
        mayAddressParticipant(ctx, input, pump.registry) && !input.isLens && !input.installation
    let reading, refresh
    if (typeof value.aim === 'function') {
        refresh = () => {
            const use = value.aim()
            return use?.frames.every(reachable) ? use : null
        }
        reading = refresh()
        if (!reading) return refuse('facing needs a readable point expression')
    } else {
        const mark = resolve(value.aim)
        if (head === mark) return refuse('a being cannot face itself')
        if (!mark || !reachable(mark)) return refuse('facing needs a reachable place to face')
        reading = positionOf(mark)
    }
    for (const endpoint of [head, ...reading.frames]) {
        const issue = endpoint.error?.message ?? endpoint.unresolved?.reason
        if (issue) return refuse(`Cannot face yet: '${endpoint.name}' could not finish — ${issue}`)
    }
    if (hasTurns(head)) return refuse('a linked turn already determines this orientation')
    if (readsAxis(head))
        return refuse('a tilt reference needs an independently turning head')
    for (const child of head.children.values()) {
        if (!child.origin) return refuse('a standing direction cannot yet carry a child')
    }
    retainFacing(root, head, reading, refresh, value.cue ?? null)
    markLawSettled(ctx, 'facing:' + head.id)
    return { verdict: 'continue', produced: true }
}
function markLawSettled(ctx, address = null) {
    const lawEntry = (ctx.batch ?? ctx.actorState)?.activeWitness?.law
    if (!lawEntry) return
    lawEntry.settled = true
    if (address != null) lawEntry.address = address
}
function law(ctx, value, _route, pump) {

    if (value.feature === 'facing') return bindFacing(ctx, value, pump)
    if (value.feature === 'turn') {
        if (value.subjects.includes('me')) return woundRelation(ctx, "Use 'my.turn' for your own turn", 'relation', value.owner)
        const frames = value.subjects.map(name => isBeing(name) ? name
            : name === 'my' ? ctx : (ctx.children.get(name) ?? (name === ctx.name ? ctx : null)))
        if (frames.some(f => f && facingOf(f) != null)) return woundRelation(ctx, 'a standing direction cannot also take a linked turn', 'relation', value.owner)
        const issue = ctx.installation ? 'declare turns inside the drawing that owns the joints'
            : linkTurns(ctx, frames, value.weights)
        if (issue) return woundRelation(ctx, issue, 'relation', value.owner)
        markLawSettled(ctx, 'turn:' + frames.map(f => f?.id ?? '').join(','))
        return { verdict: 'continue', produced: true }
    }
    const boundTarget = isBeing(value.target) ? value.target : null
    const targetName = boundTarget ? boundTarget.name : value.target
    const driven = driveOf(value.feature)

    const local = ctx.children.has(targetName)
    const declaredHere = ctx.declared?.has(targetName) === true
    const mayEstablish = mayEstablishOf(value.feature)
    const found = boundTarget ?? findFrame(ctx, targetName, ctx.closed && mayEstablish ? 'near' : 'world')

    for (const name of value.subjects ?? [targetName]) {
        if (!mayEstablish && reservedUnreached(ctx.declared?.has(name) === true, ctx.children.has(name))) {
            return woundRelation(ctx, `Use before introduction: ${name}`, 'relation', value.owner)
        }
    }
    const resolution = resolveTarget('condition', { local, found, bound: boundTarget, declaredHere, mayEstablish })
    if (resolution.kind === 'refuse') {
        return woundRelation(ctx, `Unknown target: ${targetName}`, 'relation', value.owner)
    }

    const born = resolution.kind === 'establish' ? seatPlace(ctx, targetName, pump, SE3.clone(ctx.transform.deref())) : null

    let target = boundTarget ?? born ?? found
    if (!target || target === ctx) {
        if (born) withdrawPlace(ctx, born, pump)
        return woundRelation(ctx, `Unknown target: ${targetName}`, 'relation', value.owner)
    }

    const subjects = value.subjects ?? null

    const resolved = subjects ? subjects.map((s) => isBeing(s) ? { frame: s }
        : typeof s === 'string' ? { frame: findFrame(ctx, s, 'world') }
        : { reference: s.relative
            ? { frame: ctx.id, value: [...s.relative], relative: true }
            : { value: [...s.framed] } }) : null
    const framed = AUTHORED[value.feature]?.reference === 'live'
    const reference = framed ? (resolved ? resolved[1]?.frame : ctx.installation ? ctx.receiver : ctx) : null
    if (framed && (!reference || reference === target || reference.isAmbient || reference.isLens || reference.installation))
        return woundRelation(ctx, 'tilt needs a distinct reference being', 'relation', value.owner)
    if (reference && facingOf(reference))
        return woundRelation(ctx, 'a tilt reference needs an independently turning head', 'relation', value.owner)
    const participants = framed ? null : resolved?.filter(r => r.frame !== undefined).map(r => r.frame)
    const references = framed ? null : resolved?.map(r => r.reference ?? r.frame?.id)
    if (participants?.some(f => !f || f === ctx)) {
        return woundRelation(ctx, 'a law subject must name an introduced spatial point', 'relation', value.owner)
    }

    const boundBeings = [target, reference, ...(participants ?? [])].filter((f) => isBeing(f))
    if (boundBeings.some((f) => !isLiveBeing(f, pump.registry))) {
        if (born) withdrawPlace(ctx, born, pump)
        return woundRelation(ctx, 'a bound subject is retired', 'relation', value.owner)
    }
    const inaccessible = boundBeings.find(subject => !mayAddressParticipant(ctx, subject, pump.registry))
    if (inaccessible) {
        return woundRelation(ctx, `closed region has no outside law target: ${inaccessible.name}`, 'relation', value.owner)
    }

    const autoMovers = AUTHORED[value.feature]?.autoMovers
    const solveInputs = autoMovers && AUTHORED[value.feature]?.inputs?.({ type: value.feature, references, value: value.value })
    const movable = value.movers?.map((m) => isBeing(m) ? m.id : findFrame(ctx, m, 'world')?.id)
        ?? (autoMovers ? [...new Set((participants ?? []).filter((f) => (!solveInputs || solveInputs.includes(f.id)) && canMove(f, pump.laws)).map((f) => f.id))] : null)
    if (autoMovers && movable.length === 1) target = pump.registry.get(movable[0]) ?? target
    if (movable?.some((id) => id == null || !(references ?? [target.id]).includes(id))) {
        if (born) withdrawPlace(ctx, born, pump)
        return woundRelation(ctx, 'a law mover must name a bound live subject', 'relation', value.owner)
    }
    const moves = (f) => !movable || movable.includes(f.id)

    const moving = participants?.filter(moves)
    const witnesses = new Set((value.feature === 'affine' ? participants ?? [] : [])
        .filter(f => localToAffine(f, ctx)))
    const home = witnesses.size ? affineHome(ctx) : null
    if (home && participants.some(f => !affineForwarded(f, ctx) ||
        (!witnesses.has(f) && f.parent !== home))) {
        return endUnresolved(ctx, 'private affine witnesses need ports supplied by their enclosing recipe')
    }
    if (moving?.some((f) => (!witnesses.has(f) && (
        (f.parent !== ctx && !isSuppliedParticipant(ctx, f, pump.registry)) ||
        (!home && f.parent !== moving[0].parent))) || !freePoint(f) || heldFrame(f))) {
        return endUnresolved(ctx, `explicit ${value.feature} currently requires settled bodyless siblings admitted by its declaring scope`)
    }
    if (participants?.some((f) => !moves(f) && !isWithinRegion(ctx, f) && !isSuppliedParticipant(ctx, f, pump.registry))) {
        return endUnresolved(ctx, 'a read-only subject must belong to or be supplied to the declaring scope')
    }

    const inputs = driven && value.read ? pump.readouts.preflight(value.read, target) : null
    if (inputs?.depends) {
        if (born) withdrawPlace(ctx, born, pump)
        return woundRelation(ctx,
            `'${targetName}' cannot be defined by itself — a dependent place must stand on another`,
            'relation', value.owner)
    }

    const sources = new Set(value.sources ?? [])
    for (const frame of inputs?.frames ?? []) sources.add(frame.id ?? frame)
    const liveAffine = value.sections ? bindLiveAffine(ctx, value.live, pump) : null
    for (const id of liveAffine?.readIds() ?? []) sources.add(id)
    if (value.factors) {
        for (let node = ctx; node; node = node.parent) {
            if (node.questionView) node.questionView.hasFactors = true
        }
    }
    const liveOrigin = reference === ctx || (!participants && (value.feature === 'distance' || value.feature === 'radial'))
    if (liveOrigin && !ctx.installation && ctx.batch && !identicalPose(ctx.transform.deref(), ctx.batch.transform))
        ctx.transform.swap(() => SE3.clone(ctx.batch.transform))
    const outcome = applyLaw({ feature: value.feature, target, participants, observer: ctx,
        value: value.value, expression: value.expression, axis: value.axis ?? null, op: value.op, owner: value.owner,
        cue: value.cue ?? null,
        references, reference,
        sources: [...sources],
        witnesses: [...witnesses].map(f => f.id),
        privateMovers: home ? [...new Set(pump.laws.active().flatMap(law => law.witnesses ?? []))]
            .filter(id => {
                const f = pump.registry.get(id)
                return affineScope(f?.parent) === affineScope(ctx) && canMove(f, pump.laws)
            }) : undefined,
        ...(value.positionUse && target.parent === ctx ? { term: {
            ...AUTHORED.position.normalizeTerm({ endpoints: [target.id], predicate: value.value }),
            use: value.positionUse,
        } } : {}),
        ...(value.spanSum ? { term: makeLengthTerm(references, value.value, value.expression, true) } : {}),
        ...(value.sections ? {
            term: makeAffineTerm(references, value.value, value.expression, value.sections, liveAffine),
        } : {}),
        ...(movable || value.reachPolicy !== undefined ? { operation: {
            policy: value.reachPolicy ?? 'target-only', ...(movable ? { movable } : {}),
        } } : {}) }, pump, lawWorld)

    if (outcome.kind === 'commit') {
        const install = installOf(outcome, pump)
        outcome.install = () => {
            if (install) install()

            if (value.feature === 'position') pump.bindings.remove(ctx, targetName)
            if (driven) {

                const key = outcome.address

                if (value.read && sources.size > 0) {
                    const node = pump.readouts.register(ctx.id, key, value.read,
                        { kind: 'place', source: ctx.id,
                            spec: { feature: value.feature,
                                source: ctx.id, key,
                                observer: ctx, target, owner: value.owner,
                                address: outcome.address } })

                    pump.readouts.produces(node, target)
                } else {
                    pump.readouts.retire(ctx.id, key)
                }
            }

            if (born) ctx.reached?.add(targetName)
        }
    }
    const settled = settleAttempt(ctx, pump, outcome)
    if (settled) {
        if (born) withdrawPlace(ctx, born, pump)
        return settled
    }
    markLawSettled(ctx, outcome.address ?? null)
    return { verdict: 'continue', produced: true }
}

function woundRelation(ctx, message, kind = 'relation', span = null) {
    foldBatch(ctx)
    ctx.observation = null
    ctx.done = true
    ctx.generator = null
    closeInstant(ctx)
    clearSuspension(ctx)
    ctx.error = report({ kind, message, span })
    markConstructionFailure(ctx)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    ctx.channel.put({ type: 'error', ...ctx.error, ambientId: ctx.id })
    return { verdict: 'ended', produced: true }
}

function questionToken(bindings, footprint, support = null) {
    const token = support == null ? [bindings, footprint] : [bindings, footprint, support]
    token.deferredQuestion = true
    return token
}

function supportEpochOf(ctx) {
    const root = metaRootFrame(ctx)
    return `${root._readouts?.generation ?? 0}:${root._bindings?.versionOf(ctx) ?? 0}:${ctx.deps?.mathParser?.epoch ?? 0}`
}

function captureQuestionView(ctx, value, child) {

    const enclosing = questionViewOf(ctx)
    const readings = new Map()
    for (const input of value.question ?? []) {
        if (!isBeing(input)) continue
        if (enclosing && enclosing.readings.has(input)) {
            readings.set(input, enclosing.readings.get(input))
        } else {
            readings.set(input, {
                ...capturePose(input),
                elapsedTime: input.elapsedTime || 0,
                birthtime: input.birthtime || 0,
                done: input.done === true,
                commandCount: input.commandCount,
            })
        }
    }
    const view = { owner: child, readings }
    if (child) child.questionView = view
    return view
}

function ownsActiveFlow(scope, target) {
    const owner = target?.inFlight?.owner
    if (!owner) return false
    for (let node = owner; node; node = node.parent) {
        if (node === scope) return true
    }
    return false
}

function figureQuestion(ctx, value) {
    const args = value.code?.ast?.[0]?.children
    const oldUses = value.argUses ?? args?.map(arg => arg?.use) ?? []
    const staleArg = oldUses.some(use => use && !use.current())
    readingQuestion = true
    let bindings
    try { bindings = evaluateArgs(ctx, value.argReaders, declaredInputs(value), value.question, null, value.argUses ?? []) }
    finally { readingQuestion = false }
    const child = ctx.children.get(value.name)
    if (!child) return questionToken(bindings, [])
    if (child._constructionUnavailable) {
        child._pendingToken = null
        child._demandCut = undefined
        return child.token ?? questionToken(bindings, [])
    }
    if (bindings.includes(null) && child.token) return child.token
    if (!child.token) child.token = questionToken(bindings, [])
    if (!child.consumed) child.consumed = new Map()
    const bindingsChanged = !sameValue(bindings, child.token[0])
    const known = new Set(child.token[1].map(([key]) => key))
    let changed = false
    const baselines = []
    const live = []
    for (const [key, entry] of child.consumed) {

        let now = entry.baseline
        try {
            if (entry.receiver && ownsActiveFlow(child, entry.target)) {
                now = poseVector(SE3.compose(worldTransform(entry.target), entry.target.transform.deref()))
            } else if (entry.receiver || !isLiveReceiver(child.questionView, entry.target)) {
                now = entry.live()
            }
        } catch (error) {
            if (!error?.blocked) throw error
        }
        baselines.push([key, entry.baseline])
        live.push([key, now])
        if ((known.has(key) || entry.receiver === true) && !sameValue(now, entry.baseline)) changed = true
    }

    if (child.compareOwed && [...child.consumed.keys()].every((key) => known.has(key))) child.compareOwed = false

    const curEpoch = supportEpochOf(ctx)
    const supportChanged = staleArg
    if (!supportChanged) child._supportEpoch = curEpoch
    if (supportChanged) {
        const pending = new Set()
        for (const use of [...oldUses, ...(value.argUses ?? [])]) if (use) useFrames(use, pending)
        const ids = [...pending].map(f => f && typeof f === 'object' ? f.id : f).filter(id => id != null)
        child._pendingSupportReads = ids.length ? ids : 'unknown'
    } else child._pendingSupportReads = null
    const rebuildSupport = supportChanged && curEpoch !== child._supportRebuildEpoch

    if (bindingsChanged || changed || rebuildSupport) {
        const stamp = rebuildSupport ? curEpoch : (child._supportStamp ?? null)
        const next = questionToken(bindings, changed ? live : baselines, stamp)
        if (!child._pendingToken || !sameValue(next, child._pendingToken)) {
            child._pendingToken = next
            child._demandCut = metaRootFrame(ctx)._causalCut ?? null
        }
        return next
    }
    child._pendingToken = null
    child._demandCut = undefined
    child.token[0] = bindings
    child.token[1] = baselines
    return child.token
}

function registerFigureCell(ctx, value, pump, reuse = false) {
    if (!pump.readouts) return
    pump.bindings.remove(ctx, value.name)
    const child = ctx.children.get(value.name)
    if (!child) return

    if (!reuse || !child.questionView) {
        child.consumed = new Map()
        touchGuardIncidence(child)
        child.compareOwed = false
        child._supportEpoch = supportEpochOf(ctx)
        child._supportRebuildEpoch = child._supportEpoch
        child._supportStamp = null
        child._pendingSupportReads = null
        child.token = questionToken((value.question ?? []).slice(), [])
        captureQuestionView(ctx, value, child)
    }
    pump.readouts.register(ctx.id, value.name, {
        capture: () => figureQuestion(ctx, value),
        scope: child,

        seed: child.token,

        build: (q) => { supersedeFigure(ctx, value, pump, q) },
    })
}

function supersedeFigure(ctx, value, pump, question) {
    const child = ctx.children.get(value.name)
    if (!child) return

    if (question && child.token && sameValue(question, child.token)) return

    const root = metaRootFrame(ctx)
    const demandCut = child._demandCut
    child._pendingToken = null
    child._demandCut = undefined
    const cut = (root._releasing || demandCut == null)
        ? (pump.now ?? 0)
        : Math.max(demandCut, child.logicalBirth ?? 0)

    value.capture = child.capture ?? value.capture ?? captureFor(ctx, value)

    if (value.argReaders) {
        try {
            value.question = evaluateArgs(ctx, value.argReaders, declaredInputs(value), value.question, value.code?.ast?.[0]?.children, value.argUses ?? [])
        } catch (error) {

            if (error.blocked) throw error
            woundRelation(child, error.message, 'evaluation', value.owner)
            return
        }
        const args = value.code?.ast?.[0]?.children ?? []

        value.question.forEach((input, i) => { if (args[i]) args[i].value = input })
    }

    child.consumed = new Map()
    touchGuardIncidence(child)
    child.compareOwed = false
    child._supportEpoch = supportEpochOf(ctx)
    child._supportRebuildEpoch = child._supportEpoch
    child._supportStamp = question?.[2] ?? null
    child._pendingSupportReads = null
    captureQuestionView(ctx, value, child)
    child.token = question ?? questionToken((value.question ?? []).slice(), [])
    rewireChild(child, value, pump, cut)

    pump.wake?.()
}

function posedWorld(entries) {
    const edits = new Map(entries.map(entry => [entry.frame, entry])), bases = new Map()
    const motion = f => {
        const edit = edits.get(f)
        return edit ? (edit.stated ? edit.motion : edit.pose) : f.transform.deref()
    }
    const basis = f => {
        if (bases.has(f)) return bases.get(f)
        const edit = edits.get(f)
        const pose = f.parent ? SE3.compose(basis(f.parent),
            edit?.stated ? edit.origin : (f.origin || motion(f.parent))) : SE3.identity()
        bases.set(f, pose)
        return pose
    }
    return { read: f => SE3.compose(basis(f), motion(f)), transform: basis }
}
function checkPlacement(frame, origin, pump) {
    return lawViolation(pump.laws.active(), null, pump.registry, posedWorld([
        { frame, stated: true, motion: frame.transform.deref(), origin },
    ]))
}
function publicationLaws(pump, candidate) {
    const active = pump.laws.active()
    if (!candidate) return active
    const next = Array.isArray(candidate) ? candidate : [candidate]
    const replaced = new Set(next.map(addressOf))
    return [...active.filter(law => !replaced.has(addressOf(law))), ...next]
}


function prepareConstruction(ctx, born, value, pump) {
    const obligations = value.obligations ?? []
    const laws = obligations.map((o) => bindLaw({
        feature: o.feature, endpoints: [born.id], axis: o.axis ?? null,
        scope: ctx.id, frame: ctx.id, owner: value.owner, predicate: null, expression: o.term(born.id, ctx.id),
    }))

    if (new Set(laws.map((law) => law.address)).size !== laws.length)
        return { ok: false, kind: 'request', message: 'a construction request repeats an obligation address' }
    const world = bindWorld((id) => pump.registry.get(id), {
        live: (f) => frameWorldTransform(f),
        placement: (f) => worldTransform(f),
    })

    const context = { writerId: born.id, ...world }
    const sets = laws.map((law) => AUTHORED[law.feature].set(law, context))
    const conjunction = meetAll(sets)

    if (!conjunction || ['empty', 'uncertain', 'unresolved'].includes(conjunction.kind))
        return { ok: false, kind: conjunction?.kind ?? 'unresolved',
            message: conjunction?.kind === 'empty' ? 'the construction has no point in common'
                : conjunction?.kind === 'uncertain' ? 'the construction meet is uncertain'
                    : 'the construction meet is not a named set' }
    const near = nearest(conjunction, value.seed ?? [0, 0, 0])
    if (!near?.ok) return { ok: false, kind: 'unresolved', message: near?.reason ?? 'the construction has no candidate' }
    return { ok: true, laws, candidate: near.at }
}

function constructEffect(ctx, value, _route, pump) {
    const name = value.name

    if (ctx.children.has(name)) return woundRelation(ctx, `construct target '${name}' is already local`, 'relation', value.owner)

    const born = seatPlace(ctx, name, pump, SE3.clone(ctx.transform.deref()))
    const prepared = prepareConstruction(ctx, born, value, pump)
    if (!prepared.ok) {
        withdrawPlace(ctx, born, pump)

        if (prepared.kind === 'empty') return woundRelation(ctx, prepared.message, 'contradiction', value.owner)
        if (prepared.kind === 'request') return woundRelation(ctx, prepared.message, 'relation', value.owner)
        return endUnresolved(ctx, prepared.message)
    }
    const obligations = publicationLaws(pump, prepared.laws)
    const poses = pump.hands.prepare([
        { frame: born, pose: SE3.translateLocal(SE3.identity(), ...prepared.candidate), stated: true, ref: 'world' },
    ], obligations)

    const outcome = {
        kind: 'commit', span: value.owner, laws: prepared.laws,
        poses,
        install: () => { for (const law of prepared.laws) pump.laws.apply(law); ctx.reached?.add(name) },
    }
    const settled = settleAttempt(ctx, pump, outcome)
    if (settled) { withdrawPlace(ctx, born, pump); return settled }
    return { verdict: 'continue', produced: true }
}

function spawnAmbientChild(ctx, value, route, pump, receiver) {
    if (!isLiveBeing(receiver, pump.registry)) return woundRelation(ctx, `retired receiver: ${receiver.name}`, 'relation')
    if (!mayAddressParticipant(ctx, receiver, pump.registry)) return woundRelation(ctx, `closed region has no outside receiver: ${receiver.name}`, 'relation')
    if (receiver.ambientSpawn === false) return { verdict: 'continue' }

    const root = metaRootFrame(ctx)
    const delegate = root._ambients?.delegateOf(receiver) ?? null
    const worldPose = delegate ? frameWorldTransform(delegate) : frameWorldTransform(receiver)
    const childOrigin = SE3.compose(SE3.invert(worldTransform(ctx)), worldPose)
    const key = value.site ? `${receiver.name}@${value.site}` : receiver.name
    const ambientValue = { ...value, name: receiver.name, key, origin: childOrigin }
    const closed = value.profile === 'derived' || ctx.closed === true
    ambientValue.closed = closed
    if (closed) ambientValue.capture = captureFor(ctx, ambientValue)
    const deferredShouts = route.deferredShouts
    const existing = ctx.children.get(key)
    const birthCut = ctx.resumeAt > 0 ? ctx.resumeAt : (ctx.logicalBirth ?? route.now)

    if (existing) {
        if (existing.isPlace !== true && !identicalPose(existing.origin, childOrigin)) {
            existing.origin = { rotation: SO3.canonical(childOrigin.rotation), position: childOrigin.position }
            dirtyWorldSubtree(existing)
        }
        if (existing.done && pump.createDeps) {
            rewireChild(existing, ambientValue, pump, birthCut)
            if (deferredShouts) deliverDeferredToFrame(deferredShouts, existing)
            return { verdict: 'spawned', spawned: existing, produced: true }
        }
        return { verdict: 'continue' }
    }

    if (pump.createDeps) {
        const child = seatChild(ctx, ambientValue, pump, route, deferredShouts)
        return { verdict: 'spawned', spawned: child, produced: true }
    }
    return { verdict: 'continue', produced: true }
}

function spawn(ctx, value, route, pump) {

    value.sourceAdmission = ctx.batch?.sourceAdmission
    const receiver = isBeing(value.receiver) ? value.receiver : null
    const existing = ctx.children.get(value.name)
    value.carried = !!ctx.batch?.ambientBody && !value.frame && !value.profile && !receiver && !existing?.isPlace
    if (value.carried && facingOf(ctx) != null) return woundRelation(ctx, 'a standing direction cannot yet carry a child', 'relation')
    if (value.frame === 'me' || value.frame === 'parent') {
        const sheet = resolveReserved(ctx, value.frame)
        value.frame = sheet ?? { missing: value.frame }
    }
    if (receiver?.isAmbient === true) return spawnAmbientChild(ctx, value, route, pump, receiver)
    if (receiver) {
        if (!isLiveBeing(receiver, pump.registry)) return woundRelation(ctx, `retired receiver: ${receiver.name}`, 'relation')
        if (!mayAddressParticipant(ctx, receiver, pump.registry)) return woundRelation(ctx, `closed region has no outside receiver: ${receiver.name}`, 'relation')

        return spawnInstallation(ctx, value, route, pump, receiver)
    }

    ctx.transform.swap(() => ({ rotation: SO3.canonical(value.origin.rotation), position: value.origin.position }))

    const closed = value.profile === 'derived' || ctx.closed === true
    value.closed = closed

    if (closed) value.capture = captureFor(ctx, value)
    const deferredShouts = route.deferredShouts

    if (existing) {
        if ((existing.origin === null) !== (value.carried === true)) {
            return woundRelation(ctx, `'${value.name}' already has a different attachment; use another name`, 'unsupported', value.owner)
        }
        if (busyMember(existing, ctx, pump)) {
            if (!existing.done) return { verdict: 'continue' }
            return noticeEffect(ctx, {
                message: `'${existing.name}' is already moving; this body didn't start`, span: value.owner,
            })
        }
        if (value.profile === 'derived' && sameSeed(existing.seed, value)) {
            const check = checkPlacement(existing, value.origin, pump)
            if (check.status !== 'valid') return woundRelation(ctx,
                check.status === 'violation' ? `the placement conflicts with the ${check.law.feature} law` : check.reason,
                check.status === 'violation' ? 'relation' : 'unresolved')
        }

        if (!value.carried && existing.isPlace !== true && !identicalPose(existing.origin, value.origin)) {
            existing.origin = { rotation: SO3.canonical(value.origin.rotation), position: value.origin.position }
            dirtyWorldSubtree(existing)
        }

        const birthCut = ctx.resumeAt > 0 ? ctx.resumeAt : (ctx.logicalBirth ?? route.now)
        if (value.profile === 'derived') {

            const sameValues = sameSeed(existing.seed, value)
            const reuse = sameValues &&
                value.code.ast[0].children.every((arg, i) => sameUse(arg?.use, existing.seed.ast[0].children[i]?.use))
            const preserveRun = !reuse && sameValues && !figureMayAffectBindings(value) &&
                !existing.done && !existing.error && !existing.unresolved
            if (preserveRun) {
                existing.seed = seedOf(value)
                registerFigureCell(ctx, value, pump, true)
                if (deferredShouts) deliverDeferredToFrame(deferredShouts, existing)
                return { verdict: 'continue' }
            }
            if (!reuse) rewireChild(existing, value, pump, birthCut)
            registerFigureCell(ctx, value, pump, reuse)
            if (reuse) return { verdict: 'continue' }
            if (deferredShouts) deliverDeferredToFrame(deferredShouts, existing)
            return { verdict: 'spawned', spawned: existing, produced: true }
        }

        if (existing.done && pump.createDeps) {

            if (existing.profile === 'derived' && existing.runIncarnation) return { verdict: 'continue' }
            rewireChild(existing, value, pump, birthCut)
            if (deferredShouts) deliverDeferredToFrame(deferredShouts, existing)

            return { verdict: 'spawned', spawned: existing, produced: true }
        }

        return { verdict: 'continue' }
    }

    if (pump.createDeps) {
        const child = seatChild(ctx, value, pump, route, deferredShouts)
        if (value.profile === 'derived') registerFigureCell(ctx, value, pump)
        return { verdict: 'spawned', spawned: child, produced: true }
    }
    return { verdict: 'continue', produced: true }
}

function seatChild(ctx, value, pump, route, deferredShouts) {

    if (value.closed) {
        value.figureSeed = `${ctx.address ?? frameAddress(metaRootFrame(ctx), ctx)}/${value.name}`
    }
    const { generator, deps, mailbox, batch, relationshipBatch } =
        createChildGenerator(value, pump.createDeps, pump.execOpts)
    const child = attachMeta(
        createFrame(value.name, generator, {
            parent: ctx,
            origin: value.carried ? null : value.origin,
            ...(value.env?.transform ? { transform: SE3.clone(value.env.transform) } : {}),
            ...pump.channelOpts,

            logicalBirth: ctx.resumeAt > 0 ? ctx.resumeAt : (ctx.logicalBirth ?? route.now),
        }),
        value.frame,
        pump.stock
    )

    child.resumeAt = child.logicalBirth
    child.birthtime = (value.env?.birthtime || 0) / 1000
    child.profile = value.profile ?? null
    child.closed = value.closed === true

    orderExecution(ctx, child)
    ctx.children.set(value.key ?? value.name, child)
    if (child.isLens && ctx.lensPlots?.size) {
        child.plots = ctx.lensPlots
        ctx.lensPlots = null
        for (const trace of child.plots) trace.attach(child)
    }
    bumpTree(ctx)
    wireChild(child, deps, mailbox, pump.registry, value.code, batch, relationshipBatch, pump)
    child.seed = seedOf(value)
    if (deferredShouts) deliverDeferredToFrame(deferredShouts, child)
    return child
}

function retireInstallation(source, record, pump) {
    if (source.installations?.get(record.site) !== record) return false
    return metaRootFrame(source)._evidence.batch(() => {
        source.installations.delete(record.site)
        bumpTree(source)
        retireFrames([record.frame], pump)
        return true
    })
}

function retireInstallationsUnder(frame, pump) {
    for (const child of frame.children.values()) retireInstallationsUnder(child, pump)
    for (const record of [...(frame.installations?.values() ?? [])]) retireInstallation(frame, record, pump)
}

function spawnInstallation(ctx, value, route, pump, receiver) {
    const site = value.site ?? value.name
    const prior = ctx.installations?.get(site)
    if (prior) retireInstallation(ctx, prior, pump)

    value.closed = ctx.closed === true
    if (value.closed) {
        value.figureSeed = `${frameAddress(metaRootFrame(ctx), ctx)}/${value.name}@${site}`
        value.capture = captureFor(ctx, value)
    }

    const { generator, deps, mailbox, batch, relationshipBatch } =
        createChildGenerator(value, pump.createDeps, { ...pump.execOpts, motionProtocol: true })

    batch.transform = SE3.clone(receiver.transform.deref())
    const child = attachMeta(
        createFrame(value.name, generator, {
            parent: ctx,
            origin: value.origin,
            ...pump.channelOpts,
            logicalBirth: ctx.resumeAt > 0 ? ctx.resumeAt : (ctx.logicalBirth ?? route.now),
        }),
        value.frame,
        pump.stock,
    )
    child.birthtime = (value.env?.birthtime || 0) / 1000
    child.profile = null
    child.closed = value.closed
    child.receiver = receiver
    child.installation = true

    child.resumeAt = child.logicalBirth

    orderExecution(ctx, child, prior?.frame)
    wireChild(child, deps, mailbox, pump.registry, value.code, batch, relationshipBatch, pump)
    child.seed = seedOf(value)
    const record = { site, source: ctx, frame: child, receiver, run: child.run }
    child.installationRecord = record
    ;(ctx.installations ??= new Map()).set(site, record)
    bumpTree(ctx)

    const questionOwner = questionViewOf(ctx)?.owner ?? ctx
    ;(questionOwner.consumed ??= new Map()).set(receiverKey(receiver), {
        receiver: true, target: receiver,
        baseline: captureReceiver(receiver),
        live: () => captureReceiver(receiver),
    })
    touchGuardIncidence(questionOwner)

    if (route.deferredShouts) deliverDeferredToFrame(route.deferredShouts, child)
    return { verdict: 'spawned', spawned: child, produced: true }
}

function breakpointEffect(ctx, value, route, pump) {
    const instant = route.instant ?? Math.max(ctx.logicalBirth ?? 0, ctx.resumeAt ?? 0)
    const event = { type: 'breakpoint', line: value.line, ambientId: ctx.id, instant, arm: value.arm }
    const path = value.arm?.path
    if (path) {
        const root = metaRootFrame(ctx), target = frameAt(root, path)
        const place = target?.isPlace === true && liveIn(pump.registry, target)
            ? { path, status: 'ready', frameId: target.id, runIncarnation: target.runIncarnation ?? 0,
                position: committedPose(target), motionRevision: root._motionRevision, basis: 'scheduler-embedding' }
            : { path, status: 'unavailable' }
        event.preNode = Object.freeze({
            frameId: ctx.id, runIncarnation: ctx.runIncarnation, instant,
            source: ctx.batch?.sourceAdmission?.source ?? null, span: value.span ?? null,
            nodeType: value.nodeType, place: Object.freeze(place),
        })
    }
    const produced = ctx.channel.put(event)
    suspend(ctx, 'breakpoint', { line: value.line, pendingEvent: produced ? null : event })
    return { verdict: 'parked', produced }
}
function clearSinkCues(sink) {
    if (!sink) return
    if (sink.cueMarks?.size) {
        for (const key of sink.cueMarks.keys()) sink.sync[key] = null
        sink.cueMarks.clear()
        sink.cueMarkRevision++
    }
    clearForeignCues(sink)
    const state = sink.batch ?? sink.actorState
    state?.cueLedger?.clear()
    for (const ledger of state?.hostedCueLedgers?.values() ?? []) ledger.clear()
}

function deposit(ctx, value, route, pump) {
    const { frameTarget, frameTransform, destination } = route

    if (destination === null) return endUnresolved(ctx, 'the retained receiver has left the world')
    const refusal = offerDeposit(ctx, value, frameTarget, frameTransform, pump.stock, destination)
    if (refusal === 'ceiling') return { verdict: 'ended', produced: true }
    if (refusal) {
        parkOwing(ctx, refusal, value)
        return { verdict: 'parked', produced: true }
    }
    if (value?.type === 'clear') {
        clearSinkCues(frameTarget ?? destination)
    }
    return { verdict: 'continue', produced: true }
}

function endUnresolved(ctx, reason) {
    ctx.observation = null
    ctx.unresolved = { reason }
    markConstructionFailure(ctx)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    if (ctx.batch) {
        ctx.actorState = ctx.batch
        ctx.commandCount += ctx.batch.commandCount
        ctx.batch = null
    }
    ctx.done = true
    ctx.generator = null
    closeInstant(ctx)
    clearSuspension(ctx)
    return { verdict: 'ended' }
}

function motionUnresolved(ctx, value) {
    return endUnresolved(ctx, value.reason)
}

function noticeEffect(ctx, value) {
    const said = noticeWire({ kind: value.kind ?? 'walk', message: value.message, span: value.span, expr: value.expr })
    ctx.channel.put({ ...said, ambientId: ctx.id })
    const standing = (ctx.notices ??= [])
    if (!standing.some((n) => n.message === said.message && (n.span?.line ?? null) === (said.span?.line ?? null))) {
        standing.push(said)
    }
    return { verdict: 'continue', produced: true }
}

export const EFFECTS = {
    breath, blocked, wait, flow: flowEffect, yield: yieldEffect, shout, spawn, limitMailbox, motion, motionUnresolved, notice: noticeEffect, birth, law, construct: constructEffect, scalar: scalarReadout, parameter: parameterReadout, trace: traceReadout, breakpoint: breakpointEffect,
}

function stepFrame(ctx, value, done, route, pump) {
    if (done) {

        if (ctx.pendingClear) {
            if (!ctx.channel.put({ type: 'clear' })) {
                if (!ctx.suspension?.completion) suspend(ctx, 'credit', { completion: { value } })
                return { verdict: 'parked' }
            }
            ctx.pendingClear = false
        }
        clearSuspension(ctx)
        closeInstant(ctx)
        const result = value || {}
        if (result.actorState) {
            ctx.actorState = result.actorState

            ctx.commandCount += result.actorState.commandCount
        } else {
            ctx.commandCount += (typeof result === 'number' ? result : (result.commandCount || 0))
        }
        ctx.executionTruncated = Boolean(ctx.executionTruncated || result.actorState?.truncated || ctx.batch?.truncated)

        ctx.batch = null
        ctx.observation = null
        ctx.done = true
        ctx.generator = null

        if (ctx.targetFrame && !route.frameTarget) woundMissingReference(ctx)
        if (!ctx.error && !ctx.unresolved) {
            if (ctx.profile === 'derived') ctx._constructionHealthy = true
            if (ctx.profile === 'derived') ctx._constructionWitnessed = true
            const instant = Number.isFinite(route.instant)
                ? route.instant
                : Math.max(ctx.resumeAt || 0, ctx.logicalBirth ?? 0)
            ctx.lastEventAt = ctx.lastEventAt == null ? instant : Math.max(ctx.lastEventAt, instant)
        }
        metaRootFrame(ctx)._evidence?.cut(ctx)
        return { verdict: 'ended' }
    }

    const handler = EFFECTS[value.type] ?? deposit
    return handler(ctx, value, route, pump)
}

function stepOnce(ctx, route, pump) {
    if (driveBlocked(pump)) return { verdict: 'paused' }
    const { frameTarget, frameTransform, destination } = route
    if (destination === null) return endUnresolved(ctx, 'the retained receiver has left the world')
    if (!pump.execution.permits(ctx) || questionMoved(ctx)) return { verdict: 'paused' }
    const reply = ctx.suspension?.reply
    if (reply) parkOnVerdict(ctx, reply.verdict, pump, reply.attempt)
    if (ctx.done) return { verdict: 'ended', produced: true }

    const sus = ctx.suspension

    if (sus?.kind === 'presence') clearSuspension(ctx)
    if (sus?.completion) return stepFrame(ctx, sus.completion.value, true, route, pump)
    if (sus?.owed) {
        const refusal = deliverDeposit(ctx, sus.owed, frameTarget, frameTransform, pump.stock, destination)
        if (refusal) {

            if (sus.kind !== refusal) {
                sus.kind = refusal
                sus.since = null
            }
            return { verdict: 'parked' }
        }
        const delivered = sus.owed
        clearSuspension(ctx)
        if (delivered?.type === 'clear') {
            clearSinkCues(frameTarget ?? destination)
        }
        return { verdict: 'continue', produced: true }
    }
    if (sus?.kind === 'breakpoint') {
        const pending = sus.pendingEvent
        if (pending && (pending.arm == null || ctx.batch?.breakRequest === pending.arm)) {
            const produced = ctx.channel.put(pending)
            if (produced) sus.pendingEvent = null
            return { verdict: 'parked', produced }
        }
        clearSuspension(ctx)
        return { verdict: 'continue', produced: true }
    }

    const admission = sus?.kind === 'admission' ? sus : null
    if (admission && !admission.verdict) return { verdict: 'parked' }
    let value, done

    if (ctx.batch) {
        ctx.batch.paced = pump.paced()
        ctx.batch.plots = ctx.plots
        if (ctx.batch.cueLedger) {
            ctx.batch.cueSink = frameTarget ?? destination
            ctx.batch.cueTransform = frameTransform
        }
    }
    if (ctx.batch) ctx.batch.motionProtocol = facingOf(destination) != null || ctx.installation === true || hasTurns(ctx) || ctx.carriedPlots?.size > 0 ||
        pump.motionAdmission != null ||
        pump.motionAdmissionAsync != null || pump.laws.count() > 0 ||
        ctx.batch.touch != null
    try {
        if (ctx.receiverChanged) {
            if (ctx.receiverChanged(route.instant ?? route.now)) ctx.batch.rebase = SE3.clone(destination.transform.deref())
            ctx.receiverChanged = null
        }
        const flowOutcome = ctx._flowOutcome
        if (flowOutcome) {
            ctx._flowOutcome = null
            if (flowOutcome.remainder?.interval) flowOutcome.reuse = canResume(ctx, flowOutcome.remainder, pump)
            bumpContinuation(ctx)
        }
        const input = admission ? admission.verdict : flowOutcome
        if (admission) clearSuspension(ctx)
        ;({ value, done } = ctx.generator.next(input))
    } catch (error) {
        if (ctx.suspension?.kind === 'dataflow') clearSuspension(ctx)
        foldBatch(ctx)
        ctx.observation = null
        ctx.done = true
        ctx.generator = null
        ctx.error = errorRecord(error)
        markConstructionFailure(ctx)
        metaRootFrame(ctx)._evidence?.cut(ctx)
        ctx.channel.put({ type: 'error', ...ctx.error, ambientId: ctx.id })
        return { verdict: 'ended', produced: true }
    }

    if (ctx.suspension?.kind === 'dataflow' && (done || value.type !== 'blocked')) clearSuspension(ctx)
    return stepFrame(ctx, value, done, route, pump)
}

function depositRoute(ctx, registry, t) {
    const destination = motionDestination(ctx, registry)
    const frameTarget = destination && ctx.targetFrame ? findReferenceFrame(ctx, ctx.targetFrame) : null
    const frameTransform = frameTarget ? relativeTransform(destination, frameTarget, t) : null
    return { destination, frameTarget, frameTransform }
}

function drainUntilPause(child, now, pump, deferredShouts) {
    pump.now = now
    child.inlineAdvancing = true
    clearSpentPark(child)

    const instant = metaRootFrame(child)._playheadTime
    const route = { ...depositRoute(child, pump.registry, instant ?? now), instant, now, deferredShouts }

    while (true) {
        const step = stepOnce(child, route, pump)
        if (step.verdict === 'continue') continue
        if (step.verdict === 'spawned') return step.spawned
        return null
    }
}

export function createScheduler(generator, opts = {}) {

    const channelOpts = {
        channelCapacity: opts.channelCapacity || 4096,
        lossless: opts.lossless !== false,
    }
    const createDeps = opts.createDeps || null
    const execOpts = { ...(opts.execOpts || {}) }
    if (opts.motionAdmission || opts.motionAdmissionAsync) execOpts.motionProtocol = true
    if (opts.observePureGoto) execOpts.observePureGoto = true
    if (opts.refusalStroke !== undefined) execOpts.refusalStroke = opts.refusalStroke
    const onShout = opts.onShout || null
    const onHandInput = opts.onHandInput || null

    let deadline = null
    const clock = opts.clock || (() => performance.now())

    const stock = createStock()

    const laws = createLawStore()
    const cohort = createCohortCache(laws)

    const execution = createExecution({
        current: frame => liveIn(registry, frame),
        depends: (frame, input) => executionDepends(frame, input, cohort),
        onRelease: opts => evidence.batch(() => {
            const releaseAt = scheduler.lastTickTime
            if (opts?.armed !== false && Number.isFinite(releaseAt)) {
                for (const f of registry.values()) {
                    if (f._flowOutcome?.split && f._flowOutcome.remainder && execution.permits(f)) {
                        f.resumeAt = Math.max(f.resumeAt || 0, releaseAt)
                    }
                }
            }
            pump.wake()
            if (root.notifyingCommit) return
            causalRecompute(root)
            if (!driveBlocked(pump)) {
                const prev = root._releasing
                root._releasing = true
                try { readouts.drain() } finally { root._releasing = prev }
            }
        }),
    })
    const readouts = createReadouts({ permits: owner => !root.notifyingCommit && execution.permits(owner) })
    const bindings = createValueBindings(readouts, retractMark, () => refreshFacings(root))

    const root = attachMeta(
        createFrame(ROOT_NAME, generator, channelOpts),
        null,
        stock
    )
    root.address = ROOT_NAME

    root._frontier = 0
    root._obsTime = 0
    root._obsEpoch = 0

    root._onSeatChange = null
    root.end = null
    root._motionRevision = 0
    root._continuationRevision = 0

    root._settledOnly = opts.settledOnly !== false

    root._attempts = new Map()
    root._attemptSeq = 0
    root._laws = laws
    root._guards = new Map()
    root._readouts = readouts
    root._bindings = bindings
    root._derivedMoves = []
    root._configurationRevision = 0
    root._spatialRevision = 0
    root.transform.watch('configurationRevision', (before, after) => {
        if (!identicalPose(before, after)) root._spatialRevision++
        root._configurationRevision++
    })

    if (opts.rootHears !== undefined) root.listensFor = opts.rootHears

    if (opts.rootMailbox) root.mailbox = opts.rootMailbox

    if (opts.rootDeps) {
        root.deps = opts.rootDeps
        bindResolve(opts.rootDeps, root)
    }
    const registry = new Map([[root.id, root]])
    root._registry = registry
    const hands = createHandState(registry, lawWorld)
    const evidence = root._evidence = traceEvidence(opts.onTraceCut, opts.onTraceBatch)

    const pump = {
        landings: new Map(),
        timeYield: null,
        held: false,
        drivePermit: false,
        createDeps,
        execOpts,
        motionAdmission: opts.motionAdmission || null,
        motionAdmissionAsync: opts.motionAdmissionAsync || null,
        motionValidate: opts.motionValidate || null,
        execution,
        channelOpts,
        registry,
        laws,
        hands,
        readouts,
        bindings,
        onShout,
        onHandInput,
        stock,

        outOfTime: (graceMs = 0) => deadline !== null && clock() > deadline + graceMs,

        paced: () => Number.isFinite(deadline),
    }

    pump.wake = () => { root._done = false }

    let ambientChanged = false
    const ambients = createAmbientStore({
        root,
        registry,
        channelOpts,
        createFrame,
        metaRoot,
        bumpTree,
        retire(frame) {
            releaseFacings(root, (_, inputs) => inputs.includes(frame))
            retireTraces(frame)
        },
        wake(frame, from) {
            ambientChanged = true
            pump.wake()
            observeSample(frame, from, pump)
        },
        findFrame,
        isLiveBeing,
    })

    readouts.watch((change) => {

        if (change.cycle) {

            const frame = registry.get(change.source)
            const spec = change.drives?.spec
            const name = spec?.target?.name
            if (frame && !frame.error) {
                frame.error = report({ kind: 'relation', span: spec?.owner ?? null,
                    message: name
                        ? `'${name}' cannot be defined by itself — a dependent value stands on it`
                        : 'a derived value cannot be defined by itself — it stands on its own answer' })
                markConstructionFailure(frame)
                frame.channel.put({ type: 'error', ...frame.error, ambientId: frame.id })
                evidence.cut(frame)
            }
            return
        }
        const redraw = change.drives
        if (change.pending || change.refused) return
        if (redraw) REDRAWN[redraw.kind](redraw.spec, change.value, change.id)
    })


    const ghosts = createGhostLedger()
    let carriers = null
    const readingBases = new WeakMap()
    const basisVerdict = (sameInterval, atCurrentInstant, reason) =>
        Object.freeze({ valid: false, sameInterval, atCurrentInstant, reason })
    const peekRefusal = (reason) => Object.freeze({ ok: false, reason })
    const landFlow = (frame, t) => {
        if (!liveIn(registry, frame) || !frame.inFlight) return null
        const split = splitFlowOnFrame(frame, t, pump, { continue: false })
        if (split && root._readouts?.size > 0) causalRecompute(root)
        return split
    }
    const scheduler = {
        root,
        ambients,
        readAcceptedTrace: evidence.read,
        onAcceptedTrace: evidence.subscribe,
        channel: root.channel,
        registry,

        defer: input => execution.defer(input),
        stock,

        get resumeAt() { return root.resumeAt },
        set resumeAt(v) { root.resumeAt = v },

        get done() { return root._done === true && root._derivedMoves.length === 0 },

        set done(v) {
            root._done = v
            if (v) root.end ??= this.lastTickTime
            else root.end = null
        },

        get end() { return this.done ? root.end : null },
        commandCount: 0,
        lastTickTime: 0,

        sliceFor(ms) { deadline = ms == null ? null : clock() + ms },

        withSlice(ms, drive) {
            const callerDeadline = deadline
            deadline = ms == null ? null : clock() + ms
            try { return drive(pump.outOfTime) } finally { deadline = callerDeadline }
        },

        get building() { return this._building === true },
        get timeYield() { return pump.timeYield },

        get held() { return pump.held },
        set held(next) { pump.held = next },
        withDrivePermit(fn) {
            const prev = pump.drivePermit
            pump.drivePermit = true
            try { return fn() } finally { pump.drivePermit = prev }
        },
        get atCut() { return !ambientChanged && atCut(root) },

        isSettledThrough(H) { return !ambientChanged && settledThrough(registry, root, H, pump) },
        hasInFlight() { return hasAnyInFlight(registry) },
        readAcceptedPoseCut(path) { return capturePoseScope(root, path, pump) },
        poseAt(frame, t) { return frameWorldTransform(frame, t) },
        kinematicsOf(frame, t) {
            if (!liveIn(registry, frame)) return null
            const flow = frame.inFlight
            if (!flow) return null
            const revision = root._motionRevision
            const lawsVersion = laws.version
            const reading = readFlowState(flow, t === undefined ? flow.t0 : t)
            return liveIn(registry, frame) && frame.inFlight === flow &&
                root._motionRevision === revision && laws.version === lawsVersion
                ? reading : null
        },
        peekReading(frame, t) {
            if (!liveIn(registry, frame)) return peekRefusal('not-live')
            const flow = frame.inFlight
            if (!flow) return peekRefusal('not-in-flight')
            const at = t === undefined ? playheadOf(root) : t
            if (!Number.isFinite(at)) return peekRefusal('invalid-time')
            const revision = root._motionRevision
            const lawsVersion = laws.version
            let reading
            try {
                reading = readFlowState(flow, at)
            } catch (error) {
                return peekRefusal('impure-evaluator')
            }
            if (root._motionRevision !== revision || laws.version !== lawsVersion ||
                frame.inFlight !== flow || !liveIn(registry, frame)) {
                return peekRefusal('impure-evaluator')
            }
            if (!reading) return peekRefusal('invalid-phase')
            const basis = Object.freeze({
                frameId: frame.id,
                runIncarnation: frame.runIncarnation ?? 0,
                requestedT: at,
                landedT: reading.t,
                motionRevision: revision,
                lawsVersion,
                held: pump.held,
                pureSampler: flow.pureSampler === true,
            })
            readingBases.set(basis, { frame, flow })
            return Object.freeze({ ok: true, reading, basis })
        },
        validateReadingBasis(basis) {
            const bound = basis != null ? readingBases.get(basis) : undefined
            if (!bound) return basisVerdict(false, false, 'unknown-basis')
            const { frame, flow } = bound
            if (!liveIn(registry, frame) || (frame.runIncarnation ?? 0) !== basis.runIncarnation) {
                return basisVerdict(false, false, 'retired')
            }
            if (frame.inFlight !== flow) return basisVerdict(false, false, 'flow-changed')
            const home = metaRootFrame(frame)
            if (home._motionRevision !== basis.motionRevision) return basisVerdict(false, false, 'motion-changed')
            if (laws.version !== basis.lawsVersion) return basisVerdict(false, false, 'laws-changed')
            if (playheadOf(home) !== basis.landedT) return basisVerdict(true, false, 'playhead-moved')
            return Object.freeze({ valid: true, sameInterval: true, atCurrentInstant: true, reason: null })
        },
        launchFlow(flowOrGroup) {
            const members = flowOrGroup?.kind === 'coupled' ? flowOrGroup.members : [flowOrGroup]
            for (const member of members) {
                if (!member?.target || !liveIn(registry, member.target)) {
                    throw new Error('launchFlow requires live target frames in this scheduler')
                }
                if (member.target.inFlight && poseOwnedExternally(member.target, carriers))
                    throw new Error('unbind the carrier before replacing its flow')
            }
            for (const member of members) {
                if (member.target.inFlight) cancelFrameFlows(member.target)
            }
            for (const member of members) {
                activateFlowMember(member)
            }
            pump.wake()
            this.done = false
            return flowOrGroup
        },
        splitFlow(frame, tSplit) {
            return poseOwnedExternally(frame, carriers) ? null : landFlow(frame, tSplit)
        },
        cutEpochAt(frame, t, opts = null) {
            return cutEpochOnFrame(frame, t, pump, { continue: opts?.continue !== false })
        },
        refreshReadoutsAt(t) {
            if (Number.isFinite(t)) root._obsTime = t
            causalRecompute(root)
        },
        syncDisplayAt(t) {
            if (Number.isFinite(t)) root._obsTime = t
            withPlayhead(root, playheadOf(root), () => {
                const failures = []
                const moving = frame => {
                    if (frame.inFlight) return true
                    for (const head of placementHeads(frame)) if (head.inFlight) return true
                    return false
                }
                for (const { id, kind, spec } of readouts.displayMarks(moving)) {
                    try { REDRAWN[kind](spec, readouts.sample(id)) }
                    catch (error) { if (!error?.blocked) failures.push(error) }
                }
                raiseFailures(failures)
            })
        },

        get motionRevision() { return root._motionRevision },
        get continuationRevision() { return root._continuationRevision ?? 0 },
        get spatialRevision() { return root._spatialRevision },

        get laws() { return laws },
        get contradictionGuides() {
            return [...(root._attempts?.values() ?? [])].flatMap((a) => a.kind === 'contradiction' ? a.guides : [])
        },
        readPlace(path, property, ownerKey = 'host') {
            const owner = root.children.get(ownerKey)
            const frame = frameAt(root, path)
            if (!owner || !frame || (path.length > 0 && path[0] !== ownerKey)) return { kind: 'missing' }
            try { return { kind: 'value', value: withPlayhead(root, playheadOf(root), () => resolveProperty(frame, property, null, owner, true)) } }
            catch (error) { return { kind: 'unsupported', message: error.message } }
        },
        boundSubject(name, ownerKey) {
            const owner = root.children.get(ownerKey)
            const value = owner && bindings.raw(owner, name)
            return isBeing(value) ? value : null
        },
        readScalar(name, ownerKey = 'host') {
            const owner = root.children.get(ownerKey)
            if (!owner || !bindings.has(owner, name)) return { kind: 'missing' }
            try {
                const value = withPlayhead(root, playheadOf(root), () => bindings.readOwn(owner, name))
                if (value === undefined) return { kind: 'unsupported', message: 'value is not ready' }
                return { kind: 'value', value }
            } catch (error) { return { kind: 'unsupported', message: error.message } }
        },
        proposePlace(path, position, revision, ownerKey = 'host') {
            const owner = root.children.get(ownerKey)
            const frame = frameAt(root, path)
            if (!owner || !frame || (path.length > 0 && path[0] !== ownerKey)) return { kind: 'missing' }
            if (!Array.isArray(position) || position.length !== 3 || !Array.from(position).every(Number.isFinite))
                return { kind: 'unsupported', message: 'position must contain three finite numbers' }
            if (!freePoint(frame)) return { kind: 'unsupported', message: 'only a free authored place can be proposed' }
            const current = frameWorldTransform(frame)
            const { kind, message, motion } = this.requestMotion(frame, { ...current, position: [...position] }, revision, 'world')
            return { kind, ...(message ? { message } : {}), ...(motion ? { motion: snapshotFact(motion) } : {}) }
        },
        onAcceptedChange(fn) {
            root._acceptedWatchers ??= new Set()
            root._acceptedWatchers.add(fn)
            return () => root._acceptedWatchers.delete(fn)
        },

        get readouts() { return readouts },
        inspectPlacement(target) {
            if (!target || !liveIn(registry, target)) return { kind: 'missing' }
            if (target.error || !target.done || target.inFlight || !poseScopeSettled(root, [target], pump))
                return { kind: 'unsettled' }
            return snapshotFact({ kind: 'placement', id: target.id, accepted: frameWorldTransform(target).position,
                carried: poseOwnedExternally(target, carriers), revisions: placementRevisions(target, pump, lawWorld) })
        },
        handHome(frame) { return hands.home(frame) },

        handChoices(seat) {

            if (typeof seat === 'string') {
                const frame = root.children.get(seat)
                return frame ? hands.choices(frame) : []
            }
            return liveIn(registry, seat) && seat.parent === root ? hands.choices(seat) : []
        },

        handLocalChoices(seat) {
            if (typeof seat === 'string') {
                const frame = root.children.get(seat)
                return frame ? hands.localChoices(frame) : []
            }
            return liveIn(registry, seat) && seat.parent === root ? hands.localChoices(seat) : []
        },

        offerAt(seatKey, capsule) {
            if (typeof seatKey !== 'string' || !seatKey) return { kind: 'unsupported' }
            if (capsule == null) {
                return hands.offerAt(seatKey, []) ? { kind: 'accept' } : { kind: 'unsupported' }
            }
            const choice = copyChoices(capsule)
            if (!choice) return { kind: 'unsupported', message: 'the offered choices are malformed' }
            for (const entry of choice.inputs) {
                if (entry.route.root !== 'document') return {
                    kind: 'unsupported', message: 'cell routes are not restored yet',
                }
            }
            return hands.offerAt(seatKey, choice.inputs.map(({ route, action }) => ({ names: route.names, action })))
                ? { kind: 'accept' }
                : { kind: 'unsupported', message: 'the offered choices are malformed' }
        },

        requestMotion(frame, requested, revision, ref = null, intent = null) {
            if (!liveIn(registry, frame) || frame === root) return { kind: 'stale' }
            if (poseOwnedExternally(frame, carriers)) return { kind: 'refuse', reason: 'carried' }

            if (root.notifyingCommit) return { kind: 'busy', message: 'publication in flight' }
            if (!frame.done || frame.inFlight || subtreeUnsettled(frame)) return { kind: 'busy' }

            if (!isMotionDestination(frame, registry) || affineWitness(frame, laws.active())) return { kind: 'unresolved' }

            if (heldFrame(frame) || awaitingPlacement(frame, pump)) return { kind: 'refuse', ink: execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
            if (revision !== root._motionRevision) return { kind: 'stale' }
            const startLawsVersion = laws.version
            const startConfigRevision = root._configurationRevision
            const worldDrifted = () => revision !== root._motionRevision ||
                laws.version !== startLawsVersion ||
                root._configurationRevision !== startConfigRevision

            const attempt = motionAttempt(frame, frame, {
                command: 'hand', from: frame.transform.deref(), requested, frame, ref, reset: intent?.reset === true })

            let raw
            if (pump.motionAdmission) {
                try { raw = pump.motionAdmission(requestShell(attempt)) }
                catch (error) { return { kind: 'fault', message: `motion responder failed: ${error.message}` } }
                if (isThenable(raw)) {
                    return { kind: 'unresolved', message: 'hand admission must settle synchronously' }
                }
                if (worldDrifted()) return { kind: 'stale' }
            } else if (pump.motionAdmissionAsync) {
                return { kind: 'unresolved' }
            } else if (exposed(frame)) {
                raw = { accepted: true, transform: requested }
            } else {
                return { kind: 'unresolved' }
            }
            const offered = normalizeDeclared(
                refuseMalformedProposal(interpretReply(raw, execOpts.refusalStroke), attempt), attempt)
            if (offered.kind !== 'accept') return offered

            if (usesDefaultMotion(pump)) continueLaws(offered, frame, registry, laws, lawWorld, attempt)

            const verdict = certifyFinal(offered, attempt, registry, pump.motionValidate)
            if (verdict.kind !== 'accept') return verdict
            if (worldDrifted()) return { kind: 'stale' }
            const overrides = proposedOverrides(attempt.destination, verdict)
            const live = certifyLiveAffine(attempt, verdict, registry, laws, lawWorld, !usesDefaultMotion(pump))
            const construction = checkConstruction(overrides, pump, live)
            const liveCert = construction.ok ? live : construction
            if (!liveCert.ok) {
                recordAttempt(root, {
                    path: 'hand-settled', owner: frame.id,
                    from: frame.transform.deref().position, requested: requested?.position ?? null, ref: ref ?? 'own',
                    candidate: verdict.pose?.position ?? null,
                    gate: { status: liveCert.kind, law: null, residual: null, reason: liveCert.message ?? null },
                    baseRevision: revision,
                })
                return liveCert.kind === 'refuse'
                    ? { kind: 'refuse', message: liveCert.message, ink: execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
                    : { kind: liveCert.kind, message: liveCert.message }
            }
            const effectiveLaws = liveCert.effectiveLaws
            const check = lawViolation(effectiveLaws, overrides, registry, lawWorld)
            recordAttempt(root, {
                path: 'hand-settled', owner: frame.id,
                from: frame.transform.deref().position, requested: requested?.position ?? null, ref: ref ?? 'own',
                candidate: verdict.pose?.position ?? null,
                gate: { status: check.status, law: check.law?.address ?? null, residual: check.residual ?? null, reason: check.reason ?? null },
                baseRevision: revision,
            })
            if (check.status === 'cannot-measure') return { kind: 'unresolved', message: check.reason }
            if (check.status === 'violation') return { kind: 'refuse', message: `The move would break the ${check.law.feature} law`,
                ink: execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
            const members = [{ frame, pose: verdict.pose }, ...verdict.component]
            const targets = new Map()
            for (const { frame: member } of members) {
                if (member !== frame && awaitingPlacement(member, pump)) return { kind: 'refuse', ink: 'break' }
                if (member.inFlight) return { kind: 'busy' }
                if (member.isLens || member.error || (member.parent !== frame.parent &&
                    !(usesDefaultMotion(pump) && affineHandWitness(frame, member, effectiveLaws))))
                    return { kind: 'unresolved' }
                const target = member.targetFrame ? findReferenceFrame(member, member.targetFrame) : null
                if (member.targetFrame && target !== member.parent && target?.parent !== member.parent)
                    return { kind: 'unresolved' }
                targets.set(member, target)
            }
            const handPlan = ref == null ? hands.acceptance(attempt.request, verdict, effectiveLaws, attempt.locus) : null
            const offeredWorld = SE3.isValid(requested) ? expressPose(frame, ref, requested) : null
            const wish = offeredWorld ? [...offeredWorld.position] : null
            const before = members.map(({ frame }) => [...frameWorldTransform(frame).position])
            const drag = intent?.drag === true && usesDefaultMotion(pump)
            const visits = attempt.request.reset || liveCert.touched || construction.touched
            if (attempt.locus || drag || visits) {
                attempt.readings = passageReadings(targets.keys(), pump)
                if (attempt.readings.length || members.some(m => m.frame.plots?.size)) {
                    const end = SE3.apply(worldTransform(frame), verdict.pose.position)
                    attempt.passage = visits ? observedVisits(attempt, verdict)
                        : handPassage(attempt, members, before, end, drag ? intent : null)
                            ?? (drag ? observedStep(attempt, verdict, pump) : null)
                }
            }
            if (worldDrifted()) return { kind: 'stale' }
            if (liveCert.replacements.length && !liveCert.replacements.every(([oldLaw]) =>
                oldLaw.expression.live.current() && laws.lawAt(oldLaw.address) === oldLaw)) {
                return { kind: 'stale', message: 'a live affine ratio is no longer current' }
            }
            const install = liveCert.replacements.length || handPlan?.install ? () => {
                if (liveCert.replacements.length && !laws.replaceAll(liveCert.replacements)) {
                    throw new Error('live affine law changed during commit')
                }
                handPlan?.install?.()
            } : null
            const conflict = commitTransaction(verdict, attempt, pump, () => {

                for (const { frame: member, pose } of members) {
                    if (!member.done) continue
                    const head = headEventOf(member.actorState, pose)
                    const target = targets.get(member)
                    putSync(member, target ? projectHead(head, target, relativeTransform(member, target)) : head)
                }
            }, install, effectiveLaws)
            if (conflict) return {
                kind: conflict.kind === 'unsupported' ? 'unresolved' : conflict.kind === 'refuse' ? 'refuse' : 'busy',
                message: conflict.message,
            }

            const moves = members.map(({ frame: member }, i) => ({
                ...frameLabel(member), ...displacement(before[i], [...frameWorldTransform(member).position]),
            }))
            verdict.motion = motionEffect(moves, wish, usesDefaultMotion(pump))
            if (handPlan?.retention) verdict.retention = handPlan.retention

            if (handPlan?.install) pump.onHandInput?.(JSON.parse(handPlan.slot)[0])
            for (const { frame: member } of members) {
                const producer = member.batch ?? member.actorState
                if (producer) producer.transform = SE3.clone(member.transform.deref())
            }
            return verdict
        },

        offerChoices(seat, capsule) {
            if (!liveIn(registry, seat) || seat === root) return { kind: 'stale' }

            if (seat.parent !== root) return { kind: 'unsupported', message: 'only a registered top seat is offered' }
            if (root.notifyingCommit) return { kind: 'busy', message: 'publication in flight' }
            if (!seat.done || subtreeUnsettled(seat)) return { kind: 'busy' }

            if (!usesDefaultMotion(pump) || pump.motionValidate) return {
                kind: 'unsupported', message: 'a custom motion responder owns this seat',
            }
            if (capsule == null) return {
                kind: 'unsupported', message: 'legacy/absent choices are not a live replacement',
            }
            const choice = copyChoices(capsule)
            if (!choice) return { kind: 'unsupported', message: 'the offered choices are malformed' }

            const bound = []
            const boundByKey = new Map()
            for (const entry of choice.inputs) {
                if (entry.route.root !== 'document') return {
                    kind: 'unsupported', message: 'cell routes are not restored yet',
                }
                let node = seat
                for (const name of entry.route.names) {
                    node = node?.children?.get(name)
                    if (!node) return {
                        kind: 'unresolved', message: `the offered route has no participant: ${entry.route.names.join('/')}`,
                    }
                }
                if (!liveIn(registry, node) || !freePoint(node) || !isMotionDestination(node, registry) || heldFrame(node)) {
                    return { kind: 'unsupported', message: 'the offered route is not a settled free point' }
                }
                const key = JSON.stringify(entry.route.names)
                bound.push({ key, frame: node, names: entry.route.names, action: entry.action })
                boundByKey.set(key, node)
            }

            const before = hands.choices(seat)
            if (!hands.offer(seat, bound.map(({ names, action }) => ({ names, action })))) {
                return { kind: 'unsupported', message: 'the offered choices are malformed' }
            }
            const after = hands.choices(seat)
            const asMap = (list) => new Map(list.map((entry) => [JSON.stringify(entry.names), entry.action]))
            const oldActions = asMap(before), newActions = asMap(after)
            const changed = [...new Set([...oldActions.keys(), ...newActions.keys()])]
                .filter((key) => JSON.stringify(oldActions.get(key)) !== JSON.stringify(newActions.get(key)))
            if (!changed.length) return { kind: 'unchanged' }

            const members = [], keys = new Map()
            for (const key of changed) {
                let node = boundByKey.get(key) ?? null
                if (!node) {
                    node = seat
                    for (const name of JSON.parse(key)) {
                        node = node?.children?.get(name)
                        if (!node) break
                    }
                }
                if (!node) continue

                if (!boundByKey.has(key) &&
                    (!liveIn(registry, node) || !freePoint(node) || !isMotionDestination(node, registry) || heldFrame(node) || poseOwnedExternally(node, carriers))) continue
                if (keys.has(node)) return { kind: 'unsupported', message: 'two routes name one participant' }
                keys.set(node, key)
                members.push(node)
            }
            if (!members.length) return { kind: 'unchanged' }

            const poses = members.map((frame) => ({ frame, pose: hands.home(frame) }))
            const prepared = hands.prepare(poses, laws.active())
            const outcomes = prepared
                .filter((entry) => entry.handOutcome)
                .map((entry) => ({ names: JSON.parse(keys.get(entry.frame)), ...entry.handOutcome }))
            const cleared = members.filter((frame) => newActions.get(keys.get(frame)) == null)
            const overrides = new Map(prepared.map((entry) => [entry.frame, entry.pose]))
            const check = brokenLaw(overrides, registry, laws, lawWorld)
            if (check.status === 'cannot-measure') {
                return { kind: 'unresolved', message: check.reason, retained: true, outcomes }
            }
            if (check.status === 'violation') {
                return { kind: 'refuse', retained: true, outcomes }
            }
            const install = () => { for (const frame of cleared) frame.handBase = null }
            const project = () => {
                for (const { frame, pose } of prepared) {
                    if (!frame.done) continue
                    const head = headEventOf(frame.actorState, pose)
                    const target = frame.targetFrame ? findReferenceFrame(frame, frame.targetFrame) : null
                    putSync(frame, target ? projectHead(head, target, relativeTransform(frame, target)) : head)
                }
            }
            const conflict = publish(seat,
                prepared.map(({ frame, pose, handBase }) => ({ frame, pose, handBase })),
                registry, install, project, laws.active())
            if (conflict) {
                return {
                    kind: conflict.kind === 'unsupported' ? 'unresolved' : conflict.kind === 'refuse' ? 'refuse' : 'busy',
                    message: conflict.message,
                    retained: true,
                }
            }
            return { kind: 'accept', outcomes }
        },

        hotSwapChild(key, forkSpec, { fresh = false, deferStart = false, choices, beforeReplace = null } = {}) {
            const existing = root.children.get(key)

            let offered
            if (choices !== undefined) {
                if (choices === null) offered = []
                else {
                    const admitted = copyChoices(choices)
                    if (!admitted) return existing ?? null

                    if (!admitted.inputs.every(({ route }) => route.root === "document")) return existing ?? null
                    offered = admitted.inputs.map(({ route, action }) => ({ names: route.names, action }))
                }
            }
            if (existing && !fresh && sameSeed(existing.seed, forkSpec, execOpts.color)) {
                const heldName = forkSpec.name || key

                if (existing.name !== heldName) { existing.name = heldName; bumpTree(root) }

                if (choices !== undefined) this.offerChoices(existing, choices)
                return existing
            }
            if (existing) {
                if (typeof beforeReplace === 'function') beforeReplace(existing)
                root.children.delete(key)
                bumpTree(root)
                retireFrames([existing], pump)
                root._onSeatChange?.()
            }

            if (offered !== undefined) hands.offerAt(key, offered)
            const displayName = forkSpec.name || key
            forkSpec = { ...forkSpec, sourceAdmission: sourceAdmission(forkSpec.code.ast, forkSpec.source) }
            const { generator, deps, mailbox, batch, relationshipBatch } = createChildGenerator(forkSpec, createDeps, execOpts)
            const child = attachMeta(
                createFrame(displayName, generator, {
                    parent: root,
                    origin: forkSpec.origin || SE3.identity(),
                    ...(forkSpec.env?.transform ? { transform: SE3.clone(forkSpec.env.transform) } : {}),
                    ...channelOpts,

                    logicalBirth: fresh ? 0 : (this.lastTickTime || 0),
                }),
                null,
                stock
            )

            orderExecution(root, child)
            root.children.set(key, child)
            bumpTree(root)
            root._onSeatChange?.()
            wireChild(child, deps, mailbox, registry, forkSpec.code, batch, relationshipBatch, pump)
            child.seed = seedOf(forkSpec)

            const deferredShouts = []
            if (!deferStart) advanceChild(child, this.lastTickTime, pump, deferredShouts)
            if (deferredShouts.length > 0) flushDeferredShouts(deferredShouts, registry)
            if (hands.size && allDone(child)) hands.prune(child)
            this.done = false
            return child
        },

        removeChild(key) {
            const child = root.children.get(key)
            if (!child) return
            hands.forget(child)
            root.children.delete(key)
            bumpTree(root)
            retireFrames([child], pump)
            root._onSeatChange?.()
            this.done = allDone(root)
        },

        installationsOf(frame) {
            return [...(frame?.installations?.values() ?? [])]
                .filter((record) => registry.get(record.frame.id) === record.frame)
        },

        retireInstallation(frame, site) {
            const record = frame?.installations?.get(site)
            return record ? retireInstallation(frame, record, pump) : false
        },

        retireOccupant(handle) {
            if (!handle?.source || !handle?.frame) return false
            return retireInstallation(handle.source, handle, pump)
        },

        get errors() {
            const errs = []
            for (const [id, ctx] of registry) {
                if (ctx.error) errs.push({ ambientId: id, name: ctx.name, address: addrOf(ctx), ...ctx.error })

                for (const said of ctx.notices ?? []) {
                    errs.push({ ambientId: id, name: ctx.name, address: addrOf(ctx), ...said })
                }
            }
            return errs
        },

        tick(now, eligible = now) {
            pump.timeYield = null
            const limit = Number.isFinite(eligible) ? Math.min(eligible, now) : now
            if (driveBlocked(pump) || root.notifyingCommit) return false
            try {
                this.lastTickTime = now
                pump.now = now
                const pendingWork = root._acceptedWatchers?.size > 0 && pendingAcceptedWork(root, pump)
                if (ambientChanged) {
                    ambientChanged = false
                    causalRecompute(root)
                }
                readouts.drain()
                const notifySettled = () => {
                    if (pendingWork && !pendingAcceptedWork(root, pump)) notifyAccepted(root)
                }

                if (root._derivedMoves.length) drainDerivedMoves(root, pump, limit)
                if (!root._derivedMoves.length && pump.landings.size) finishLandings(pump.landings)

                if (this.done) {
                    this.done = allDone(root)
                    if (this.done) {
                        notifySettled()
                        return false
                    }
                }

                let produced = false

                const frontier = findFrontier(root, limit, pump.execution, Infinity)
                if (frontier === Infinity) {
                    if (Number.isFinite(limit)) {
                        root._obsTime = limit
                    }
                    if (owesComparison(root) && root._readouts?.size > 0) {
                        causalRecompute(root)
                    }
                    this.done = allDone(root)
                    if (this.done) this.commandCount = sumCounts(root)
                    notifySettled()
                    return root._derivedMoves.length > 0
                }

                if (frontier !== root._frontier) { root._frontier = frontier; root._obsEpoch++ }
                root._obsTime = frontier

                let parked = false
                const prevCausalCut = root._causalCut
                root._causalCut = frontier
                try {
                    let knotsClosed = false
                    const closedCarriers = []
                    for (const frame of registry.values()) {
                        if (frame.inFlight && frame.inFlight.t1 <= frontier &&
                            pump.execution.permits(frame.inFlight.owner ?? frame)) {
                            const closed = frame.inFlight
                            closeFlow(frame, pump)
                            produced = true
                            knotsClosed = true
                            if (carriers && carriers.has(frame)) closedCarriers.push([frame, closed])
                        }
                    }
                    if (knotsClosed) {
                        for (const [frame, closed] of closedCarriers) {
                            carriers.onChunkClosed(frame, closed, closed.t1)
                        }
                        causalRecompute(root)
                    }

                    withPlayhead(root, frontier, () => visitPostOrderMotionFirst(root, (ctx) => {
                        if (parked || driveBlocked(pump) || atRest(ctx) || ctx.resumeAt > frontier || !pump.execution.permits(ctx)) return

                        const deferredShouts = []

                        clearSpentPark(ctx)

                        const route = { ...depositRoute(ctx, pump.registry, frontier), now, instant: frontier, deferredShouts }

                        while (!ctx.done) {
                            const step = stepOnce(ctx, route, pump)
                            if (step.produced) produced = true

                            if (step.verdict === 'continue') continue

                            if (step.verdict === 'spawned') {
                                parked = advanceChild(step.spawned, now, pump, deferredShouts)
                                if (parked) break
                                continue
                            }

                            if (step.verdict === 'parked') parked = true
                            break
                        }

                        if (deferredShouts.length > 0) {
                            flushDeferredShouts(deferredShouts, registry)
                            produced = true
                        }
                    }))

                    if (root._readouts?.size > 0) causalRecompute(root)
                } finally {
                    root._causalCut = prevCausalCut
                }
                enforceResidency(registry, clock, stock)

                this._building = parked

                this.done = allDone(root)
                if (this.done) {

                    root.end = now
                    hands.prune()
                    this.commandCount = sumCounts(root)
                }

                notifyAccepted(root)
                return produced || root._derivedMoves.length > 0
            } finally {
                ghosts.prune(this.done && Number.isFinite(limit) ? limit : playheadOf(root))
            }
        }
    }
    const carrierHost = Object.freeze({
        tokenOf: frame => {
            if (!frame || registry.get(frame.id) !== frame) return null
            return `${frame.id}:${frame.runIncarnation ?? 0}`
        },
        frameIdOf: frame => (frame?.id ?? null),
        incarnationOf: frame => (frame?.runIncarnation ?? 0),
        bindError: (frame, owner) => {
            if (!frame || registry.get(frame.id) !== frame) return 'not-live'
            if (owner && registry.get(owner.id) !== owner) return 'not-live'
            if (frame.inFlight) return 'in-flight'
            if (!frame.done) return 'not-settled'
            return null
        },
        poseOf: frame => frame.transform.deref(),
        now: () => Math.max(playheadOf(root), root._frontier ?? 0),
        launch: flow => scheduler.launchFlow(flow),
        stop: (frame, flow, cancel) => {
            if (frame.inFlight !== flow) return
            const t = playheadOf(root)
            if (!cancel && Number.isFinite(t) && t >= flow.t0) landFlow(frame, t)
            else cancelFrameFlows(frame)
        },
        cut: landFlow,
        peek: (frame, t) => scheduler.peekReading(frame, t),
        validateBasis: basis => scheduler.validateReadingBasis(basis),
    })
    carriers = createCarrierStore({ host: carrierHost, ghosts })
    pump.carriers = carriers
    pump.ghosts = ghosts
    scheduler.carriers = Object.freeze({
        bind: (frame, spec) => evidence.batch(() => carriers.bind(frame, spec)),
        unbind: frame => evidence.batch(() => carriers.unbind(frame)),
        has: frame => carriers.has(frame),
        admitIntervention: (frame, spec) => evidence.batch(() => carriers.admitIntervention(frame, spec)),
        witness: frame => carriers.witness(frame),
    })
    scheduler.ghosts = Object.freeze({
        add: spec => ghosts.add(spec),
        has: id => ghosts.has(id),
        get size() { return ghosts.size },
        get ungroupedSize() { return ghosts.ungroupedSize },
        ungrouped: ghosts.ungrouped,
        get revision() { return ghosts.revision },
        byGroup: group => ghosts.byGroup(group),
        hasGroup: group => ghosts.hasGroup(group),
        removeGroup: group => ghosts.removeGroup(group),
        clearUngrouped: mode => ghosts.clearUngrouped(mode),
        range: filter => ghosts.range(filter),
        sample: (t = playheadOf(root), id) => ghosts.sample(t, id),
        sampleSpan: (tStartMs, tEndMs, opts) => ghosts.sampleSpan(tStartMs, tEndMs, opts),
        watch: fn => ghosts.watch(fn),
        dismiss: ghosts.dismiss,
        freeze: ghosts.freeze,
        clear: () => ghosts.clear(),
    })
    scheduler.bindings = Object.freeze({
        has: (frame, name) => bindings.has(frame, name),
        readoutId: (frame, name) => bindings.readoutId(frame, name),
        raw: (frame, name) => bindings.raw(frame, name),
        bindStatic: (frame, name, value) => bindings.bindStatic(frame, name, value),
    })

    for (const name of ['hotSwapChild', 'tick', 'launchFlow', 'splitFlow', 'cutEpochAt', 'removeChild', 'requestMotion', 'refreshReadoutsAt']) {
        const run = scheduler[name]
        scheduler[name] = (...args) => evidence.batch(() => run.apply(scheduler, args))
    }
    return scheduler
}

export function* metaRoot() { return 0 }

export {
    createFrame, visitPostOrder, terminateAmbient, allDone, worldTransform, frameWorldTransform,
    findReferenceFrame, resolveBinding, localPoseAt, sumCounts, frameAddress,
    committedPose, hasFlyingAncestor, inkBasisOf, inkWorldTransform, ancestorMovedDuring, basisAt}
