import { identicalPose, SE3 } from './se3.js'
import { frameWorldTransform, metaRootFrame, placementHeads, relativeTransform, worldTransform } from './frame_tree.js'
import { TraceBuilder } from './trace_builder.js'
import { makePath, pathFromTrace } from './geometry.js'
import { connectedPassage, flowPolyline, pencilParameter, turnsInPlace } from './flow.js'
import { flightGrid, observedGrid } from './reading_grid.js'
import { TracePassage, previewLine, samePlace, unavailable } from './trace_passage.js'
import { readingPlan } from './laws/reading_plan.js'
import { readConfiguration } from './passage_reading.js'
import { instantCarriage, paperPassage, rememberCarriage } from './paper_passage.js'

const sameReading = (a, b) => a === b || (a && b &&
    a.length === b.length && a.every((part, i) => part === b[i]))

export function passageReadings(members, pump, instant) {
    const subjects = Array.from(pump.readouts.producedFrames()).filter(frame => frame.plots?.size)
    return subjects.length ? readingPlan(members, subjects, pump, instant) : []
}

export function interruptReadings(spec, position, { readouts, laws }) {
    const { target } = spec
    for (const trace of target.plots ?? []) trace.interrupt([spec], !position)
    const readings = passageReadings([target], { readouts, laws })
    let poses
    for (const image of readings) {
        if (!image.writers || !image.moving || !image.target.plots?.size) continue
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
function observeVisits(frames, readings, { before, after }, instant) {
    const row = positions => readConfiguration(readings, new Map(frames.map((frame, i) =>
        [frame, positions ? { position: positions[i] } : frameWorldTransform(frame)]))).poses
    const start = row(before), end = row(after)
    for (const { target, writers, moving, current, ride } of readings) {
        if (!writers || !moving || !target.plots?.size || !current()) continue
        const from = start.get(target)?.position, to = end.get(target)?.position
        const passage = new TracePassage(from).visit(to)
        for (const trace of target.plots) {
            if (!ride) trace.observe(writers, passage)
            else if (trace.flight === ride) rememberCarriage(trace, instant, null, { ride })
        }
    }
}


function depositReadings(grid, u, driver, end, instantPassage) {
    for (const column of grid.values()) {
        if (!column.spec) continue
        const passage = column.current() ? column.through(u) : unavailable
        for (const trace of column.frame.plots) {
            if (driver && !column.readers.has(trace)) continue
            if (column.ride) {
                if (column.ride === trace.flight) rememberCarriage(trace, end, passage === unavailable ? null : instantPassage, column)
                continue
            }
            const projection = driver && passage !== unavailable ? paperPassage(driver, trace, end, column) : null
            trace.observe(column.spec, passage, projection)
        }
    }
}

function carriedTraces(frames) {
    const traces = new Set()
    for (const frame of frames) {
        for (const trace of frame.carriedPlots ?? []) traces.add(trace)
    }
    return traces
}

function atRestLocally({ target }) {
    return !target.inFlight || turnsInPlace(target.inFlight)
}

function carriedPassage(trace, t, position = trace.target.transform.deref().position) {
    for (const carrier of trace.carriers) {
        const flow = carrier.inFlight
        if (!flow || t <= flow.t0) continue
        if (!flow.draw && !flow.pass && !turnsInPlace(flow) && !flow.plotPath) continue
        return paperPassage(flow, trace, t, null, { since: trace.through, position })
    }
    return null
}

function cutTrace(trace, t, position) {
    if (atRestLocally(trace)) {
        const projection = carriedPassage(trace, t, position)
        if (projection) trace.recordProjection(projection)
    }
    trace.through = t
}

export function cutCarriage(members, t) {
    if (!members.some(m => m.target?.carriedPlots?.size || m.target?.plots?.size)) return
    const frames = members.map(m => m.target)
    const traces = carriedTraces(frames)
    for (const frame of frames) {
        for (const trace of frame.plots ?? []) if (trace.carriers.length) traces.add(trace)
    }
    for (const trace of traces) cutTrace(trace, t)
}
export function projectRoads(entries, { destination, jump, road, passage, readings = [] }) {
    const roads = new Map()
    if (road) roads.set(destination.id, road)
    if (!passage) return roads
    const frames = entries.map(e => e.frame)
    const instant = frames.length ? metaRootFrame(frames[0])._frontier : undefined
    if (jump || (passage.space === 'local' && passage.sampleAtU)) {
        for (const trace of carriedTraces(frames)) {
            if (!atRestLocally(trace)) {
                rememberCarriage(trace, instant, jump ? null : passage)
                continue
            }
            if (jump) continue
            cutTrace(trace, instant)
            trace.recordProjection(instantCarriage(trace, passage, instant))
        }
    }
    if (passage.kind === 'visits') {
        if (readings.length) observeVisits(frames, readings, passage, instant)
        return roads
    }
    if (!passage.sampleAtU) return roads
    const world = passage.space !== 'local'
    const columns = !road && !world && !passage.plotPath ? [] : entries.filter(({ frame }) => frame.plots?.size && !roads.has(frame.id))
        .map(({ frame }) => ({ frame, fixedGrid: world && !passage.adaptive }))
    const grid = observedGrid(frames, columns, readings, {
        ...passage, segments: Math.max(1, passage.segments ?? 1), world, instant,
    })
    depositReadings(grid, 1, null, instant, jump ? null : passage)
    for (const column of grid.values()) {
        if (column.spec) continue
        const path = column.through(1)
        if (path.kind === 'passage') path.land(column.frame.transform.deref().position)
        roads.set(column.frame.id, path)
    }
    return roads
}

export function observeSample(frame, from, { readouts, laws, registry }) {
    const to = frame.present ? frame.transform.deref().position : null
    if (from && from.every((x, i) => x === to[i])) return
    if (frame.plots?.size) recordTravel(frame.plots, from, to, !!from)
    if (!to) return
    const readings = passageReadings([frame], { readouts, laws, registry })
    if (!readings.length) return
    if (!from) {
        const { poses } = readConfiguration(readings, new Map([[frame, { position: to }]]))
        for (const { target, moving, writers } of readings) {
            if (!writers || !moving || !target.plots?.size) continue
            const pose = poses.get(target)
            const end = pose && SE3.apply(SE3.invert(worldTransform(target)), pose.position)
            for (const trace of target.plots) trace.observe(writers, new TracePassage(null).stroke(end))
        }
        return
    }
    const sample = u => new Map([[frame.id, { position: from.map((x, i) => x + u * (to[i] - x)) }]])
    depositReadings(observedGrid([frame], [], readings, { sampleAtU: sample, segments: 1, world: true }), 1)
}
const flying = new WeakMap()

export function observeFlight({ readouts, laws, registry }, members) {
    const driver = members[0]
    const frames = members.map(m => m.target)
    const readings = passageReadings(frames, { readouts, laws, registry })
    const columns = members.filter(m => m.plotPath && m.target.plots?.size && connectedPassage(m))
        .map(m => ({ frame: m.target }))
    if (!readings.length && !columns.length) return
    if (driver.segments > 1) columns.push({ frame: driver.target, fixedGrid: true })
    const readers = new Map()
    for (const { target, moving, writers, unsupported } of readings) {
        if (!moving || !writers || !target.plots?.size) continue
        readers.set(target, new Set(target.plots))
        if (!unsupported) for (const trace of target.plots) trace.flight = driver
    }
    flying.set(driver, flightGrid(members, frames, columns, readings, readers))
}

export function finishReadings(driver, t) {
    if (driver?.target && t !== undefined) cutCarriage(driver.group?.members ?? [driver], t)
    const grid = flying.get(driver)?.()
    if (!grid) return
    flying.delete(driver)
    if (t > driver.t0) depositReadings(grid, pencilParameter(driver, t), driver, t)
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
        const instant = !travel?.flow && trace.carriers.length ? metaRootFrame(trace.target)._frontier : undefined
        if (instant !== undefined) cutTrace(trace, instant, from)
        const writers = trace.pending?.writers ?? trace.interrupted
        const visits = landings?.get(trace)
        const reading = draw && writers?.includes(spec)
        const borrowed = reading && trace.pending?.path
        const projection = reading && trace.pending?.projection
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
        const projected = travel?.flow && paperPassage(travel.flow, trace, travel.tEnd)
        if (projected) {
            trace.recordProjection(projected)
            continue
        }
        if (matched || (borrowed?.separated && samePlace(borrowed.from, from))) {
            if (matched) borrowed.land(to)
            trace.record(borrowed, departureBasis, projection)
            if (!matched) trace.contact = null
            continue
        }
        const basis = departureBasis && worldTransform(trace.target)
        const start = basis && !identicalPose(basis, departureBasis)
            ? SE3.apply(SE3.compose(SE3.invert(basis), departureBasis), from) : from
        const path = new TracePassage(start, trace.limit)
        if (interrupted || borrowed || passage?.kind === 'visits' || points?.kind === 'unavailable') path.visit(to)
        else if (points?.kind === 'passage') path.append(points, samePlace)
        else if (points) for (const p of points) path.stroke(p)
        else path.stroke(to)
        trace.record(path, departureBasis, null, instant)
    }
}

export function retireTraces(frame) {
    for (const trace of frame.plots ?? []) trace.retire()
    for (const trace of frame.papers ?? []) trace.retire()
}

function placed(path, basis) {
    if (!path || identicalPose(basis, SE3.identity())) return path
    return makePath(path.runs.map(run => run.map(p => SE3.apply(basis, p))))
}

export function mountPath(paper, retire) {
    const birth = worldTransform(paper)
    const basis = SE3.invert(birth)
    const mark = {
        retire,
        detach: () => paper.papers.delete(mark),
        onPaper: path => placed(path, basis),
        read(path) {
            const current = worldTransform(paper)
            return identicalPose(current, birth) ? path : placed(path, SE3.compose(current, basis))
        },
    }
    ;(paper.papers ??= new Set()).add(mark)
    return mark
}

export class StandingTrace {
    constructor(target, paper, max, publish, retire, markKey, pending) {
        this.markKey = markKey
        this.paper = paper
        this.builder = new TraceBuilder(max)
        this.limit = max ?? Infinity
        this.contact = null
        this.publish = publish
        this.retire = retire
        this.plots = pending ?? (target.plots ??= new Set())
        this.plots.add(this)
        this.carriers = []
        if (target) this.attach(target)
        ;(paper.papers ??= new Set()).add(this)
    }

    detach() {
        this.flight = this.pending = this.rides = null
        this.plots.delete(this)
        for (const frame of this.carriers) frame.carriedPlots.delete(this)
        this.carriers.length = 0
        return this.paper.papers.delete(this)
    }

    attach(target) {
        this.target = target
        if (target === this.paper) return
        for (const head of placementHeads(target)) {
            this.carriers.push(head)
            ;(head.carriedPlots ??= new Set()).add(this)
        }
    }

    read() {
        const basis = worldTransform(this.paper)
        return pathFromTrace(this.builder.seal(), p => SE3.apply(basis, p))
    }

    previewOnPaper(t) {
        return this.preview(t, true)
    }

    preview(t, onPaper = false) {
        const flow = this.target?.inFlight
        if (this.carriers.length && atRestLocally(this)) {
            const projection = carriedPassage(this, t)
            if (projection) return projection === unavailable ? null : previewLine(projection.path)
        }
        const driver = flow?.group?.members[0] ?? flow ?? this.flight
        if (!driver || !Number.isFinite(t) || t <= driver.t0) return null
        const column = flying.get(driver)?.().get(this.target)
        if (!connectedPassage(flow ?? driver) && !column?.spec) return null
        if (column?.current && !column.current()) return null
        const path = column?.through(pencilParameter(driver, t))
        if (path === unavailable) return null
        if (onPaper) {
            const projected = paperPassage(flow ?? driver, this, t, flow ? null : column)
            if (projected) return projected === unavailable ? null : previewLine(projected.path)
        }
        const line = path ? previewLine(path) : flow && flowPolyline(flow, t)
        if (!onPaper || !line) return line
        const chart = relativeTransform(this.target, this.paper, t)
        return line.map(point => point && SE3.apply(chart, point))
    }

    interrupt(writers, absent) {
        if (absent) {
            this.pending = null
            this.interrupted = writers
        } else if (sameReading(this.interrupted, writers)) {
            this.interrupted = this.contact = null
        }
    }
    observe(writers, passage, projection = null) {
        if (passage.kind === 'unavailable' || passage.overflow || projection === unavailable) return this.interrupt(writers, true)
        const start = this.target.transform.deref().position
        const saved = this.pending && sameReading(this.pending.writers, writers) ? this.pending : null
        const prior = saved?.path
        this.pending = null
        const adjacent = prior && passage.from && samePlace(prior.end, passage.from)
        const keep = prior && (adjacent || prior.separated || passage.separated)
        if (keep && (saved.projection || projection)) {
            if (!saved.projection || !projection) return this.interrupt(writers, true)
            saved.projection.path.append(projection.path, samePlace)
            projection = { ...saved.projection, end: projection.end }
        }
        const path = keep ? prior : new TracePassage(start, this.limit)
        if (!samePlace(start, path.from)) return
        if (!passage.from || !samePlace(path.end, passage.from)) {
            if (!keep && !passage.separated) return this.interrupt(writers, true)
            path.break()
        }
        path.append(passage, samePlace)
        if (!path.end) {
            this.record(path, null, projection)
            this.interrupt(writers, true)
        } else if (start.every((x, i) => x === path.end[i])) this.record(path, null, projection)
        else this.pending = { writers, path, projection }
    }

    recordProjection(projection) {
        if (projection === unavailable) this.contact = null
        else this.deposit(projection.path, SE3.identity(), projection.start, projection.end)
    }

    record(path, departureBasis, projection, t) {
        if (projection) return this.recordProjection(projection)
        const chart = relativeTransform(this.target, this.paper, t)
        const basis = departureBasis ? SE3.compose(SE3.invert(worldTransform(this.paper, t)), departureBasis) : chart
        this.deposit(path, chart, basis, chart)
    }

    deposit(path, chart, start, end) {
        let lifted = !identicalPose(this.contact, start)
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
            this.contact = end
            lifted = true
        }
        if (this.builder.truncatedAtTail || this.builder.pointCount !== before) this.show()
    }

    show() {
        const cut = this.builder.seal()
        this.publish(cut.truncatedAtTail ? null : pathFromTrace(cut, p => p), cut.pointCount)
    }
}
