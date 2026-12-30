import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { openRule } from '../../../assets/js/turtling/inquiry.js'
import { formal, fraction, indeterminate } from '../../../assets/js/turtling/mafs/fraction.js'
import { evaluate } from '../../../assets/js/turtling/mafs/polynomial.js'
import { rationalNames } from '../../../assets/js/turtling/mafs/restriction.js'
import { rationalOfValue, ratioDiv } from '../../../assets/js/turtling/mafs/rational.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { equationSection } from '../../../assets/js/turtling/laws/section.js'
import { ACCEPT_TOL } from '../../../assets/js/turtling/laws/relationships.js'

export function study(expression) {
    const parser = new Parser(), evaluator = new Evaluator()
    parser.defineFunction('subject(x)',expression)
    evaluator.userFunctions = parser.userspace
    const rule = evaluator.run(parser.parse('subject'),{})
    return openRule(captureRule(evaluator,rule,0))
}


const unknown = { kind: 'unresolved' }
const scalar = form => form.ok && !Array.isArray(form.value)
export const excludedCount = form => form.restriction.excludedCount
export const exclusions = form => form.restriction.names()

export function at(form, input) {
    const x = rationalOfValue(input)
    if (!x) return unknown
    const excluded = form.restriction.allows(x) === false
    if (!scalar(form)) return excluded ? { kind: 'undefined' } : unknown
    const { n, d } = fraction(form.value)
    const value = ratioDiv(evaluate(n,x),evaluate(d,x))
    if (!excluded) return value ? { kind: 'value', value } : unknown
    return value ? { kind: 'hole', extension: value } : { kind: 'undefined' }
}

export function difference(a,b) {
    const restriction = a.restriction.meet(b.restriction)
    if (!scalar(a) || !scalar(b)) return { ok: false, restriction }
    try {
        return { ok: true, value: formal.apply('-',a.value,b.value), restriction }
    } catch { return { ok: false, restriction } }
}

export function fibre(form, target = 0) {
    if (excludedCount(form) === Infinity) return { kind: 'finite', inputs: [] }
    if (!scalar(form)) return unknown
    try {
        const residual = formal.apply('-',form.value,target)
        if (!residual.n.size) {
            const except = exclusions(form)
            return except ? { kind: 'family', except } : { kind: 'family', exceptCount: excludedCount(form) }
        }
        const roots = form.restriction.admittedZeros(residual.n), inputs = rationalNames(roots)
        return inputs ? { kind: 'finite', inputs } : { kind: 'finite', count: roots.count }
    } catch { return unknown }
}

export function compareRules(a,b) {
    const residual = difference(a,b)
    const agree = fibre(residual)
    const domains = a.restriction.compare(b.restriction, residual.restriction)
    const answer = { agree, ...domains }
    if (excludedCount(residual) === Infinity) return { ...answer, samePartial: domains.sameDomain }
    if (residual.ok) answer.identical = residual.value.n.size === 0
    if (domains.sameDomain !== undefined) answer.samePartial = domains.sameDomain && answer.identical
    return answer
}

export function graph(form) {
    if (!scalar(form)) return unknown
    let residual
    try { residual = formal.apply('-',indeterminate('y'),form.value) }
    catch { return unknown }
    return equationSection('place',[residual,indeterminate('z')], ([x,y,z]) => {
        const answer = at(form,x)
        return answer.kind === 'value' && Math.abs(Number(answer.value)-y) <= ACCEPT_TOL && Math.abs(z) <= ACCEPT_TOL
    })
}
