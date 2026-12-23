import { localPoseAt, placementChain } from './frame_tree.js'
import { flowPositionAt, pencilParameter } from './flow.js'
import { clockKnots, placementAt, placementIntervals } from './placement_passage.js'
import { pencilGrid } from './pencil.js'
import { SE3 } from './se3.js'
import { TracePassage, samePlace, unavailable } from './trace_passage.js'

function append(projection, part, limit) {
    if (projection === unavailable || part === unavailable) return unavailable
    projection ??= { path: new TracePassage(part.path.from, limit), start: part.start }
    if (projection.path.append(part.path, samePlace) === unavailable) return unavailable
    projection.end = part.end
    return projection
}

export function rememberCarriage(trace, t, passage, column = null) {
    const flow = column?.ride ?? trace.target.inFlight
    if (!(flow.t0 < t && t < flow.t1) || (!flow.draw && !flow.pass && !flow.plotPath)) return
    const rides = trace.rides ??= new WeakMap()
    if (!rides.has(flow)) rides.set(flow, new Map())
    const instants = rides.get(flow)
    const prior = instants.get(t)
    if (prior === unavailable || prior?.path.overflow) return
    const part = passage ? instantCarriage(trace, passage, t, column) : { path: new TracePassage(null), end: null }
    instants.set(t, append(prior, part, trace.limit))
}

export function paperPassage(flow, trace, end, column = null, held = null) {
    const { target, paper } = trace
    if (target === paper) return null
    const t0 = Math.max(flow.t0, held?.since ?? flow.t0), t1 = Math.min(end, flow.t1)
    if (t1 <= t0) return null
    const instants = trace.rides?.get(flow)
    const boundaries = instants && column?.slices
        ? [...instants.keys(), ...column.slices.keys()] : instants?.keys() ?? column?.slices?.keys()
    let projection = null
    let slice = column
    for (const piece of placementIntervals(target, t0, t1, { also: [paper], boundaries })) {
        if (piece.missing) return unavailable
        const { poses, spans, t0: from, t1: to } = piece
        slice = column?.slices?.get(from) ?? slice
        const times = clockKnots(flow, spans, to, from, slice?.parameters)
        if (times === unavailable) return unavailable
        const chart = t => {
            const pose = placementAt(poses, spans, t)
            return SE3.compose(SE3.invert(placementChain(paper, pose)), placementChain(target, pose))
        }
        const read = slice ? t => slice.at(pencilParameter(flow, t))
            : held ? () => held : t => ({ position: flowPositionAt(flow, t) })
        const part = onPaper(target, chart, read, times, from, to, slice)
        projection = append(projection, part, trace.limit)
        const ride = instants?.get(to)
        if (ride) projection = append(projection, ride, trace.limit)
        if (projection === unavailable) return unavailable
    }
    return projection
}

export function instantCarriage({ target, paper }, passage, t, column = null) {
    if (passage.undersampled) return unavailable
    const chart = u => {
        const row = passage.sampleAtU(u)
        const pose = frame => row.get(frame.id) ?? localPoseAt(frame, t)
        return SE3.compose(SE3.invert(placementChain(paper, pose)), placementChain(target, pose))
    }
    const local = localPoseAt(target, t)
    return onPaper(target, chart, column?.at ?? (() => local), passage.segments ?? 1, 0, 1, column)
}

function onPaper(target, chart, read, segments, t0, t1, column) {
    const sample = t => {
        const row = read(t)
        const position = row.position && SE3.apply(chart(t), row.position)
        return new Map([[target.id, { ...row, position }]])
    }
    const pencil = { frame: target, spec: column?.spec, limits: column?.limits }
    const grid = pencilGrid(sample, [pencil], segments, t0, t1)
    const path = grid.get(target).through(t1)
    if (path === unavailable) return unavailable
    return { path, start: chart(t0), end: chart(t1) }
}
