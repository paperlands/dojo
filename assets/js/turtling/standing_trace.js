import { identicalPose, SE3 } from './se3.js'
import { frameWorldTransform, relativeTransform, worldTransform } from './frame_tree.js'
import { TraceBuilder } from './trace_builder.js'
import { pathFromTrace } from './geometry.js'
import { flowPolyline, flowPositionAtU, pencilParameter } from './flow.js'
import { pencilGrid } from './pencil.js'
import { TracePassage, previewLine, unavailable } from './trace_passage.js'
import { finite3 } from './laws/vec3.js'
import { readingPlan } from './laws/reading_plan.js'
import { readConfiguration } from './passage_reading.js'

const samePlace = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9)
const sameReading = (a, b) => a === b || (a && b &&
    a.length === b.length && a.every((part, i) => part === b[i]))

export function passageReadings(members, pump) {
    const subjects = Array.from(pump.readouts.producedFrames()).filter(frame => frame.plots?.size)
    return subjects.length ? readingPlan(members, subjects, pump) : []
}

export function interruptReadings(spec, position, { readouts, laws }) {
    const { target } = spec
    for (const trace of target.plots ?? []) trace.interrupt([spec], !position)
    const readings = passageReadings([target], { readouts, laws })
    let poses
    for (const image of readings) {
        if (!image.moving || !image.target.plots?.size) continue
        for (const trace of image.target.plots) {
            if (position) {
                if (!sameReading(trace.interrupted, image.writers)) continue
                poses ??= readConfiguration(readings, new Map([[target, { position }]])).poses
                const expected = poses.get(image.target)?.position
                if (!expected || !samePlace(expected, frameWorldTransform(image.target).position)) continue
            }
            trace.interrupt(image.writers, !position)
        }
    }
}
function observeVisits(frames, readings, { before, after }) {
    const row = positions => readConfiguration(readings, new Map(frames.map((frame, i) =>
        [frame, positions ? { position: positions[i] } : frameWorldTransform(frame)]))).poses
    const start = row(before), end = row(after)
    for (const { target, writers, moving, current } of readings) {
        if (!moving || !target.plots?.size || !current()) continue
        const from = start.get(target)?.position, to = end.get(target)?.position
        const passage = new TracePassage(from).visit(to)
        for (const trace of target.plots) trace.observe(writers, passage)
    }
}

function observedGrid(frames, columns, readings, sample, segments, start = 0, world = false) {
    if (!world && segments === 1) segments = 0
    if (!readings.length && !world) return pencilGrid(sample, columns, segments, start)
    const bases = new Map(frames.map(frame => [frame, worldTransform(frame)]))
    const local = new Map()
    if (world) for (const [frame, base] of bases) local.set(frame, SE3.invert(base))
    for (const { target, writers, current, moving, limits } of readings) {
        if (!moving || !target.plots?.size) continue
        columns.push({ frame: target, spec: writers, current, limits })
        local.set(target, SE3.invert(worldTransform(target)))
    }
    return pencilGrid(u => {
        const row = sample(u)
        const supplied = new Map()
        for (const [frame, base] of bases) {
            const pose = row.get(frame.id)
            if (!finite3(pose?.position)) continue
            supplied.set(frame, world ? (u === 1 ? frameWorldTransform(frame) : pose)
                : { position: SE3.apply(base, pose.position) })
        }
        const result = new Map(row)
        const { poses, denied, clearance } = readConfiguration(readings, supplied)
        for (const [frame, inverse] of local) {
            const pose = poses.get(frame)
            result.set(frame.id, { position: pose && SE3.apply(inverse, pose.position), region: pose?.region,
                clearance, denied: denied.has(frame) || !poses.has(frame) })
        }
        return result
    }, columns, segments, start)
}

function depositReadings(grid, u, driver) {
    for (const column of grid.values()) {
        if (!column.spec) continue
        const passage = column.current() ? column.through(u) : unavailable
        for (const trace of column.frame.plots) {
            if (driver && !column.readers.has(trace)) continue
            trace.observe(column.spec, passage)
        }
    }
}

export function projectRoads(entries, { destination, road, passage, readings = [] }) {
    const roads = new Map()
    if (road) roads.set(destination.id, road)
    if (!passage) return roads
    const frames = entries.map(e => e.frame)
    if (passage.kind === 'visits') {
        if (readings.length) observeVisits(frames, readings, passage)
        return roads
    }
    if (!passage.sampleAtU) return roads
    const world = passage.space !== 'local'
    const columns = !road && !world ? [] : entries.filter(({ frame }) => frame.plots?.size && !roads.has(frame.id))
        .map(({ frame }) => ({ frame, fixedGrid: world && !passage.adaptive }))
    const grid = observedGrid(frames, columns, readings, passage.sampleAtU,
        Math.max(1, passage.segments ?? 1), 0, world)
    depositReadings(grid, 1)
    for (const column of grid.values()) {
        if (column.spec) continue
        const path = column.through(1)
        if (path.kind === 'passage') path.land(column.frame.transform.deref().position)
        roads.set(column.frame.id, path)
    }
    return roads
}

export function observeSample(frame, from, { readouts, laws }) {
    const to = frame.present ? frame.transform.deref().position : null
    if (from && from.every((x, i) => x === to[i])) return
    if (frame.plots?.size) recordTravel(frame.plots, from, to, !!from)
    const readings = passageReadings([frame], { readouts, laws })
    if (!readings.length || !to) return
    if (!from) {
        const { poses } = readConfiguration(readings, new Map([[frame, { position: to }]]))
        for (const { target, moving, writers } of readings) {
            if (!moving || !target.plots?.size) continue
            const pose = poses.get(target)
            const end = pose && SE3.apply(SE3.invert(worldTransform(target)), pose.position)
            for (const trace of target.plots) trace.observe(writers, new TracePassage(null).stroke(end))
        }
        return
    }
    const sample = u => new Map([[frame.id, { position: from.map((x, i) => x + u * (to[i] - x)) }]])
    depositReadings(observedGrid([frame], [], readings, sample, 1, 0, true), 1)
}
const flying = new WeakMap()

export function observeFlight({ readouts, laws }, members) {
    const driver = members[0]
    const connected = driver.draw || driver.pass
    if (!connected && driver.kind !== 'linear') return
    const frames = members.map(m => m.target)
    const readings = passageReadings(frames, { readouts, laws })
    const columns = members.filter(m => connected && m.plotPath && m.target.plots?.size)
        .map(m => ({ frame: m.target }))
    if (!readings.length && !columns.length) return
    if (driver.segments > 1) columns.push({ frame: driver.target, fixedGrid: true })
    const sample = driver.group?.sampleAtU ?? (u => new Map([[driver.target.id, { position: flowPositionAtU(driver, u) }]]))
    const grid = observedGrid(frames, columns, readings, sample, driver.segments, driver.u0)
    flying.set(driver, grid)
    for (const column of grid.values()) {
        if (!column.spec) continue
        column.readers = new Set(column.frame.plots)
        for (const trace of column.readers) trace.flight = driver
    }
}

export function finishReadings(driver, t) {
    const grid = flying.get(driver)
    if (!grid) return
    flying.delete(driver)
    if (t > driver.t0) depositReadings(grid, pencilParameter(driver, t), driver)
    for (const { frame, spec } of grid.values()) {
        if (!spec) continue
        for (const trace of frame.plots) if (trace.flight === driver) trace.flight = null
    }
    return grid
}

export function finishLandings(landings) {
    for (const [trace, visits] of landings) {
        landings.delete(trace)
        if (!trace.plots.has(trace)) continue
        trace.pending = trace.interrupted = null
        trace.record(visits)
    }
}

export function recordTravel(plots, from, to, draw, points, departureBasis, travel) {
    const { passage, reading: spec, landings } = travel ?? {}
    for (const trace of plots) {
        const writers = trace.pending?.writers ?? trace.interrupted
        const visits = landings?.get(trace)
        const reading = draw && writers?.includes(spec)
        const borrowed = reading && trace.pending?.path
        const interrupted = reading && trace.interrupted
        const matched = borrowed && samePlace(borrowed.from, visits?.from ?? from) && samePlace(borrowed.end, to)
        if (reading && writers.length > 1 && !matched && landings) {
            landings.set(trace, (visits ?? new TracePassage(from, trace.limit)).visit(to))
            continue
        }
        if (visits) landings.delete(trace)
        trace.pending = trace.interrupted = null
        if (!draw) {
            trace.contact = null
            continue
        }
        if (matched || (borrowed?.separated && samePlace(borrowed.from, from))) {
            if (matched) borrowed.land(to)
            trace.record(borrowed, departureBasis)
            if (!matched) trace.contact = null
            continue
        }
        const basis = departureBasis && worldTransform(trace.target)
        const start = basis && !identicalPose(basis, departureBasis)
            ? SE3.apply(SE3.compose(SE3.invert(basis), departureBasis), from) : from
        const path = new TracePassage(start, trace.limit)
        if (interrupted || passage?.kind === 'visits' || points?.kind === 'unavailable') path.visit(to)
        else if (points?.kind === 'passage') path.append(points, samePlace)
        else if (points) for (const p of points) path.stroke(p)
        else path.stroke(to)
        trace.record(path, departureBasis)
    }
}

export function retireTraces(frame) {
    for (const trace of frame.plots ?? []) trace.retire()
    for (const trace of frame.papers ?? []) trace.retire()
}

export class StandingTrace {
    constructor(target, paper, max, publish, retire, markKey, pending) {
        this.markKey = markKey
        this.target = target
        this.paper = paper
        this.builder = new TraceBuilder(max)
        this.limit = max ?? Infinity
        this.contact = null
        this.publish = publish
        this.retire = retire
        this.plots = pending ?? (target.plots ??= new Set())
        this.plots.add(this)
        ;(paper.papers ??= new Set()).add(this)
    }

    detach() {
        this.flight = this.pending = null
        this.plots.delete(this)
        return this.paper.papers.delete(this)
    }

    read() {
        const basis = worldTransform(this.paper)
        return pathFromTrace(this.builder.seal(), p => SE3.apply(basis, p))
    }

    preview(t) {
        const flow = this.target?.inFlight
        const driver = flow?.group?.members[0] ?? flow ?? this.flight
        if (!driver || !Number.isFinite(t) || t <= driver.t0) return null
        const column = flying.get(driver)?.get(this.target)
        if (!driver.draw && !driver.pass && !column?.spec) return null
        if (!column) return flow ? flowPolyline(flow, t) : null
        if (column.current && !column.current()) return null
        return previewLine(column.through(pencilParameter(driver, t)))
    }

    interrupt(writers, absent) {
        if (absent) {
            this.pending = null
            this.interrupted = writers
        } else if (sameReading(this.interrupted, writers)) {
            this.interrupted = this.contact = null
        }
    }
    observe(writers, passage) {
        if (passage.kind === 'unavailable' || passage.overflow) return this.interrupt(writers, true)
        const start = this.target.transform.deref().position
        const prior = this.pending && sameReading(this.pending.writers, writers) ? this.pending.path : null
        this.pending = null
        const adjacent = prior && passage.from && samePlace(prior.end, passage.from)
        const keep = prior && (adjacent || prior.separated || passage.separated)
        const path = keep ? prior : new TracePassage(start, this.limit)
        if (!samePlace(start, path.from)) return
        if (!passage.from || !samePlace(path.end, passage.from)) {
            if (!keep && !passage.separated) return
            path.break()
        }
        path.append(passage, samePlace)
        if (!path.end) {
            this.record(path)
            this.interrupt(writers, true)
        } else if (start.every((x, i) => x === path.end[i])) this.record(path)
        else this.pending = { writers, path }
    }

    record(path, departureBasis) {
        const chart = relativeTransform(this.target, this.paper)
        const basis = departureBasis ? SE3.compose(SE3.invert(worldTransform(this.paper)), departureBasis) : chart
        let lifted = !identicalPose(this.contact, basis)
        const before = this.builder.pointCount
        for (const event of path.events) {
            if (event.kind === 'break') {
                this.contact = null
                lifted = true
                continue
            }
            if (event.kind === 'visit') {
                if (lifted && !this.builder.recordPlace(SE3.apply(chart, event.point))) break
            } else {
                let from = SE3.apply(chart, event.points[0])
                for (let i = 1; i < event.points.length; i++) {
                    const next = SE3.apply(chart, event.points[i])
                    if (!this.builder.recordSegment(from, next, true, null, lifted)) break
                    lifted = false
                    from = next
                }
                if (this.builder.truncatedAtTail) break
            }
            this.contact = chart
            lifted = true
        }
        if (this.builder.truncatedAtTail || this.builder.pointCount !== before) this.show()
    }

    show() {
        const cut = this.builder.seal()
        this.publish(cut.truncatedAtTail ? null : pathFromTrace(cut, p => p), cut.pointCount)
    }
}
