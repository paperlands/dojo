import { contractOf } from './commands.js'
import { isNumericLiteral } from './mafs/number.js'

const IDENTIFIER = /^[A-Za-z_][\w-]*$/
const COMPOSITE = new Set(['operator', 'unary_operator', 'point', 'vector'])

export function compileStroke(body, state, scope) {
    const { mathParser, mathEvaluator } = state.deps
    const plan = {
        body, procedures: new Map(), definitions: new Map(), bindings: new Set(), absent: new Set(),
        subjects: new Set(), count: false, birth: false, time: false, world: false,
    }
    const active = new Set()
    let remaining = 4096

    function definition(name, arity) {
        const key = `${name}:${arity}`
        const entry = mathParser.userspace.get(key)
        plan.definitions.set(key, entry)
        return entry
    }

    function term(tree, env, parsed = false) {
        if (--remaining < 0) return false
        const { type, value, children } = tree
        if (type === 'literal') return Number.isFinite(value)
        if (type === 'operand') {
            const constant = !parsed && definition(value, 0)
            if (constant) return term(constant[0], env, true)
            if (env.params.has(value)) return true
            if (env.root) {
                if (Object.hasOwn(scope, value)) {
                    plan.bindings.add(value)
                    return true
                }
                plan.absent.add(value)
            }
            if (value === 'count') plan.count ||= !env.loop
            else if (value === 'birthtime') plan.birth = true
            else if (value === 'time') plan.time = true
            else if (value === 'x' || value === 'y' || value === 'z') plan.world = true
            else if (value !== 'pi' && value !== 'e') return false
            return true
        }
        if (type !== 'function' && !COMPOSITE.has(type)) return false
        if (!children.every(child => term(child, env, parsed))) return false
        if (type !== 'function') return true
        if (value.includes('.')) return false
        const entry = definition(value, children.length)
        const builtin = mathEvaluator.tower.known(value)
        if (!entry || (builtin && !mathEvaluator.shadowable.has(value))) return builtin
        if (active.has(entry)) return false
        active.add(entry)
        const pure = term(entry[0], { ...env, params: new Set([...env.params, ...entry[1]]) }, true)
        active.delete(entry)
        return pure
    }

    function expression(source, env, argument = false) {
        if (isNumericLiteral(source)) return true
        if (typeof source !== 'string' || !source) return false
        if (env.params.has(source)) return true
        if (env.root && Object.hasOwn(scope, source)) {
            plan.bindings.add(source)
            return true
        }
        if (env.root) plan.absent.add(source)
        if (argument && IDENTIFIER.test(source)) plan.subjects.add(source)
        return term(mathParser.parse(source, { skipValidation: true }), env)
    }

    function block(nodes, env) {
        for (const node of nodes) {
            if (--remaining < 0) return false
            const { type, value, children, meta } = node
            if (type === 'Empty') continue
            if (type === 'Loop') {
                if (Object.keys(meta ?? {}).length || !expression(value, env) ||
                    !block(children, { ...env, loop: true })) return false
                continue
            }
            if (type === 'When') {
                if (meta?.event || !expression(value, env) || !block(children, env)) return false
                continue
            }
            if (type !== 'Call' || value === 'fn' || value === 'func' || env.params.has(value)) return false
            if (env.root) plan.absent.add(value)
            const fn = state.functions[value]
            plan.procedures.set(value, fn)
            const space = contractOf(value)?.strokeSpace
            if (!fn && !space) return false
            if (!children.every(arg => arg.type === 'Argument' && expression(arg.value, env, true))) return false
            if (fn) {
                if (active.has(fn)) return false
                active.add(fn)
                if (!block(fn.body, { root: false, params: new Set(fn.parameters), loop: env.loop })) return false
                active.delete(fn)
            } else if (space === 'world') plan.world = true
        }
        return true
    }

    try {
        return block(body, { root: true, params: new Set(), loop: false }) ? plan : null
    } catch {
        return null
    }
}

export function matchesPlan(plan, body, state, scope) {
    if (!plan || plan.body.length !== body.length || !body.every((node, i) => node === plan.body[i])) return false
    for (const [name, fn] of plan.procedures) if (state.functions[name] !== fn) return false
    for (const [key, entry] of plan.definitions) if (state.deps.mathParser.userspace.get(key) !== entry) return false
    for (const name of plan.absent) if (name in scope) return false
    for (const name of plan.bindings) if (!Object.hasOwn(scope, name)) return false
    return true
}

export function strokeInputs(plan, state, scope) {
    for (const name of plan.subjects) if (state.deps.mathEvaluator.resolveSubject?.(name)) return null
    const inputs = [scope.__depth__ ?? 0, state.maxRecurseDepth, state.maxRecurses]
    for (const name of plan.bindings) {
        if (!Number.isFinite(scope[name])) return null
        inputs.push(scope[name])
    }
    if (plan.count) inputs.push(state.loopCounter)
    if (plan.birth) inputs.push(state.birthtime)
    if (plan.time) inputs.push(state.elapsedTime)
    if (plan.world) {
        const { position, rotation: q } = state.deps.space.basisOf()
        inputs.push(...position, q.w, q.x, q.y, q.z)
    }
    return inputs
}
