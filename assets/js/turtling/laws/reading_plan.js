import { indexByIdentities, placementCoordinate, placementPoint, placementTerm, samePlacementFrame } from './authored.js'
import { installedDriver } from './replacement.js'
import { AXES } from './relationships.js'

function placementOf(target, readouts, laws, incident) {
    const terms = () => incident(target.id)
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
        const current = () => fixed() && lawsHere.every(law => laws.lawAt(law.address) === law) &&
            terms().filter(placementTerm).length === lawsHere.length
        return { target, position, moving: false, current }
    }
    const rows = terms().map(row => {
        const law = laws.lawAt(row.address)
        const driver = producer(law)
        return { law, driver: driver?.node, spec: driver?.spec }
    })
    const current = () => terms().length === rows.length && rows.every(({ law, spec }) => {
        const now = laws.lawAt(law.address)
        return now && producer(now)?.spec === spec && (spec || now === law)
    })
    const writer = rows.find(row => row.spec && row.law.feature === 'position')
    if (writer) {
        return { pin: writer.law, writers: [writer.spec], projection: readouts.projectionOf(writer.driver),
            guards: rows.filter(row => row !== writer), current }
    }

    const writers = rows.filter(({ law, spec }) => spec && law.feature === 'coordinate' && law.expression.op === '=')
    if (!writers.length) return null
    const pin = writers[0].law
    const fixedTerms = rows.filter(row => !row.spec && samePlacementFrame(pin, row.law))
        .map(row => row.law)
    const axes = AXES.map(axis => writers.find(row => row.law.axis === axis))
    const fixedValues = axes.map((row, i) => row ? null : placementCoordinate(fixedTerms, AXES[i]))
    const unsupported = axes.some((row, i) => row ? !samePlacementFrame(pin, row.law) : fixedValues[i] == null)
    const live = axes.filter(Boolean)
    const projection = {
        inputs: live.map(row => row.driver),
        project: get => axes.map((row, i) => row ? get(row.driver) : fixedValues[i]),
    }
    return { pin, writers: live.map(row => row.spec), projection, unsupported,
        guards: rows.filter(row => !live.includes(row)), current }
}

export function readingPlan(members, targets, { readouts, laws }) {
    const resolved = new Map(), readings = []
    let index, indexedVersion
    const incident = id => {
        if (!index || indexedVersion !== laws.version) {
            index = indexByIdentities(laws.active(), law => law.endpoints)
            indexedVersion = laws.version
        }
        return index.get(id) ?? []
    }
    for (const frame of members) resolved.set(frame, { target: frame, moving: true })
    function resolve(target) {
        if (resolved.has(target)) return resolved.get(target)
        resolved.set(target, null)
        const scalar = typeof target === 'number'
        if (!scalar && (target.error || !target.done || target.inFlight)) return null
        const placement = !scalar && placementOf(target, readouts, laws, incident)
        if (placement?.position) {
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
        const limits = new Set(), checks = new Set()
        if (projection.current) checks.add(projection.current)
        let unsupported = missing || !!placement?.unsupported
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
            if (input.checks) for (const check of input.checks) checks.add(check)
            if (input.limits) for (const limit of input.limits) limits.add(limit)
        }
        for (const check of checks) if (!check()) return null
        let version = laws.version, generation = readouts.generation, valid = true
        const current = () => {
            if (version !== laws.version || generation !== readouts.generation) {
                version = laws.version
                generation = readouts.generation
                valid = valid && (scalar || placement.current()) && upstream.every(input => !input.current || input.current())
            }
            for (const check of checks) if (!check()) return false
            return valid
        }
        const reading = { target, writers: placement?.writers, scalar, projection, moving, guards,
            unsupported, upstream, checks, limits, current }
        resolved.set(target, reading)
        readings.push(reading)
        return reading
    }
    let moving = false
    for (const target of targets) if (resolve(target)?.moving) moving = true
    return moving ? readings : []
}
