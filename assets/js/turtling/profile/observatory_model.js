import { topology } from './observatory_topology.js'
export { references, route, recurrences } from './relations.js'
const cap = 256
const list = ids => Array.isArray(ids) ? ids.slice(0, cap).map(id => 'f' + id) : []

export function inventory(turtle) {
    const s = turtle.scheduler
    if (!s) return null
    const frames = []
    for (const [id, f] of s.registry) {
        if (frames.length === cap) break
        const local = f.transform?.deref?.()
        frames.push({
            id: 'f' + id, name: String(f.name ?? '').slice(0, 100),
            parent: f.parent ? 'f' + f.parent.id : null, anchored: !!f.origin,
            run: f.runIncarnation, birth: f.logicalBirth,
            state: f.error ? 'error' : f.inFlight ? 'moving' : f.done ? 'settled' : 'active',
            driven: !!s.readouts?.isDriven(f), local: local?.position?.slice(0, 3),
        })
    }
    const rules = s.laws?.active() ?? []
    const laws = rules.slice(0, cap).map(law => ({
        line: law.owner?.line, feature: law.feature, axis: law.axis, op: law.expression?.op,
        endpoints: list(law.endpoints), sources: list(law.sourceIds),
        scope: law.scope == null ? null : 'f' + law.scope,
    }))
    return {
        topology: topology(s, cap),
        time: s.lastTickTime, revision: s.motionRevision, spatial: s.spatialRevision, display: s.displayRevision,
        frame: turtle._frameSeq, frameCount: s.registry.size, lawCount: rules.length, frames, laws,
        readouts: s.readouts?.stats(), resources: { ...turtle.stage?.renderer?.info?.memory },
    }
}

export function eventLabel(e) {
    const stage = e.stage === 'stage' ? e.name?.replace(/Ms$/, '') ?? e.stage : e.stage
    if (stage === 'cadence') return 'cadence · ' + (e.reasons?.join('+') || e.status)
    const detail = e.work ? e.work + (e.changed ? ' Δ' : ' =') + (e.selection ? ' · ' + e.selection : '')
        : e.stage === 'plan' ? (e.required ?? e.steps) + ' of ' + e.steps + ' steps required' +
            (e.unsupported?.length ? ' · unsupported ' + e.unsupported.join(' ') : '')
        : e.stage === 'record' ? e.origin + ' · ' + e.rows + ' rows'
        : e.stage === 'follow' ? e.inspected + ' inspected'
        : e.stage === 'invalidate' ? e.affected + '/' + e.total
        : e.stage === 'deny' ? e.feature + (e.line ? ' · L' + e.line : '')
        : e.key ?? e.outcome ?? e.status ?? e.kind ?? e.path
    return [stage, detail].filter(Boolean).join(' · ')
}

export function profile(events) {
    const stages = new Map(), gestures = new Map()
    let projections = 0, offers = 0, submissions = 0, refusals = 0
    for (const e of events) {
        if (e.lane === 'world' && e.stage === 'project') projections++
        if (isRefusal(e)) refusals++
        const stage = e.lane + ' / ' + (e.stage === 'stage' ? e.name : e.stage)
        stages.set(stage, (stages.get(stage) ?? 0) + 1)
        if (e.lane !== 'hand' || e.hand == null) continue
        if (!gestures.has(e.hand)) gestures.set(e.hand, { id: e.hand })
        const g = gestures.get(e.hand)
        if (e.stage === 'begin') g.kind = e.kind
        if (e.stage === 'finish') {
            g.outcome = e.outcome
            g.compute = e.computeMs
        }
        const { from, to, about } = e.roles ?? {}
        if (to?.offer != null) {
            offers++
            g.offer = to.offer
            g.publish = e.publishMs
            g.submit = undefined
            g.paint = undefined
        }
        if (g.offer != null && from?.offer === g.offer) {
            g.paint = to?.paint
            g.submit = undefined
        }
        if (about?.offer != null && from?.paint != null && e.submitMs != null) {
            submissions++
            if (about.offer === g.offer && from.paint === g.paint) g.submit = e.submitMs
        }
    }
    return {
        stages, gestures: [...gestures.values()].reverse(),
        projections, offers, submissions, refusals,
    }
}

export function isRefusal(e) {
    if (e.stage === 'passage-plan' && e.status === 'unsupported') return false
    if (e.stage === 'answer' && e.lane === 'world') return e.status != null && e.status !== 'ready'
    if (e.stage === 'interrupted' || e.stage === 'seek' && e.status === 'interrupted') return true
    return e.stage === 'deny' || ['fault', 'stale', 'busy', 'refuse', 'refused', 'unavailable', 'unsupported', 'changed',
        'invalid', 'violation', 'cannot-measure', 'unresolved', 'rejected', 'contradiction', 'obstructed', 'relation'].includes(e.status)
}
