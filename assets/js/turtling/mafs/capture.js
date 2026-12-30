import { replay } from './calculation.js'
import { Rule } from './rule.js'
import { DomainRefusal } from './tower.js'
import { tupleKind } from './value.js'

function closedFormula(root, budget) {
    const terms = []
    function visit(node) {
        if (!node || node.entry || node.construct || node.skipped || node.pointKind || terms.length >= budget) return false
        const { type, value, source, children, body } = node
        if (type === 'literal') {
            if (typeof value === 'number') terms.push(type, value)
            else if (Array.isArray(value) && value.length <= 3 && value.every(Number.isFinite))
                terms.push('tuple', tupleKind(value), value.length, ...value)
            else return false
        } else if (source) {
            if (source.kind !== 'local' || body) return false
            terms.push('slot', source.index, source.property)
        } else if (body) {
            terms.push('call', children.length)
        } else if (type === 'point' || type === 'vector') terms.push(type, children.length)
        else if (type === 'primitive' || type === 'operator' || type === 'unary_operator')
            terms.push(type, value, children.length)
        else return false
        return children.every(visit) && (!body || visit(body))
    }
    return visit(root) && terms.length <= budget ? terms : null
}

export function captureRule(evaluator, rule, place, context = {}) {
    const outer = evaluator.reads
    const reads = outer ?? evaluator.beginReads()
    const { sample, node, captured } = reads
    const before = reads.inputs.length
    const call = reads.node = { children: [] }
    const values = reads.captured = new Map()
    reads.sample = () => { throw new DomainRefusal('path', 'a deterministic rule', 'random; give the draw a name first') }
    try {
        evaluator.applyRule(rule, [place], context, call)
        const inputs = reads.inputs.slice(before)
        for (const [origin,key,args] of inputs)
            if (origin === 'external' && args) throw new DomainRefusal('path', 'a named external reading', key)
        const resolve = source => {
            if (values.has(source)) return values.get(source)
            if (Object.hasOwn(source,'value')) return source.value
            throw new Error('No captured value for ' + source.key)
        }
        function apply(x, { domain, operation, convert } = {}) {
            const lift = convert && (value => value == null || value instanceof Rule ? value : convert(value))
            const read = lift ? source => lift(resolve(source)) : resolve
            const slots = rule.bind([x], domain, lift)
            return replay(call.body, read, { evaluator, inputs: slots, domain, operation, convert: lift })
        }
        const formula = evaluator.sweeps && !rule.operands ? budget => closedFormula(call.body, budget) : null
        return { inputs, apply, formula }
    } finally {
        reads.node = node
        reads.captured = captured
        reads.sample = sample
        evaluator.reads = outer
    }
}
