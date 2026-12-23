import { placementCoordinate, placementPoint, placementTerm, samePlacementFrame } from './authored.js'
import { incidentLaws, installedDriver, placementGroups } from './replacement.js'
import { AXES } from './relationships.js'
import { identicalPose, SE3 } from '../se3.js'
import { carriedBasis, localPoseAt } from '../frame_tree.js'
import { liveIn } from '../frame.js'
import { SPACE } from '../space.js'

function installation(laws, readouts, matches) {
    let version = laws.version, generation = readouts.generation, valid = true
    return () => {
        if (version !== laws.version || generation !== readouts.generation) {
            valid = matches()
            version = laws.version
            generation = readouts.generation
        }
        return valid
    }
}
function placementOf(target, readouts, laws) {
    const terms = () => incidentLaws(laws, target.id).filter(law => law.endpoints.includes(target.id))
    const producer = law => {
        const driver = installedDriver(law, readouts)
        return driver?.spec.target === target ? driver : null
    }
    const fixed = () => readouts.producerKeys(target).next().done
    if (fixed()) {
        const lawsHere = terms().filter(placementTerm).map(law => laws.lawAt(law.address))
        if (!lawsHere.every(law => law.frame === law.scope && law.expression?.frame == null)) return null
        const position = placementPoint(lawsHere, target.id)
        if (!position) return null
        const current = installation(laws, readouts, () => fixed() &&
            lawsHere.every(law => laws.lawAt(law.address) === law) &&
            terms().filter(placementTerm).length === lawsHere.length)
        return { target, position, moving: false, current }
    }
    const rows = terms().map(row => {
        const law = laws.lawAt(row.address)
        const driver = producer(law)
        return { law, driver: driver?.node, spec: driver?.spec }
    })
    const current = installation(laws, readouts, () => terms().length === rows.length &&
        rows.every(({ law, spec }) => {
            const now = laws.lawAt(law.address)
            return now && producer(now)?.spec === spec && (spec || now === law)
        }))
    const leaders = placementGroups(target, { laws, readouts }).map(group => group[0])
    if (!leaders.length) return null
    const writers = leaders.map(d => d.spec)
    const pin = leaders[0].law
    if (pin.feature === 'position') {
        return { pin, writers, projection: readouts.projectionOf(leaders[0].node),
            guards: rows.filter(row => row.law !== pin), current }
    }

    const fixedTerms = rows.filter(row => !row.spec && samePlacementFrame(pin, row.law)).map(row => row.law)
    const axes = AXES.map(axis => leaders.find(({ law }) => law.axis === axis && law.expression.op === '='))
    const fixedValues = axes.map((row, i) => row ? null : placementCoordinate(fixedTerms, AXES[i]))
    const unsupported = axes.some((row, i) => row ? !samePlacementFrame(pin, row.law) : fixedValues[i] == null)
    const inputs = axes.filter(Boolean).map(row => row.node)
    const projection = {
        inputs, project: (get, domain) => {
            const read = i => axes[i] ? get(axes[i].node) : fixedValues[i]
            return domain?.lanes ? domain.lanes(AXES.length, read) : axes.map((_, i) => read(i))
        },
    }
    return { pin, writers, projection, unsupported, guards: rows.filter(row => !inputs.includes(row.driver)), current }
}

function carriedPlacement(target, members, instant) {
    const basis = carriedBasis(target, members)
    if (!basis) return null
    const flight = target.inFlight
    const pose = localPoseAt(target, instant)
    const offset = SE3.apply(basis.offset, pose.position)
    const current = () => target.inFlight === flight && identicalPose(localPoseAt(target, instant), pose) && basis.current()
    const project = (get, domain) => {
        const head = get(basis.parent)
        if (!head?.rotation) return null
        domain?.consume?.([head.position], SPACE)
        return SE3.apply(head, offset)
    }
    return { projection: { inputs: [basis.parent], project, current }, ride: flight?.group?.members[0] ?? flight }
}

export function readingPlan(members, targets, { readouts, laws, registry }, instant) {
    const resolved = new Map(), readings = []
    const movingFrames = new Set(members)
    const building = new Set()
    function authority(target, installed, projection, upstream = []) {
        const current = (seen = new Set()) => {
            if (seen.has(current)) return true
            if (registry && target?.id != null && !liveIn(registry, target)) return false
            if (installed && !installed()) return false
            if (projection?.current && !projection.current(seen)) return false
            for (const input of upstream) if (!input.current(seen)) return false
            seen.add(current)
            return true
        }
        return current
    }
    for (const target of movingFrames) resolved.set(target, { target, moving: true, current: authority(target) })
    function resolve(target) {
        if (resolved.has(target)) return resolved.get(target)
        resolved.set(target, null)
        const scalar = typeof target === 'number'
        if (!scalar && (target.error || (target.inFlight && instant === undefined))) return null
        const placement = !scalar && ((!target.inFlight && target.done ? placementOf(target, readouts, laws) : null) ??
            carriedPlacement(target, movingFrames, instant))
        if (placement?.position) {
            placement.current = authority(target, placement.current)
            if (!placement.current(building)) return null
            resolved.set(target, placement)
            readings.push(placement)
            return placement
        }
        const projection = scalar ? readouts.projectionOf(target) : placement?.projection
        if (!projection) return null
        const inputs = Array.from(projection.inputs, resolve)
        const upstream = inputs.filter(Boolean)
        const missing = inputs.length !== upstream.length
        const guards = placement?.guards ?? []
        const limits = new Set()
        let unsupported = missing || !projection.project || !!placement?.unsupported
        for (const { law, driver } of guards) {
            if (!placementTerm(law)) { unsupported = true; continue }
            if (law.feature === 'coordinate' && law.expression.op !== '=') limits.add(law)
            if (driver == null) continue
            const input = samePlacementFrame(placement.pin, law) && resolve(driver)
            if (input) upstream.push(input)
            else unsupported = true
        }
        const moving = upstream.some(input => input.moving)
        if (missing && !moving) return null
        for (const input of upstream) {
            if (input.unsupported) unsupported = true
            if (input.limits) for (const limit of input.limits) limits.add(limit)
        }
        const current = authority(target, placement?.current, projection, upstream)
        if (!current(building)) return null
        const ride = placement?.ride ?? upstream.find(input => input.ride)?.ride
        if (ride && upstream.some(input => input.ride && input.ride !== ride)) unsupported = true
        const reading = { target, writers: placement?.writers, scalar, projection, moving, guards, ride,
            unsupported, upstream, limits, current }
        resolved.set(target, reading)
        readings.push(reading)
        return reading
    }
    let moving = false
    for (const target of targets) if (resolve(target)?.moving) moving = true
    return moving ? readings : []
}
