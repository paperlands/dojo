import { lawViolation, placementObligations } from './verdict.js'
import { methodEpoch } from './authority.js'

function observePlacement(members, poses) {
    const paths = new Map()
    const affected = new Set()
    const points = new Map(), carriers = new Set()
    for (const frame of members) {
        paths.set(frame, true)
        affected.add(frame.id)
    }

    function observe(frame) {
        const path = []
        let node = frame
        while (node && !paths.has(node)) {
            if (!poses.has(node)) return false
            path.push(node)
            if (!node.origin && node.parent) carriers.add(node.parent)
            node = node.parent
        }
        const follows = paths.get(node) ?? false
        for (const step of path) paths.set(step, follows)
        if (follows) affected.add(frame.id)
        else points.set(frame, frame.transform.deref().position)
        return true
    }

    return { observe, affected, points, carriers }
}

function retain(active, epoch, members, { affected, points, carriers }) {
    const rows = placementObligations(active, affected)
    if (rows === active) return null
    const moved = new Set()
    return {
        rows,
        members,
        accepts(frame, pose) {
            if (members.has(frame)) return true
            if (carriers.has(frame)) return false
            const p = points.get(frame)
            if (!p) return true
            const q = pose.position
            if (p[0] === q[0] && p[1] === q[1] && p[2] === q[2]) moved.delete(frame.id)
            else moved.add(frame.id)
            return true
        },
        proposalRows(laws, edits, now) {
            if (active !== laws || epoch !== now || edits.size !== members.size) return null
            for (const frame of members) if (!edits.has(frame)) return null
            return moved.size ? placementObligations(active, [...affected, ...moved]) : rows
        },
    }
}

export function createHandProof(poses) {
    let lease = null
    return {
        forget() { lease = null },
        placed(frame) { if (!lease?.proof?.members.has(frame)) lease = null },
        moved(frame, pose) { if (!lease?.proof?.accepts(frame, pose)) lease = null },
        check(attempt, active, edits, root, registry, world) {
            const epoch = root._obsEpoch, config = root._configurationRevision
            const methods = methodEpoch
            const rows = lease?.methods === methods ? lease.proof?.proposalRows(active, edits, epoch) : null
            if (!rows) lease = { proof: null, methods }
            const ticket = lease
            const current = () => ticket === lease && methods === methodEpoch && root._finished && active === root._laws.active() &&
                epoch === root._obsEpoch && config === root._configurationRevision

            const members = rows ? null : new Set(edits.keys())
            const trace = members && observePlacement(members, poses)
            const result = lawViolation(rows ?? active, edits, registry, rows ? world : {
                ...world,
                position(frame, overrides) {
                    if (ticket === lease && (frame._cycleEpoch === epoch || !trace.observe(frame))) lease = null
                    return world.position(frame, overrides)
                },
            })
            if (result.status !== 'valid' || !current()) return result
            if (trace) ticket.proof = retain(active, epoch, members, trace)
            if (ticket.proof) attempt.handScope = laws => laws === active && current() ? ticket.proof.rows : laws
            return result
        },
    }
}
