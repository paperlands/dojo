import { formalInput, formalOperation, indeterminate, representable } from './mafs/fraction.js'
import { projectionDomain } from './mafs/projection.js'
import { Restriction } from './mafs/restriction.js'

export function openRule(capture, dimensions = Infinity) {
    const operation = (op, ...args) => formalOperation(domain, op, ...args)
    const domain = projectionDomain({ operation })
    const convert = value => formalInput(domain, value)
    const answer = capture.apply(indeterminate('x'), { domain, operation, convert })
    domain.consume([answer.value], dimensions)
    const guards = [...domain.cells].map(([, terms]) => terms)
    if (!answer.ok) guards.push(null)
    const restriction = new Restriction(guards)
    if (restriction.excludedCount === Infinity) return { ok: false, kind: 'undefined', restriction }
    if (!answer.ok) return { ...answer, restriction }
    if (!restriction.complete || !representable(answer.value, dimensions))
        return { ok: false, kind: 'unsupported', restriction }
    return { ...answer, restriction }
}
