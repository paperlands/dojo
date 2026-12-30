import { ownsInstant } from './coroutine.js'
import { directedLocal, facingLinkOf } from './facing.js'
import { liveIn } from './frame.js'
import { metaRootFrame, worldTransform } from './frame_tree.js'
import { currentOccupant } from './installation.js'
import { brokenLaw, lawViolation } from './laws/verdict.js'
import { expressPose, verdictEntries } from './motion_cert.js'
import { mayAddressParticipant } from './participation.js'
import { identicalPose, SE3 } from './se3.js'

export function effectivePose(frame, birth, local, position, link) {
    const directed = link && directedLocal(frame, link, birth, local, position)
    return SE3.compose(birth, directed ?? local)
}

export function posedWorld(entries, head = null, facing = null) {
    const edits = new Map(entries.map(entry => [entry.frame, entry])), bases = new Map()
    const motion = f => {
        const edit = edits.get(f)
        return edit ? (edit.stated ? edit.motion : edit.pose) : f.transform.deref()
    }
    const link = f => f === head ? facing : facingLinkOf(f)
    const placement = f => {
        const edit = edits.get(f)
        if (edit?.stated) return edit.origin
        if (f.origin) return f.origin
        const parent = f.parent, local = motion(parent), aim = link(parent)
        return aim ? directedLocal(parent, aim, basis(parent), local, position) ?? local : local
    }
    const basis = f => {
        if (bases.has(f)) return bases.get(f)
        const pose = !f.parent ? SE3.identity() : f.parent.parent
            ? SE3.compose(basis(f.parent), placement(f)) : placement(f)
        bases.set(f, pose)
        return pose
    }
    const position = f => {
        const p = motion(f).position
        if (f.parent?.parent && p[0] === 0 && p[1] === 0 && p[2] === 0) {
            const point = SE3.apply(basis(f.parent), placement(f).position)
            if (!Object.is(point[0], -0) && !Object.is(point[1], -0) && !Object.is(point[2], -0)) return point
        }
        return SE3.apply(basis(f), p)
    }
    return {
        read: f => effectivePose(f, basis(f), motion(f), position, link(f)),
        position,
        transform: basis,
    }
}

export function readyForPacing(writer, destination, entries, registry) {
    if (writer.installation && !currentOccupant(writer.installationRecord, registry)) return false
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

export function checkProgram(attempt, verdict, overrides, registry, laws, world) {
    const current = brokenLaw(overrides, registry, laws, world)
    if (current.status !== 'valid' || !metaRootFrame(attempt.writer)._owingPaper?.size) return current
    return pendingConflict(attempt.writer, verdictEntries(attempt, verdict), overrides, laws.active(), registry) ?? current
}

function pendingConflict(writer, entries, seen, obligations, registry) {
    const owing = metaRootFrame(writer)._owingPaper
    if (!owing?.size) return null
    let pending
    for (const frame of owing) {
        if (frame.installation || seen.has(frame)) continue
        const pose = frame.batch?.transform
        if (pose && !identicalPose(pose, frame.transform.deref())) (pending ??= []).push({ frame, pose })
    }
    if (!pending) return null
    const rows = typeof obligations === 'function' ? obligations() : obligations
    return lawViolation(rows, null, registry, posedWorld([...entries, ...pending]))
}
export function prepareConfiguration(writer, entries, registry, obligations, travel) {
    if (writer.installation && !currentOccupant(writer.installationRecord, registry))
        return { kind: 'conflict', message: 'the installation no longer holds publication rights' }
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
    const stated = prepared.some(entry => entry.stated)
    if (stated && typeof obligations === 'function') obligations = obligations()
    if (!Array.isArray(obligations) && (stated || typeof obligations !== 'function'))
        return { kind: 'unsupported', message: 'publication needs retained obligations' }
    if (stated) {
        const rows = travel?.handScope?.(obligations) ?? obligations
        const check = lawViolation(rows, null, registry, posedWorld(prepared))
        if (check.status !== 'valid') return {
            kind: check.status === 'violation' ? 'refuse' : 'unsupported',
            message: check.status === 'violation' ? `the placement conflicts with the ${check.law.feature} law` : check.reason,
        }
    }
    const check = pendingConflict(writer, prepared, seen, obligations, registry)
    if (check && check.status !== 'valid') return { kind: 'conflict', message: 'a participating step is still being drawn' }
    return { prepared, frames: seen }
}

export function installPose(entry) {
    const { frame } = entry
    if (entry.handBase) {
        const base = SE3.snapshot(entry.handBase)
        frame.handBase = entry.handBase.fold ? Object.freeze({ ...base, fold: entry.handBase.fold }) : base
    }
    if (!entry.stated) {
        if (identicalPose(frame.transform.deref(), entry.pose)) return null
        return frame.transform.swapDeferred(() => entry.pose)
    }

    if (identicalPose(frame.origin, entry.origin)) return null
    frame.origin = entry.origin
    return frame.transform.swapDeferred(() => ({ ...entry.motion }))
}
