import { SE3 } from './se3.js'
import { carriedBasis, frameWorldTransform, placementChain, placementHeads, worldTransform } from './frame_tree.js'
import { flightPassage, pencilParameter } from './flow.js'
import { clockKnots, placementAt, placementIntervals } from './placement_passage.js'
import { TracePassage, samePlace, unavailable } from './trace_passage.js'
import { pencilGrid } from './pencil.js'
import { finite3 } from './laws/vec3.js'
import { readConfiguration } from './passage_reading.js'

function worldRow(bases, carried, row, u, world, basis) {
    const supplied = new Map()
    function supply(frame) {
        if (supplied.has(frame)) return supplied.get(frame)
        const pose = row.get(frame.id)
        if (!finite3(pose?.position)) return null
        let at = pose
        if (world) {
            if (u === 1) at = frameWorldTransform(frame)
        } else {
            const ride = carried.get(frame)
            const parent = ride && supply(ride.parent)
            if (ride && !parent?.rotation) return null
            const base = ride ? SE3.compose(parent, ride.offset)
                : basis ? basis(frame, u) : bases.get(frame)
            at = pose.rotation ? SE3.compose(base, pose) : { position: SE3.apply(base, pose.position) }
        }
        supplied.set(frame, at)
        return at
    }
    for (const frame of bases.keys()) supply(frame)
    return supplied
}

export function observedGrid(frames, pencils, readings, { sampleAtU, segments, world, start = 0, end = 1, basis, readers, undersampled, instant }) {
    if (undersampled) readings = readings.map(row => ({ ...row, unsupported: true }))
    const columns = pencils.map(pencil => ({ ...pencil }))
    if (!world && segments === 1) segments = 0
    if (!readings.length && !world) return pencilGrid(sampleAtU, columns, segments, start, end)
    const bases = new Map(frames.map(frame => [frame, worldTransform(frame, instant)]))
    const carried = new Map(), local = new Map()
    for (const [frame, base] of bases) {
        if (world) local.set(frame, SE3.invert(base))
        else if (frames.length > 1) {
            const basis = carriedBasis(frame, bases)
            if (basis) carried.set(frame, basis)
        }
    }
    for (const { target, writers, current, moving, limits, ride } of readings) {
        const plots = readers ? readers.get(target) : target.plots
        if (!writers || !moving || !plots?.size) continue
        columns.push({ frame: target, spec: writers, current, limits, ride, readers: plots })
        local.set(target, SE3.invert(worldTransform(target, instant)))
    }
    return pencilGrid(u => {
        const row = sampleAtU(u)
        const supplied = worldRow(bases, carried, row, u, world, basis)
        const { poses, denied, clearance } = readConfiguration(readings, supplied)
        const result = new Map(row)
        for (const [frame, inverse] of local) {
            const pose = poses.get(frame)
            result.set(frame.id, { position: pose && SE3.apply(inverse, pose.position), region: pose?.region,
                clearance, denied: denied.has(frame) || !poses.has(frame) })
        }
        return result
    }, columns, segments, start, end)
}

function joinedReading(slices) {
    const first = slices.values().next().value
    return {
        ...first, slices,
        through(u) {
            const path = new TracePassage(first.from)
            for (const column of slices.values()) {
                const part = column.through(Math.min(u, column.end))
                if (path.append(part, samePlace) === unavailable) return unavailable
                if (u <= column.end) break
            }
            return path
        },
    }
}

export function flightGrid(members, frames, columns, readings, readers, since = members[0].t0) {
    const [driver] = members
    const passage = flightPassage(members)
    const span = (driver.t1 - driver.t0) / (driver.u1 - driver.u0)
    const timeAt = u => driver.t0 + (u - driver.u0) * span
    const heads = new Set()
    for (const frame of frames) for (const head of placementHeads(frame)) {
        if (!frames.includes(head)) heads.add(head)
    }
    const options = { ...passage, readers, start: pencilParameter(driver, since) }
    const build = () => {
        const slices = new Map()
        if (readings.length && heads.size) {
            for (const part of placementIntervals(driver.target, since, driver.t1, { also: frames.slice(1) })) {
                const { t0, t1, spans, poses } = part
                const times = part.missing ? unavailable : clockKnots(driver, spans, t1, t0)
                if (times === unavailable) return observedGrid(frames, columns, readings, { ...options, undersampled: true })
                const end = pencilParameter(driver, t1)
                const grid = observedGrid(frames, [], readings, {
                    ...options, start: pencilParameter(driver, t0), end,
                    segments: times.map(t => pencilParameter(driver, t)),
                    basis: (frame, u) => placementChain(frame, placementAt(poses, spans, timeAt(u))),
                })
                for (const [target, column] of grid) {
                    if (!slices.has(target)) slices.set(target, new Map())
                    slices.get(target).set(t0, { ...column, end })
                }
            }
        }
        const grid = observedGrid(frames, columns, slices.size ? [] : readings, options)
        for (const [target, parts] of slices) grid.set(target, joinedReading(parts))
        return grid
    }
    let clocks, grid
    return () => {
        const now = []
        for (const head of heads) now.push(head.inFlight, head._flowHistory?.at(-1), head._poseCuts?.cuts.at(-1))
        if (grid && clocks.every((part, i) => part === now[i])) return grid
        clocks = now
        grid = build()
        return grid
    }
}
