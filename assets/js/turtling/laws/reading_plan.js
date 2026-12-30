import { placementCoordinate, placementPoint, placementTerm, samePlacementFrame } from './authored.js'
import { awaitingPlacement, incidentLaws, installedDriver, placementGroups } from './replacement.js'
import { AXES } from './relationships.js'
import { identicalPose, SE3 } from '../se3.js'
import { aimedCarrier, carriedBasis, frameWorldTransform, hasFlyingAncestor, localPoseAt, worldTransform } from '../frame_tree.js'
import { turnsInPlace } from '../flow.js'
import { readConfiguration } from '../passage_reading.js'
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

const translating = frame => frame.inFlight && !turnsInPlace(frame.inFlight)
export function readingPlan(members, targets, { readouts, laws, registry }, instant, varies = null) {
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
    for (const target of movingFrames) resolved.set(target, {
        target, moving: !varies || varies(target), current: authority(target),
    })
    function resolve(target) {
        if (resolved.has(target)) return resolved.get(target)
        resolved.set(target, null)
        const scalar = typeof target === 'number'
        if (!scalar && (target.error || (target.inFlight && instant === undefined))) return null
        const placed = !scalar && (!target.inFlight && target.done ||
            instant !== undefined && !translating(target) && readouts.isDriven(target))
        const placement = !scalar && ((placed ? placementOf(target, readouts, laws) : null) ??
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
        const held = varies && !moving && !scalar && !varies(target) &&
            awaitingPlacement(target, { readouts, laws, registry })
        const reading = held
            ? { target, position: frameWorldTransform(target).position, moving, current }
            : { target, writers: placement?.writers, scalar, projection, moving, guards, ride,
                unsupported, upstream, limits, current }
        resolved.set(target, reading)
        readings.push(reading)
        return reading
    }
    let moving = false
    for (const target of targets) if (resolve(target)?.moving) moving = true
    return moving ? readings : []
}

function placementSources(targets, readouts, trace) {
    const frames = new Set(), seen = new Set()
    for (const target of targets) readouts.drivenSources(target, frames, seen)
    const members = [...frames].filter(f => !readouts.isDriven(f) || translating(f))
    trace?.emit('dependencies', { nodes: seen.size, frames: frames.size, sources: members.length })
    return members
}

function projected(plan, members, instant, sample, trace) {
    const poses = members.map(f => [f, sample ? sample(f) : SE3.compose(worldTransform(f, instant), localPoseAt(f, instant))])
    trace?.supply(members, instant)
    if (poses.some(([, pose]) => !pose)) return null
    return readConfiguration(plan, poses, trace?.project).poses
}

function writesAt(frame, instant) {
    const turn = frame._root?._turn
    return turn?.at === instant ? turn?.writes : undefined
}

function movingSource(frame, instant) {
    const writes = writesAt(frame, instant)
    return !!frame.inFlight || writes?.has(frame) || hasFlyingAncestor(frame, writes)
}
export function samplePlacement(target, instant, world, sample, trace) {
    if (translating(target) || !world.readouts.isDriven(target)) return
    const members = placementSources([target], world.readouts, trace)
    const varies = sample ? null : frame => movingSource(frame, instant)
    if (varies && !members.some(varies)) return
    const plan = readingPlan(members, [target], world, instant, varies)
    const result = plan.at(-1)
    const supported = result?.target === target && !result.unsupported
    trace?.plan([target], members, plan, supported ? plan.length : 0)
    if (!supported) return
    return projected(plan, members, instant, sample, trace)?.get(target)?.position ?? null
}

export function sharedPlacements(subjects, instant, world, trace) {
    const { readouts } = world
    if (!readouts?.hasDriven()) return
    const positions = new Map()
    let demands = 0
    function include(frame) {
        if (!frame.isPlace || translating(frame) || !readouts.isDriven(frame)) return
        positions.set(frame, undefined)
        demands++
    }
    for (const subject of subjects) {
        include(subject)
        for (let edge = subject; edge.parent; edge = edge.parent) if (!edge.origin) include(edge.parent)
    }
    if (demands < 2) return
    const members = placementSources(positions.keys(), readouts, trace)
    const varies = frame => !!frame.inFlight || !!writesAt(frame, instant)?.has(frame)
    for (const f of members) {
        const reason = f.inFlight?.sample && !f.inFlight.pureSampler ? 'opaque-sampler'
            : hasFlyingAncestor(f, writesAt(f, instant)) || aimedCarrier(f) ? 'dependent-basis' : null
        if (reason) {
            trace?.isolate(f, reason)
            return
        }
    }
    if (!members.some(varies)) return positions
    const plan = readingPlan(members, positions.keys(), world, instant, varies)
    const needed = new Set()
    for (let i = plan.length - 1; i >= 0; i--) {
        const row = plan[i]
        if (positions.has(row.target) && row.moving && !row.unsupported) needed.add(row.target)
        if (needed.has(row.target)) for (const input of row.upstream ?? []) needed.add(input.target)
    }
    const work = plan.filter(row => needed.has(row.target))
    trace?.plan(positions.keys(), members, plan, work.length)
    if (!work.length) return positions
    const poses = projected(work, members.filter(f => needed.has(f)), instant, null, trace)
    for (const { target, moving } of work) {
        if (moving && positions.has(target)) positions.set(target, poses.get(target)?.position ?? null)
    }
    return positions
}
