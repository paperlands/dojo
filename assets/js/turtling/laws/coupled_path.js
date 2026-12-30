import { committedLocal } from '../frame_tree.js'
import { screwExtrema, screwPosition, screwRotation } from '../flow.js'
import { SE3 } from '../se3.js'
import { add, cross, finite3, len, sub } from './vec3.js'
import { AUTHORED, boundTerm, spanGeometry } from './authored.js'
import { sharedEquation } from './freedom.js'
import { lawContext } from './candidate.js'
import { ACCEPT_TOL } from './realize.js'
import { lawViolation } from './verdict.js'
import { pulledPath } from './pulled_path.js'
import { preservedByOffsets } from './following.js'
import { meet, ray, sphere } from './meet.js'

const between = (a, b, u) => a.map((x, i) => x + (b[i] - x) * u)
const unavailable = () => ({ status: 'cannot-measure', reason: 'the mechanism cannot follow a continuous path' })

export function screwDriver({ position, rotation }, screw) {
    const omega = [...screw.omegaRad], velocity = [...screw.vDisp]
    return u => ({
        rotation: screwRotation(rotation, omega, u),
        position: screwPosition(position, rotation, omega, velocity, u),
    })
}

const velocityAt = ({ vDisp, omegaRad }, offset) => add(vDisp, cross(omegaRad, offset))

function keepsSpan(law, pose, screw, ctx) {
    if (len(screw.omegaRad) < 1e-12 || boundTerm(law)?.references.some(ref => ref.frame === ctx.writerId)) return false
    const geometry = spanGeometry(law, ctx)
    if (!geometry) return false
    let total = 0, drift = 0
    for (const centre of geometry.arms) {
        const offset = SE3.unapply(pose, centre)
        total += len(offset)
        drift += len(velocityAt(screw, offset))
    }
    return Math.abs(total - geometry.budget) + drift <= ACCEPT_TOL
}

function alongGenerator(root, start, end, bases, links, active, driverAt, ctx) {
    if (active.length !== 2 || end.size !== 2) return null
    const tilt = active.find(law => law.feature === 'tilt')
    const distance = active.find(law => law.feature === 'distance')
    if (!distance || !tilt || end.has(tilt.frame)) return null
    const [child] = tilt.endpoints
    const edge = links?.get(child)
    if (edge?.parent !== root || edge.radius !== boundTerm(distance)?.radius ||
        !distance.endpoints.includes(child) || !distance.endpoints.includes(root)) return null
    const base = bases.get(root), basis = bases.get(child)
    const apex = ctx.livePoseOf(tilt.frame)?.position
    if (!apex) return null
    const first = SE3.apply(basis, start.get(child).position)
    const last = SE3.apply(basis, end.get(child).position)
    if (!finite3(first) || !finite3(last) || !(len(sub(first, apex)) > ACCEPT_TOL)) return null
    const generator = ray(apex, sub(first, apex))
    const centre = driver => SE3.apply(base, driver.position)
    const onRay = driver => meet(generator, sphere(centre(driver), edge.radius)).at
    for (const [driver, point] of [[start.get(root), first], [end.get(root), last]]) {
        if (!(len(sub(centre(driver), apex)) < edge.radius - ACCEPT_TOL)) return null
        const hit = onRay(driver)
        if (!finite3(hit) || len(sub(hit, point)) > ACCEPT_TOL) return null
    }
    return u => {
        const driver = driverAt(u)
        const position = SE3.unapply(basis, onRay(driver))
        return new Map([[root, driver], [child, { position, rotation: start.get(child).rotation }]])
    }
}
function response(rootId, start, end, bases, links, screw, laws, times, ctx) {
    const from = start.get(rootId), to = end.get(rootId)
    const origin = SE3.compose(bases.get(rootId), from)
    const driverAt = screw ? screwDriver(from, screw)
        : u => ({ rotation: to.rotation, position: between(from.position, to.position, u) })
    const active = laws.filter(law => law.endpoints.some(id => end.has(id)))
    for (const law of active) {
        if (preservedByOffsets(law, rootId, links)) continue
        if (law.feature === 'equation') {
            if (sharedEquation(law) && !links && !screw) continue
            const cut = AUTHORED.equation.set(law)
            if (cut?.kind === 'space') continue
            if (cut?.kind !== 'plane' || links && law.endpoints[0] !== rootId) return null
            if (screw) times.push(...screwExtrema(origin.rotation, screw, cut.normal))
            continue
        }
        if (law.feature === 'tilt') {
            if (!screw) return alongGenerator(rootId, start, end, bases, links, active, driverAt, ctx)
            const [id] = law.endpoints
            if (law.frame !== rootId || end.has(id)) return null
            const point = ctx.worldOf(id)
            if (!point || len(velocityAt(screw, SE3.unapply(origin, point))) !== 0) return null
            continue
        }
        if (law.feature === 'distance' || law.feature === 'length') {
            if (screw && end.size === 1 && keepsSpan(law, origin, screw, ctx)) continue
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
        let travel = len(screw ? screw.vDisp : sub(to.position, from.position))
        if (screw) {
            const { rotation } = origin
            for (const { offset } of links.values()) {
                if (!offset) continue
                const vDisp = velocityAt(screw, offset)
                travel = Math.max(travel, len(vDisp))
                times.push(...screwExtrema(rotation, { omegaRad: screw.omegaRad, vDisp }))
            }
        }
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
    const ctx = lawContext(registry, null, world, { writerId: root.id })
    const interior = response(root.id, start, end, bases, verdict.links, screw, laws, times, ctx)
    if (!interior) return unavailable()
    for (const u of times) {
        if (u <= 0 || u >= 1) continue
        const poses = new Map()
        for (const [id, pose] of interior(u)) poses.set(registry.get(id), pose)
        const check = lawViolation(laws, poses, registry, world)
        if (check.status !== 'valid') return check
    }
    return { status: 'valid', basis: frame => bases.get(frame.id),
        sampleAtU: u => u <= 0 ? start : u >= 1 ? end : interior(u) }
}
