import { atRest } from '../coroutine.js'
import { causalTime, dueAt } from '../play_time.js'
import { worldFlow } from '../profile/world_flow.js'
import { raiseFailures } from '../publication.js'
import { pendingPlacements } from './replacement.js'
import { responseProducers, revisionInputs } from './verdict.js'

export function createRevisions(root, world, { execution, native, publish }) {
    root._derivedMoves = []
    const { readouts, frameOpts: { geometry } } = world

    function drain(limit) {
        const moves = root._derivedMoves
        if (!moves.length) return false
        root._derivedMoves = []
        const trace = worldFlow(root)
        const run = moves.length > 1 ? { root, native } : null
        const pending = new Set(moves.map(move => move.node))
        const handled = new Set(), failures = []
        let deferred = 0
        const prior = root._derivedMove
        geometry.pins = null
        try {
            const order = readouts.revisionOrder(pending, responseProducers(world),
                frame => !atRest(frame) && dueAt(frame) <= Math.min(limit, root._derivedMove.at) && execution.permits(frame))
            for (const move of moves) {
                if (handled.has(move.node)) {
                    trace?.decision(move, 'skip', 'handled')
                    continue
                }
                root._derivedMove = move
                try {
                    const revision = revisionInputs(move, world)
                    if (!revision) {
                        trace?.decision(move, 'skip', 'no-revision')
                        continue
                    }
                    const status = order(revision.nodes)
                    if (status === 'cycle') {
                        trace?.decision(move, 'skip', status)
                    } else if (status === 'wait') {
                        handled.add(move.node)
                        root._derivedMoves.push(move)
                        deferred++
                        trace?.decision(move, 'defer', status)
                    } else {
                        for (const node of revision.nodes) handled.add(node)
                        if (trace) trace.duringRevision(move, () => publish(revision, move, trace, run))
                        else publish(revision, move, trace, run)
                    }
                } catch (error) {
                    trace?.decision(move, 'interrupted', 'error')
                    failures.push(error)
                }
            }
        } finally {
            geometry.pins = null
            root._derivedMove = prior
        }
        raiseFailures(failures)
        return root._derivedMoves.length > 0 && deferred < moves.length
    }

    return {
        drain,
        get queued() { return root._derivedMoves.length > 0 },
        get busy() { return root._derivedMove != null || this.queued },
        precedes(instant) { return root._derivedMoves.some(move => move.at < instant) },
        offer(spec, raw, node) {
            const move = { spec, raw, node, at: causalTime(root) }
            root._derivedMoves.push(move)
            worldFlow(root)?.queue(move)
        },
        settled(frame) {
            if (!readouts.hasDriven()) return
            const before = root._derivedMoves.length
            for (const { spec, raw, node } of pendingPlacements(frame, world)) {
                if (raw !== undefined) this.offer(spec, raw, node)
            }
            return root._derivedMoves.length > before
        },
        withdraw(ids) {
            if (!this.queued) return
            root._derivedMoves = root._derivedMoves.filter(move => {
                const { source, observer, target } = move.spec
                if (!ids.has(source) && !ids.has(observer?.id) && !ids.has(target?.id)) return true
                worldFlow(root)?.decision(move, 'skip', 'retired')
                return false
            })
        },
    }
}
