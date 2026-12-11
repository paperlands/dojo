import { liveIn } from "./frame.js"
import { findReferenceFrame, worldTransform, frameWorldTransform } from "./frame_tree.js"
import { toLocalPose, toWorldPose } from "./localize.js"
import { SE3 } from "./se3.js"

function poseReference(frame, ref) {
    if (ref === 'parent') return frame.parent ? worldTransform(frame.parent) : SE3.identity()
    if (ref === 'own' || ref == null) return worldTransform(frame)
    const anchor = findReferenceFrame(frame, ref)
    return anchor ? frameWorldTransform(anchor) : null
}

export function expressPose(frame, ref, pose) {
    if (ref === 'world') return pose
    const base = poseReference(frame, ref)
    return base ? toWorldPose(base, pose) : null
}

function statePose(frame, ref, worldPose) {
    if (ref === 'world') return worldPose
    const base = poseReference(frame, ref)
    return base ? toLocalPose(base, worldPose) : null
}

export const isThenable = (v) =>
    v !== null && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function'

export function interpretReply(raw, refusalStroke) {
    if (raw === null || typeof raw !== 'object') {
        return { kind: 'fault', message: `motion responder returned ${raw === null ? 'null' : typeof raw}; expected a verdict object` }
    }
    if (raw.accepted === false) {
        return { kind: 'refuse', ink: refusalStroke === 'continue' ? 'continue' : 'break' }
    }
    if (raw.accepted !== true) {
        return { kind: 'fault', message: 'motion responder returned no boolean accepted verdict' }
    }
    if (!raw.transform || !Array.isArray(raw.transform.position)) {
        return { kind: 'fault', message: 'accepted motion reply has no transform.position' }
    }
    const component = raw.component === undefined ? [] : raw.component
    if (!Array.isArray(component)) {
        return { kind: 'fault', message: 'motion reply component is not a list' }
    }
    const members = []
    for (const member of component) {
        if (!member?.frame || !member.transform || !Array.isArray(member.transform.position)) {
            return { kind: 'fault', message: 'component member needs a frame and a transform.position' }
        }
        members.push({ frame: member.frame, pose: member.transform })
    }
    return { kind: 'accept', pose: raw.transform, component: members }
}

export function motionDestination(frame, registry) {
    if (frame?.installation !== true) return frame
    const receiver = frame.receiver
    return receiver && liveIn(registry, receiver) ? receiver : null
}

export function motionAttempt(writer, destination, request) {
    return { writer, destination, request: { ...request, frame: destination } }
}

export const requestShell = (attempt) => ({ ...attempt.request })

const candidateEntries = (verdict, attempt) =>
    [{ frame: attempt.destination, pose: verdict.pose }, ...verdict.component]

export const verdictEntries = (attempt, verdict) =>
    candidateEntries(verdict, attempt)
        .map(({ frame, pose }) => ({ frame, pose, stated: verdict.stated === true }))

function declaredCandidate(verdict, writer) {
    if (!verdict.stated || verdict.ref === 'own' || verdict.ref == null) return verdict
    const stated = (frame, own) => statePose(frame, verdict.ref, toWorldPose(worldTransform(frame), own))
    return {
        ...verdict,
        pose: stated(writer, verdict.pose),
        component: verdict.component.map((m) => ({ ...m, pose: stated(m.frame, m.pose) })),
    }
}

function certifyEdits(verdict, attempt, registry) {
    const seen = new Set()
    for (const { frame, pose } of candidateEntries(verdict, attempt)) {
        if (seen.has(frame) || !liveIn(registry, frame) || !SE3.isValid(pose)) {
            return { kind: 'fault', message: 'accepted motion has a duplicate, stale or invalid pose' }
        }
        seen.add(frame)
    }
    return verdict
}

function certifyRights(verdict, attempt, validate) {
    if (!validate) return verdict
    const entries = candidateEntries(verdict, attempt)
    try {
        if (validate({ request: requestShell(attempt), writer: attempt.writer, entries, entriesRef: attempt.request.ref ?? 'own' }) !== true) {
            return { kind: 'fault', message: 'motion responder proposed geometry that fails independent validation' }
        }
    } catch (error) {
        return { kind: 'fault', message: `motion validation failed: ${error.message}` }
    }
    return verdict
}

export function normalizeDeclared(verdict, attempt) {
    if (verdict.kind !== 'accept') return verdict
    verdict.ref = attempt.request?.ref ?? null
    verdict.stated = verdict.ref !== null
    if (verdict.stated && verdict.ref !== 'own') {
        let toOwn = null
        try {
            toOwn = (frame, pose) => {
                const world = expressPose(frame, verdict.ref, pose)
                if (!world) throw new Error(`no frame named '${verdict.ref}' to state a position against`)
                return toLocalPose(worldTransform(frame), world)
            }
            verdict.pose = toOwn(attempt.destination, verdict.pose)
            verdict.component = verdict.component.map((m) => ({ ...m, pose: toOwn(m.frame, m.pose) }))
        } catch (error) {
            return { kind: 'unresolved', message: error.message }
        }
    }
    return verdict
}

export function certifyFinal(verdict, attempt, registry, validate) {
    if (verdict.kind !== 'accept') return verdict
    const structural = certifyEdits(verdict, attempt, registry)
    if (structural.kind !== 'accept') return structural
    const rights = certifyRights(declaredCandidate(verdict, attempt.destination), attempt, validate)
    return rights.kind === 'accept' ? verdict : rights
}

export function refuseMalformedProposal(verdict, attempt) {
    if (verdict.kind !== 'accept') return verdict
    for (const { pose } of candidateEntries(verdict, attempt)) {
        if (!SE3.isValid(pose)) return { kind: 'fault', message: 'the proposed motion has a malformed pose' }
    }
    return verdict
}

export function checkMotion(verdict, attempt, registry, validate) {
    const admitted = refuseMalformedProposal(verdict, attempt)
    if (admitted.kind !== 'accept') return admitted
    const normalized = normalizeDeclared(admitted, attempt)
    if (normalized.kind !== 'accept') return normalized
    return certifyFinal(normalized, attempt, registry, validate)
}
