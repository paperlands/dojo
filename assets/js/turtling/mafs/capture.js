import { replay } from './calculation.js'
import { Rule } from './rule.js'
import { DomainRefusal } from './tower.js'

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
        return { inputs, apply }
    } finally {
        reads.node = node
        reads.captured = captured
        reads.sample = sample
        evaluator.reads = outer
    }
}
