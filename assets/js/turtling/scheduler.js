import { createFrame, createPoseStore, frameAt, frameExtent, isBeing, isLiveBeing, liveIn, ownedFrames } from "./frame.js"
import { isReversed, referent } from "./reference.js"
import { PaperRegistry, Sheet } from "./sheet.js"
import { markKey, markOf, pathMarkKey, planMarks, projectMarks } from "./marks.js"
import { attachStage, createPublication, delivering, raiseFailures, registryView } from "./publication.js"
import { causalCut, causalTime, createPlayTime, dueAt } from "./play_time.js"
import { orderExecution, createTurnOrder } from "./turn_order.js"
import { createInvoker, calledInline } from "./invocation.js"
import { Drawing, recordSource, valueSource } from "./bindings.js"
import {
    visitPostOrder, allDone, sumCounts, frameAddress, metaRootFrame, topLevelFrame, resolveReserved,
    findInTree, findFrame, findReferenceFrame, localPoseAt, placementChain, placementHeads, placementInputs, committedLocal,
    coherentPose, committedPose, hasFlyingAncestor, worldTransform, relativeTransform, inkBasisOf,
    inkWorldTransform, frameWorldTransform, ancestorMovedDuring, basisAt,
    headPoseAt, worldPositionAt,
} from "./frame_tree.js"
import { facingLinkOf, facingOf, positionOf, prepareFacing, retainFacing, refreshFacings, releaseFacings } from "./facing.js"
import { archiveFlowSegment } from "./epoch.js"
import { worldFlow } from "./profile/world_flow.js"
import { rememberPlacement } from "./placement_passage.js"
import { samplePlacement } from "./laws/reading_plan.js"
import { isWithinRegion, isSuppliedParticipant, mayAddressParticipant, affineHome, affineScope, localToAffine, affineForwarded, affineHandWitness } from "./participation.js"
import { createExecution } from "./execution.js"
import { createAmbientStore } from "./ambient_beings.js"
import { installAmbientDoor } from "./ambient.js"
import { report, notice as noticeWire } from "./report.js"
import { addrOf, pushMailbox } from "./audience.js"
export { deliverShout } from "./audience.js"
import { execute, createActorState, headEventOf, mayAffectBindings, takeBreakpoint } from "./executor.js"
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
import { methodTable } from './laws/authority.js'
import { addressOf, awaitingPlacement, bindDeclaration, createLawStore, incidentLaws } from "./laws/replacement.js"
import { lawViolation, handWitness, brokenLaw, heldFrame, continueLaws, certifyLiveAffine, conflictMessage, affectedMembers, plainPoses, applyLaw, placementRevisions } from "./laws/verdict.js"
import { createHandProof } from "./laws/hand_proof.js"
import { programFollowing } from "./laws/program_following.js"
import { instantTravel, observedStep, observedVisits, preparePassage, readsAxis, rollOnly } from "./motion_passage.js"
import { publishesTogether } from "./journey.js"
import { walkOnGround } from "./laws/stride.js"
import { hasTurns, linkTurns, turnRatios } from "./laws/turns.js"
import { motionScope } from "./laws/component.js"
import { carrierConflict, carrierTransition } from "./laws/carrier.js"
import { canMove } from "./laws/candidate.js"
import { predicateOk } from "./laws/expression.js"
import { AUTHORED, axisMask, bindWorld, boundReferences, driveOf, mayEstablishOf, makeLengthTerm, makeAffineTerm, placementPoint } from "./laws/authored.js"
import { meetAll, nearest } from "./laws/meet.js"
import { measure, headingOf, elevationOf, RELATIONAL_NAMES } from "./laws/relations.js"
import { createReadouts, same as sameValue } from "./laws/readout.js"
import { createRevisions } from "./laws/revisions.js"
import { sameFactorValues } from "./laws/reactive.js"
import { sameUse, useFrames } from "./laws/use.js"
import { identicalPose, SE3, SO3 } from "./se3.js"
import { createAdmission } from "./motion_admission.js"
import { createInstallations, installAt, motionDestination } from "./installation.js"
import { effectivePose, installPose, posedWorld, prepareConfiguration, readyForPacing } from "./configuration.js"
import { Versor } from "./mafs/versors.js"
import { storageSpace } from "./localize.js"
import {
    expressPose, motionAttempt,
    verdictEntries, normalizeDeclared, certifyFinal, refuseMalformedProposal, checkMotion,
} from "./motion_cert.js"
import { frameLabel, snapshotFact } from "./observation.js"
import { keyedSeed, keyedStream } from "./mafs/keyed_stream.js"
import { ratioNumber } from "./mafs/rational.js"
import { chargeInk, enforceResidency, resetInk, createStock } from "./ledger.js"
import {
    atRest, betweenInstants, ownsInstant, wakeRoot, dataflowTarget,
    suspend, clearSuspension, parkBreath, parkOwing, clearSpentPark,
    openInstant, closeInstant, endRun, endUnresolved, failRun, markConstructionFailure,
} from "./coroutine.js"
import { toSpace } from "./space.js"
import { geometryCall, isPath, snapshotPath } from "./geometry.js"
import { mountPath, StandingTrace, passageReadings, interruptReadings, projectRoads, recordTravel, retireTraces, observeFlight, cutCarriage, finishReadings, finishLandings, observeSample } from "./standing_trace.js"
import { ABSENT, createValueBindings } from "./value_bindings.js"
import { createCarrierStore } from "./carrier.js"
import { createGhostLedger } from "./ghost_ledger.js"
import { paceMotion, connectedPassage, flowPoseAt, flowStateAt, readFlowState, flowPassage, flowPolyline, flowPolylines, splitFlow, splitCoupledFlow, turnRotation } from "./flow.js"
import { captureInterval, sameInterval, remainderRecord } from "./motion_interval.js"

const driveBlocked = pump => pump.readouts.interrupted || (pump.held && !pump.drivePermit)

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


class PendingLandings extends Map {
    constructor(reopen) {
        super()
        this.reopen = reopen
    }
    set(trace, visits) {
        if (!this.size) this.reopen()
        return super.set(trace, visits)
    }
}

function commitMotion(root) {
    root._motionRevision = (root._motionRevision || 0) + 1
    root._commitChange()
}

function setFlight(frame, flow) {
    if (frame.inFlight === flow) return
    frame.inFlight = flow
    const root = metaRootFrame(frame)
    if (flow) root._finished = false
    root._flightGen = (root._flightGen ?? 0) + 1
    root._displayRevision++
    root._commitChange()
}
function clearGroupFlows(group) {
    if (!group) return
    for (const member of group.members) {
        if (member.target?.inFlight === member) setFlight(member.target, null)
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
    if (outgoing && outgoing.target?.inFlight === outgoing) setFlight(outgoing.target, null)
    if (incoming && incoming.owner?.awaitingFlow === incoming) incoming.owner.awaitingFlow = null
    ctx.awaitingFlow = null
    setFlight(ctx, null)
    ctx._flowOutcome = null
    if (hadOutcome) bumpContinuation(ctx)
}

function terminateAmbient(ctx) {
    ctx._basis = null
    cancelFrameFlows(ctx)
    endRun(ctx)
    ctx.channel.close()
}

function hasAnyInFlight(registry) {
    for (const frame of registry.values()) {
        if (frame.inFlight) return true
    }
    return false
}

const playheadOf = root => root._time?.current ?? 0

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

const usesDefaultMotion = pump => pump.admission.builtin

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

function revisionBlockers(inputs, root, laws, cohort) {
    const held = new Set(), coupled = new Set(), moving = new Set()
    let lawVersion, flightGen, treeGen

    function index() {
        coupled.clear()
        moving.clear()
        held.clear()
        for (const input of inputs.keys()) {
            if (!liveIn(root._registry, input)) continue
            held.add(input)
            const peers = cohort(input.id)
            if (peers) for (const id of peers) coupled.add(id)
            const group = input.inFlight?.group
            if (group) for (const { owner, target } of group.members) {
                moving.add(owner)
                moving.add(target)
            }
            for (let parent = input.parent; parent; parent = parent.parent) {
                if (!parent.inFlight) continue
                moving.add(parent)
                moving.add(parent.inFlight.owner)
            }
        }
        lawVersion = laws.version
        flightGen = root._flightGen
        treeGen = root._treeGen
    }

    return frame => {
        if (lawVersion === undefined || lawVersion !== laws.version ||
            flightGen !== root._flightGen || treeGen !== root._treeGen) index()
        if (moving.has(frame)) return true
        for (let node = frame; node; node = node.parent) {
            if (held.has(node) || held.has(node.receiver)) return true
            if (coupled.has(node.id) || (node.receiver && coupled.has(node.receiver.id))) return true
            if (node.consumed) for (const entry of node.consumed.values()) if (held.has(entry.target)) return true
        }
        const remainder = frame._flowOutcome?.remainder
        if (remainder) for (const { id } of held) {
            if (id === remainder.focusId || remainder.cohortCut?.[id]) return true
        }
        return false
    }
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
    const root = metaRootFrame(ctx)
    root._reopenSettlement()
    root._displayRevision++
    Sheet.publish(ctx.sheet, key, event)
    if (key === 'head' || key === 'view') worldFlow(root)?.pose(ctx, event)
}

const runClear = Object.freeze({ type: 'clear' })
const discardPaper = Symbol()
export function takeSync(frame) {
    const pending = Sheet.take(frame.sheet)
    return pending ? Object.values(pending).filter(Boolean) : EMPTY_SYNC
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
        if (!ctx.channel.put(runClear)) return 'credit'
        ctx.pendingClear = false
    }
    if (sheet.pendingClear) {
        if (!sink.putPair(runClear, projected)) return 'credit'
        sheet.pendingClear = false
    } else if (!sink.put(projected)) return 'credit'
    const cues = value?.type === 'path' ? cuesOf(value) : null
    if (cues) recordSinkCue(ctx, sheet, projected, frameTransform, cues)
    if (value.type === 'clear') clearSinkCues(sheet)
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

function recordSinkCue(ctx, sink, { points, tags, color, thickness }, projection, cues) {
    const state = ctx.batch ?? ctx.actorState
    if (!state?.cueLedger) return
    const ledger = sink === ctx ? state.cueLedger : sinkLedgerFor(sink, ctx)
    for (let i = 0; i < cues.length; i++) {
        const { edge, rot, step, breakBefore } = cues[i]
        const end = cues[i + 1]?.edge ?? points.length - 1
        const rotation = projection ? projection.rotation.multiply(rot) : rot
        for (let j = edge; j < end; j++) {
            ledger.recordStroke(points[j], points[j + 1], tags?.[j] ?? 0, rotation, j === edge ? breakBefore : null, step, color, thickness)
        }
    }
}

function offerDeposit(ctx, value, frameTarget, frameTransform, stock, destination = ctx) {
    if (!chargeInk(ctx, value, stock)) return 'ceiling'
    return deliverDeposit(ctx, value, frameTarget, frameTransform, stock, destination)
}

export { parkBreath, parkOwing }


function bumpTree(frame) {
    const root = metaRootFrame(frame)
    root._finished = false
    bumpPlacement(root)
}

function bumpPlacement(root) {
    root._treeGen = (root._treeGen || 0) + 1
    root._configurationRevision = (root._configurationRevision || 0) + 1
    root._spatialRevision++
    root._commitChange()
}


function placed(frame, before) {
    if (Boolean(before) !== Boolean(frame.origin)) {
        const root = metaRootFrame(frame)
        root._flightGen = (root._flightGen ?? 0) + 1
    }
    bumpPlacement(metaRootFrame(frame))
}


const poseOwnedExternally = (frame, store) => store?.has(frame) === true


function atCut(frame) {
    if (!betweenInstants(frame)) return false
    for (const child of ownedFrames(frame)) {

        if (!atCut(child)) return false
    }
    return true
}

const pendingAcceptedWork = pump => pump.revisions.busy ||
    pump.readouts.hasWork(owner => pump.execution.permits(owner))

function poseScopeSettled(members, pump) {
    if (pendingAcceptedWork(pump)) return false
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
        coverage: poseScopeSettled([scope, ...places], pump) ? 'settled' : 'unsettled',
        scope: Object.freeze({ ...subject(scope), extent: frameExtent(scope) }),
        entries: Object.freeze(entries),
    })
}

function unsettledFrame(frame, root, H, pump) {
    if (frame.inFlight && frame.inFlight.t1 <= H) return true
    if (frame === root || atRest(frame)) return false
    return (frame.suspension || frame.midInstant || dueAt(frame) <= H) &&
        (ownsInstant(frame) || pump.execution.permits(frame))
}

function settledThrough(registry, root, H, pump, waitUntil) {
    if (pendingAcceptedWork(pump)) return false
    if (waitUntil != null && H < waitUntil) return true
    for (const frame of registry.values()) {
        if (unsettledFrame(frame, root, H, pump)) return false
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


function hasChildNamed(frame, name) {
    for (const child of frame.children.values()) if (child.name === name) return true
    return false
}

function lexicalBindingSite(frame, name, reads = null, guards = 'misses') {
    const bindings = metaRootFrame(frame)._bindings
    if (!bindings) return null
    for (let owner = frame; owner; owner = owner.parent) {
        if (bindings.has(owner, name)) return { owner, capture: false }
        if (reads) (reads[guards] ??= new Set()).add(bindings.vacancy(owner, name))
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
    const site = lexicalBindingSite(frame, name, reads)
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
                if (!expression || !(POSITION[property] || ORIENTATION[property] || RELATIONAL_NAMES.includes(property) || args)) return false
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
        let ancestor = frame.parent
        while (ancestor) {
            const result = lookupFn(ancestor, name, args, frame)
            if (result !== undefined) return result
            ancestor = ancestor.parent
        }

        if (args) return geometryCall(name, args)
        return undefined
    }
}

function resolveFacet(frame, target, reference, property, args) {
    recordRead(frame.deps?.mathEvaluator, target, reference, property, args)

    const root = metaRootFrame(frame)
    root._readouts?.readsink(target, axisMask(!args && !target?.isAmbient && property))
    const registry = root._registry
    if (!mayAddressParticipant(frame, target, registry)) {
        throw new Error(`closed region has no world read: ${reference ? `${reference}.${property}` : `${target.name}.${property}`}`)
    }
    if (!isBeing(target)) {

        if (reference !== 'parent' && (calledInline(frame) || (frame.parent && !frame.parent.done))) {
            const err = new Error(`Blocked on assistant: ${reference}`)
            err.blocked = true
            err.blockedRef = reference
            throw err
        }
        throw new Error(`Undefined assistant: ${reference}`)
    }

    if (!isLiveBeing(target, registry) && reference == null) throw new Error(`retired subject: ${target.name}`)

    if (subtreeUnsettled(target) && !isAncestorOf(target, frame) && !markCycle(frame, target)) {
        const err = new Error(`Blocked on assistant: ${reference ?? target.name} (mid-instant)`)
        err.blocked = true
        err.blockedFrame = target
        throw err
    }

    const isWorld = reference === 'world'
    const isOrigin = reference === 'origin'
    const asking = frame.deps?.mathEvaluator?.reads?.questionReader
    const observer = asking && questionViewOf(asking)?.readings.has(target) ? asking : frame
    const contains = target !== observer && isAncestorOf(target, observer)
    const ground = isWorld ? false : (isOrigin ? true : !contains)
    const active = (frame.batch ?? frame.actorState)?.activeWitness
    const reader = active && !args && (POSITION[property] || ORIENTATION[property] || property === 'distance')
        ? frame.deps?.mathEvaluator : null
    const sample = reader?.site ? {
        property, step: target !== frame ? target._lastWitnessStep : null, atMs: frameTimeMs(frame),
    } : null
    const result = resolveProperty(target, property, args, observer, { ground, sample, reference })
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

function cycleLocal(frame, t) {
    const root = metaRootFrame(frame)
    if (t === undefined || t === root._time?.frontier) {
        const cyc = frame._cycleLocal
        if (cyc !== undefined && frame._cycleEpoch === root._obsEpoch) return cyc
    }
}

function readLocal(frame, t) {
    const local = cycleLocal(frame, t)
    return local === undefined ? headPoseAt(frame, t) : local
}

function capturePose(frame) {
    const birth = worldTransform(frame)
    const local = readLocal(frame)
    return { birth, world: SE3.compose(birth, local ?? localPoseAt(frame)), directed: local != null }
}

function heldReading(view, target) {
    if (!view || isLiveReceiver(view, target)) return null
    return view.readings.get(target)
}

function readWorldTransform(frame, observer, frozen = true, t, direction = false) {
    const entry = frozen && heldReading(questionViewOf(observer), frame)
    if (entry) {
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
    if (!node) return false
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
    let found = false
    const visit = (frame) => {
        if (reachesReader(frame, reader)) {
            if (!found) mark(reader)
            found = true
            mark(frame)
        }
        for (const child of frame.children.values()) visit(child)
    }
    visit(target)
    return found
}

function observerBirth(observer, frozen = true, t) {
    const basis = observer.installation === true ? observer.receiver : observer
    if (observer.installation === true && !isLiveBeing(basis, metaRootFrame(observer)._registry)) {
        throw new Error('the retained receiver has left the world')
    }
    const captured = frozen ? heldReading(questionViewOf(observer), basis)?.birth : null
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

const identity = value => value
function relationReading(property, target, observer, t, sample) {
    const subject = worldReading(target, observer, null, t)
    const here = worldReading(observer, observer, null, t)
    if (sample) {
        captureWitnessSample(sample, target, subject)
        sample.observer = here.position
    }
    const value = measure(property, subject, here, identity)
    if (heldReading(questionViewOf(observer), target)) {
        const basis = property === 'sync' ? [here.time] : property === 'bearing' ? poseVector(here) : here.position
        recordQuestionRead(observer, target, property, value, {
            basis, compare: (frame, at) => measure(property, worldReading(frame, null, null, at), here, identity),
        })
    }
    return value
}

function readable(property, value, target) {

    if (value == null) return null
    if (predicateOk(property, value)) return value
    throw new Error(`No ${property}: ${target.name} answers outside its domain`)
}


const hasOrientation = frame => !freePoint(frame) || facingOf(frame) != null || readsAxis(frame)
function captureWitnessSample(sample, target, world) {
    if (!sample) return
    sample.position = world?.position
    if (world?.rotation && hasOrientation(target)) sample.rotation = world.rotation
    const actor = target.batch ?? target.actorState
    if (actor) sample.headSize = actor.headSize
}
function recordInput(root, observer, frame) {
    root._readouts?.readsink?.(frame)
    observer?.deps?.mathEvaluator?.reads?.frames.add(frame)
}

function recordFacing(root, observer, head) {
    for (const frame of facingOf(head)?.frames ?? []) recordInput(root, observer, frame)
}
function chartPose(target, observer, frozen, t) {
    if (!hasOrientation(target)) throw new Error(`No local axes: ${target.name} is a free point`)
    const root = metaRootFrame(target)
    recordFacing(root, observer, target)
    const pose = readWorldTransform(target, observer, frozen, t, true)
    if (!pose) throw new Error(`No local axes: ${target.name} has no direction`)
    return pose
}
function resolveProperty(target, property, args, observer, { ground = false, frozen = true, interpretation, sample, reference }) {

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
                return resolveProperty(delegate, property, args, observer, { ground, frozen, interpretation })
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
        if (frozen) recordQuestionRead(observer, target, property, read, { ground })
        return readable(property, read, target)
    }
    if (!args && ORIENTATION[property]) {
        recordFacing(root, observer, target)
        const birth = ground ? interpretation ?? (observer ? observerBirth(observer, frozen, t) : null) : null
        const world = readWorldTransform(target, observer, frozen, t, true)
        captureWitnessSample(sample, target, world)
        const read = world && ORIENTATION[property](birth ? SE3.compose(SE3.invert(birth), world) : world)
        if (frozen) recordQuestionRead(observer, target, property, read, { ground, birth })
        return readable(property, read, target)
    }
    if (!args && TEMPORAL[property]) {
        const held = frozen && heldReading(questionViewOf(observer), target)
        if (held) {
            const read = TEMPORAL[property](held)
            if (frozen) recordQuestionRead(observer, target, property, read, { ground })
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
    if (!args && observer && RELATIONAL_NAMES.includes(property)) {
        recordInput(root, observer, observer)
        if (property === 'bearing') recordFacing(root, observer, observer)
        return readable(property, relationReading(property, target, observer, t, sample), target)
    }

    const result = lookupFn(target, property, args, observer, frozen, reference)
    if (result !== undefined) return result

    if (observer && property === 'local' && args?.length === 1) {
        if (!isBeing(args[0])) throw new Error('local needs a being, not its coordinates')
        const point = resolveBeingFacet(observer, args[0], 'position')
        if (point == null || point === false) return null
        const basis = chartPose(target, observer, frozen, t)
        const reads = observer.deps?.mathEvaluator?.reads
        if (reads) recordObservation(reads, target, reference, property)
        if (frozen && questionViewOf(observer)) recordQuestionRead(observer, target, property, poseVector(basis), {
            compare: (frame, at) => poseVector(chartPose(frame, null, false, at)),
        })
        const offset = SE3.unapply(basis, point)
        if (!offset.every(Number.isFinite)) throw new Error('local coordinates are not finite')
        return offset
    }

    if (property === 'turn') throw new Error("A turn links actions, not headings. Try 'let wrist.turn = -rider.turn'.")
    throw new Error(`Undefined property: ${property} on assistant ${target.name}`)
}

let readingQuestion = false

function recordQuestionRead(observer, target, property, value, { ground, birth, basis, compare }) {
    if (readingQuestion) return
    const view = questionViewOf(observer)
    const reading = heldReading(view, target)
    if (!reading) return

    const root = metaRootFrame(observer)
    if (!root._registry || !liveIn(root._registry, observer)) return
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
        : basis ? `${target.id}|${property}|${basis.join(',')}` : `${target.id}|${property}`
    if (owner.consumed.has(key)) return
    const interpretation = birth ? SE3.clone(birth) : null
    owner.consumed.set(key, {
        target, property, ground,
        baseline: value,
        live: compare ? () => {
            root._readouts?.readsink(target)
            return compare(target, root._playheadTime)
        } : () => resolveProperty(target, property, null, null, { ground, frozen: false, interpretation }),
    })
    touchGuardIncidence(owner)

    root._finished = false
    owner.compareOwed = true
}

function recordObservation(reads, target, reference, property, body = null) {
    const parser = target.deps?.mathParser
    if (!parser || reference === undefined || target.isAmbient) return
    if (body) {
        if (body.samples.length || body.waiting || body.hasCapture ||
            body.sources.some(source => source.reference != null ||
                (source.kind !== 'facet' && source.kind !== 'observation'))) return
        for (const source of body.sources) {
            reads.frames.add(source.target)
            recordSource(reads, source)
        }
        for (const token of body.callMisses ?? []) (reads.callMisses ??= new Set()).add(token)
    }
    const epoch = parser.epoch
    const key = (reference ?? '@' + target.id) + '.' + property
    recordSource(reads, {
        kind: 'observation', target, reference, key,
        current: () => target.deps?.mathParser === parser && parser.epoch === epoch,
    })
}

function lookupFn(frame, name, args, observer, track = false, reference) {
    const key = name + ':' + (args?.length ?? 0)
    const entry = frame.deps?.mathParser?.userspace?.get(key)
    if (!entry) return undefined
    if (track) recordQuestionRead(observer, frame, key, entry, {
        compare: target => target.deps?.mathParser?.userspace.get(key),
    })
    const [body, params] = entry
    const evaluator = frame.deps.mathEvaluator
    const caller = observer?.deps?.mathEvaluator
    const call = { params: params ?? [], args: args ?? [], pathSite: caller?.pathSite }
    const questionReader = caller?.reads?.questionReader ?? (questionViewOf(observer) ? observer : null)
    if (caller === evaluator || (!caller?.reads && !questionReader)) return evaluator.run(body, {}, false, call)

    const parent = evaluator.reads
    const reads = evaluator.beginReads()
    try {
        reads.questionReader = questionReader
        const result = evaluator.run(body, {}, false, call)
        if (caller?.reads && args && result !== undefined) recordObservation(caller.reads, frame, reference, name, reads)
        if (caller?.reads && isPath(result) && reads.constructedPath) {
            caller.reads.constructedPath = true
            for (const sample of reads.samples) caller.reads.samples.push(sample)
        }
        return result
    } finally {
        evaluator.reads = parent
    }
}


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

function evaluateArgs(frame, value, argUses) {
    const { argReaders: readers, question: seed } = value
    if (!readers?.length) return seed ?? []
    const values = seed.slice()
    const { mathParser, mathEvaluator } = frame.deps
    mathEvaluator.parser = mathParser
    const scope = Object.fromEntries(declaredInputs(value))
    readers.forEach((read, index) => {
        const previous = seed[index]
        if (referent(previous) || previous instanceof Drawing) return
        const { value, use } = read(scope, frame.deps)
        argUses[index] = use
        values[index] = value
    })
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

        subject(name, reads) {
            if (lexicalBindingSite(frame, name, reads, 'callMisses')) return undefined
            if (reservedUnreached(frame.declared?.has(name), frame.children.has(name))) return undefined
            return findFrame(frame, name, 'world') ?? undefined
        },

        own(name, reads) {
            return resolveScopeValue(frame, name, reads)
        },
        isSubject: isBeing,

        owns(name, reads) { return lexicalBindingSite(frame, name, reads, 'callMisses') !== null },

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
    if (target && !args && POSITION[property] && !target.facets?.[property]) {
        const name = reference ?? `@${target.id}`
        const axis = POSITION_AXIS[property]
        recordSource(reads, { kind: 'facet', key: `${name}.${property}`, reference, target, read: POSITION[property], axis })
    }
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
    if (deps.mathParser) deps.mathParser.onDefinitionsChanged = () => {
        root._readouts?.revise(frame)
        refreshFacings(root)
    }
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
            if (!node || (node.type === 'Ambient' && node.children[0]?.meta?.standing)) continue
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
    error: null,
    lastEventAt: null,
    notices: null,
    unresolved: null,
    executionTruncated: false,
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
    if (frame.run && frame.sheet.pose) {
        Sheet.retirePose(frame.sheet)
        metaRootFrame(frame)._displayRevision++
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

function seedOf(spec, question = spec.question) {
    return {
        ast: [...(spec.code?.ast ?? [])],
        functions: spec.code?.functions ?? null,
        userspace: spec.env?.userspace ?? null,
        recipe: spec.recipe ?? null,
        question: question?.slice() ?? null,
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


function seatPlace(parent, name, pump, pose = null, transform = null) {
    const place = attachMeta(
        createFrame(name, null, {
            parent,

            origin: pose ?? SE3.identity(),
            transform,
            ...pump.frameOpts,
            logicalBirth: dueAt(parent),
        }),
        null,
        pump.stock,
        { lens: false }
    )
    place.birthtime = parent.birthtime || 0

    place.done = true

    place.isPlace = true

    place.birthPose = place.origin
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
    const seat = topLevelFrame(child)
    if (executionState && seat !== child) executionState.breakOwner = seat.batch ?? seat.actorState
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
        const seatBirth = Number.isFinite(seat.logicalBirth) ? seat.logicalBirth : 0
        if (executionState.witnessRun) {
            const birth = Number.isFinite(birthCut) ? birthCut : child.logicalBirth
            const birthMs = Number.isFinite(birth)
                ? Math.max(0, birth - seatBirth) : 0
            executionState.witnessRun = Object.freeze({ ...executionState.witnessRun, birthMs })
        }
        const complete = executionState.witnessReturn
        if (complete) executionState.witnessReturn = (invocation, pose) =>
            complete(invocation, pose, seatTimeMs(root, seat))
        executionState.witnessObserver = (entry) => {
            entry.atMs = seatTimeMs(root, seat)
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
    child._basis = {}
    registry.set(child.id, child)
    metaRootFrame(child)._evidence?.cut(child)
}

function rewireChild(child, value, pump, cut) {
    return metaRootFrame(child)._evidence.batch(() => replaceChildRun(child, value, pump, cut))
}

function replaceChildRun(child, value, pump, cut) {
    const root = metaRootFrame(child)
    cancelFrameFlows(child)
    pump.carriers?.unbind(child, { cancel: true })
    releaseFacings(root, head => head.parent === child)
    resetRunState(child, pump.stock)
    releaseSourceAttempts(root, child.id)
    pump.laws?.retractScope(child.id)
    releaseRunReadouts(pump.readouts, child.id)
    pump.revisions.withdraw(new Set([child.id]))
    if (child.closed) releaseRegion(child, pump)
    else pump.installations.withdrawUnder(child)

    if (value.closed) value.figureSeed = child.address ?? value.figureSeed
    const re = createChildGenerator({ ...value, lens: child.isLens }, pump.createDeps, pump.execOpts)

    if (child.isPlace === true) {

        if (value.profile === 'derived') {
            if (!identicalPose(child.origin, value.origin)) {
                child.origin = value.origin
            }
            re.batch.transform = SE3.identity()
        } else {
            re.batch.transform = child.transform.deref()
        }
    }
    child.profile = value.profile ?? null
    child.closed = value.closed === true
    child.generator = re.generator
    root._finished = false
    child.done = false
    wireRun(child, re.deps, re.mailbox, re.batch, value.code, re.relationshipBatch, pump, cut)
    child.seed = seedOf(value)
    root._evidence?.cut(child)

    child.resumeAt = cut
    child.logicalBirth = cut
    child.channel.drain(discardPaper)

    child.pendingClear = true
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
    return seatTimeMs(root, seat)
}

function seatTimeMs(root, seat) {
    const seatBirth = Number.isFinite(seat.logicalBirth) ? seat.logicalBirth : 0
    const cut = root._turn?.at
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
    suspend(ctx, on?.isAmbient ? 'presence' : 'dataflow', { on: on ?? null, ref: on ? null : value.ref ?? null })
    return { verdict: 'paused' }
}

function wait(ctx, value, route, pump) {

    closeInstant(ctx)
    if (ctx.profile === 'derived') ctx._constructionWitnessed = true
    const { frameTarget, frameTransform, destination } = route
    ctx.resumeAt = route.instant + value.duration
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

    if (ctx.installation) pump.installations.remember(ctx, route.instant)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    return { verdict: 'paused', produced: true }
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
    setFlight(target, opts?.successor ?? null)
    if (Number.isFinite(tEnd)) {
        target.lastEventAt = target.lastEventAt == null ? tEnd : Math.max(target.lastEventAt, tEnd)
    }
    if (owner.awaitingFlow === flow) owner.awaitingFlow = null
    pump.poses.land(target, { rotation, position: knot }, tEnd, opts?.deferNotify)
    const pose = target.transform.deref()
    if (opts?.cohortCut) opts.cohortCut[target.id] = pose
    syncFlowReceiverBaseline(owner, target)
    const root = metaRootFrame(target)
    if (!flow.group && !opts?.cohort) commitMotion(root)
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
        if (owner.installation) pump.installations.remember(owner, tEnd)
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
    if (root) commitMotion(root)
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

function activateFlowMember(pump, member, start = null, notices = null) {
    const target = member.target
    const owner = member.owner ?? target
    const s0 = start ?? flowStateAt(member, member.t0)
    if (!identicalPose(target.transform.deref(), { rotation: s0.rotation, position: s0.position })) {
        const pose = { rotation: SO3.canonical(s0.rotation), position: s0.position }
        pump.poses.land(target, pose, member.t0, notices)
        syncFlowReceiverBaseline(owner, target)
    }
    setFlight(target, member)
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
    if (poseOwnedExternally(destination, pump?.carriers)) {
        return woundRelation(ctx, 'a carried body keeps its own physics', 'relation')
    }
    const t0 = Math.max(route.instant, value.arrival ?? 0)
    const t1 = t0 + value.duration
    if (!Number.isFinite(t1) || !(t1 > t0)) return endUnresolved(ctx, 'the clock cannot represent this movement interval')
    const interval = value.interval ?? (value.walk != null
        ? captureInterval([{ frame: destination, pose: { position: value.to, rotation: value.rotation } }], pump) : null)
    const driver = { t0, t1, frameTarget, frameTransform, owner: ctx, target: destination, interval }
    const members = paceMotion(value, driver, followerStyle)
    if (members.some(m => m.target.inFlight)) return endUnresolved(ctx, 'a member of this movement is already moving')
    cutCarriage(members, t0)
    for (const member of members) activateFlowMember(pump, member)
    observeFlight(pump, members)
    metaRootFrame(ctx)._evidence?.cut(ctx)
    return { verdict: 'paused', produced: true }
}

function yieldEffect(ctx, value, route) {
    closeInstant(ctx)
    ctx.resumeAt = route.instant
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
    return failRun(ctx, { kind: 'motion', message })
}

const installOf = (outcome, pump) => outcome.install ?? (outcome.laws
    ? () => pump.laws.applyAll(outcome.laws)
    : outcome.law ? () => pump.laws.apply(outcome.law) : null)


function publishConsequences(root, notices, project = null, subjects = null, change = null) {
    if (!notices.length && !subjects && !project) return causalRecompute(root)
    const failures = []
    const send = fn => {
        try { fn() } catch (error) { failures.push(error) }
    }
    delivering(root, () => {
        if (project) send(project)
        send(() => causalRecompute(root, change))
        for (const notice of notices) if (notice) send(notice)
        if (subjects) send(() => notifyAccepted(root, subjects))
    })
    raiseFailures(failures)
}
function notifyAccepted(root, subjects = null) {
    const watchers = root._acceptedWatchers
    if (!watchers?.size) return
    const failures = []
    const receipt = Object.freeze({
        ...(subjects && { subjects: Object.freeze(subjects) }),
        sequence: ++root._publication,
        motionRevision: root._motionRevision,
        displayRevision: root._displayRevision,
        at: causalTime(root),
    })
    delivering(root, () => {
        for (const listen of [...watchers]) {
            if (!watchers.has(listen)) continue
            try { listen(receipt) } catch (error) { failures.push(error) }
        }
    })
    raiseFailures(failures)
}

function publish(writer, ...args) {
    return metaRootFrame(writer)._evidence.batch(() => publishAccepted(writer, ...args))
}

function publishAccepted(writer, entries, registry, install = null, project = null, obligations, travel = null) {
    const plan = prepareConfiguration(writer, entries, registry, obligations, travel)
    if (!plan.prepared) return plan
    const { prepared, frames } = plan
    const root = metaRootFrame(writer)
    const local = travel?.request?.command === 'hand' && !install || travel?.reading
    const change = local && !root._facings?.size
        ? { before: root._spatialRevision, frames } : null
    const notify = prepared.map(installPose)
    const changed = notify.some(Boolean)

    if (writer.installation && writer.receiver) syncReceiverBaseline(writer)
    if (changed) {
        for (const { frame } of entries) {
            if (frame !== travel?.writer && !frame.done && frame.batch) frame.batch.rebase = SE3.clone(frame.transform.deref())
        }
    }

    if (install) install()
    travel?.remember?.()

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
    if (!changed && !install && !travel?.remember) return null
    root._evidence.cut(writer)

    commitMotion(root)
    if (change) for (const frame of change.frames) {
        for (const child of ownedFrames(frame)) change.frames.add(child)
    }
    publishConsequences(root, notify, project, prepared.map(({ frame }) => frame.id), change)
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

function candidateLocal(frame, overrides, t) {
    return overrides?.has(frame) ? overrides.get(frame) : cycleLocal(frame, t) ?? localPoseAt(frame, t)
}

function candidateBasis(frame, overrides, t) {
    if (overrides?.size) {
        for (let edge = frame; edge.parent; edge = edge.parent) {
            if (edge.origin || (!overrides.has(edge.parent) && !facingLinkOf(edge.parent))) continue
            return placementChain(frame, f => overrides.get(f) ?? localPoseAt(f, t))
        }
    }
    return worldTransform(frame, t)
}

function candidatePosition(frame, overrides, t) {
    return SE3.apply(candidateBasis(frame, overrides, t), candidateLocal(frame, overrides, t).position)
}


function worldReading(frame, observer, overrides, t) {
    const held = observer ? heldReading(questionViewOf(observer), frame) : null
    const clock = held ?? frame
    const time = (clock.birthtime || 0) + TEMPORAL.time(clock, t)
    if (overrides?.size) {
        const local = candidateLocal(frame, overrides, t)
        const link = overrides.has(frame) || cycleLocal(frame, t) === undefined ? facingLinkOf(frame) : null
        const world = effectivePose(frame, candidateBasis(frame, overrides, t), local, f => candidatePosition(f, overrides, t), link)
        return { position: world.position, rotation: world.rotation, time }
    }
    const world = held?.world ?? readWorldTransform(frame, observer, false, t)
    return { position: world.position, rotation: world.rotation, time }
}

const worldMethods = methodTable({
    read: (frame, overrides) => worldReading(frame, null, overrides),
    position: candidatePosition,
    transform: candidateBasis,
}, { native: ['position', 'transform', 'read'] })
export const lawWorld = worldMethods.api

function withPlayhead(root, t, fn) {
    const prev = root._playheadTime
    root._playheadTime = t
    try { return fn() } finally { root._playheadTime = prev }
}

function causalRecompute(root, change) {
    if (!root._readouts?.size) return
    withPlayhead(root, undefined, () => root._readouts.recompute(committedSnapshot(root), change, worldFlow(root)))
}

function namesSubject(owner, name, frame) {
    if (name !== frame.name || owner._root._bindings.has(owner, name)) return false
    if (frame.parent === owner) return owner.children.get(name) === frame
    return isAncestorOf(owner, frame.parent) && findFrame(owner, name, 'world') === frame
}
function committedSnapshot(root) {
    const spatial = root._spatialRevision, flight = root._flightGen
    const read = (frame) => worldReading(frame, null, null)
    return {
        read, coherentPose,
        current: change => spatial === (change.before ?? root._spatialRevision) && flight === root._flightGen,
        committedInputs(source, terms, inputs) {
            const owner = root._registry.get(source)
            if (!owner || owner.observation || questionViewOf(owner)) return false
            let subjects
            for (const term of terms) {
                if (term.kind === 'observation') {
                    if (term.target.observation || questionViewOf(term.target) || facingOf(term.target)) return false
                } else if (term.kind !== 'facet') {
                    const subject = term.kind === 'constant' && isBeing(term.value)
                    if (subject && !term.token) {
                        if (!namesSubject(owner, term.key, term.value)) return false
                    } else if (term.key && !root._bindings.owns(owner, term.key, term.token)) return false
                    if (subject) {
                        subjects ??= new Set()
                        subjects.add(term.value)
                    }
                    continue
                }
                const frame = term.target
                if (term.reference == null ? !subjects?.has(frame) : !namesSubject(owner, term.reference, frame)) return false
                if (frame._cycleEpoch === root._obsEpoch || frame.isAmbient || !isAncestorOf(owner, frame.parent) || !liveIn(root._registry, frame) ||
                    subtreeUnsettled(frame) || !coherentPose(frame) || root._ambients?.isObserved(frame.name)) return false
                inputs.push(frame.run, frame.inFlight, committedLocal(frame), ...placementInputs(frame, committedLocal))
            }
            return true
        },
        world: (frame) => read(frame).position,
        measure: (relation, a, b) => measure(relation, a, b, read),
    }
}

function pathDrive(ctx, spec) {
    if (spec.tagSpace && spec.frame !== ctx) {
        spec.cueOwner = ctx.batch
        retainCueSink(ctx.batch, spec.frame)
    }
    return { kind: 'path', source: ctx.id, spec }
}

function publishMark(drive, value, node) {
    const { frame, generation } = drive.spec
    if (frame.sheet.generation !== generation) return
    const mark = markOf(drive, value)
    const key = markKey(mark)
    const trace = worldFlow(frame._root)
    const previous = trace && frame.sheet.marks.get(key)
    putSync(frame, mark, key)
    trace?.mark(frame, mark, previous, node, value)
}

function retractMark(drive) {
    const { kind, spec } = drive
    if (kind === 'path') {
        spec.trace?.detach()
        if (spec.cueOwner) {
            releaseCueSink(spec.cueOwner, spec.frame)
            spec.cueOwner = null
        }
    }
    if (kind === 'path' || kind === 'vector') publishMark(drive, undefined)
}

function releaseRunReadouts(readouts, source) {
    for (const drive of readouts.drivesForSource(source)) retractMark(drive)
    return readouts.release(source)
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
    pump.revisions.withdraw(ids)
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
    worldFlow(root)?.gate(entry.owner, entry.path, entry.gate?.status ?? entry.outcome ?? entry.verdict)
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
    if (travel?.current && !travel.current()) return { kind: 'stale' }
    return publish(writer, outcome.poses, pump.registry, installOf(outcome, pump), project, () => publicationLaws(pump, next), travel)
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


function guardedBarrier(verdict, attempt) {
    const { writer, destination, request } = attempt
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


function canResume(writer, remainder, pump) {
    if (!sameInterval(remainder, pump) || questionMoved(writer) || heldFrame(writer)) return false
    const { entries, inputs } = remainder.interval
    const destination = motionDestination(writer, pump.registry)
    return destination === entries[0].frame && readyForPacing(writer, destination, entries, pump.registry) &&
        inputs.every(({ frame }) => !frame.inFlight && !heldFrame(frame) && !frame.error &&
            !frame.unresolved && !poseOwnedExternally(frame, pump.carriers))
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


function assessMotion(attempt, verdict, pump) {
    const { writer, destination, request } = attempt
    if (!liveIn(pump.registry, destination)) return { kind: 'fault', message: 'the retained receiver has left the world' }
    if (motionBaseChanged(attempt, pump) || questionMoved(writer)) return { kind: 'stale' }
    if (verdict.kind !== 'accept') return verdict

    if (attempt.groundVersion === undefined && usesDefaultMotion(pump) &&
        (!rollOnly(attempt.turn) || !readsAxis(destination)) && isMotionDestination(destination, pump.registry)) {
        verdict = followOffer(verdict, writer, destination, pump, attempt.jump || request.screw != null)
    }
    if (writer.installation && verdict.kind === 'accept' && busyMember(destination, writer, pump))
        return { kind: 'unresolved', message: `'${destination.name}' is already moving` }
    if (attempt.yaw && verdict.kind === 'accept') verdict = linkedTurn(verdict, attempt, pump)
    const barrier = attempt.guarded ? guardedBarrier(verdict, attempt) : null
    return barrier ?? checkMotion(verdict, attempt, pump.registry, pump.motionValidate)
}

function applyMotion(attempt, verdict, pump) {
    const { writer, destination, request } = attempt
    if (motionBaseChanged(attempt, pump) || questionMoved(writer)) verdict = { kind: 'stale' }
    if (verdict.kind === 'accept' && motionDestination(writer, pump.registry) !== destination)
        verdict = { kind: 'fault', message: 'the retained receiver has left the world' }
    let gate = null
    if (verdict.kind === 'accept') {
        gate = preparePassage(attempt, verdict, pump, lawWorld)
        if (gate.status === 'cannot-measure') verdict = { kind: 'unresolved', message: gate.reason }
        else if (heldFrame(writer) || gate.status === 'violation') {
            verdict = { kind: 'refuse', ink: pump.execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
        }
    }
    recordAttempt(metaRootFrame(writer), {
        path: 'program-motion', command: request?.command ?? null, owner: writer.id,
        from: request?.from?.position ?? null, requested: request?.requested?.position ?? null,
        candidate: verdict.pose?.position ?? null, verdict: verdict.kind,
        gate: gate ? { status: gate.status, law: gate.law?.address ?? null, residual: gate.residual ?? null, reason: gate.reason ?? null } : null,
        baseRevision: request?.baseRevision ?? null,
    })
    if (verdict.kind !== 'accept') return verdict
    if (verdict.journey.flight) return gate.interval
        ? { ...verdict, interval: gate.interval, coupledFlow: gate.coupledFlow } : verdict

    const travel = instantTravel(attempt, verdict, gate, pump, lawWorld)
    if (!publishesTogether(writer, verdict)) {
        if (travel.passage) projectRoads([{ frame: destination }], travel)
        return verdict
    }
    const heads = verdict.component.length ? () => {
        for (const { frame, pose } of verdict.component) if (frame.actorState) emitHead(frame, pose)
    } : null
    const conflict = commitTransaction(verdict, travel, pump, heads)
    if (conflict) return { kind: 'fault', message: conflict.message }
    return verdict.component.length ? { ...verdict, componentMoved: true } : verdict
}

function motion(ctx, value, _route, pump) {
    const destination = motionDestination(ctx, pump.registry)
    if (destination === null) return woundMotion(ctx, 'the retained receiver has left the world')
    if (facingOf(destination) && !value.grounded && (value.screw || value.turn && value.axial?.axis !== 0))
        return woundMotion(ctx, 'a standing direction already determines this turn')
    const attempt = motionAttempt(ctx, destination, {
        command: value.command, from: value.from, requested: value.requested, baseRevision: value.baseRevision, paced: value.paced === true, screw: value.screw ?? null })
    attempt.timing = value.timing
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

    const step = pump.admission.program(attempt)
    const ownStep = ctx === destination && !calledInline(ctx) && usesDefaultMotion(pump)
    if (ctx.suspension?.verdict && (ctx.closed || ownStep)) return { verdict: 'continue', produced: true }
    return step
}
function mail(ctx, value, route) {
    if (value.response) {
        const { code, env, capture } = value.response
        ctx.seed = seedOf(value.response)
        ctx.batch.functions = code.functions
        ctx.batch.loopCounter = env.loopCounter
        if (capture) ctx.capture = ctx.deps.capture = capture
        const userspace = ctx.deps.mathParser.userspace
        userspace.clear()
        for (const [key, held] of env.userspace) userspace.set(key, held)
        return { verdict: 'continue' }
    }
    suspend(ctx, 'mail', { pattern: value.pattern })
    return yieldEffect(ctx, value, route)
}
function shout(ctx, value, route, pump) {
    route.audience.say(ctx, value, pump.onShout)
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
    if (referent(pump.bindings.raw(ctx, value.name))) pump.bindings.remove(ctx, value.name)
    ctx.reached?.add(value.name)
    return { verdict: 'continue', produced: true }
}

function emitHead(member, pose) {
    if (!member.done) return
    const head = headEventOf(member.actorState, pose)
    const target = member.targetFrame ? findReferenceFrame(member, member.targetFrame) : null
    putSync(member, target ? projectHead(head, target, relativeTransform(member, target)) : head)
}


function scalarReadout(ctx, value, _route, pump) {
    const drives = value.vector
        ? { kind: 'vector', source: ctx.id, spec: { frame: ctx, generation: ctx.sheet.generation, ...value.vector } } : null

    pump.bindings.bindReadout(ctx, value.name, value.read, drives, null, value)
    if (drives) publishMark(drives, value.initial)
    return { verdict: 'continue', produced: true }
}

function redrawDerivedLaw(revision, pump, move, trace, run) {
    const { spec } = revision
    if (spec.feature === 'position' && !revision.position) {
        trace?.decision(move, 'skip', 'no-position')
        return interruptReadings(spec, null, pump)
    }
    const outcome = revision.propose(lawWorld, run)
    trace?.decision(move, 'propose', outcome.kind, spec.target.id)
    if (outcome.kind !== 'commit') return
    if (outcome.poses.some(({ frame }) => poseOwnedExternally(frame, pump.carriers))) {
        trace?.decision(move, 'skip', 'external-owner')
        return
    }
    const returns = revision.position && frameWorldTransform(spec.target).position.every((x, i) => x === revision.position[i])
    const conflict = publishReach(spec.observer, outcome, pump, () => {
        if (returns) interruptReadings(spec, revision.position, pump)
        for (const h of outcome.heads ?? []) emitHead(h.frame, h.pose)
    }, { jump: false, reading: spec, at: move.at, current: revision.current, landings: pump.landings })
    trace?.decision(move, 'publish', conflict?.kind ?? 'commit', spec.target.id)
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
    const spec = { ...value, name, frame, generation: frame.sheet.generation, target, source: ctx.id }
    const clearTrace = () => {
        if (pump.readouts.drivesOf(ctx.id, name)?.spec === spec) pump.bindings.remove(ctx, name)
    }
    const mark = pathDrive(ctx, spec)
    const publish = (path, count) => {
        if (path) return publishMark(mark, path)
        retractMark(mark)
        noticeEffect(ctx, { message: `trace exceeded its bound of ${count} places`, span: value.owner })
    }
    const pending = pendingLens ? (ctx.lensPlots ??= new Set()) : null
    spec.trace = new StandingTrace(target, frame, ctx.batch.traceMax, publish, clearTrace, pathMarkKey(spec), pending)
    spec.trace.begin(route.instant, pump)
    pump.bindings.bindTrace(ctx, name, value.name && spec.trace, mark)
    spec.trace.show()
    return { verdict: 'continue', produced: true }
}
function parameterReadout(ctx, value, route, pump) {
    const subject = referent(value.value)
    if (subject) {
        if (!isLiveBeing(subject, pump.registry) || !mayAddressParticipant(ctx, subject, pump.registry) ||
            subject.isLens || subject.isAmbient)
            return woundRelation(ctx, 'a binding needs a reachable being', 'relation', value.owner)
    }
    const frame = route.frameTarget ?? ctx
    const spec = value.path && { frame, generation: frame.sheet.generation, source: ctx.id, ...value.path }
    const mark = spec && pathDrive(ctx, spec)
    if (spec && value.read) {
        spec.trace = mountPath(frame, () => {
            if (pump.readouts.drivesOf(ctx.id, value.name)?.spec === spec) pump.bindings.remove(ctx, value.name)
        })
        pump.bindings.bindReadout(ctx, value.name, value.read, mark, spec.trace.read,
            { initial: value.value, use: value.use, useProvider: value.useProvider })
    } else {
        pump.bindings.bindStatic(ctx, value.name, value.value, mark, value.use ?? null, value.useProvider ?? null)
    }
    if (mark) publishMark(mark, value.value)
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
                for (const value of owner.seed.question) {
                    const subject = referent(value)
                    if (subject) inputs.add(subject)
                }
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

const offsetReads = (refs, head) => Array.isArray(refs) && refs.some(r =>
    r?.relative === true && r.frame === head.id && Array.isArray(r.value) && r.value.some(n => n !== 0))

function settledAim(head, link) {
    return (!link.refresh || link.reading.fixedInputs) && link.reading.frames.every(f =>
        f.parent === head.parent && !f.isAmbient && !f.installation && head.parent.children.get(f.name) === f)
}

const unguardedOffset = 'a nonzero local offset needs a facing target that cannot be rebound or retired independently'

function carriedBy(frame, head) {
    for (const carrier of placementHeads(frame, false)) if (carrier === head) return true
    return false
}

function circularAim(head, reading, readouts) {
    return reading.frames.some(mark => carriedBy(mark, head) ||
        (readouts.isDriven(mark) && [...readouts.drivenSources(mark)].some(f => carriedBy(f, head))))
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
            return use?.frames.every(reachable) && !circularAim(head, use, pump.readouts) ? use : null
        }
        reading = refresh()
        if (!reading) return refuse('facing needs a readable point expression')
    } else {
        const mark = referent(value.aim) ?? resolve(value.aim)
        if (head === mark) return refuse('a being cannot face itself')
        if (!mark || !reachable(mark)) return refuse('facing needs a reachable place to face')
        reading = positionOf(mark, isReversed(value.aim))
    }
    for (const endpoint of [head, ...reading.frames]) {
        const issue = endpoint.error?.message ?? endpoint.unresolved?.reason
        if (issue) return refuse(`Cannot face yet: '${endpoint.name}' could not finish — ${issue}`)
    }
    if (hasTurns(head)) return refuse('a linked turn already determines this orientation')
    if (readsAxis(head))
        return refuse('a tilt reference needs an independently turning head')
    if (circularAim(head, reading, pump.readouts)) return refuse('a head cannot face a point it carries')
    const link = prepareFacing(head, reading, refresh, value.cue ?? null, f => worldPositionAt(f, root._playheadTime))
    const offsets = pump.laws.active().filter(law => offsetReads(law.expression?.references, head))
    if (offsets.length) {
        if (!settledAim(head, link)) return endUnresolved(ctx, unguardedOffset)
        const check = lawViolation(offsets, null, pump.registry, posedWorld([], head, link))
        if (check.status !== 'valid') return refuse(check.reason ?? `facing would break the ${check.law.feature} law`)
    }
    retainFacing(root, head, link)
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

    const born = resolution.kind === 'establish' ? seatPlace(ctx, targetName, pump, ctx.transform.deref()) : null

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
    const aim = facingLinkOf(ctx)
    if (aim && offsetReads(references, ctx) && !settledAim(ctx, aim)) return endUnresolved(ctx, unguardedOffset)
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

    const autoMovers = participants && AUTHORED[value.feature]?.autoMovers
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
        ctx.transform.swap(() => ctx.batch.transform)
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
    return failRun(ctx, { kind, message, span })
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
    for (const argument of value.question ?? []) {
        const input = referent(argument)
        if (!input) continue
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

const noReadings = Object.freeze({ changed: false, footprint: Object.freeze([]) })

function compareReadings(child) {
    if (!child.consumed?.size) return noReadings
    const known = new Set(child.token[1].map(([key]) => key))
    let changed = false, acquired = false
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
        const prior = known.has(key)
        if (!prior) acquired = true
        if ((prior || entry.receiver === true) && !sameValue(now, entry.baseline)) changed = true
    }
    if (!acquired) child.compareOwed = false
    return { changed, footprint: changed ? live : baselines }
}
function figureQuestion(ctx, value) {
    const args = value.code?.ast?.[0]?.children
    const oldUses = value.argUses ?? args?.map(arg => arg?.use) ?? []
    const staleArg = oldUses.some(use => use && !use.current())
    readingQuestion = true
    let bindings
    const uses = value.argReaders?.length ? oldUses.slice() : oldUses
    try { bindings = evaluateArgs(ctx, value, uses) }
    finally { readingQuestion = false }
    value.argUses = uses
    const child = ctx.children.get(value.name)
    if (!child) return questionToken(bindings, [])
    if (child._constructionUnavailable) {
        child._pendingToken = null
        child._demandCut = undefined
        return child.token ?? questionToken(bindings, [])
    }
    if (bindings.includes(null) && child.token) return child.token
    if (!child.token) child.token = questionToken(bindings, [])
    const bindingsChanged = !sameValue(bindings, child.token[0])
    const { changed, footprint } = compareReadings(child)
    const curEpoch = staleArg ? supportEpochOf(ctx) : null
    if (staleArg) {
        const pending = new Set()
        for (const use of [...oldUses, ...uses]) if (use) useFrames(use, pending)
        const ids = [...pending].map(f => f && typeof f === 'object' ? f.id : f).filter(id => id != null)
        child._pendingSupportReads = ids.length ? ids : 'unknown'
    } else child._pendingSupportReads = null
    const rebuildSupport = staleArg && curEpoch !== child._supportRebuildEpoch

    if (bindingsChanged || changed || rebuildSupport) {
        const stamp = rebuildSupport ? curEpoch : (child._supportStamp ?? null)
        const next = questionToken(bindings, footprint, stamp)
        next.uses = uses
        if (!child._pendingToken || !sameValue(next, child._pendingToken)) {
            child._pendingToken = next
            const root = metaRootFrame(ctx)
            child._demandCut = causalCut(root) ?? null
        }
        return next
    }
    child._pendingToken = null
    child._demandCut = undefined
    child.token[0] = bindings
    child.token[1] = footprint
    return child.token
}

function beginFigureQuestion(ctx, value, child, question) {
    child.consumed = null
    touchGuardIncidence(child)
    child.compareOwed = false
    child._supportRebuildEpoch = supportEpochOf(ctx)
    child._supportStamp = question?.[2] ?? null
    child._pendingSupportReads = null
    child.token = question ?? questionToken((value.question ?? []).slice(), noReadings.footprint)
    captureQuestionView(ctx, value, child)
}
function registerFigureCell(ctx, value, pump, reuse = false) {
    if (!pump.readouts) return
    pump.bindings.remove(ctx, value.name)
    const child = ctx.children.get(value.name)
    if (!child) return

    if (!reuse || !child.questionView) beginFigureQuestion(ctx, value, child)
    pump.readouts.register(ctx.id, value.name, {
        owner: value.owner,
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
    const { horizon } = root._time
    const cut = root._releasing || demandCut == null
        ? horizon
        : Math.max(Math.min(horizon, demandCut), child.logicalBirth ?? 0)

    value.capture = child.capture ?? value.capture ?? captureFor(ctx, value)

    if (value.argReaders) {
        try {
            value.question = question ? question[0] : evaluateArgs(ctx, value, value.argUses ??= [])
        } catch (error) {

            if (error.blocked) throw error
            woundRelation(child, error.message, 'evaluation', value.owner)
            return
        }
        const args = value.code?.ast?.[0]?.children ?? []

        const uses = question?.uses ?? value.argUses
        value.question.forEach((input, i) => {
            if (!args[i]) return
            args[i].value = input
            if (uses && i in uses) args[i].use = uses[i]
        })
    }

    beginFigureQuestion(ctx, value, child, question)
    rewireChild(child, value, pump, cut)

    pump.wake?.()
}

function checkHand(attempt, active, overrides, pump, root) {
    const { registry, laws, handProof } = pump
    if (!root._finished || !active.length || !usesDefaultMotion(pump) || root._facings?.size || active !== laws.active())
        return lawViolation(active, overrides, registry, lawWorld)
    return handProof.check(attempt, active, overrides, root, registry, lawWorld)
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
    const laws = obligations.map((o) => bindDeclaration({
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

    const born = seatPlace(ctx, name, pump, ctx.transform.deref())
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
    const existing = ctx.children.get(key)
    const birthCut = route.instant

    if (existing) {
        if (existing.isPlace !== true && !identicalPose(existing.origin, childOrigin)) {
            existing.origin = childOrigin
        }
        if (existing.done && pump.createDeps) {
            rewireChild(existing, ambientValue, pump, birthCut)
            route.audience.offer(existing)
            return { verdict: 'spawned', spawned: existing, produced: true }
        }
        return { verdict: 'continue' }
    }

    if (pump.createDeps) {
        const child = seatChild(ctx, ambientValue, pump, route)
        return { verdict: 'spawned', spawned: child, produced: true }
    }
    return { verdict: 'continue', produced: true }
}

function spawn(ctx, value, route, pump) {

    value.sourceAdmission = ctx.batch?.sourceAdmission
    const receiver = isBeing(value.receiver) ? value.receiver : null
    const existing = ctx.children.get(value.name)
    value.carried = !!ctx.batch?.ambientBody && !value.frame && !value.profile && !receiver && !existing?.isPlace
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
    if (value.frame && !receiver && !existing?.isPlace && facingOf(ctx)) {
        const origin = headPoseAt(ctx, route.instant, value.origin)
        if (!origin) return woundRelation(ctx, 'a fixed departure needs a direction', 'relation')
        value.origin = origin
    }

    const closed = value.profile === 'derived' || ctx.closed === true
    value.closed = closed

    if (closed) value.capture = captureFor(ctx, value)

    if (existing) {
        if ((existing.origin === null) !== (value.carried === true)) {
            return woundRelation(ctx, `'${value.name}' already has a different attachment; use another name`, 'unsupported', value.owner)
        }
        if (!existing.done && existing.seed?.ast[0]?.meta?.standing && value.code.ast[0]?.meta?.standing) {
            route.audience.offer(existing)
            if (pushMailbox(existing, { response: value })) setListensFor(existing, value.code)
            return { verdict: 'continue', produced: true }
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
            existing.origin = value.origin
        }

        const birthCut = route.instant
        if (value.profile === 'derived') {

            const sameValues = sameSeed(existing.seed, value)
            const reuse = sameValues &&
                value.code.ast[0].children.every((arg, i) => sameUse(arg?.use, existing.seed.ast[0].children[i]?.use))
            const preserveRun = !reuse && sameValues && !figureMayAffectBindings(value) &&
                !existing.done && !existing.error && !existing.unresolved
            if (preserveRun) {
                existing.seed = seedOf(value, existing.seed.question)
                registerFigureCell(ctx, value, pump, true)
                route.audience.offer(existing)
                return { verdict: 'continue' }
            }
            if (!reuse) rewireChild(existing, value, pump, birthCut)
            registerFigureCell(ctx, value, pump, reuse)
            if (reuse) return { verdict: 'continue' }
            route.audience.offer(existing)
            return { verdict: 'spawned', spawned: existing, produced: true }
        }

        if (existing.done && pump.createDeps) {

            if (existing.profile === 'derived' && existing.runIncarnation) return { verdict: 'continue' }
            rewireChild(existing, value, pump, birthCut)
            route.audience.offer(existing)

            return { verdict: 'spawned', spawned: existing, produced: true }
        }

        return { verdict: 'continue' }
    }

    if (pump.createDeps) {
        const child = seatChild(ctx, value, pump, route)
        if (value.profile === 'derived') registerFigureCell(ctx, value, pump)
        return { verdict: 'spawned', spawned: child, produced: true }
    }
    return { verdict: 'continue', produced: true }
}

function seatChild(ctx, value, pump, route) {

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
            ...pump.frameOpts,

            logicalBirth: route.instant,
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
    route.audience.offer(child)
    return child
}


function spawnInstallation(ctx, value, route, pump, receiver) {
    const site = value.site ?? value.name
    const prior = ctx.installations?.get(site)
    if (prior) pump.installations.withdraw(prior)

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
            ...pump.frameOpts,
            logicalBirth: route.instant,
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
    installAt(ctx, site, child)
    bumpTree(ctx)

    const questionOwner = questionViewOf(ctx)?.owner ?? ctx
    ;(questionOwner.consumed ??= new Map()).set(receiverKey(receiver), {
        receiver: true, target: receiver,
        baseline: captureReceiver(receiver),
        live: () => captureReceiver(receiver),
    })
    touchGuardIncidence(questionOwner)

    route.audience.offer(child)
    return { verdict: 'spawned', spawned: child, produced: true }
}

function breakpointEvent(ctx, value, instant, pump) {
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
            source: (ctx.batch ?? ctx.actorState)?.sourceAdmission?.source ?? null, span: value.span ?? null,
            nodeType: value.nodeType, place: Object.freeze(place),
        })
    }
    return event
}

function breakpointEffect(ctx, value, route, pump) {
    const event = breakpointEvent(ctx, value, route.instant, pump)
    const produced = ctx.channel.put(event)
    suspend(ctx, 'breakpoint', { line: value.line, pendingEvent: produced ? null : event })
    return { verdict: 'parked', produced }
}
function clearSinkCues(sink) {
    if (!sink) return
    clearForeignCues(sink)
    const state = sink.batch ?? sink.actorState
    state?.cueLedger?.clear()
    for (const ledger of state?.hostedCueLedgers?.values() ?? []) ledger.clear()
}

export const PATHS_PER_POLL = 32
function deposit(ctx, value, route, pump) {
    const { frameTarget, frameTransform, destination } = route

    const refusal = offerDeposit(ctx, value, frameTarget, frameTransform, pump.stock, destination)
    if (refusal === 'ceiling') return { verdict: 'ended', produced: true }
    if (refusal) {
        parkOwing(ctx, refusal, value)
        return { verdict: 'parked', produced: true }
    }
    if (value?.type === 'path' && pump.execOpts.breathEvery !== 0 && pump.paced() && --pump.pathsUntilPoll === 0) {
        pump.pathsUntilPoll = PATHS_PER_POLL
        if (pump.outOfTime()) {
            parkBreath(ctx)
            pump.timeYield = 'breath'
            return { verdict: 'parked', produced: true }
        }
    }
    return { verdict: 'continue', produced: true }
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
    breath, blocked, mail, wait, flow: flowEffect, yield: yieldEffect, shout, spawn, limitMailbox, motion, motionUnresolved, notice: noticeEffect, birth, law, construct: constructEffect, scalar: scalarReadout, parameter: parameterReadout, trace: traceReadout, breakpoint: breakpointEffect,
}

function stepFrame(ctx, value, done, route, pump) {
    if (done) {

        if (ctx.pendingClear) {
            if (!ctx.channel.put(runClear)) {
                if (!ctx.suspension?.completion) suspend(ctx, 'credit', { completion: { value } })
                return { verdict: 'parked' }
            }
            ctx.pendingClear = false
        }
        const result = value || {}
        if (result.actorState) {
            ctx.actorState = result.actorState

            ctx.commandCount += result.actorState.commandCount
        } else {
            ctx.commandCount += (typeof result === 'number' ? result : (result.commandCount || 0))
        }
        ctx.executionTruncated = Boolean(ctx.executionTruncated || result.actorState?.truncated || ctx.batch?.truncated)

        ctx.batch = null
        endRun(ctx)

        if (ctx.targetFrame && !route.frameTarget) woundMissingReference(ctx)
        if (!ctx.error && !ctx.unresolved) {
            if (ctx.profile === 'derived') ctx._constructionHealthy = true
            if (ctx.profile === 'derived') ctx._constructionWitnessed = true
            const { instant } = route
            ctx.lastEventAt = ctx.lastEventAt == null ? instant : Math.max(ctx.lastEventAt, instant)
        }
        metaRootFrame(ctx)._evidence?.cut(ctx)
        if (!ctx.error && !ctx.unresolved && pump.revisions.settled(ctx))
            return { verdict: 'parked', produced: true }
        return { verdict: 'ended' }
    }

    const handler = EFFECTS[value.type] ?? deposit
    return handler(ctx, value, route, pump)
}

function stepOnce(ctx, route, pump) {
    if (driveBlocked(pump)) return { verdict: 'parked' }
    const { frameTarget, frameTransform, destination } = route
    if (destination === null) return endUnresolved(ctx, 'the retained receiver has left the world')
    if (!pump.execution.permits(ctx) || questionMoved(ctx)) return { verdict: 'paused' }
    if (ctx.suspension?.kind === 'admission') {
        const outcome = pump.admission.resume(ctx)
        if (outcome) return outcome
    }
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
        clearSuspension(ctx)
        return { verdict: 'continue', produced: true }
    }
    if (sus?.kind === 'breakpoint') {
        const pending = sus.pendingEvent
        const owner = ctx.batch?.breakOwner ?? ctx.batch
        if (pending && (pending.arm == null || owner?.breakRequest === pending.arm)) {
            const produced = ctx.channel.put(pending)
            if (produced) sus.pendingEvent = null
            return { verdict: 'parked', produced }
        }
        clearSuspension(ctx)
        return { verdict: 'continue', produced: true }
    }

    const admission = sus?.kind === 'admission' ? sus : null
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
        !usesDefaultMotion(pump) || pump.laws.count() > 0 ||
        ctx.batch.touch != null
    try {
        if (ctx.installation) pump.installations.resume(ctx, destination, route.instant)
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
        return failRun(ctx, error)
    }

    if (ctx.suspension?.kind === 'dataflow' && (done || value.type !== 'blocked')) clearSuspension(ctx)
    return stepFrame(ctx, value, done, route, pump)
}

function turnRoute(ctx, registry, audience) {
    clearSpentPark(ctx)
    const instant = metaRootFrame(ctx)._turn.at
    const destination = motionDestination(ctx, registry)
    const frameTarget = destination && ctx.targetFrame ? findReferenceFrame(ctx, ctx.targetFrame) : null
    const frameTransform = frameTarget ? relativeTransform(destination, frameTarget, instant) : null
    return { destination, frameTarget, frameTransform, instant, audience }
}


export function createScheduler(generator, opts = {}) {

    const timeline = createPlayTime(horizon => scheduler.settledIntervalThrough(horizon))
    const time = timeline.view
    const commitChange = () => {
        if (!root._turn) timeline.commit()
    }
    const changedFrame = frame => {
        if (!root._turn && liveIn(registry, frame)) timeline.commit()
    }
    let stage = null
    const writable = () => !root.notifyingCommit
    const poses = createPoseStore({
        writable,
        internal: () => root._turn != null || writing(),
        publish: (install, deferred, read) => transition(() => {
            const send = install()
            if (deferred) return () => transition(() => deliver(send))
            deliver(send)
            return SE3.clone(read())
        }),
        changed(frame, before, after, at = causalTime(root), internal) {
            if (geometry.pins && geometry.pins.target !== frame) geometry.pins = null
            hand.moved(frame, after)
            const moved = !identicalPose(before, after)
            const turn = root._turn
            if (moved && turn && root._playheadTime === turn.at && readouts.hasDriven()) (turn.writes ??= new WeakSet()).add(frame)
            worldFlow(root)?.write(frame.id, at, moved)
            if (moved && (frame._basis || frame.isAmbient)) rememberPlacement(frame, at, before)
            if (internal) {
                if (frame === root || frame._basis) {
                    root._configurationRevision++
                    if (moved) root._spatialRevision++
                }
                changedFrame(frame)
            } else if (liveIn(registry, frame)) {
                bumpPlacement(root)
                commitMotion(root)
                causalRecompute(root)
            }
        },
    })
    const hand = createHandProof(poses)
    const losePlacement = () => {
        geometry.pins = null
        hand.forget()
    }
    let waitProof = null
    const scheduleChanged = () => { waitProof = null }
    const registry = new PaperRegistry(() => {
        scheduleChanged()
        losePlacement()
    })
    const geometry = {
        poses, observationChanged: losePlacement,
        pins: null,
        reparented(frame) {
            losePlacement()
            if (registry.get(frame.id) !== frame) return
            frame._attachedSince = causalTime(root)
            bumpPlacement(root)
        },
        placed(frame, before) {
            geometry.pins = null
            hand.placed(frame)
            if (registry.get(frame.id) !== frame) return
            if (before !== frame.origin && !identicalPose(before, frame.origin)) frame._attachedSince = causalTime(root)
            placed(frame, before)
        },
    }
    const frameOpts = {
        scheduleChanged,
        geometry,
        onPaper: frame => registry.enroll(frame),
        reportChanged: frame => registry.reportChanged(frame),
        canDrain: token => token === discardPaper || !root.notifyingCommit && (stage ? stage.canDrain(token) : token === undefined),
        writable,
        onPut(frame, event) {
            registry.enroll(frame)
            if (event?.type === 'beat' || event?.type === 'breakpoint' || event?.type === 'error') return timeline.reopen()
            commitChange()
            if (event?.type === 'clear' && event !== runClear) {
                Sheet.erase(frame.sheet)
                root._displayRevision++
            } else if (event?.type === 'vector' || event?.type === 'pathmark') {
                Sheet.publish(frame.sheet, markKey(event), event)
                root._displayRevision++
            }
        },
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

    const laws = createLawStore({ onChange(address) {
        if (!address || geometry.pins?.address !== address) geometry.pins = null
        hand.forget()
        commitChange()
    } })
    const cohort = createCohortCache(laws)

    const execution = createExecution({
        current: frame => liveIn(registry, frame),
        blockers: inputs => revisionBlockers(inputs, root, laws, cohort),
        onRelease: opts => transition(() => {
            timeline.reopen()
            const releaseAt = time.horizon
            if (opts?.armed !== false && Number.isFinite(releaseAt)) {
                timeline.commit(releaseAt)
                for (const frame of registry.values()) {
                    if (frame._flowOutcome?.split && frame._flowOutcome.remainder && execution.permits(frame))
                        frame.resumeAt = Math.max(frame.resumeAt || 0, releaseAt)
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
    const readouts = createReadouts({
        permits: owner => !root.notifyingCommit && execution.permits(owner),
        onPlacementChange(frame) {
            const at = causalTime(root)
            if (at > (frame.logicalBirth ?? 0)) frame._attachedSince = Math.max(at, frame._attachedSince ?? 0)
        },
        onChange() {
            timeline.reopen()
            root._displayRevision++
        },
    })
    const bindings = createValueBindings(readouts, retractMark, {
        onChange: changedFrame,
        onReplace: () => refreshFacings(root),
    })

    const root = attachMeta(
        createFrame(ROOT_NAME, generator, frameOpts),
        null,
        stock
    )
    root.address = ROOT_NAME

    Object.defineProperty(root, '_time', { value: time })
    root._obsEpoch = 0
    root._commitChange = commitChange
    root._reopenSettlement = timeline.reopen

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
    root._configurationRevision = 0
    root._spatialRevision = 0
    root._displayRevision = 0

    if (opts.rootHears !== undefined) root.listensFor = opts.rootHears

    if (opts.rootMailbox) root.mailbox = opts.rootMailbox

    if (opts.rootDeps) {
        root.deps = opts.rootDeps
        bindResolve(opts.rootDeps, root)
    }
    registry.set(root.id, root)
    root._registry = registry
    const hands = createHandState(registry, lawWorld)
    const evidence = root._evidence = traceEvidence(opts.onTraceCut, opts.onTraceBatch)
    root._publication = 0
    const ghosts = createGhostLedger({
        now: () => time.current,
        onError: error => console.error('ghost observer error:', error),
    })
    const { transition, deliver, afterDelivery, command, release, seat, port, writing } = createPublication(
        root, evidence, ghosts, () => pump.admission.reconsider())

    const pump = {
        handProof: hand,
        poses,
        landings: new PendingLandings(timeline.reopen),
        timeYield: null,
        held: false,
        drivePermit: false,
        createDeps,
        execOpts,
        pathsUntilPoll: PATHS_PER_POLL,
        motionValidate: opts.motionValidate || null,
        execution,
        frameOpts,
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

    const writeDone = (v, finished = false) => {
        root._done = v
        root._finished = finished
        if (v) root.end ??= time.horizon
        else root.end = null
    }
    const checkDone = () => {
        const summary = { finished: true, commands: 0 }
        const done = allDone(root, summary)
        writeDone(done, done && summary.finished)
        return summary.commands
    }
    root._placementAt = (frame, t, sample) => samplePlacement(frame, t, pump, sample, worldFlow(root))
    const writeHeld = next => {
        const released = pump.held && !next
        pump.held = next
        if (released) pump.admission.reconsider()
    }

    pump.installations = createInstallations(registry, bumpTree, frames => retireFrames(frames, pump))
    pump.admission = createAdmission(opts, execOpts.refusalStroke, {
        permits: writer => !driveBlocked(pump) && execution.permits(writer),
        assess: (attempt, offer) => assessMotion(attempt, offer, pump),
        apply: (attempt, verdict) => applyMotion(attempt, verdict, pump),
    })
    pump.wake = () => wakeRoot(root)

    let ambientChanged = false
    const ambients = createAmbientStore({
        command,
        onPresence: commitChange,
        observesName: readouts.observesName,
        root,
        registry,
        frameOpts,
        createFrame,
        metaRoot,
        bumpTree,
        retire(frame) {
            releaseFacings(root, (_, inputs) => inputs.includes(frame))
            retireTraces(frame)
        },
        beforeSample(frame, present) {
            const at = causalTime(root)
            for (const trace of frame.carriedPlots ?? []) trace.cut(at)
            if (present !== frame.present) frame._attachedSince = at
        },
        wake(frame, from) {
            ambientChanged = true
            timeline.commit()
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
        if (redraw?.kind === 'place') revisions.offer(redraw.spec, change.value, change.id)
        else if (redraw) publishMark(redraw, change.value, change.id)
    })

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



    function earliestObservation(H) {
        if (!Number.isFinite(H) || H < 0) return null
        if (ambientChanged || pump.landings.size || pendingAcceptedWork(pump)) return null
        let floor = time.floor
        for (const frame of registry.values()) {
            if (!betweenInstants(frame) || unsettledFrame(frame, root, H, pump)) return null
            if (frame.channel.length > 0) return null
            if (frame.sheet.pending && Object.values(frame.sheet.pending).some(Boolean)) return null
            if (Number.isFinite(frame.logicalBirth) && frame.logicalBirth > floor) floor = frame.logicalBirth
            if (Number.isFinite(frame.lastEventAt) && frame.lastEventAt > floor) floor = frame.lastEventAt
            const flow = frame.inFlight
            if (flow) {
                if (!Number.isFinite(flow.t0) || !Number.isFinite(flow.t1)) return null
                if (flow.kind === 'curve' && flow.pureSampler !== true) return null
                if (flow.t0 > floor) floor = flow.t0
            }
            if (frame.papers?.size) {
                for (const trace of frame.papers) {
                    if (Number.isFinite(trace.through) && trace.through > floor) floor = trace.through
                }
            }
        }
        return floor <= H ? floor : null
    }

    const invoke = createInvoker(registry,
        (frame, audience) => turnRoute(frame, registry, audience),
        (frame, route) => stepOnce(frame, route, pump))
    const turns = createTurnOrder(root, execution, () => driveBlocked(pump), invoke)
    function serveTurn(turn, act) {
        scheduleChanged()
        if (timeline.step(turn.at)) root._obsEpoch++
        timeline.commit(turn.at)
        const previousTurn = root._turn
        root._turn = turn
        try {
            if (turn.lands) {
                const notices = []
                for (const frame of registry.values()) {
                    const flow = frame.inFlight
                    if (!flow || flow.t1 > turn.at || !execution.permits(flow.owner ?? frame)) continue
                    if (!carriers.onChunkClosed(frame, flow, notices) && frame.inFlight === flow) closeFlow(frame, pump)
                }
                publishConsequences(root, notices)
                if (revisions.queued) {
                    notifyAccepted(root)
                    return false
                }
            }
            withPlayhead(root, turn.at, act)
            return true
        } finally {
            root._turn = previousTurn
        }
    }

    const scheduler = {
        root,
        ambients,
        readAcceptedTrace: evidence.read,
        onAcceptedTrace: (path, fn) => evidence.subscribe(path, trace => deliver(() => fn(trace))),
        channel: root.channel,
        registry: registryView(registry),

        defer(input) {
            if (root.notifyingCommit) return () => false
            return release(execution.defer(input))
        },
        stock,

        get resumeAt() { return root.resumeAt },
        set resumeAt(v) { if (!root.notifyingCommit) root.resumeAt = v },

        get done() { return root._done === true && !revisions.queued && !readouts.interrupted && !readouts.resuming },
        get resolutionPaused() { return readouts.interrupted },
        get resolutionDue() { return pendingAcceptedWork(pump) ? time.current : Infinity },

        watchResolution(sites, arm, hit) {
            return readouts.watchResolution(sites, (source, site) => {
                const ctx = registry.get(source)
                const state = ctx?.batch ?? ctx?.actorState
                const owner = state?.breakOwner ?? state
                if (owner?.breakRequest !== arm || !takeBreakpoint(owner, site.span.line)) return false
                owner.walkSteps++
                hit(breakpointEvent(ctx, {
                    arm, line: site.span.line, nodeType: site.type,
                    span: state.sourceAdmission?.spanTable.get(site),
                }, causalTime(root), pump))
                return true
            })
        },

        set done(v) {
            if (!root.notifyingCommit && !stage.hasOwner()) writeDone(v)
        },

        get end() { return this.done ? root.end : null },
        commandCount: 0,
        get time() { return time },
        get lastTickTime() { return time.horizon },
        set lastTickTime(v) {
            if (!root.notifyingCommit && !stage.hasOwner()) timeline.authorize(v)
        },

        sliceFor(ms) { deadline = ms == null ? null : clock() + ms },

        withSlice(ms, drive) {
            const callerDeadline = deadline
            deadline = ms == null ? null : clock() + ms
            try { return drive(pump.outOfTime) } finally { deadline = callerDeadline }
        },

        get building() { return this._building === true },
        get waitProof() { return waitProof },
        get timeYield() { return pump.timeYield },

        get held() { return pump.held },
        set held(next) { if (!root.notifyingCommit && !stage.hasOwner()) writeHeld(next) },
        withDrivePermit(fn) {
            const prev = pump.drivePermit
            pump.drivePermit = true
            try { return fn() } finally { pump.drivePermit = prev }
        },
        get atCut() { return !ambientChanged && atCut(root) },
        get observationFloor() { return time.floor },

        isSettledThrough(H) { return !ambientChanged && settledThrough(registry, root, H, pump, waitProof?.until) },
        settledIntervalThrough(H) {
            const from = earliestObservation(H)
            return from == null ? null : Object.freeze({ from, to: H })
        },
        admitObservation(at, horizon) {
            if (root.notifyingCommit || root._turn) return null
            return timeline.admit(at, horizon)
        },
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
            const at = t === undefined ? time.current : t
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
            if (time.current !== basis.landedT) return basisVerdict(true, false, 'playhead-moved')
            return Object.freeze({ valid: true, sameInterval: true, atCurrentInstant: true, reason: null })
        },
        launchFlow(flowOrGroup) {
            const members = flowOrGroup?.kind === 'coupled' ? flowOrGroup.members : [flowOrGroup]
            for (const member of members) {
                if (!isLiveBeing(member?.target, registry)) {
                    throw new Error('launchFlow requires live target beings in this scheduler')
                }
                if (poseOwnedExternally(member.target, carriers))
                    throw new Error('unbind the carrier before replacing its flow')
            }
            for (const member of members) {
                if (member.target.inFlight) cancelFrameFlows(member.target)
            }
            for (const member of members) {
                activateFlowMember(pump, member)
            }
            pump.wake()
            writeDone(false)
            return flowOrGroup
        },
        splitFlow(frame, tSplit) {
            return poseOwnedExternally(frame, carriers) ? null : landFlow(frame, tSplit)
        },
        cutEpochAt(frame, t, opts = null) {
            return cutEpochOnFrame(frame, t, pump, { continue: opts?.continue !== false })
        },
        projectDisplayAt(t = time.current, previous = null) {
            const plan = planMarks(readouts, root)
            return withPlayhead(root, t, () => projectMarks(readouts, plan, t, previous))
        },

        get motionRevision() { return root._motionRevision },
        get continuationRevision() { return root._continuationRevision ?? 0 },
        get spatialRevision() { return root._spatialRevision },
        get displayRevision() { return root._displayRevision },

        laws: port(laws, ['version', 'ownerOf', 'lawAt', 'count', 'active'], [
            'apply', 'applyAll', 'replaceAll', 'edit', 'retract', 'retractScope', 'retractIdentities', 'retractIdentity', 'clear',
        ]),
        get contradictionGuides() {
            return [...(root._attempts?.values() ?? [])].flatMap((a) => a.kind === 'contradiction' ? a.guides : [])
        },
        readPlace(path, property, ownerKey = 'host') {
            const owner = root.children.get(ownerKey)
            const frame = frameAt(root, path)
            if (!owner || !frame || (path.length > 0 && path[0] !== ownerKey)) return { kind: 'missing' }
            try { return { kind: 'value', value: withPlayhead(root, time.current, () => resolveProperty(frame, property, null, owner, { ground: true })) } }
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
                const value = withPlayhead(root, time.current, () => bindings.readOwn(owner, name))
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
            const listen = receipt => fn(receipt)
            root._acceptedWatchers.add(listen)
            return () => root._acceptedWatchers.delete(listen)
        },

        readouts: port(readouts, [
            'size', 'generation', 'readsink', 'framesOf', 'preflight', 'dependsOnFrame', 'readsAny', 'revisionOrder',
            'drivesOf', 'producedFrames', 'hasDriven', 'isDriven', 'drivenSources', 'producerKeys',
            'projectionOf', 'drivenAnswer', 'drivesForSource', 'value', 'sample', 'accepts',
            'stats', 'hasPending', 'hasWork', 'deferredScopes', 'list',
        ], ['register', 'produces', 'recompute']),
        inspectPlacement(target) {
            if (!target || !liveIn(registry, target)) return { kind: 'missing' }
            if (target.error || !target.done || target.inFlight || !poseScopeSettled([target], pump))
                return { kind: 'unsettled' }
            return snapshotFact({ kind: 'placement', id: target.id, accepted: frameWorldTransform(target).position,
                carried: poseOwnedExternally(target, carriers), revisions: placementRevisions(target, pump, lawWorld) })
        },
        handHome(frame) { return SE3.clone(hands.home(frame)) },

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

            if (!frame.done || frame.inFlight || subtreeUnsettled(frame)) return { kind: 'busy' }

            if (!isMotionDestination(frame, registry) || handWitness(frame, laws.active())) return { kind: 'unresolved' }

            if (heldFrame(frame) || awaitingPlacement(frame, pump)) return { kind: 'refuse', ink: execOpts.refusalStroke === 'continue' ? 'continue' : 'break' }
            if (revision !== root._motionRevision) return { kind: 'stale' }
            const startLawsVersion = laws.version
            const startConfigRevision = root._configurationRevision
            const worldDrifted = () => revision !== root._motionRevision ||
                laws.version !== startLawsVersion ||
                root._configurationRevision !== startConfigRevision

            const attempt = motionAttempt(frame, frame, {
                command: 'hand', from: frame.transform.deref(), requested, frame, ref, reset: intent?.reset === true })

            if (usesDefaultMotion(pump) && !exposed(frame)) return { kind: 'unresolved' }
            const reply = usesDefaultMotion(pump)
                ? { kind: 'accept', pose: requested, component: [] }
                : pump.admission.hand(attempt)
            if (worldDrifted()) return { kind: 'stale' }
            const offered = normalizeDeclared(refuseMalformedProposal(reply, attempt), attempt)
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
            const check = checkHand(attempt, effectiveLaws, overrides, pump, root)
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
            const handPlan = ref == null ? hands.acceptance(attempt.request, verdict,
                attempt.handScope?.(effectiveLaws) ?? effectiveLaws, attempt.locus, attempt.joint, attempt.fold) : null
            const offeredWorld = SE3.isValid(requested) ? expressPose(frame, ref, requested) : null
            const wish = offeredWorld ? [...offeredWorld.position] : null
            const before = members.map(({ frame }) => [...frameWorldTransform(frame).position])
            const drag = intent?.drag === true && usesDefaultMotion(pump)
            const visits = attempt.request.reset || liveCert.touched || construction.touched
            if (attempt.locus || drag || visits) {
                attempt.readings = passageReadings(targets.keys(), pump)
                if (attempt.readings.length || members.some(m => m.frame.plots?.size || m.frame.carriedPlots?.size)) {
                    const end = SE3.apply(worldTransform(frame), verdict.pose.position)
                    attempt.passage = visits ? observedVisits(attempt, verdict)
                        : handPassage(attempt, members, before, end, drag ? intent : null,
                            attempt.fold && members.map(m => SE3.apply(worldTransform(m.frame), m.pose.position)))
                            ?? (drag ? observedStep(attempt, verdict, pump, lawWorld) : null)
                }
            }
            if (worldDrifted()) return { kind: 'stale' }
            if (liveCert.replacements.length && !liveCert.replacements.every(([oldLaw]) =>
                oldLaw.expression.live.current() && laws.lawAt(oldLaw.address) === oldLaw)) {
                return { kind: 'stale', message: 'a live affine ratio is no longer current' }
            }
            attempt.remember = handPlan?.install
            const install = liveCert.replacements.length ? () => {
                if (!laws.replaceAll(liveCert.replacements)) throw new Error('live affine law changed during commit')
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
            return { ...verdict, pose: SE3.clone(verdict.pose),
                component: verdict.component.map(entry => ({ ...entry, pose: SE3.clone(entry.pose) })) }
        },

        offerChoices(seat, capsule) {
            if (!liveIn(registry, seat) || seat === root) return { kind: 'stale' }

            if (seat.parent !== root) return { kind: 'unsupported', message: 'only a registered top seat is offered' }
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
            const displayName = forkSpec.name || key
            forkSpec = { ...forkSpec, sourceAdmission: sourceAdmission(forkSpec.code.ast, forkSpec.source) }
            const { generator, deps, mailbox, batch, relationshipBatch } = createChildGenerator(forkSpec, createDeps, execOpts)
            const seed = seedOf(forkSpec)
            const child = createFrame(displayName, generator, {
                ...frameOpts,
                parent: root,
                origin: forkSpec.origin ?? SE3.identity(),
                transform: forkSpec.env?.transform,
            })

            if (existing) {
                if (typeof beforeReplace === 'function') beforeReplace(existing)
                if (root.children.get(key) !== existing) return null
                root.children.delete(key)
                bumpTree(root)
                retireFrames([existing], pump)
                stage.notifySeatChange()
            }

            if (root.children.has(key)) return null
            if (offered !== undefined) hands.offerAt(key, offered)
            child.logicalBirth = fresh ? 0 : time.current
            attachMeta(child, null, stock)
            child.seed = seed
            if (execOpts.trialBudget && forkSpec.closed === true) {
                child.closed = true
                child.profile = forkSpec.profile
                captureQuestionView(root, forkSpec, child)
            }
            orderExecution(root, child)
            root.children.set(key, child)
            bumpTree(root)
            stage.notifySeatChange()
            wireChild(child, deps, mailbox, registry, forkSpec.code, batch, relationshipBatch, pump)

            if (!deferStart) {
                const turn = turns.at(child.logicalBirth)
                serveTurn(turn, () => turns.visit(turn, child))
            }
            if (hands.size && allDone(child)) hands.prune(child)
            writeDone(false)
            return child
        },

        removeChild(key) {
            const child = root.children.get(key)
            if (!child) return
            hands.forget(child)
            root.children.delete(key)
            bumpTree(root)
            retireFrames([child], pump)
            stage.notifySeatChange()
            checkDone()
        },

        installationsOf: pump.installations.of,
        retireInstallation: pump.installations.at,
        retireOccupant: pump.installations.withdraw,

        get errors() {
            const errs = []
            for (const ctx of registry.reporting()) {
                const id = ctx.id
                if (ctx.error) errs.push({ ambientId: id, name: ctx.name, address: addrOf(ctx), ...ctx.error })

                for (const said of ctx.notices ?? []) {
                    errs.push({ ambientId: id, name: ctx.name, address: addrOf(ctx), ...said })
                }
            }
            return errs
        },

        tick(now, eligible) {
            if (driveBlocked(pump) || root.notifyingCommit || !Number.isFinite(now)) return false
            now = Math.max(time.current, now)
            timeline.authorize(now)
            pump.timeYield = null
            const limit = Number.isFinite(eligible) ? Math.min(eligible, now) : now
            timeline.reopen()
            const pendingWork = root._acceptedWatchers?.size > 0 && pendingAcceptedWork(pump)
            if (ambientChanged || readouts.resuming) {
                ambientChanged = false
                const input = worldFlow(root)?.experience
                if (input) input.respond(() => causalRecompute(root))
                else causalRecompute(root)
            }
            readouts.drain()
            const notifySettled = () => {
                if (pendingWork && !pendingAcceptedWork(pump)) notifyAccepted(root)
            }

            if (revisions.drain(limit)) return true
            if (!revisions.queued && pump.landings.size) finishLandings(pump.landings)

            if (this.done) {
                if (!root._finished) checkDone()
                if (this.done) {
                    timeline.acknowledge(limit, idle)
                    notifySettled()
                    return false
                }
            }


            const turn = turns.next(limit)
            const frontier = turn.at
            if (revisions.precedes(frontier)) return true
            if (frontier === Infinity) {
                timeline.acknowledge(limit, idle)
                if (root._readouts?.size > 0 && owesComparison(root)) {
                    causalRecompute(root)
                }
                const commands = checkDone()
                if (this.done) this.commandCount = commands
                notifySettled()
                return revisions.queued
            }

            const acted = serveTurn(turn, () => {
                turns.visit(turn)
                if (!turn.stop) causalRecompute(root)
            })
            if (!acted) return true
            enforceResidency(registry, clock, stock)

            this._building = !!turn.stop

            const commands = checkDone()
            if (this.done) {
                hands.prune()
                this.commandCount = commands
            }

            notifyAccepted(root)
            if (!stage.hasOwner()) acknowledge(limit)
            return turn.lands || !!turn.produced || revisions.queued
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
            if (!liveIn(registry, frame) || (owner && !liveIn(registry, owner))) return 'not-live'
            if (!isBeing(frame)) return 'not-being'
            if (frame.inFlight) return 'in-flight'
            if (!frame.done) return 'not-settled'
            return null
        },
        poseOf: frame => frame.transform.deref(),
        now: () => time.current,
        bindBasis(frame) {
            const pose = frame.transform.deref(), motion = root._motionRevision, version = laws.version
            return () => frame.transform.deref() === pose && motion === root._motionRevision && version === laws.version
        },
        prepareFlow(flow, frame, owner, start, end) {
            if (flow.target !== frame || flow.owner !== owner || flow.group || flow.suspendOwner !== false ||
                flow.t0 !== start || flow.t1 !== end || !flow.pureSampler) throw new Error('invalid carrier flow')
            const state = readFlowState(flow, start)
            if (!state || state.t !== start) throw new Error('invalid initial phase')
            return state
        },
        preparePrefix(flow, reading) {
            return flow.draw || flow.target.plots?.size || (flow.owner?.batch ?? flow.owner?.actorState)?.cueLedger
                ? flowPolyline(flow, reading.t, undefined, reading.position) : null
        },
        publishControl: control => ghosts.add(control),
        certifyChanges: changes => carrierConflict(changes, pump, lawWorld),
        judgeTransition: carrierTransition,
        obligationsChanged: commitChange,
        installFlows(changes, publish, notices) {
            const deferred = notices ?? []
            const replacing = !!changes[0].reading
            for (const { prior, next, start, reading, points } of changes) {
                const { frame, flow } = next
                if (prior) {
                    commitFlowKnot(frame, reading?.t ?? prior.flow.t1, replacing, pump, {
                        successor: flow, state: reading, points, deferNotify: deferred, cohort: replacing,
                    })
                } else {
                    activateFlowMember(pump, flow, start, deferred)
                }
            }
            if (replacing) commitMotion(root)
            const ids = publish()
            if (!notices) {
                pump.wake()
                publishConsequences(root, deferred, null, replacing ? changes.map(({ next }) => next.frameId) : null)
            }
            return ids
        },
        stop: (frame, flow, cancel) => {
            if (frame.inFlight !== flow) return
            const t = time.current
            if (!cancel && Number.isFinite(t) && t >= flow.t0) landFlow(frame, t)
            else cancelFrameFlows(frame)
        },
        peek: (frame, t) => scheduler.peekReading(frame, t),
        validateBasis: basis => scheduler.validateReadingBasis(basis),
    })
    carriers = createCarrierStore({ host: carrierHost, onRemove: commitChange })
    pump.carriers = carriers
    const placementWorld = { readouts, registry, laws, hands, poses, carriers, frameOpts: { geometry } }
    const revisions = pump.revisions = createRevisions(root, placementWorld, {
        execution, native: worldMethods.native,
        publish: (revision, move, trace, run) => redrawDerivedLaw(revision, pump, move, trace, run),
    })
    pump.ghosts = ghosts
    scheduler.carriers = Object.freeze({
        bind: command(carriers.bind, peekRefusal('busy')),
        unbind: command(frame => carriers.unbind(frame)),
        has: carriers.has,
        hasStandingBalance: carriers.hasStandingBalance,
        witness: carriers.witness,
        admitIntervention: command(carriers.admitIntervention, peekRefusal('busy')),
        admitInterventions: command(carriers.admitInterventions, peekRefusal('busy')),
        keep: command(carriers.keep, peekRefusal('busy')),
        release: command(carriers.release),
    })
    const { batch, retireSubjects, ...shelf } = ghosts
    scheduler.ghosts = Object.freeze({
        ...shelf,
        get size() { return ghosts.size },
        get ungroupedSize() { return ghosts.ungroupedSize },
        get revision() { return ghosts.revision },
    })
    scheduler.bindings = Object.freeze({
        has: (frame, name) => bindings.has(frame, name),
        readoutId: (frame, name) => bindings.readoutId(frame, name),
        raw: (frame, name) => bindings.raw(frame, name),
        bindStatic: command((frame, name, value) => {
            if (!liveIn(registry, frame)) return false
            const token = bindings.bindStatic(frame, name, value)
            causalRecompute(root, { token })
            return true
        }),
    })

    function nextWait() {
        let next = Infinity
        for (const frame of registry.values()) {
            if (frame.inFlight || frame.midInstant || frame.suspension || frame.compareOwed) return null
            if (frame.done) continue
            const due = dueAt(frame)
            if (!(due > time.current)) return null
            next = Math.min(next, due)
        }
        return Number.isFinite(next) ? Object.freeze({ until: next }) : null
    }
    function idle() {
        return !ambientChanged && !pendingAcceptedWork(pump)
    }
    function acknowledge(limit) {
        if (driveBlocked(pump) || root.notifyingCommit) return false
        return timeline.acknowledge(limit, scheduler.isSettledThrough)
    }
    stage = attachStage(scheduler, {
        advanceWait(to) {
            if (driveBlocked(pump) || root.notifyingCommit || root._turn || scheduler.done ||
                scheduler.building || pump.timeYield || pump.landings.size || !idle() || readouts.hasPending() ||
                time.current !== time.horizon || !Number.isFinite(to) || to <= time.current) return false

            if (registry.hasPendingPaper) return false
            const checked = waitProof ? 0 : registry.size
            waitProof ??= nextWait()
            if (!waitProof || to >= waitProof.until) return false
            const from = time.current
            timeline.authorize(to)
            timeline.acknowledge(to, idle)
            worldFlow(root)?.experience?.waitClock(from, to, waitProof.until, checked)
            return true
        },
        setHorizon(t) {
            return !root.notifyingCommit && timeline.authorize(t)
        },
        setHeld(next) {
            if (root.notifyingCommit) return false
            writeHeld(next)
            return true
        },
        wake() {
            if (root.notifyingCommit) return false
            writeDone(false)
            return true
        },
        acknowledge,
        pendingPaper: () => root.notifyingCommit ? [] : registry.pendingPaper(),
        takeSheet: sheet => root.notifyingCommit ? null : Sheet.take(sheet),
        reset: command(() => {
            writeHeld(false)
            writeDone(false)
            timeline.reset()
            for (const child of root.children.values()) {
                if (child.resumeAt === 0 && !atRest(child) && betweenInstants(child)) child.logicalBirth = 0
            }
            return true
        }),
        onRelease(ownerless) {
            afterDelivery(() => {
                if (ownerless()) writeHeld(false)
            })
        },
    })
    scheduler.readouts.connections = limit => readouts.connections(limit, registry)
    scheduler.readouts.watch = fn => readouts.watch(change => deliver(() => fn(change)))
    scheduler.readouts.onRelease = fn => readouts.onRelease(source => deliver(() => fn(source)))
    scheduler.readouts.release = command(source => releaseRunReadouts(readouts, source))
    scheduler.readouts.retire = command((source, key) => {
        const drive = readouts.drivesOf(source, key)
        if (drive) retractMark(drive)
        return readouts.retire(source, key)
    })
    scheduler.readouts.drain = command(() => {
        const changes = readouts.drain()
        if (changes.length) causalRecompute(root)
        return changes
    }, Object.freeze([]))
    for (const name of ['hotSwapChild', 'removeChild']) scheduler[name] = seat(scheduler[name].bind(scheduler))
    for (const name of ['requestMotion', 'offerChoices', 'offerAt']) {
        scheduler[name] = command(scheduler[name].bind(scheduler), Object.freeze({ kind: 'busy', message: 'publication in flight' }))
    }
    const request = scheduler.requestMotion
    scheduler.requestMotion = (...args) => {
        const trace = worldFlow(root)
        const id = trace?.request(root._motionRevision)
        const result = trace ? trace.duringRequest(id, () => request(...args)) : request(...args)
        trace?.reply(id, result.kind, root._motionRevision)
        return result
    }
    for (const name of ['tick', 'launchFlow', 'splitFlow', 'cutEpochAt', 'retireOccupant', 'retireInstallation']) {
        scheduler[name] = command(scheduler[name].bind(scheduler))
    }
    if (execOpts.trialBudget && opts.trialPlaces) transition(() => {
        for (const [key, pose] of opts.trialPlaces) seatPlace(root, key, pump, pose.origin, pose.transform)
    })
    return scheduler
}

export function* metaRoot() { return 0 }

export {
    createFrame, visitPostOrder, terminateAmbient, allDone, worldTransform, frameWorldTransform,
    findReferenceFrame, resolveBinding, localPoseAt, sumCounts, frameAddress,
    committedPose, hasFlyingAncestor, inkBasisOf, inkWorldTransform, ancestorMovedDuring, basisAt}
