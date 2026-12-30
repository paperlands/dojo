import { parseProgram } from '../parse.js'
import { Parser } from '../mafs/parse.js'
import { Evaluator } from '../mafs/evaluate.js'
import { formal, formalOperation, fraction, indeterminate, representable } from '../mafs/fraction.js'
import { accumulate, product, leading, rootsOf } from '../mafs/polynomial.js'
import { finiteScalar } from '../mafs/number.js'
import { projectionDomain } from '../mafs/projection.js'
import { Restriction } from '../mafs/restriction.js'
import { rationalOfValue, ratioAdd, ratioSub, ratioMul, ratioDiv, ratioNeg, ratioEqual } from '../mafs/rational.js'
import { SE3, identicalPose } from '../se3.js'
import { ACCEPT_TOL } from './relationships.js'
import { affineChart } from './equality.js'
import { add, cross, dot, finite3, scale, sub, unit as direction } from './vec3.js'
import { EMPTY, SPACE, conic, meet, meetAll, nearest, plane, point, points, sphere } from './meet.js'

const axes = ['x', 'y', 'z']
const unsupported = reason => ({ kind: 'unresolved', reason })

function support(terms, nonzero, frame) {
    if (!terms.size) return SPACE
    for (const axis of nonzero) {
        while ([...terms.keys()].every(key => key.includes(axis))) {
            terms = new Map([...terms].map(([key, q]) => [key.replace(axis, ''), q]))
        }
    }
    if (leading(terms).length > 2) throw new Error('Beyond quadratic in the free point')
    if (leading(terms).length === 2) return quadraticSupport(terms, frame)
    const { locus } = affineChart(terms)
    if (locus === EMPTY) return EMPTY
    return plane(SE3.apply(frame, locus.point), frame.rotation.rotateVec(...locus.normal))
}

const zero = rationalOfValue(0)
const two = rationalOfValue(2)

function quadraticSupport(terms, frame) {
    const a = terms.get('xx')
    if (!a || !ratioEqual(a, terms.get('yy')) || !ratioEqual(a, terms.get('zz')) ||
        terms.has('xy') || terms.has('xz') || terms.has('yz')) return { kind: 'quadratic', terms, frame }
    const center = axes.map(key => ratioDiv(ratioNeg(terms.get(key) ?? zero), ratioMul(two, a)))
    const r2 = center.reduce((r, c) => ratioAdd(r, ratioMul(c, c)), ratioNeg(ratioDiv(terms.get('') ?? zero, a)))
    if (r2.numerator < 0n) return EMPTY
    const at = SE3.apply(frame, center.map(Number))
    if (!finite3(at)) throw new Error('Unrepresentable center')
    if (!r2.numerator) return point(at)
    const radius = Math.sqrt(Number(r2))
    if (!(radius > 0 && Number.isFinite(radius))) throw new Error('Unrepresentable radius')
    return sphere(at, radius)
}

function restrict({ terms, frame }, origin, u, v = [0,0,0]) {
    const p = SE3.unapply(frame, origin), inverse = SE3.invert(frame).rotation
    const x = inverse.rotateVec(...u), y = inverse.rotateVec(...v)
    const coordinates = axes.map((_, i) => {
        const row = new Map()
        for (const [k, c] of [['',p[i]], ['x',x[i]], ['y',y[i]]]) if (c !== 0) accumulate(row, k, rationalOfValue(c))
        return row
    })
    const out = new Map()
    for (const [key, coefficient] of terms) {
        let term = new Map([['', coefficient]])
        for (const axis of key) term = product(term, coordinates[axes.indexOf(axis)])
        for (const [k, c] of term) accumulate(out, k, c)
    }
    return out
}

function onTrack(surface, track) {
    const { point: origin, dir } = track
    const terms = restrict(surface, origin, dir)
    const roots = rootsOf(terms)?.map(Number)
    if (!roots) return track
    if (!roots.every(Number.isFinite)) return unsupported('Unrepresentable root')
    const hits = roots.filter(t => track.kind === 'line' || t >= 0).map(t => add(origin, scale(dir, t)))
    if (!hits.every(finite3)) return unsupported('Unrepresentable intersection')
    return !hits.length ? EMPTY : hits.length === 1 ? point(hits[0]) : points(hits)
}

function onPlane(surface, track) {
    const { point: origin, normal } = track
    const u = direction(cross(normal, Math.abs(normal[0]) < .8 ? [1,0,0] : [0,1,0]))
    if (!u) return unsupported('Degenerate plane')
    const v = cross(normal, u)
    const terms = restrict(surface, origin, u, v)
    const [a,b,c,d,e,f] = ['xx','xy','yy','x','y',''].map(k => Number(terms.get(k) ?? 0))
    if (![a,b,c,d,e,f].every(Number.isFinite)) return unsupported('Unrepresentable section')
    if (!a && !b && !c) {
        if (!d && !e) return f ? EMPTY : track
        const gradient = add(scale(u,d),scale(v,e))
        return meet(track, plane(sub(origin, scale(gradient, f / dot(gradient,gradient))), gradient))
    }
    const disc = b*b - 4*a*c
    const determinant = 4*a*c*f + b*d*e - a*e*e - c*d*d - b*b*f
    if (!determinant || !Number.isFinite(determinant)) return unsupported('Degenerate conic')
    if (disc < 0 && a * determinant > 0) return EMPTY
    return conic(disc < 0 ? 'ellipse' : disc > 0 ? 'hyperbola' : 'parabola', origin, u, v, normal, [a,b,c,d,e,f])
}

function reader(parser, symbolic) {
    const evaluator = new Evaluator()
    evaluator.userFunctions = parser.userspace
    evaluator.constants = Object.create(null)
    evaluator.isSubject = Array.isArray
    evaluator.resolveSubjectFacet = (p, axis) => p[axes.indexOf(axis)]
    if (symbolic) evaluator.tower = formal
    else evaluator.domain = { push(kind, sign) {
        if (kind === 'side' && !sign) throw new Error('Undefined denominator')
    } }
    return evaluator
}

function equations(source) {
    if (source.length > 4096) throw new Error('Relationship study is limited to 4096 characters')
    const parser = new Parser(), recipes = new Map()
    const nodes = parseProgram(source, { equations: true }).filter(n => n.type !== 'Empty')
    const costs = new Map()
    function cost(node, params) {
        if (node.type === 'literal' && finiteScalar(node.value)) return 1
        if (node.type === 'operand') {
            const [name, axis, rest] = node.value.split('.')
            if (params.includes(name) && (!axis || axes.includes(axis)) && !rest) return 1
        }
        const arithmetic = node.type === 'operator' && ['+', '-', '*', '/', '^'].includes(node.value)
            || node.type === 'unary_operator' && ['+', '-'].includes(node.value)
        const base = arithmetic ? 1 : node.type === 'function' && costs.get(`${node.value}:${node.children.length}`)
        if (!base) throw new Error('Unsupported measurement: ' + node.value)
        const work = node.children.reduce((n, arg) => n + cost(arg, params), base)
        if (work > 256) throw new Error('Measurement too large')
        return work
    }
    for (const node of nodes) {
        if (node.type === 'Call' && node.value === 'fn' && node.children.length === 2 && !recipes.size) {
            const signature = node.children[0].value
            const { name, params } = parser.extractSignature(parser.parseSignature(signature))
            const key = parser.makeKey(name, params.length)
            if (costs.has(key) || new Set(params).size !== params.length) throw new Error('Duplicate measurement or parameter')
            parser.defineFunction(signature, node.children[1].value)
            costs.set(key, cost(parser.userspace.get(key)[0], params))
            continue
        }
        if (node.type !== 'Define' || recipes.has(node.value)) throw new Error('Define fn measurements, then distinct def recipes')
        const params = node.meta.args.map(arg => arg.value)
        if (!params.length || new Set(params).size !== params.length) throw new Error('Name distinct inputs')
        const rows = []
        for (const child of node.children) {
            if (child.type === 'Empty') continue
            const callee = child.type === 'Call' && recipes.get(child.value)
            if (callee) {
                const slots = child.children.map(arg => params.indexOf(arg.value))
                if (slots.includes(-1) || slots.length !== callee.params.length) throw new Error('Pass the named inputs of this recipe')
                for (const row of callee.rows) rows.push({ ...row, slots: row.slots.map(i => slots[i]) })
            } else {
                if (child.type !== 'Equation') throw new Error('Expected let measurement(...) = expression')
                const left = parser.parse(child.value), right = parser.parse(child.meta.expr)
                cost(left, params)
                cost(right, params)
                rows.push({ left, right, params, slots: params.map((_, i) => i) })
            }
            if (rows.length > 32) throw new Error('Too many equalities')
        }
        if (!rows.length) throw new Error('The relationship needs an equality')
        recipes.set(node.value, { params, rows })
    }
    if (!recipes.size) throw new Error('End with a def containing the equalities')
    const name = nodes.at(-1).value
    const { params: parameters, rows } = recipes.get(name)
    return { parser, parameters, rows, name }
}

export function equationSection(free, residuals, check, { nonzero = [], frame = SE3.identity() } = {}) {
    try {
        const sets = residuals.map(residual => support(residual.n, nonzero, frame))
        return { kind: 'section', free, sets, check }
    } catch (error) { return unsupported(error.message) }
}
const safeFormal = Object.freeze({
    known: op => formal.known(op),
    applyIn: formalOperation,
    apply: (op, ...args) => formal.apply(op, ...args),
})
const unknownValue = formal.apply('sin', 0)
const exact3 = p => Array.isArray(p) && p.length === 3 && p.every(finiteScalar)
const scalarForm = v => !Array.isArray(v) && representable(v, 1)

export function relationship(source) {
    const { parser, parameters, rows, name } = equations(source)
    const symbolic = reader(parser, true), numeric = reader(parser, false)
    const variables = axes.map(indeterminate)

    function bind(inputs, nonzero, frame, exact = false) {
        if (!SE3.isValid(frame)) return unsupported('Expected a rigid measurement frame')
        frame = SE3.clone(frame)
        const pointOk = exact ? exact3 : finite3
        if (inputs.length !== parameters.length || inputs.filter(p => p === null).length !== 1 ||
            !inputs.every(p => p === null || pointOk(p) || finiteScalar(p)))
            return unsupported('Supply one free point and hold the other inputs')
        const index = inputs.indexOf(null)
        const free = parameters[index]
        const held = inputs.map(x => Array.isArray(x) ? (exact ? [...x] : SE3.unapply(frame, x)) : x)
        const required = [...new Set(nonzero)]
        if (required.some(key => !axes.includes(key))) return unsupported('Unknown nonzero coordinate')
        function pair({ left, right, params, slots }, evaluator, candidate) {
            const scope = Object.create(null)
            params.forEach((name, i) => { scope[name] = slots[i] === index ? candidate : held[slots[i]] })
            return [evaluator.run(left, scope), evaluator.run(right, scope)]
        }
        return { kind: 'bound', free, frame, required, pair }
    }

    function section(inputs, { nonzero = [], frame = SE3.identity() } = {}) {
        const bound = bind(inputs, nonzero, frame)
        if (bound.kind !== 'bound') return bound
        const { free, frame: active, required, pair } = bound
        let distances
        function check(at) {
            if (!finite3(at)) return false
            at = SE3.unapply(active, at)
            if (!finite3(at) || required.some(key => at[axes.indexOf(key)] === 0)) return false
            try {
                return rows.every((row, i) => {
                    const [a, b] = pair(row, numeric, at)
                    if (!finiteScalar(a) || !finiteScalar(b)) return false
                    const error = ratioSub(rationalOfValue(a), rationalOfValue(b))
                    return Math.abs(distances[i](error)) <= ACCEPT_TOL
                })
            } catch { return false }
        }
        try {
            const residuals = rows.map(row => formal.apply('-', ...pair(row, symbolic, variables)))
            distances = residuals.map(r => !r.divisors.length && leading(r.n).length <= 1
                ? affineChart(r.n).distance : Number)
            return equationSection(free, residuals, check, { nonzero: required, frame: active })
        } catch (error) { return unsupported(error.message) }
    }

    function residuals(inputs, candidate, { nonzero = [], frame = SE3.identity() } = {}) {
        if (!SE3.isValid(frame) || !identicalPose(frame, SE3.identity()))
            return unsupported('Residuals require the identity frame')
        const bound = bind(inputs, nonzero, frame, true)
        if (bound.kind !== 'bound') return bound
        const { free, required, pair } = bound
        let value
        if (candidate === null) value = [unknownValue, unknownValue, unknownValue]
        else if (Array.isArray(candidate)) {
            if (candidate.length !== 3 || !candidate.every(c => c === unknownValue || scalarForm(c)))
                return unsupported('Expected a certified 3D candidate')
            value = candidate
        } else if (scalarForm(candidate)) value = candidate
        else return unsupported('Expected a certified 3D candidate, scalar, or null')
        const domain = projectionDomain()
        const evaluator = reader(parser, true)
        evaluator.tower = safeFormal
        evaluator.domain = domain
        if (required.length && !Array.isArray(value))
            return unsupported('Nonzero coordinates require a 3D candidate')
        if (Array.isArray(value)) {
            for (const key of required) {
                const coord = value[axes.indexOf(key)]
                if (!scalarForm(coord)) domain.push('nonzero', null)
                else domain.push('nonzero', fraction(coord).n)
            }
        }
        const out = []
        let ok = true
        for (const row of rows) {
            try {
                const [left, right] = pair(row, evaluator, value)
                const diff = formalOperation(domain, '-', left, right)
                if (scalarForm(diff)) out.push(fraction(diff))
                else ok = false
            } catch {
                ok = false
                domain.push('nonzero', null)
            }
        }
        const guards = [...domain.cells].map(([, terms]) => terms)
        const restriction = new Restriction(guards)
        return { kind: 'residuals', free, ok: ok && restriction.complete && restriction.excludedCount !== null, residuals: out, restriction }
    }

    return { name, parameters: Object.freeze(parameters), section, residuals }
}

export function intersectSections(sections, freedoms = []) {
    const failure = sections.find(s => s.kind !== 'section')
    if (failure) return failure
    const sets = sections.flatMap(s => s.sets)
    const pending = sets.filter(s => s.kind === 'quadratic')
    let locus = meetAll([...freedoms, ...sets.filter(s => s.kind !== 'quadratic')])
    for (const surface of pending) {
        if (['point', 'points', 'empty', 'uncertain', 'unresolved'].includes(locus.kind)) break
        try {
            if (locus.kind === 'line' || locus.kind === 'ray') locus = onTrack(surface, locus)
            else if (locus.kind === 'plane') locus = onPlane(surface, locus)
            else return unsupported('Quadratic needs a line, ray or plane')
        } catch (error) { return unsupported(error.message) }
    }
    if (['empty', 'uncertain', 'unresolved'].includes(locus.kind)) return locus
    const check = at => finite3(at) && sections.every(s => s.check(at)) &&
        freedoms.every(set => meet(point(at), set).kind === 'point')
    if (locus.kind !== 'point' && locus.kind !== 'points') return { kind: 'family', support: locus, check }
    const valid = (locus.kind === 'point' ? [locus.at] : locus.at).filter(check)
    if (!valid.length) return unsupported('No candidate passed the original equalities')
    return valid.length === 1 ? point(valid[0]) : points(valid)
}

export function guideSection(result, target) {
    if (!finite3(target)) return unsupported('Expected a finite guide point')
    if (result.kind === 'point') return result
    if (result.kind !== 'family' && result.kind !== 'points') return result
    const support = result.support ?? result
    if (support.kind === 'sphere' && support.radius > 0 && target.every((x,i) => x === support.center[i]))
        return unsupported('The guide is at the center')
    const pick = nearest(support, target)
    if (!pick.ok || pick.branch === 'tie' || result.check && !result.check(pick.at))
        return unsupported('No unique verified foot from this guide')
    return point(pick.at)
}
