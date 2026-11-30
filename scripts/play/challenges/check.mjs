import { AUTHORED, bindWorld } from '../../../assets/js/turtling/laws/authored.js'
import { finite3 } from '../../../assets/js/turtling/laws/vec3.js'
import { snapshotFact } from '../../../assets/js/turtling/observation.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'

// The caller binds role identities once per round. Never resolve them by name again.
export function captureCut(scheduler, roles) {
    const instant = scheduler.lastTickTime, revision = scheduler.motionRevision
    if (!scheduler.isSettledThrough(instant)) return { status: 'unknown', reason: 'the figure has not settled' }
    const points = []
    for (const [role, frame] of Object.entries(roles)) {
        if (!frame || scheduler.registry.get(frame.id) !== frame || frame.error || frame.unresolved) {
            return { status: 'unknown', reason: `${role} is missing, retired, or unresolved` }
        }
        const position = frameWorldTransform(frame).position
        if (!finite3(position)) return { status: 'unknown', reason: `${role} has no finite position` }
        points.push({ role, id: frame.id, position })
    }
    return snapshotFact({ status: 'captured', instant, revision, points })
}

export function measureAtCut(cut, law) {
    if (cut.status !== 'captured') return cut
    const points = new Map(cut.points.map(point => [point.id, point]))
    const ctx = bindWorld(id => points.get(id), { live: point => point, placement: () => null })
    const result = AUTHORED[law?.feature]?.measure?.(law, ctx)
    if (result?.status === 'valid') return { status: 'holds' }
    if (result?.status === 'violation') return { status: 'misses', residual: result.residual }
    return { status: 'unknown', reason: result?.reason ?? 'this rule cannot be measured at this cut' }
}
