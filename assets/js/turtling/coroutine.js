import { report } from './report.js'
import { worldFlow } from './profile/world_flow.js'

const SUSPENSIONS = {
    breath:    { owns: false, unwinds: true },
    credit:    { owns: true,  unwinds: true },
    residency: { owns: true,  unwinds: true },
    dataflow:  { owns: true,  unwinds: false },
    mail:      { owns: false, unwinds: false },
    presence:  { owns: false, unwinds: false },
    admission: { owns: true,  unwinds: true },
    breakpoint:{ owns: true,  unwinds: true },
}

export function wakeRoot(root) {
    root._finished = false
    root._done = false
}
export function suspend(frame, kind, parts) {
    if (!SUSPENSIONS[kind]) throw new Error(`Unknown suspension: ${kind}`)
    const prior = frame.suspension
    if (kind === 'dataflow' && prior?.kind === kind && prior.on === parts?.on && prior.ref === parts?.ref) return
    clearSuspension(frame)
    frame.suspension = { kind, owed: null, ...parts }
    if (kind === 'dataflow') worldFlow(frame._root)?.dataflow(frame, 'blocked')
    if (frame.profile === 'derived') frame._constructionWitnessed = true
}

export function clearSuspension(frame) {
    if (frame.suspension?.kind === 'dataflow') worldFlow(frame._root)?.dataflow(frame, 'cleared')
    if (frame.suspension?.owed) frame._root?._owingPaper?.delete(frame)
    frame.suspension?.cancel?.()
    frame.suspension = null
}

export function openInstant(frame) { frame.midInstant = true }
export function closeInstant(frame) { frame.midInstant = false }

export const ownsInstant = frame => frame.midInstant === true || SUSPENSIONS[frame.suspension?.kind]?.owns === true
export const unwinds = frame => SUSPENSIONS[frame.suspension?.kind]?.unwinds === true
export const dataflowTarget = frame => frame.suspension?.kind === 'dataflow' ? frame.suspension.on : null

export const atRest = frame => frame.done ||
    frame.suspension?.kind === 'mail' ||
    (frame.suspension?.kind === 'presence' && !frame.suspension.on.present)

export const betweenInstants = frame => atRest(frame) || !(frame.midInstant || frame.suspension)

export function parkBreath(frame) {
    if (frame.suspension?.owed || frame.suspension?.completion) return
    if (frame.suspension?.kind === 'breath') return
    suspend(frame, 'breath')
}

export function parkOwing(frame, cause, deposit) {
    suspend(frame, cause, { owed: deposit, since: null })
    if (frame._root) (frame._root._owingPaper ??= new Set()).add(frame)
}

export function clearSpentPark(frame) {
    if (frame.suspension?.kind === 'breath') clearSuspension(frame)
}

export function endRun(frame) {
    frame.observation = null
    frame.done = true
    frame.generator = null
    closeInstant(frame)
    clearSuspension(frame)
}

export function markConstructionFailure(frame) {
    if (frame?.profile === 'derived' && !frame._constructionHealthy && !frame._constructionWitnessed)
        frame._constructionUnavailable = true
}

function endIncomplete(frame) {
    if (frame.batch) {
        frame.commandCount += frame.batch.commandCount || 0
        frame.actorState = frame.batch
        frame.batch = null
    }
    endRun(frame)
    markConstructionFailure(frame)
    frame._root?._evidence?.cut(frame)
}

export function endUnresolved(frame, reason) {
    frame.unresolved = { reason }
    endIncomplete(frame)
    return { verdict: 'ended' }
}

export function failRun(frame, error) {
    frame.error = report({ kind: error.kind ?? 'walk', message: error.message, span: error.span })
    endIncomplete(frame)
    frame.channel.put({ type: 'error', ...frame.error, ambientId: frame.id })
    return { verdict: 'ended', produced: true }
}
