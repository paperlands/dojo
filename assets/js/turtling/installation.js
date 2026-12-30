import { liveIn } from './frame.js'
import { ancestorMovedDuring, metaRootFrame, placementHeads, worldTransform } from './frame_tree.js'
import { timedRunOf } from './flow.js'
import { identicalPose, SE3 } from './se3.js'

export function installAt(source, site, frame) {
    const record = Object.freeze({ source, site, frame, receiver: frame.receiver, run: frame.run })
    frame.installationRecord = record
    ;(source.installations ??= new Map()).set(site, record)
}

export function currentOccupant(record, registry) {
    if (!record) return false
    const { source, site, frame, run } = record
    return liveIn(registry, source) && source.installations?.get(site) === record &&
        liveIn(registry, frame) && frame.run === run && frame.installationRecord === record
}

export function motionDestination(frame, registry) {
    if (!frame?.installation) return frame
    const record = frame.installationRecord
    return currentOccupant(record, registry) && liveIn(registry, record.receiver) ? record.receiver : null
}

export function createInstallations(registry, treeChanged, retire) {
    function withdraw(record) {
        if (!currentOccupant(record, registry)) return false
        const { source, site, frame } = record
        return metaRootFrame(source)._evidence.batch(() => {
            source.installations.delete(site)
            treeChanged(source)
            retire([frame])
            return true
        })
    }

    function withdrawUnder(frame) {
        for (const child of frame.children.values()) withdrawUnder(child)
        for (const record of frame.installations?.values() ?? []) withdraw(record)
    }

    function remember(writer, at) {
        const target = writer.installationRecord.receiver
        writer.receiverAtPause = {
            at, pose: target.transform.deref(), basis: worldTransform(target, at),
            carriers: Array.from(placementHeads(target), head => ({
                id: head.id, origin: head.origin, run: timedRunOf(head.batch ?? head.actorState),
            })),
        }
    }

    function changed({ id, origin, run }) {
        const head = registry.get(id)
        return !head || head.origin !== origin || ((head.batch ?? head.actorState)?.timedRun ?? null) !== run
    }

    function resume(writer, target, now) {
        const prior = writer.receiverAtPause
        if (!prior) return
        writer.receiverAtPause = null
        const pose = target.transform.deref()
        if (pose !== prior.pose || !identicalPose(prior.basis, worldTransform(target, now)) ||
            prior.carriers.some(changed) || (now > prior.at && ancestorMovedDuring(target, prior.at, now)))
            writer.batch.rebase = SE3.clone(pose)
    }

    return {
        withdraw, withdrawUnder, remember, resume,
        at: (source, site) => withdraw(source?.installations?.get(site)),
        of: source => [...(source?.installations?.values() ?? [])].filter(record => currentOccupant(record, registry)),
    }
}
