import { Versor } from './mafs/versors.js'
import { AXIS_Y, AXIS_Z, SE3 } from './se3.js'
import { toSpace } from './space.js'
import { causalTime } from './play_time.js'
import { directionBetween, INVALID } from './laws/vec3.js'

const bearing = (from, to, away) => away ? directionBetween(to, from) : directionBetween(from, to)

export function facingRotation(from, to, away = false) {
    const d = bearing(from, to, away)
    if (!d || d === INVALID) return null
    const yaw = Math.atan2(d[1], d[0]) * (180 / Math.PI)
    const pitch = -Math.atan2(d[2], Math.hypot(d[0], d[1])) * (180 / Math.PI)
    return Versor.fromAxisAngle(AXIS_Z, yaw).multiply(Versor.fromAxisAngle(AXIS_Y, pitch))
}

function aim(reading, from, position) {
    if (!from || reading.frames.some(f => f.error || f.unresolved || f.present === false)) return null
    const point = reading.readAt(f => ({ position: position(f) }))
    return point.ok && toSpace(point.value, from[2])
}

export function directedRotation(link, from, local, position) {
    const to = aim(link.reading, from, position)
    const d = to && bearing(from, to, link.reading.away)
    if (!d || d === INVALID) return null
    const [x,y,z] = link.basis.unrotateVec(...d)
    const s = Math.hypot(y,z)
    const axis = s < 1e-14 ? AXIS_Z : { x: 0, y: -z, z: y }
    const swing = Versor.fromAxisAngle(axis, Math.atan2(s,x) * 180 / Math.PI)
    const delta = link.rest.multiply(local)
    const roll = new Versor(delta.w,delta.x,0,0)
    return link.basis.multiply(swing).multiply(roll)
}

export function directedLocal(frame, link, birth, local, position) {
    const from = SE3.apply(birth, local.position)
    const rotation = directedRotation(link, from, local.rotation, f => f === frame ? from : position(f))
    return rotation ? { position: local.position, rotation: SE3.invert(birth).rotation.multiply(rotation) } : null
}

export const facingLinkOf = head => head._root?._facings?.get(head) ?? null
export const facingOf = head => facingLinkOf(head)?.reading

function changed(root) {
    root._configurationRevision++
    root._spatialRevision++
}

export function positionOf(mark, away = false) {
    return {
        frames: [mark],
        away,
        readAt: poseOf => ({ ok: true, value: poseOf(mark).position }),
    }
}

export function prepareFacing(head, reading, refresh, cue, position) {
    const prior = facingLinkOf(head)
    const from = position(head)
    const to = aim(reading, from, position)
    const basis = prior?.basis ?? ((to && facingRotation(from,to,reading.away)) || SE3.identity().rotation)
    const forward = head.transform.deref().rotation.rotateVec(1,0,0)
    const level = facingRotation([0,0,0],forward)
    const rest = Versor.raw(level.w,-level.x,-level.y,-level.z)
    return { reading, refresh, cue, basis, rest }
}

function redirect(head, change) {
    const traces = head.carriedPlots?.size ? [...head.carriedPlots] : []
    const at = causalTime(head._root)
    for (const trace of traces) trace.cut(at)
    head._facingSince = at
    change()
    for (const trace of traces) trace.reattach()
}
export function retainFacing(root, head, link) {
    root._facings ??= new Map()
    redirect(head, () => root._facings.set(head, link))
    changed(root)
}

export function refreshFacings(root) {
    const links = root._facings
    if (!links) return
    let revised = false
    for (const [head, link] of links) {
        if (!link.refresh || link.reading.current()) continue
        const reading = link.refresh()
        redirect(head, () => {
            if (reading) link.reading = reading
            else links.delete(head)
        })
        revised = true
    }
    if (revised) changed(root)
    if (!links.size) root._facings = null
}
export function releaseFacings(root, retired) {
    const links = root._facings
    if (!links) return
    const before = links.size
    for (const [head, { reading }] of links) {
        if (!retired(head, reading.frames)) continue
        redirect(head, () => links.delete(head))
    }
    if (before !== links.size) changed(root)
    if (!links.size) root._facings = null
}
