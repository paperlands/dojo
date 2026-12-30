import { geometryCall, isPath, makePath, recordPlace } from './geometry.js'
import { Rule } from './mafs/rule.js'
import { captureRule } from './mafs/capture.js'
import { openRule } from './inquiry.js'
import { DomainRefusal, sameValue } from './mafs/tower.js'
import { numericDomain, projectedPosition } from './mafs/projection.js'
import { DEFAULT_CURVE_SEGMENTS, pencilGrid } from './pencil.js'
import { SPACE, toSpace } from './space.js'
import { finiteVisits, interpolate } from './traversal.js'


export function constructPath(evaluator, ast, context, frame = null) {
    const [rule, traversal] = ast.children
    const { paths, traceMax } = evaluator
    if (evaluator.reads) evaluator.reads.constructedPath = true
    const term = evaluator.reads?.captured && evaluator.reads.node
    if (term) term.construct = args => geometryCall('path', args.length === 2 ? [args[1], args[0]] : args)
    function answer(question, build) {
        let callers = paths.get(ast)
        if (!callers) paths.set(ast, callers = new WeakMap())
        const site = evaluator.pathSite ?? ast
        const previous = callers.get(site)
        if (previous && sameValue(question, previous.question)) return previous.answer
        const answer = build()
        callers.set(site, { question, answer })
        return answer
    }
    if (ast.children.length === 2) {
        const source = evaluator.run(traversal, context, false, frame)
        const itinerary = isPath(source) || source?.kind === 'span' || source?.kind === 'stops'
        let value
        try { value = evaluator.run(rule, context, false, frame) }
        catch (error) {
            if (itinerary && rule.type === 'operand' && error instanceof ReferenceError)
                throw new DomainRefusal('path', 'a unary function', rule.value)
            throw error
        }
        if (itinerary) {
            if (!(value instanceof Rule)) throw new DomainRefusal('path', 'a unary function', rule.value)
            const first = isPath(source) ? source.runs.find(run => run.length)?.[0]
                : source.kind === 'span' ? source.start : source.values[0]
            const capture = first == null ? null : captureRule(evaluator, value, first, context)
            if (term) term.construct = ([route, fn]) => {
                if (fn.entry !== value.entry) throw new DomainRefusal('path', 'the captured rule', rule.value)
                return sweepPathOf(route, capture, traceMax)
            }
            return answer([value, source, traceMax, ...(capture?.inputs ?? [])], () =>
                sweepPathOf(source, capture, traceMax, evaluator.sweeps))
        }
        if (value instanceof Rule) throw new DomainRefusal('path', 'a traversal (span, stops or path)', typeof source)
        const places = [value, source]
        return answer(places, () => geometryCall('path', places))
    }
    const places = ast.children.map(child => evaluator.run(child, context, false, frame))
    return answer(places, () => geometryCall('path', places))
}
function sweepPath(sample, limit) {
    const column = { key: 'sweep', spec: true }
    const row = u => new Map([[column.key, sample(u)]])
    pencilGrid(row, [column], 4 * DEFAULT_CURVE_SEGMENTS)
    const passage = column.through(1)
    const runs = []
    let count = 0
    for (const event of passage.events) {
        if (event.kind === 'break') continue
        const run = event.kind === 'visit' ? [event.point] : event.points
        runs.push(run)
        count += run.length
    }
    if (!passage.events.length && passage.from) {
        runs.push([passage.from])
        count++
    }
    if (count > limit) throw new DomainRefusal('path', 'at most ' + limit + ' places', count)
    return makePath(runs)
}

function project(value) {
    if (!Array.isArray(value) || !value.length) throw new DomainRefusal('path', 'a rule returning a place', typeof value)
    return toSpace(value)
}

function sweepPathOf(source, capture, limit, sweeps) {
    if (!sweeps || !capture?.formula || sweeps.next.length >= sweeps.limit || isPath(source))
        return drawSweep(source, capture, limit)
    const route = source.kind === 'span' ? [source.start, source.end] : source.values
    if (route.length >= sweeps.remaining || !route.every(Number.isFinite)) return drawSweep(source, capture, limit)
    const formula = capture.formula(sweeps.remaining - route.length)
    if (!formula) return drawSweep(source, capture, limit)
    const cost = formula.length + route.length
    const question = [limit, source.kind, formula, [...route]]
    const matches = item => sameValue(item.question, question)
    const current = sweeps.next.find(matches)
    if (current) return current.answer
    const match = sweeps.prior.find(matches)
    const answer = match?.answer ?? drawSweep(source, capture, limit)
    const size = cost + answer.runs.reduce((n, run) => n + run.length, 0)
    if (size <= sweeps.remaining) {
        sweeps.next.push(match ?? { question, answer })
        sweeps.remaining -= size
    }
    return answer
}

function drawSweep(source, capture, limit) {
    function sample(input, partitionAt) {
        const domain = numericDomain()
        const result = capture.apply(input, { domain })
        if (!result.ok) throw new DomainRefusal('path', 'a readable rule', result.message ?? result.kind)
        domain.consume([result.value], SPACE)
        if (partitionAt) domain.push('side', partitionAt(input))
        return projectedPosition(domain, project(result.value)) ?? { position: null }
    }
    if (source?.kind !== 'span') {
        const runs = []
        let extend = false, count = 0
        for (const { place, start } of finiteVisits(source, 'path')) {
            if (++count > limit) throw new DomainRefusal('path', 'at most ' + limit + ' visits', count)
            const point = sample(place).position
            if (point) recordPlace(runs, point, extend && !start)
            extend = !!point
        }
        return makePath(runs)
    }
    if (source.start === source.end) {
        const point = sample(source.start).position
        if (point && limit < 1) throw new DomainRefusal('path', 'a place budget', limit)
        return makePath(point ? [[point]] : [])
    }
    const partitionAt = openRule(capture, SPACE).restriction.onSpan(source.start, source.end)
    return sweepPath(u => sample(interpolate(source,u), partitionAt), limit)
}
