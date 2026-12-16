import { committedLocal } from '../frame_tree.js'
import { screwExtrema, screwPosition, screwRotation } from '../flow.js'
import { SE3 } from '../se3.js'
import { add, cross, len, sub } from './vec3.js'
import { boundTerm, spanGeometry } from './authored.js'
import { lawContext } from './candidate.js'
import { ACCEPT_TOL } from './realize.js'
import { lawViolation } from './verdict.js'
import { pulledPath } from './pulled_path.js'

const between = (a, b, u) => a.map((x, i) => x + (b[i] - x) * u)
const unavailable = () => ({ status: 'cannot-measure', reason: 'the mechanism cannot follow a continuous path' })

export function screwDriver({ position, rotation }, screw) {
    const omega = [...screw.omegaRad], velocity = [...screw.vDisp]
    return u => ({
        rotation: screwRotation(rotation, omega, u),
        position: screwPosition(position, rotation, omega, velocity, u),
    })
}

function keepsSpan(law, pose, { omegaRad, vDisp }, ctx) {
    if (len(omegaRad) < 1e-12 || boundTerm(law)?.references.some(ref => ref.frame === ctx.writerId)) return false
    const geometry = spanGeometry(law, ctx)
    if (!geometry) return false
    let total = 0, drift = 0
    for (const centre of geometry.arms) {
        const offset = SE3.unapply(pose, centre)
        total += len(offset)
        drift += len(add(vDisp, cross(omegaRad, offset)))
    }
    return Math.abs(total - geometry.budget) + drift <= ACCEPT_TOL
}

function response(rootId, start, end, bases, links, screw, laws, times, ctx) {
    const from = start.get(rootId), to = end.get(rootId)
    const driverAt = screw ? screwDriver(from, screw)
        : u => ({ rotation: to.rotation, position: between(from.position, to.position, u) })
    const active = laws.filter(law => law.endpoints.some(id => end.has(id)))
    for (const law of active) {
        if (law.feature === 'distance' || law.feature === 'length') {
            if (screw && end.size === 1 && keepsSpan(law, SE3.compose(bases.get(rootId), from), screw, ctx)) continue
            if (law.feature !== 'distance') return null
            const [a, b] = law.endpoints
            const radius = boundTerm(law)?.radius
            const follows = (child, parent) => {
                const edge = links?.get(child)
                return edge?.radius != null && edge.parent === parent && edge.radius === radius
            }
            if (!follows(a, b) && !follows(b, a)) return null
        } else if (law.feature === 'affine' && law.expression?.live) return null
        else if (!['affine', 'coordinate', 'position'].includes(law.feature)) return null
    }
    if (links) {
        const travel = len(screw ? screw.vDisp : sub(to.position, from.position))
        return pulledPath(rootId, links, active, driverAt, travel, bases, start, end, times)
    }
    if (end.size === 1) return u => new Map([[rootId, driverAt(u)]])
    if (screw) return null
    return u => {
        const poses = new Map()
        for (const [id, pose] of end) poses.set(id, {
            rotation: pose.rotation, position: between(start.get(id).position, pose.position, u),
        })
        return poses
    }
}

export function coupledPath(root, from, verdict, screw, registry, laws, world) {
    const start = new Map(), end = new Map(), bases = new Map()
    for (const { frame, pose } of [{ frame: root, pose: verdict.pose }, ...verdict.component]) {
        start.set(frame.id, SE3.clone(frame === root ? from : (world.local ?? committedLocal)(frame)))
        end.set(frame.id, SE3.clone(pose))
        bases.set(frame.id, SE3.clone(world.transform(frame)))
    }
    const times = screw ? screwExtrema(bases.get(root.id).rotation.multiply(from.rotation), screw) : [0.25, 0.5, 0.75]
    const ctx = screw && end.size === 1 ? lawContext(registry, null, world, { writerId: root.id }) : null
    const interior = response(root.id, start, end, bases, verdict.links, screw, laws, times, ctx)
    if (!interior) return unavailable()
    for (const u of times) {
        if (u <= 0 || u >= 1) continue
        const poses = new Map()
        for (const [id, pose] of interior(u)) poses.set(registry.get(id), pose)
        const check = lawViolation(laws, poses, registry, world)
        if (check.status !== 'valid') return check
    }
    return { status: 'valid', sampleAtU: u => u <= 0 ? start : u >= 1 ? end : interior(u) }
}
