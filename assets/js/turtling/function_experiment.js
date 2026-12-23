import { parseProgram, argumentRange } from './parse.js'
import { ReadingParser } from './mafs/term_readings.js'
import { Evaluator } from './mafs/evaluate.js'
import { TowerRefusal, DomainRefusal } from './mafs/tower.js'
import { kindOf, mapTuple } from './mafs/value.js'
import { isNamedInk } from './color_ink.js'

const identifier = /^[a-zA-Z][a-zA-Z0-9_]*$/
const fail = message => { throw new Error(message) }

export const signatureOf = (name, inputs) => inputs.length ? name + '[' + inputs.join(',') + ']' : name
export function compile(source) {
    if (source.length > 320 || /[\n\r"'#]/.test(source)) fail('Try one short fn line with numbers, names and arithmetic.')
    const ast = parseProgram(source)
    const line = ast[0]
    if (ast.length !== 1 || line.type !== 'Call' || line.value !== 'fn') fail('Start a name with fn and a space.')
    if (line.children.length !== 2) fail('Give the name one expression. Group spaced terms with ( ).')
    const [head, expr] = line.children.map(n => n.value)
    const parser = new ReadingParser()
    const { name, params } = parser.extractSignature(parser.parseSignature(head))
    const site = argumentRange(ast, line, 1)
    if (!site || source.slice(site.from, site.to) !== expr || source.slice(0, site.from).trim().replace(/^fn\s+/, '') !== head) fail('Try fn name[x] expression.')
    if (![name, ...params].every(key => identifier.test(key) && !(key in Object.prototype)) ||
        new Set(params).size !== params.length) fail('Each input needs its own simple name.')
    if (params.length > 6) fail('Try at most six inputs.')
    parser.defineFunction(head, expr)
    const [tree] = parser.getUserFunction(name, params.length)
    const terms = []
    const evaluator = new Evaluator()
    const free = new Set()
    function collect(node) {
        if (evaluator.deferred.has(node.value)) fail('The comparison needs repeatable inputs. Try a named input instead of random.')
        if (node.type === 'access' || node.type === 'access_call' ||
            (node.type === 'function' && node.value.includes('.'))) fail('A trial cannot read a live subject.')
        if (node.type === 'operand' && !params.includes(node.value) &&
            !Object.hasOwn(evaluator.constants, node.value) && !isNamedInk(node.value)) free.add(node.value)
        const span = parser.positions.get(node)?.spans.at(-1)
        if (span) {
            const from = site.from + span.from, to = site.from + span.to
            terms.push(Object.freeze({ node, from, to, text: source.slice(from, to) }))
        }
        node.children.forEach(collect)
    }
    collect(tree)
    function termAt(from, to) {
        return terms.find(({ node }) => parser.positions.get(node).spans.some(span =>
            site.from + span.from === from && site.from + span.to === to))
    }
    function sample(values, node = tree) {
        const context = Object.create(null)
        for (const key of params) {
            if (!Object.hasOwn(values, key) || values[key] == null) fail('Supply ' + key + '.')
            context[key] = values[key]
        }
        return evaluator.run(node, context)
    }
    const signature = signatureOf(name, params)
    return Object.freeze({ name, signature, params: Object.freeze(params), source, expr, offset: site.from,
        terms: Object.freeze(terms), free: Object.freeze([...free]), termAt, sample })
}

export function observe(model, bindings, part = model.terms[0]) {
    if (model.free.length) fail('Supply ' + model.free.join(', ') + '.')
    if (!model.terms.includes(part)) fail('Choose a term of this definition.')
    try {
        return held(model.sample(bindings, part.node))
    } catch (refusal) {
        if (!(refusal instanceof TowerRefusal || refusal instanceof DomainRefusal)) throw refusal
        return Object.freeze({ refusal: Object.freeze(refusal) })
    }
}

function held(value) {
    if (Array.isArray(value)) return Object.freeze(mapTuple(value, held))
    if (kindOf(value) === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
    fail('A trial needs values, not live subjects.')
}

export function lend({ signature, params }, { input, domain, bindings = {} }) {
    if (!params.includes(input)) fail('Choose one of the declared inputs.')
    if (!Array.isArray(domain) || !domain.length || domain.length > 4096) fail('Choose 1 to 4096 samples.')
    const positions = Object.freeze(Array.from(domain, x => {
        if (!Number.isFinite(x)) fail('A trial position must be finite.')
        return x
    }))
    const fixed = Object.create(null)
    for (const key of params) {
        if (key === input) continue
        if (!Object.hasOwn(bindings, key)) fail('Supply ' + key + '.')
        fixed[key] = held(bindings[key])
    }
    function ask(model, part = model.terms[0]) {
        if (model.signature !== signature) fail('The signature changed.')
        const args = { ...fixed }
        return Object.freeze(positions.map(x => {
            args[input] = x
            return observe(model, args, part)
        }))
    }
    return Object.freeze({ input, domain: positions, bindings: Object.freeze(fixed), ask })
}
