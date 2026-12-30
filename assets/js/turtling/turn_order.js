import { atRest } from './coroutine.js'
import { ownedFrames } from './frame.js'
import { visitPostOrder } from './frame_tree.js'
import { dueAt } from './play_time.js'

export function orderExecution(parent, child, prior = null) {
    child.executionOrder = prior?.executionOrder ??
        (parent.nextExecutionOrder = (parent.nextExecutionOrder ?? 0) + 1)
}

export function createTurnOrder(root, execution, blocked, invoke) {
    const open = new Map()

    function resume(turn) {
        const prior = open.get(turn.at)
        if (prior) {
            turn.writes = prior.writes
            turn.passed = prior.passed
        }
        return turn
    }

    function visit(turn, initial) {
        let deferred = false
        if (initial) invoke(turn, initial, true)
        else visitTurn(root, turn, frame => {
            if (turn.stop || turn.passed?.has(frame.generator)) return
            if (blocked()) turn.stop = true
            else if (atRest(frame)) passTurn(turn, frame)
            else if (dueAt(frame) <= turn.at) {
                if (execution.permits(frame)) invoke(turn, frame)
                else deferred = true
            }
        })
        if (turn.stop || ((initial || deferred) && open.has(turn.at))) open.set(turn.at, turn)
        else open.delete(turn.at)
    }

    function next(limit) {
        const unclaimed = open.size ? new Set(open.keys()) : null
        const turn = nextTurn(root, limit, execution, open, unclaimed)
        if (unclaimed) for (const at of unclaimed) open.delete(at)
        if (turn.fresh) open.delete(turn.at)
        return resume(turn)
    }

    return { next, at: at => resume({ at }), visit }
}

function nextTurn(root, limit, execution, open, unclaimed) {
    let wake = Infinity, unspent = Infinity, landing = Infinity, ordered = false
    function consider(frame) {
        for (const child of frame.children.values()) consider(child)
        if (frame.installations?.size) {
            ordered = true
            for (const { frame: child } of frame.installations.values()) consider(child)
        }
        if (frame.midInstant) ordered = true
        const { inFlight } = frame
        const resumeAt = dueAt(frame)
        if (!atRest(frame)) {
            unclaimed?.delete(resumeAt)
            if (resumeAt <= limit && resumeAt <= wake && execution.permits(frame)) {
                wake = resumeAt
                if (!open.get(resumeAt)?.passed?.has(frame.generator)) unspent = wake
            }
        }
        if (inFlight && inFlight.t1 < landing && inFlight.t1 <= limit &&
            execution.permits(inFlight.owner ?? frame)) landing = inFlight.t1
    }
    consider(root)
    const at = Math.min(wake, landing)
    return { at, lands: landing !== Infinity && landing <= wake, ordered, fresh: unspent > at && landing > at }
}

function hasPriority(frame) {
    if (frame.midInstant || frame.installations?.size) return true
    for (const child of frame.children.values()) if (hasPriority(child)) return true
    return false
}

function branch(frame) {
    const children = Array.from(ownedFrames(frame), branch)
    children.sort((a, b) => b.open - a.open ||
        (frame.installations?.size ? a.frame.executionOrder - b.frame.executionOrder : 0))
    return { frame, children, open: !!frame.midInstant || children.some(child => child.open) }
}


export function passTurn(turn, frame) {
    if (frame.generator && dueAt(frame) <= turn.at) (turn.passed ??= new WeakSet()).add(frame.generator)
}
function visitTurn(root, turn, act) {
    if (!(turn.lands ? hasPriority(root) : turn.ordered)) return visitPostOrder(root, act)
    function visit({ frame, children }) {
        for (const child of children) visit(child)
        act(frame)
    }
    visit(branch(root))
}
