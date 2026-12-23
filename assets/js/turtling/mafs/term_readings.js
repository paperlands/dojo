export { ReadingParser } from './parse.js'
import { Evaluator, finiteScalar, represented } from './evaluate.js'

const LIMIT = 64

export class ReadingEvaluator extends Evaluator {
    parameters = new WeakMap()
    declarations = new WeakMap()

    declareParameters(names, node, admission) {
        this.declarations.set(names, names.map((_, i) => admission?.argumentSite(node, i)?.range))
    }

    bindParameters(scope, names, line) {
        const sites = this.declarations.get(names)
        const writes = Object.freeze(names.map((name, slot) => Object.freeze({ name, line, slot, site: sites?.[slot] })))
        this.parameters.set(scope, new Map(writes.map(write => [write.name, write])))
        return writes
    }

    beginArgument(site, entry, slot) {
        this.slot = slot
        this.truncated = entry.termsTruncated
        this.site = site
        this.entry = entry
        this.tokens = null
        this.direct = null
        this.start = entry.terms?.length ?? 0
    }

    readContext(name, context) {
        const value = super.readContext(name, context)
        if (this.site && !this.tokens) this.direct = this.parameter(context, name)
        return value
    }

    parameter(context, name) {
        return this.declaredHere(context, name) ? undefined : this.parameters.get(context)?.get(name)
    }

    sample(from, to, value, write, root = false) {
        const samples = this.entry.terms ??= []
        if (samples.length >= LIMIT + (root ? 1 : 0)) {
            this.entry.termsTruncated = true
            return
        }
        const argument = from === this.site.from && to === this.site.to
        samples.push(Object.freeze({ from, to, value: represented(value), slot: this.slot, write, argument }))
    }

    run(node, context, ...invocation) {
        const location = this.site && this.parser.positions.get(node)
        if (location && !this.tokens) this.tokens = location.tokens
        const value = super.run(node, context, ...invocation)
        if (location && location.tokens === this.tokens && finiteScalar(value)) {
            const write = location.write ?? (node.type === 'operand' ? this.parameter(context, node.value) : undefined)
            for (const { from, to } of location.spans) {
                this.sample(this.site.from + from, this.site.from + to, value, write)
            }
        }
        return value
    }

    endArgument(scalar) {
        const { site, entry } = this
        if (site && finiteScalar(scalar)) {
            const samples = entry.terms
            let captured = false
            for (let i = this.start; i < (samples?.length ?? 0); i++) {
                if (samples[i].from === site.from && samples[i].to === site.to) captured = true
            }
            if (!captured) this.sample(site.from, site.to, scalar, this.direct, true)
        }
        this.entry = this.site = this.tokens = this.direct = null
    }

    retryArgument() {
        if (!this.entry) return
        this.entry.termsTruncated = this.truncated
        if (this.entry.terms) this.entry.terms.length = this.start
        this.tokens = this.direct = null
    }
}
