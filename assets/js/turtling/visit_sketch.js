import { contractOf } from './commands.js'
import { isPath, makePath } from './geometry.js'
import { Parser } from './mafs/parse.js'
import { distSq3, sameVec3 } from './vec3.js'

function localTerm(tree, scope, check, active = new Set()) {
    if (--check.remaining < 0) return null
    const { parser } = check
    const { type, value, children } = tree
    if (type === 'literal') return typeof value === 'number' ? 1 : null
    if (type === 'operand') {
        const [name, facet, more] = value.split('.')
        if (!scope.has(name) || more || parser.isConstant(name)) return null
        if (!facet) return scope.get(name)
        return ['x', 'y', 'z', 'position'].includes(facet) ? (facet === 'position' ? 3 : 1) : null
    }
    const args = children.map(child => localTerm(child, scope, check, active))
    if (args.includes(null)) return null
    if (type === 'point' || type === 'vector') return args.length
    if (type === 'operator' || type === 'unary_operator') {
        return (value === '+' || value === '-') && args.every(n => n === 3) ? 3 : 0
    }
    if (type !== 'function') return null
    const rule = parser.userspace.get(parser.makeKey(value, args.length))
    if (!rule) return parser.builtins.has(value) ? 0 : null
    if (active.has(rule)) return null
    const [body, names] = rule
    const parameters = new Map(names.map((name, i) => [name, args[i]]))
    return localTerm(body, parameters, check, new Set(active).add(rule))
}

function independentStrokes(figure, loop, names) {
    const parser = new Parser()
    parser.userspace = figure.seed.userspace ?? new Map()
    if (parser.isConstant(loop.value) || new Set(names).size !== names.length) return 0
    const check = { parser, remaining: 256 }
    const scope = new Map()
    names.forEach((name, i) => {
        const input = figure.inputs[i]
        if (figure.places.has(input?.key)) scope.set(name, 3)
        else if (typeof input === 'number') scope.set(name, 1)
        else if (Array.isArray(input)) scope.set(name, input.length)
    })
    scope.set(loop.meta.visit, 3)
    const term = text => localTerm(parser.parse(text, { skipValidation: true }), scope, check)
    let strokes = 0
    function block(nodes, placed, allowDefinitions) {
        for (const node of nodes) {
            if (node.type === 'Empty') continue
            if (node.type === 'When') {
                if (term(node.value) == null || !block(node.children, placed, false)) return false
                allowDefinitions = false
                continue
            }
            if (node.type !== 'Call' || figure.seed.functions[node.value] || scope.has(node.value)) return false
            if (allowDefinitions && node.value === 'fn') {
                const [label, expr] = node.children
                const { name, bare } = parser.signatureOf(label.value)
                const width = term(expr.value)
                if (!bare || width == null || scope.has(name) || parser.isConstant(name)) return false
                scope.set(name, width)
                continue
            }
            allowDefinitions = false
            const command = contractOf(node.value)
            const args = node.children.map(arg => term(arg.value))
            if (args.includes(null)) return false
            if (command === contractOf('jmpto')) {
                if (args.length === 3 || (args.length === 1 && args[0] === 3)) placed = true
            } else {
                if (!placed || command !== contractOf('goto')) return false
                strokes++
            }
        }
        return true
    }
    return block(loop.children, false, true) ? strokes : 0
}

function spread(points, previous, count) {
    const closed = sameVec3(points[0], points.at(-1))
    const distance = [0]
    let length = 0
    for (let i = 1; i < points.length; i++) {
        if (previous) {
            const a = previous[i - 1], b = previous[i]
            length += Math.sqrt(distSq3(a.from, b.from) + distSq3(a.to, b.to))
        } else length += Math.sqrt(distSq3(points[i - 1], points[i]))
        distance.push(length)
    }
    let i = 0
    return Array.from({ length: count }, (_, j) => {
        if (!closed && j === count - 1) return points.at(-1)
        const fraction = closed ? (j + .5) / count : j / (count - 1)
        const end = points.length - count + j
        while (i < end && (length ? distance[i] / length : i / points.length) < fraction) i++
        return points[i++]
    })
}

export function visitSketch(figure, previous, count) {
    const { body, inputs, seed } = figure
    const loop = body.at(-1)
    if (loop?.type !== 'Loop' || !loop.meta?.visit || Object.keys(loop.meta).length !== 1) return null
    for (const node of body.slice(0, -1)) {
        if (node.type === 'Empty') continue
        if (node.type !== 'Call' || !contractOf(node.value)?.appearance || seed.functions[node.value] ||
            node.children.some(arg => !Number.isFinite(Number(arg.value)))) return null
    }
    const names = seed.functions[seed.recipe].parameters
    const index = names.indexOf(loop.value)
    const source = inputs[index]
    if (!isPath(source) || source.runs.length !== 1 || source.runs[0].length <= count) return null
    let strokes
    try {
        strokes = independentStrokes(figure, loop, names)
    } catch {
        return null
    }
    if (!strokes) return null
    const points = source.runs[0]
    const hint = strokes === 1 && previous.length === points.length ? previous : null
    const visits = spread(points, hint, count)
    return { ...figure, inputs: inputs.with(index, makePath([visits])) }
}
