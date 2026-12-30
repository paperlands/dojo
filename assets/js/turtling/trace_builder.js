const K = 64
const freeze = Object.freeze

function placedChunk(prev, startIndex, local, project, spans, counters) {
    let points
    return freeze({
        prev, startIndex,
        get points() {
            if (points) return points
            const end = Math.min(startIndex + K, local.length)
            const chunk = []
            for (let i = startIndex; i < end; i++) {
                chunk.push(freeze({ pt: freeze(project(local[i])), cont: i === 0 ? 0 : 1, span: spans[i] }))
            }
            counters.coordCopies += chunk.length
            return points = freeze(chunk)
        },
    })
}

export function recordAcceptedSegment(state, from, to, continuous) {
    state.traceBuilder.recordSegment(from, to, continuous, state.traceSpan, state.rebased)
    state.rebased = false
}

export function retainTravel(state, from, to, samples, draw, convert, fromWorld) {
    const basis = convert ?? state.deps.space.sample()
    const start = draw && (state.rebased || !state.traceBuilder.pointCount)
        ? fromWorld ?? basis.toWorldPoint(from) : null
    if (!samples) return recordAcceptedSegment(state, start, basis.toWorldPoint(to), draw)
    for (let i = 0; i < samples.length; i++) {
        recordAcceptedSegment(state, i ? null : start, basis.toWorldPoint(samples[i]), draw)
    }
}

export class TraceBuilder {
    #head = null
    #tail = []
    #count = 0
    #truncated = false
    #sealed = null
    #max
    #version = 0
    #runs = null
    #runsVersion = -1
    constructor(max = Infinity) { this.#max = max }

    get pointCount() { return this.#count }
    get lastPoint() { return (this.#tail.at(-1) ?? this.#head?.points.at(-1))?.pt }
    get truncatedAtTail() { return this.#truncated }
    counters = { coordCopies: 0, tailRefCopies: 0, spineRefCopies: 0 }

    #chunk(points) {
        return freeze({ prev: this.#head, startIndex: this.#count - points.length, points: freeze(points) })
    }

    #append(pt, cont, span) {
        this.#tail.push(freeze({ pt: freeze([pt[0], pt[1], pt[2]]), cont, span }))
        this.counters.coordCopies++
        this.#count++
        this.#version++
        if (this.#tail.length === K) {
            this.#head = this.#chunk(this.#tail)
            this.#tail = []
        }
    }

    recordSegment(from, to, continuous, span = null, rebased = false) {
        const start = continuous && (!this.#count || rebased)
        if (this.#truncated || this.#count + (start ? 2 : 1) > this.#max) {
            this.#truncated = true
            return false
        }
        const where = span && freeze({ line: span.line, endLine: span.endLine })
        if (start) this.#append(from, 0, where)
        this.#append(to, continuous ? 1 : 0, where)
        return true
    }

    recordPlace(pt, span = null) { return this.recordSegment(null, pt, false, span) }

    seedLocalStroke(local, project, spans) {
        if (this.#count || this.#truncated || local.length > this.#max) return false
        for (let i = 0; i < local.length; i += K) {
            this.#head = placedChunk(this.#head, i, local, project, spans, this.counters)
        }
        this.#count = local.length
        this.#version++
        return true
    }

    #source

    coverage(start = this.#count) {
        this.#source ??= Symbol()
        return freeze({ source: this.#source, start, end: this.#count })
    }

    *uncoveredRuns(covered) {
        const spans = covered.get(this.#source)
        if (!spans) {
            for (const [i, points] of this.materializeRuns().entries()) yield { points, birth: i === 0 }
            return
        }
        if (spans.reduce((n, s) => n + s.end - s.start, 0) === this.#count) return
        spans.sort((a, b) => a.start - b.start)
        let i = 0, j = 0, previous, points
        for (const { pt, cont } of tracePoints(this.seal())) {
            while (j < spans.length && spans[j].end <= i) j++
            if (cont && !(spans[j]?.start <= i)) {
                points ??= [previous]
                points.push(pt)
            } else if (points) {
                yield { points, birth: points.length === i }
                points = null
            }
            previous = pt
            i++
        }
        if (points) yield { points, birth: points.length === i }
    }
    materializeRuns() {
        if (this.#runsVersion === this.#version) return this.#runs
        const chunks = []
        for (let node = this.#head; node; node = node.prev) chunks.push(node)
        const runs = []
        const emit = (point) => {
            if (point.cont && runs.length) runs[runs.length - 1].push(point.pt)
            else runs.push([point.pt])
        }
        while (chunks.length) {
            for (const point of chunks.pop().points) emit(point)
        }
        for (const point of this.#tail) emit(point)
        for (const run of runs) freeze(run)
        this.#runs = freeze(runs)
        this.#runsVersion = this.#version
        return this.#runs
    }

    seal(extent = 'open') {
        const prev = this.#sealed
        if (prev?.pointCount === this.#count && prev.extent === extent && prev.truncatedAtTail === this.#truncated) return prev
        let tail = this.#head
        if (prev?.pointCount === this.#count) tail = prev.tail
        else if (this.#tail.length) {
            tail = this.#chunk(this.#tail.slice())
            this.counters.tailRefCopies += this.#tail.length
        }
        return this.#sealed = freeze({ tail, pointCount: this.#count, intactFromBirth: true, truncatedAtTail: this.#truncated, extent })
    }
}

export function wholeWalk(root, query) {
    if (!root.intactFromBirth || root.truncatedAtTail || root.executionTruncated) {
        const reason = root.executionTruncated ? 'execution-truncated' : root.truncatedAtTail ? 'trace-overflow' : 'missing-prefix'
        return { kind: 'unavailable', reason }
    }
    return query(tracePoints(root))
}

export function forEachTracePoint(root, visit, nextIndex = 0) {
    if (nextIndex >= root.pointCount) return
    const chunks = []
    for (let node = root.tail; node; node = node.prev) {
        chunks.push(node)
        if (node.startIndex <= nextIndex) break
    }
    for (let c = chunks.length - 1; c >= 0; c--) {
        const { points, startIndex } = chunks[c]
        for (let i = Math.max(0, nextIndex - startIndex); i < points.length; i++) {
            if (visit(points[i]) === false) return
        }
    }
}

export function* tracePoints(root, nextIndex = 0) {
    if (nextIndex >= root.pointCount) return
    const chunks = []
    for (let node = root.tail; node; node = node.prev) {
        chunks.push(node)
        if (node.startIndex <= nextIndex) break
    }
    while (chunks.length) {
        const { points, startIndex } = chunks.pop()
        for (let i = Math.max(0, nextIndex - startIndex); i < points.length; i++) yield points[i]
    }
}
