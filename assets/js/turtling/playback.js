import { allDone } from './frame_tree.js'
import { servicedAt } from './play_time.js'

let LEASES = 0

const frameOf = (turtle, seat) => turtle?.scheduler?.root?.children?.get(seat) ?? null
const ownsFrame = (owner, frame) =>
    !!owner && owner.frame === frame && owner.run === frame.run

export const sameIncarnation = (a, b) => !!a && !!b && a.id === b.id && a.run === b.run

function walkPlay(frame, fn) {
    const stack = [frame]
    while (stack.length > 0) {
        const node = stack.pop()
        fn(node)
        for (const child of node.children.values()) stack.push(child)
        for (const record of node.installations?.values() ?? []) stack.push(record.frame)
    }
}

export function observationTime(turtle, view = turtle.compositor?.observation) {
    const time = view?.at ?? servicedAt(turtle.scheduler)
    return Number.isFinite(time) ? time : undefined
}

export function stageOf(turtle) {
    const scheduler = turtle?.scheduler
    return {
        alone: scheduler?.root?.children?.size === 1,
        end: scheduler?.end ?? null,
        done: (scheduler?.end ?? null) !== null,
        held: scheduler?.held === true,
        holdOwner: turtle?.compositor?.holdOwner ?? null,
    }
}

export function playOf(turtle, seat) {
    const scheduler = turtle?.scheduler
    const frame = frameOf(turtle, seat)
    if (!frame) return null
    const stage = stageOf(turtle)

    const quiescent = !scheduler.resolutionPaused && allDone(frame)
    let waited = false
    let fault = false
    let unresolved = false
    let maxEventAt = null
    let settledAt = null
    walkPlay(frame, (node) => {
        if (node.elapsedTime > 0 || node.awaitingFlow != null) waited = true
        if (quiescent && node.done && node.error) fault = true
        if (quiescent && node.done && node.unresolved) unresolved = true
        if (quiescent) {
            if (Number.isFinite(node.lastEventAt) && (maxEventAt == null || node.lastEventAt > maxEventAt)) {
                maxEventAt = node.lastEventAt
            }
            const nodeEnd = Number.isFinite(node.lastEventAt)
                ? node.lastEventAt
                : (Number.isFinite(node.resumeAt) ? node.resumeAt : null)
            if (nodeEnd != null && (settledAt == null || nodeEnd > settledAt)) settledAt = nodeEnd
        }
    })
    const birth = frame.logicalBirth ?? 0
    const naturalEndMs = quiescent && !fault && !unresolved && maxEventAt != null
        ? Math.max(0, maxEventAt - birth)
        : null
    const settledEndMs = quiescent && settledAt != null
        ? Math.max(0, settledAt - birth)
        : null
    const ms = settledEndMs ?? Math.max(0, (stage.end ?? scheduler.lastTickTime) - birth)
    const view = quiescent ? null : turtle.compositor?.observation
    const visibleMs = view ? Math.max(0, view.at - birth) : ms
    return {
        seat,
        id: frame.id,
        run: frame.run,
        lease: ownsFrame(stage.holdOwner, frame) ? stage.holdOwner.id : null,

        birthMs: birth,
        waited,
        step: (frame.batch ?? frame.actorState)?.walkSteps ?? 0,
        fault,
        ms, visibleMs, observation: view ?? null,
        naturalEndMs,
        alone: stage.alone,

        done: quiescent,
        phase: quiescent ? (fault ? 'fault' : 'finished')
            : stage.held ? 'paused' : 'running',
    }
}

export function seatOf(turtle, seat) {
    const frame = frameOf(turtle, seat)
    return frame ? { id: frame.id, run: frame.run } : null
}

export function currentPlay(turtle, play) {
    const frame = frameOf(turtle, play?.seat)
    if (!sameIncarnation(frame, play)) return false
    return turtle.scheduler.root.children.size === 1
}

export function holdPlay(turtle, play, standing = null, adopt = null) {
    const comp = turtle?.compositor
    const scheduler = turtle?.scheduler
    const frame = frameOf(turtle, play?.seat)
    if (!comp || !scheduler || !sameIncarnation(frame, play)) return null
    if (play.done || !play.alone || typeof comp.hold !== 'function') return null
    const witness = () => {
        if (standing && standing() !== true) return false
        const left = turtle.scheduler === scheduler && scheduler.root?.children
        return turtle.compositor === comp &&
            left?.size === 1 && left.get(play.seat) === frame &&
            frame.run === play.run && !scheduler.done
    }
    const token = { id: ++LEASES, seat: play.seat, frame, run: play.run, witness }
    return comp.hold(token, adopt) ? token.id : null
}

export function releasePlay(turtle, lease) {
    const comp = turtle?.compositor
    const owner = comp?.holdOwner
    if (!owner || typeof lease !== 'number' || owner.id !== lease) return false
    return comp.releaseHold(owner)
}

export function holdsPlay(turtle, lease) {
    const owner = turtle?.compositor?.holdOwner
    return !!owner && typeof lease === 'number' && owner.id === lease
}

export function foreignHold(turtle, lease) {
    const owner = turtle?.compositor?.holdOwner
    if (owner) return owner.id !== lease
    return turtle?.scheduler?.held === true
}
