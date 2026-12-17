import { geometryCall, isPath, makePath, recordPlace } from './geometry.js'
import { DomainRefusal, sameValue } from './mafs/tower.js'
import { projectionDomain } from './passage_reading.js'
import { DEFAULT_CURVE_SEGMENTS, pencilGrid } from './pencil.js'
import { SPACE, toSpace } from './space.js'
import { finiteVisits, interpolate } from './traversal.js'

function capture(evaluator, name, place, context) {
    const outer = evaluator.reads
    const reads = outer ?? evaluator.beginReads()
    const before = reads.inputs.length, sample = reads.sample
    reads.sample = () => { throw new DomainRefusal('path', 'a deterministic rule', 'random; give the draw a name first') }
    try {
        evaluator.applyFunction(name, [place], context)
        return reads.inputs.slice(before)
    } finally {
        reads.sample = sample
        evaluator.reads = outer
    }
}

function sampler(evaluator, name, context, inputs) {
    const values = new Map()
    for (const [origin, key, args, value] of inputs) {
        if (origin !== 'external') continue
        if (args) throw new DomainRefusal('path', 'a named external reading', key)
        values.set(key, value)
    }
    const local = Object.create(evaluator)
    local.reads = null
    local.owns = null
    local.resolveExternal = key => values.get(key)
    local.resolveSubjectFacet = (subject, property) => values.get(`@${subject.id}.${property}`)
    return (input, domain) => {
        local.domain = domain
        return local.applyFunction(name, [input], context)
    }
}

export function constructPath(evaluator, ast, context) {
    const [rule, traversal] = ast.children
    const { paths, traceMax } = evaluator
    if (evaluator.reads) evaluator.reads.constructedPath = true
    function answer(question, build) {
        const prior = paths.get(ast)
        if (prior && sameValue(question, prior.question)) return prior.answer
        const value = build()
        paths.set(ast, { question, answer: value })
        return value
    }
    if (ast.children.length === 2 && rule.type === 'operand') {
        const source = evaluator.run(traversal, context)
        const unary = evaluator.userEntry(rule.value, 1)
        if (isPath(source) || source?.kind === 'span' || source?.kind === 'stops') {
            if (!unary) throw new DomainRefusal('path', 'a unary function', rule.value)
            const first = isPath(source) ? source.runs.find(run => run.length)?.[0]
                : source.kind === 'span' ? source.start : source.values[0]
            const inputs = first == null ? [] : capture(evaluator, rule.value, first, context)
            return answer([source, traceMax, ...inputs], () =>
                sweepPathOf(source, sampler(evaluator, rule.value, context, inputs), traceMax))
        }
        if (unary && !Object.hasOwn(context, rule.value) && !evaluator.owns?.(rule.value)) {
            throw new DomainRefusal('path', 'a traversal (span, stops or path)', typeof source)
        }
        const places = [evaluator.run(rule,context), source]
        return answer(places, () => geometryCall('path', places))
    }
    const places = ast.children.map(child => evaluator.run(child, context))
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

function sweepPathOf(source, evaluate, limit) {
    if (source?.kind !== 'span') {
        const runs = []
        let extend = false, count = 0
        for (const { place, start } of finiteVisits(source, 'path')) {
            if (++count > limit) throw new DomainRefusal('path', 'at most ' + limit + ' visits', count)
            const point = project(evaluate(place))
            if (point) recordPlace(runs, point, extend && !start)
            extend = !!point
        }
        return makePath(runs)
    }
    if (source.start === source.end) {
        const point = project(evaluate(source.start))
        if (point && limit < 1) throw new DomainRefusal('path', 'a place budget', limit)
        return makePath(point ? [[point]] : [])
    }
    return sweepPath(u => {
        const domain = projectionDomain()
        const value = evaluate(interpolate(source,u), domain)
        domain.consume([value], SPACE)
        return { position: project(value), region: domain.cells.size ? Array.from(domain.cells).flat() : null }
    }, limit)
}
