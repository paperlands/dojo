import { asKind, snapshotValue } from './value.js'
import { Rule } from './rule.js'
import { parameterSlot, readParameterFacet, recordSource } from '../bindings.js'

const fail = (kind, message = null) => ({ ok: false, kind, message })

export function replay(root, resolve, { evaluator, memo, domain, inputs = null, convert, operation }) {
    const compute = (node, slots, depth) => {
        if (depth > 256) throw fail('unresolved', 'function recursion limit')
        const { type, value, children, source, body } = node
        if (type === 'literal') return (convert ?? snapshotValue)(value)
        const read = child => visit(child, slots, depth)
        if (node.skipped) {
            if (readArguments(children, read, domain).some(x => x == null)) return null
            throw fail('unresolved', 'uncaptured call to ' + value)
        }
        if (node.construct) {
            const args = children.map(read)
            return operation ? operation(value, ...args) : node.construct(args)
        }
        if (type === 'string') {
            if (!children.length || source?.kind === 'constant') return source?.value ?? value
            if (operation) return operation('string', ...children.map(read))
            let slot = 0
            return evaluator.render(value, () => read(children[slot++]))
        }
        let bound
        if (source?.kind === 'local') {
            if (!slots) throw fail('unresolved')
            bound = parameterSlot(slots, source.index, domain)
        } else if (source) bound = resolve(source)
        if (node.pointKind && bound != null) return asKind(bound, node.pointKind)
        if (source && !body) return source.property ? readParameterFacet(bound, source.property, domain) : bound
        if (!body) return readOperation(node, read, evaluator, domain, operation)
        const args = readArguments(children, read, domain)
        if (args.some(x => x == null)) return null
        if (node.entry) {
            if (!(bound instanceof Rule) || bound.entry !== node.entry) throw fail('unresolved')
            return visit(body, bound.bind(args, domain, convert), depth + 1)
        }
        return visit(body, args, depth + 1)
    }
    const visit = (node, slots, depth) => {
        if (!memo || slots) return compute(node, slots, depth)
        const prior = memo.get(node)
        if (prior?.ok) return prior.value
        if (prior) throw prior
        memo.set(node, fail('cycle'))
        try {
            const value = compute(node, null, depth)
            memo.set(node, { ok: true, value })
            return value
        } catch (error) {
            const failure = error?.ok === false ? error : fail('domain', error?.message)
            memo.set(node, failure)
            throw failure
        }
    }
    try { return { ok: true, value: visit(root, inputs, 0) } }
    catch (error) { return error?.ok === false ? error : fail('domain', error?.message) }
}

export function readOperation(node, read, evaluator, domain, operation) {
    const { type, value, children } = node
    if (type === 'primitive') {
        const args = children.map(read)
        if (args.some(x => x == null)) return null
        return operation ? operation(value, ...args) : applyPrimitive(evaluator.tower, value, args, domain)
    }
    if (type === 'point' || type === 'vector')
        return domain?.tuple ? domain.tuple(node, read) : asKind(children.map(read), type)
    if (type === 'operator') {
        const left = read(children[0], 0), right = read(children[1], 1)
        return operation ? operation(value, left, right) : evaluator.applyOperator(value, left, right, domain)
    }
    if (type === 'unary_operator') {
        const operand = read(children[0], 0)
        return operation ? operation(value, operand) : evaluator.applyUnaryOperator(value, operand, domain)
    }
    throw new Error(`Unsupported expression: ${type}`)
}

export function readArguments(children, read, domain) {
    return domain?.arguments ? domain.arguments(children, read) : children.map(read)
}

export function applyPrimitive(tower, name, args, domain) {
    return domain ? tower.applyIn(domain, name, ...args) : tower.apply(name, ...args)
}

export function fixed(value) {
    return Array.isArray(value) ? value.every(fixed) : value === true
}

export function stabilityOf(use) {
    return !use.unprojectable && (use.stability ?? !use.live)
}

function finish(reads, term, frame, result) {
    const { type, children, body } = term
    if (type === 'construction') {
        reads.requiresConstruction = true
        term.stability = false
        return
    }
    if (type === 'string' && children.length)
        recordSource(reads, children.every(child => fixed(child.stability)) ? { kind: 'constant', value: result } : { kind: 'unavailable' })
    if (!term.source && !body &&
        (type === 'operand' || type === 'access' || type === 'access_call' || type === 'function'))
        recordSource(reads, { kind: 'unavailable' })
    const source = term.source
    if (body) term.stability = body.stability
    else if (source?.kind === 'local') {
        const input = source.index < (frame.call?.children.length ?? 0)
            ? frame.call.children[source.index].stability : frame.call?.stableOperands
        term.stability = source.property && Array.isArray(input) ? readParameterFacet(input, source.property) : input
    } else if (source) {
        term.stability = source.kind === 'use' ? stabilityOf(source.use) : source.kind === 'constant'
    } else if (type === 'point' || type === 'vector') term.stability = Object.freeze(children.map(child => child.stability))
    else term.stability = children.every(child => fixed(child.stability))
}

export function recordCalculation(reads, ast, frame, evaluate) {
    const outer = reads.node
    const term = reads.node = { type: ast.type, value: ast.value, children: [] }
    try {
        const value = evaluate()
        finish(reads, term, frame, value)
        if (!outer) reads.calc = term
        else if (outer === frame?.call) outer.body = term
        else outer.children.push(term)
        return value
    } finally { reads.node = outer }
}
