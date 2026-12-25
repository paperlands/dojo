import { Versor } from './mafs/versors.js'
import { AXIS_Y, AXIS_Z } from './se3.js'
import { directionBetween, INVALID } from './laws/vec3.js'

export function facingRotation(from, to) {
    const d = directionBetween(from, to)
    if (!d || d === INVALID) return null
    const yaw = Math.atan2(d[1], d[0]) * (180 / Math.PI)
    const pitch = -Math.atan2(d[2], Math.hypot(d[0], d[1])) * (180 / Math.PI)
    return Versor.fromAxisAngle(AXIS_Z, yaw).multiply(Versor.fromAxisAngle(AXIS_Y, pitch))
}

export const facingLinkOf = head => head._root?._facings?.get(head) ?? null
export const facingOf = head => facingLinkOf(head)?.reading

function changed(root) {
    root._configurationRevision++
    root._spatialRevision++
}

export function positionOf(mark) {
    return {
        frames: [mark],
        readAt: poseOf => ({ ok: true, value: poseOf(mark).position }),
    }
}

export function retainFacing(root, head, reading, refresh, cue = null) {
    root._facings ??= new Map()
    root._facings.set(head, { reading, refresh, cue })
    changed(root)
}

export function refreshFacings(root) {
    const links = root._facings
    if (!links) return
    let revised = false
    for (const [head, link] of links) {
        if (!link.refresh || link.reading.current()) continue
        const reading = link.refresh()
        if (reading) link.reading = reading
        else links.delete(head)
        revised = true
    }
    if (revised) changed(root)
    if (!links.size) root._facings = null
}
export function releaseFacings(root, retired) {
    const links = root._facings
    if (!links) return
    const before = links.size
    for (const [head, { reading }] of links) if (retired(head, reading.frames)) links.delete(head)
    if (before !== links.size) changed(root)
    if (!links.size) root._facings = null
}
