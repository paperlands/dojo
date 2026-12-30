import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { openRule } from '../../../assets/js/turtling/inquiry.js'
import { fraction, indeterminate } from '../../../assets/js/turtling/mafs/fraction.js'
import { evaluate, leading, splitCommon, zero } from '../../../assets/js/turtling/mafs/polynomial.js'
import { rationalNames, Restriction } from '../../../assets/js/turtling/mafs/restriction.js'
import { ratioCompare, ratioDiv, rationalOfValue } from '../../../assets/js/turtling/mafs/rational.js'

export const awayFromZero = new Restriction([indeterminate('x').n])

export function captureProgram(source, name, place = 0) {
    const parser = new Parser(), evaluator = new Evaluator()
    evaluator.userFunctions = parser.userspace
    let last = null
    for (const node of parseProgram(source)) {
        if (node.type === 'Empty') continue
        if (node.type !== 'Call' || node.value !== 'fn' || node.children.length !== 2)
            throw new Error('Expected fn definitions only')
        const signature = node.children[0].value
        const { name: fnName } = parser.extractSignature(parser.parseSignature(signature))
        parser.defineFunction(signature, node.children[1].value)
        last = fnName
    }
    const target = name ?? last
    if (!target || !parser.userspace.has(`${target}:1`))
        throw new Error(`Expected unary fn definition: ${target ?? '(none)'}`)
    const rule = evaluator.run(parser.parse(target), {})
    return captureRule(evaluator, rule, place)
}

function evalScalar(coord, x) {
    const { n, d } = fraction(coord)
    return ratioDiv(evaluate(n, x), evaluate(d, x))
}

function exactPlace(value, x) {
    if (!Array.isArray(value)) return evalScalar(value, x)
    const out = value.map(c => evalScalar(c, x))
    return out.every(Boolean) ? out : null
}

function candidateOf(form) {
    if (!form.ok) return null
    if (!Array.isArray(form.value)) return form.value
    if (form.value.length < 2) return undefined
    return form.value.length >= 3
        ? [form.value[0], form.value[1], form.value[2]]
        : [form.value[0], form.value[1], zero]
}

function pairVisits(candidate, inputs, restriction) {
    const visits = inputs.map(input => ({ input, place: exactPlace(candidate, input) }))
    return visits.some(v => v.place === null)
        ? { kind: 'unresolved', restriction }
        : { kind: 'finite', visits, restriction }
}

export function pullback(rel, inputs, capture, options = {}) {
    if (typeof capture?.apply !== 'function')
        return { kind: 'unresolved', reason: 'Expected a captured transformation' }
    return openFlight(capture).pullback(rel, inputs, options)
}

export function openFlight(capture) {
    const form = openRule(capture, 3)
    const candidate = candidateOf(form)
    return {
        candidate,
        restriction: form.restriction,
        at(input) {
            const x = rationalOfValue(input)
            return candidate != null && x && form.restriction.allows(x) ? exactPlace(candidate, x) : null
        },
        pullback: (rel, inputs, options) => solve(rel, inputs, form, candidate, options),
    }
}

function solve(rel, inputs, form, candidate, options) {
    if (candidate === undefined)
        return { kind: 'unresolved', reason: 'Expected a 2D or 3D curve', restriction: form.restriction }
    const rowResult = rel.residuals(inputs, candidate, options)
    if (rowResult.kind !== 'residuals')
        return { kind: 'unresolved', reason: rowResult.reason, restriction: form.restriction }
    const restriction = form.restriction.meet(rowResult.restriction)
    if (restriction.excludedCount === Infinity)
        return { kind: 'finite', visits: [], restriction }
    if (!form.ok || !rowResult.ok || !restriction.complete || restriction.excludedCount === null)
        return { kind: 'unresolved', restriction }
    const active = rowResult.residuals.map(r => r.n).filter(n => n.size > 0)
    if (!active.length) {
        const except = restriction.names()
        return except
            ? { kind: 'family', except, restriction }
            : { kind: 'family', exceptCount: restriction.excludedCount, restriction }
    }
    if (active.some(n => !leading(n)))
        return { kind: 'finite', visits: [], restriction }
    try {
        let common = active[0]
        for (let i = 1; i < active.length; i++) {
            const split = splitCommon(common, active[i])
            if (!split) return { kind: 'finite', visits: [], restriction }
            common = split[2]
        }
        const roots = restriction.admittedZeros(common)
        let named = rationalNames(roots)
        if (!named && roots.rank(zero) === null) {
            const rest = rationalNames(awayFromZero.admittedZeros(roots.terms))
            if (rest) named = [zero, ...rest].sort(ratioCompare)
        }
        return named
            ? pairVisits(candidate, named, restriction)
            : { kind: 'finite', count: roots.count, rank: roots.rank, restriction }
    } catch { return { kind: 'unresolved', restriction } }
}
