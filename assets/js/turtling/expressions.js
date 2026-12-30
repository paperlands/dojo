import { isNumericLiteral, readNumber } from './mafs/number.js'
import { parseMemo } from './mafs/parse_memo.js'
import { isNamedInk } from './color_ink.js'
import { recordCalculation } from './mafs/calculation.js'

const IDENT_HEAD_RE = /^[a-zA-Z]/

export function* retryBlocked(attempt) {
    while (true) {
        try { return attempt() }
        catch (error) {
            if (!error.blocked) throw error
            yield error.blockedRef != null
                ? { type: 'blocked', target: error.blockedFrame ?? null, ref: error.blockedRef }
                : { type: 'blocked', target: error.blockedFrame ?? null }
        }
    }
}

export function evalOrBlock(expr, scope, deps, domain = 'measure') {
    return retryBlocked(() => evaluateExpr(expr, scope, deps, domain))
}

export function bindingReader(expr, scope, deps, domain, term = null) {
    let prior
    return () => {
        let index = 0
        const replay = prior?.length ? name => {
            const held = prior[index++]
            return held?.[0] === name ? held[1] : deps.mathEvaluator.constants[name]()
        } : null
        const reading = readExpr(expr, scope, deps, domain, replay, null, term)
        const blockedFrame = reading.reads.waiting
        if (blockedFrame || reading.error?.blocked) {
            deps.mathEvaluator.retryArgument?.()
            prior = reading.reads.samples
            if (blockedFrame) throw Object.assign(new Error('waiting for a position'), { blocked: true, blockedFrame })
        }
        return reading
    }
}

export function readOrBlock(expr, scope, deps, term = null) {
    const read = bindingReader(expr, scope, deps, 'measure', term)
    return retryBlocked(() => {
        const reading = read()
        if (reading.error) throw reading.error
        return reading
    })
}

export function readsDeferred(tree, evaluator, scope) {
    for (const name of evaluator.deferred ?? []) {
        if (name in scope) continue
        const seen = new Set()
        function reads(node) {
            if (node.type === 'operand') return node.value === name
            if (node.type === 'string') {
                let found = false
                evaluator.interpolate(node.value, scope, expr => { found ||= reads(expr) })
                return found
            }
            if (node.children?.some(reads)) return true
            if (node.type !== 'function') return false
            const entry = evaluator.userEntry(node.value, node.children.length)
            if (!entry || entry[1].includes(name) || seen.has(entry)) return false
            seen.add(entry)
            return reads(entry[0])
        }
        if (reads(tree)) return true
    }
    return false
}

export function readExpr(expr, scope, deps, domain = 'measure', sample = null, bind = null, term = null) {
    const evaluator = deps.mathEvaluator, parent = evaluator.reads
    const reads = evaluator.beginReads()
    reads.sample = sample
    reads.bind = bind
    try { return { value: evaluateExprBody(expr, scope, deps, domain, term), reads } }
    catch (error) { return { value: undefined, reads, error } }
    finally {
        reads.sample = null
        reads.bind = null
        evaluator.reads = parent
    }
}

export function evaluateExpr(expr, scope, deps, domain = 'measure', term = null) {
    const evaluator = deps.mathEvaluator, parent = evaluator.reads
    evaluator.reads = null
    try { return evaluateExprBody(expr, scope, deps, domain, term) }
    catch (error) {
        if (error.blocked) evaluator.retryArgument?.()
        throw error
    }
    finally { evaluator.reads = parent }
}

function evaluateExprBody(expr, scope, { mathParser, mathEvaluator }, domain, term) {
    if (isNumericLiteral(expr)) {
        const tree = { type: 'literal', value: readNumber(expr), children: [], meta: {} }
        if (mathEvaluator.reads) mathEvaluator.reads.calc = mathEvaluator.reads.tree = tree
        return tree.value
    }
    if (scope[expr] !== undefined) {
        if (!mathEvaluator.reads) return mathEvaluator.readContext ? mathEvaluator.readContext(expr, scope) : scope[expr]
        const tree = { type: 'operand', value: expr, children: [], meta: {}, span: null }
        mathEvaluator.reads.tree = tree
        return mathEvaluator.run(tree, scope)
    }
    const tree = domain === 'word' && /^[A-Za-z_]\w*-[\w-]*$/.test(expr)
        ? { type: 'operand', value: expr, children: [], meta: {}, span: null }
        : parseMemo(mathParser, expr, term, scope)
    if (mathEvaluator.reads && tree) mathEvaluator.reads.tree = tree

    if (tree.type === 'string' || tree.type === 'literal') return mathEvaluator.run(tree, scope)
    if (tree.type === 'function' || tree.children.length > 0 || mathEvaluator.namespace_check(tree.value) ||
        (domain !== 'word' && mathEvaluator.unary?.(tree.value))) {
        return mathEvaluator.run(tree, scope)
    }
    if (typeof tree.value === 'string' && IDENT_HEAD_RE.test(tree.value)) {
        if (scope && Object.hasOwn(scope, tree.value)) return mathEvaluator.run(tree, scope)
        if (mathEvaluator.resolveExternal) {
            const read = () => mathEvaluator.readExternal
                ? mathEvaluator.readExternal(tree.value) : mathEvaluator.resolveExternal(tree.value)
            const resolved = mathEvaluator.reads
                ? recordCalculation(mathEvaluator.reads, tree, null, read)
                : read()
            if (resolved !== undefined) return resolved
        }
        if (domain === 'word' || isNamedInk(tree.value)) return tree.value

        if (tree.value.includes('.')) return null
        throw new Error(`Undefined variable: ${tree.value}`)
    }
    return tree.value
}

export function evaluateTree(tree, scope, deps, domain = 'measure') {
    if (!tree) return undefined
    if (tree.type === 'literal') return tree.value
    const evaluator = deps.mathEvaluator, parent = evaluator.reads
    evaluator.reads = null
    try {
        return evaluator.run(tree, scope)
    } finally { evaluator.reads = parent }
}
