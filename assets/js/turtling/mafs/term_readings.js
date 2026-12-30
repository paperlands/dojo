export { ReadingParser } from './parse.js'
import { Evaluator, finiteScalar, isTermValue, represented } from './evaluate.js'

const LIMIT = 64

function discard(entries, start, end) {
    for (let i = start; i < end; i++)
        entries[i] = Object.freeze({ ...entries[i], discarded: true })
}

export class ReadingEvaluator extends Evaluator {
    constructor({ parameters = new WeakMap(), declarations = new WeakMap() } = {}) {
        super()
        this.parameters = parameters
        this.declarations = declarations
    }

    inheritParameters(scope, child, shadow = []) {
        const writes = this.parameters.get(scope)
        if (!writes) return
        const inherited = new Map()
        for (const [name, write] of writes)
            if (Object.hasOwn(child, name) && !shadow.includes(name)) inherited.set(name, write)
        if (inherited.size) this.parameters.set(child, inherited)
    }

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
        this.direct = this.facet = null
        this.start = entry.terms?.length ?? 0
        this.callsTruncated = entry.callsTruncated
        this.callStart = entry.applications?.length ?? 0
    }

    readExternal(name, args) {
        if (!this.site || name.includes('.')) return super.readExternal(name, args)
        const site = this.site
        this.site = null
        try { return super.readExternal(name, args) }
        finally { this.site = site }
    }

    readContext(name, context) {
        const value = super.readContext(name, context)
        if (this.site && !this.tokens) this.direct = this.parameter(context, name)
        return value
    }

    parameter(context, name) {
        return this.declaredHere(context, name) ? undefined : this.parameters.get(context)?.get(name)
    }

    operation(node) {
        const terms = this.entry.terms
        if (!terms || this.entry.termsTruncated) return null
        const index = child => {
            const position = this.parser.positions.get(child)
            if (position?.tokens !== this.tokens) return -1
            const span = position.spans.at(-1)
            for (let i = terms.length - 1; i >= this.start; i--) {
                const term = terms[i]
                if (term.from === this.site.from + span.from && term.to === this.site.from + span.to)
                    return i
            }
            return -1
        }
        const left = index(node.children[0]), right = index(node.children[1])
        if (left < 0 || right <= left) return null
        return Object.freeze({ op: node.value, left, right })
    }

    sample(from, to, value, write, root = false, facet = null, operation = null) {
        const samples = this.entry.terms
        if (samples && samples.length >= LIMIT + (root ? 1 : 0)) {
            this.entry.termsTruncated = true
            return
        }
        const argument = from === this.site.from && to === this.site.to
        const sample = { from, to, value: represented(value), slot: this.slot, write, argument }
        if (operation) sample.operation = operation
        if (facet) {
            if (facet.step) sample.facetStep = facet.step
            if (facet.position && Number.isFinite(facet.atMs)) {
                sample.facetPosition = Object.freeze([...facet.position])
                sample.facetMs = facet.atMs
                sample.facet = facet.property
                if (facet.observer) sample.observerPosition = Object.freeze([...facet.observer])
                if (facet.rotation?.rotateVec) {
                    const forward = facet.rotation.rotateVec(1, 0, 0)
                    const up = facet.rotation.rotateVec(0, 0, 1)
                    if ([...forward, ...up].every(Number.isFinite)) {
                        sample.facetPose = Object.freeze({
                            forward: Object.freeze([forward[0], forward[1], forward[2]]),
                            up: Object.freeze([up[0], up[1], up[2]]),
                            ...(facet.headSize !== undefined ? { size: facet.headSize } : null),
                        })
                    }
                }
            }
        }
        Object.freeze(sample)
        if (samples) samples.push(sample)
        else this.entry.terms = [sample]
    }

    run(node, context, ...invocation) {
        const location = this.site && this.parser.positions.get(node)
        if (location && !this.tokens) this.tokens = location.tokens
        const frame = this.site && invocation[1]
        const rule = frame && this.parser.definitions.get(node)
        if (rule) frame.reading = { rule, tokens: location?.tokens, terms: [], site: this.callSite(rule) }
        if (node.type === 'operand') this.facet = null
        const value = this.site && node.type === 'function'
            ? this.invoke(node, context, invocation)
            : super.run(node, context, ...invocation)
        if (frame?.reading && !this.entry.callsTruncated) {
            const reading = frame.reading
            if (location && location.tokens === reading.tokens && finiteScalar(value)) {
                for (const span of location.spans) {
                    if (reading.terms.length >= LIMIT) {
                        reading.truncated = true
                        break
                    }
                    const from = reading.rule.body.from + span.from, to = reading.rule.body.from + span.to
                    if (to <= reading.rule.body.to) {
                        const slot = node.type === 'operand' ? frame.params.lastIndexOf(node.value) : -1
                        const term = { from, to, value: represented(value), input: slot < 0 ? null : slot }
                        if (location.write) Object.assign(term, { write: location.write, slot: this.slot })
                        reading.terms.push(Object.freeze(term))
                    }
                }
            }
            if (rule) this.finishCall(reading, frame.args, value)
        }
        if (location && location.tokens === this.tokens && isTermValue(value)) {
            const write = this.parser.writeOf(node) ?? (node.type === 'operand' ? this.parameter(context, node.value) : undefined)
            const operation = node.type === 'operator' ? this.operation(node) : null
            for (const { from, to } of location.spans) {
                this.sample(this.site.from + from, this.site.from + to, value, write, false,
                    node.type === 'operand' ? this.facet : null, operation)
            }
        }
        const call = this.call
        if (call && node === call.node.children[call.ends.length]) {
            call.ends.push([call.source.terms?.length ?? 0, this.entry.applications?.length ?? 0])
        }
        return value
    }

    invoke(node, context, invocation) {
        const outer = this.call
        const source = invocation[1]?.reading ?? this.entry
        this.call = {
            node, source, ends: [],
            start: [source.terms?.length ?? 0, this.entry.applications?.length ?? 0],
        }
        try {
            return super.run(node, context, ...invocation)
        } finally {
            this.call = outer
        }
    }

    callSite(rule) {
        const node = this.call?.node
        if (node?.value !== rule.name || node.children.length !== rule.inputs.length) return null
        const range = part => {
            const pos = this.parser.positions.get(part)
            if (!pos || pos.tokens !== this.tokens) return null
            const { from, to } = pos.spans[0]
            return Object.freeze({ from: this.site.from + from, to: this.site.from + to })
        }
        const span = range(node)
        if (!span) return null
        return Object.freeze({ ...span, inputs: Object.freeze(node.children.map(range)) })
    }

    finishCall({ rule, site, terms, truncated }, args, value) {
        const calls = this.entry.applications ??= []
        if (calls.length >= LIMIT) {
            this.entry.callsTruncated = true
            return
        }
        if (truncated || !finiteScalar(value) || !Array.isArray(args) || args.length > LIMIT || !args.every(finiteScalar)) {
            calls.push(Object.freeze({ rule, unavailable: true }))
            return
        }
        const call = this.call
        if (call && call.ends.length === args.length && call.node.value === rule.name) {
            let start = call.start
            for (const [slot, end] of call.ends.entries()) {
                if (!terms.some(t => t.input === slot && !t.discarded)) {
                    discard(call.source.terms, start[0], end[0])
                    discard(calls, start[1], end[1])
                }
                start = end
            }
        }
        calls.push(Object.freeze({
            rule, site, slot: this.slot, value: represented(value), terms: Object.freeze(terms),
            inputs: Object.freeze(args.map(represented)),
        }))
    }

    endArgument(scalar) {
        const { site, entry } = this
        if (site && isTermValue(scalar)) {
            const samples = entry.terms
            let captured = false
            for (let i = this.start; i < (samples?.length ?? 0); i++) {
                if (samples[i].from === site.from && samples[i].to === site.to) captured = true
            }
            if (!captured) this.sample(site.from, site.to, scalar, this.direct, true, this.tokens ? null : this.facet)
        }
        this.entry = this.site = this.tokens = this.direct = this.facet = null
    }

    retryArgument() {
        if (!this.entry) return
        this.entry.termsTruncated = this.truncated
        if (this.entry.terms) this.entry.terms.length = this.start
        if (this.entry.applications) this.entry.applications.length = this.callStart
        this.entry.callsTruncated = this.callsTruncated
        this.tokens = this.direct = this.facet = null
    }
}
