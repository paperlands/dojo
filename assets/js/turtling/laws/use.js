import { parseMemo } from '../mafs/parse_memo.js'
import { asKind, kindOf } from '../mafs/tower.js'
import { readoutUseOf } from '../value_bindings.js'
import { finite3 } from './vec3.js'
import { exactOperator, exactValue, isExact } from './exact.js'
import { printTree } from '../mafs/print.js'

export { printTree }

const snapshot = value => Array.isArray(value)
    ? Object.freeze(asKind(value.map(snapshot), kindOf(value))) : value

const fail = (kind, message = null) => ({ ok: false, kind, message })

function sameSnapshot(a, b) {
    if (Object.is(a, b)) return true
    if (!Array.isArray(a) || !Array.isArray(b) || kindOf(a) !== kindOf(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameSnapshot(a[i], b[i])) return false
    return true
}


export function walkTree(node, visit) {
    if (!node) return
    visit(node)
    for (const child of node.children ?? []) walkTree(child, visit)
}


function dynamicLeaves(tree, occurrences) {
    let covered = true
    walkTree(tree, node => {
        if (node.type === 'operand' || node.type === 'access') {
            if (!occurrences.has(node)) covered = false
        }
    })
    return covered
}

function directFunctions(tree, occurrences, functions, evaluator, seen = new Set()) {
    let ok = true
    const check = node => {
        if (!node || !ok) return
        if (node.type === 'operand' || node.type === 'access') {
            if (!occurrences.has(node)) ok = false
            return
        }
        if (node.type !== 'function') return
        const key = `${node.value}:${node.children.length}`
        const entry = functions?.get(key) ?? null
        const shadowable = evaluator?.shadowable?.has?.(node.value) || !evaluator?.tower?.known?.(node.value)
        if (!entry && !evaluator?.tower?.known?.(node.value)) { ok = false; return }
        if (entry && (shadowable || !evaluator?.tower?.known?.(node.value))) {
            if (seen.has(entry)) return
            seen.add(entry)
            const body = entry[0]
            walkTree(body, child => {
                if (!ok) return
                if (child.type === 'operand' || child.type === 'access') {
                    if (!occurrences.has(child)) ok = false
                } else if (child.type === 'function') check(child)
            })
            seen.delete(entry)
        }
    }
    walkTree(tree, node => {
        if (node?.type === 'function') check(node)
    })
    return ok
}

export function constantUse(value, expr = null, tree = null) {
    const frozen = snapshot(value)
    const initialReading = Object.freeze({ value: frozen, at: 'construction' })
    const empty = Object.freeze([])
    const use = Object.freeze({
        expr, tree, kind: 'constant', live: false, unprojectable: false,
        initialReading, frames: empty, baseFrames: empty,
        readIds: () => [],
        current: () => true,
        evaluate: () => ({ ok: true, value: frozen }),
        readAt: () => ({ ok: true, value: frozen }),
        readNodeAt: node => node === tree ? { ok: true, value: frozen } : fail('unavailable'),
        exactAt: (poseOf, node = tree) => {
            if (node !== tree) return fail('unavailable')
            try { return { ok: true, value: exactValue(frozen) } }
            catch { return fail('unsupported') }
        },
        tokens: empty,
        sameSupport: other => !!other && other.kind === 'constant' && sameSnapshot(frozen, other.initialReading?.value),
    })
    return use
}

export function unavailableUse(expr, reason = 'unavailable', tree = null, reads = null) {
    const empty = Object.freeze([])
    const support = new Set()
    for (const frame of reads?.frames ?? []) if (frame?.id != null) support.add(frame)
    for (const occurrence of reads?.occurrences?.values() ?? []) useFrames(occurrence.binding?.use, support)
    const frames = Object.freeze([...support])
    const initialReading = Object.freeze({ value: undefined, at: 'construction', unavailable: reason })
    return Object.freeze({
        expr, tree, kind: 'unavailable', live: false, unprojectable: true, reason,
        initialReading, frames, baseFrames: frames,
        readIds: () => frames.map(frame => frame.id),
        current: () => false,
        evaluate: () => fail(reason),
        readAt: () => fail(reason),
        readNodeAt: () => fail(reason),
        exactAt: () => fail(reason),
        tokens: empty,
        sameSupport: () => false,
    })
}

export function guardedUse(base, token, expr = null) {
    if (!base) return null
    if (!token) return base
    const current = (seen = new Set()) => token.alive !== false && base.current(seen)
    const evaluate = (poseOf, seen = new Map(), node = null) => {
        if (token.alive === false) return fail('stale')
        return node ? base.readNodeAt(node, poseOf, seen) : base.evaluate(poseOf, seen)
    }
    return Object.freeze({
        ...base,
        expr: expr ?? base.expr,
        token,
        get live() { return base.live === true },
        get unprojectable() { return token.alive === false || base.unprojectable === true },
        current,
        evaluate: (poseOf, seen) => evaluate(poseOf, seen),
        readAt: (poseOf, node = null) => evaluate(poseOf, new Map(), node ?? null),
        readNodeAt: (node, poseOf, seen) => evaluate(poseOf, seen, node),
        sameSupport: (other, seen) => token.alive !== false && other?.token === token && base.sameSupport?.(other, seen) === true,
        exactAt: (poseOf, node, seen) => token.alive === false ? fail('stale')
            : base.exactAt(poseOf, node ?? undefined, seen),
        readIds: () => base.readIds(),
        stableAt: (worldById) => {
            const res = evaluate(target => {
                const id = target && typeof target === 'object' ? target.id : target
                const position = worldById(id)
                return position ? { position } : null
            })
            return res.ok && JSON.stringify(res.value) === JSON.stringify(base.initialReading.value)
        },
    })
}

export function componentUse(base, index, expr = null) {
    if (!base) return null
    const empty = Object.freeze([])
    const derived = value => Array.isArray(value) ? value[index] : undefined
    const initialValue = derived(base.initialReading?.value)
    const initialReading = Object.freeze({ value: initialValue, at: 'construction' })
    const isUnprojectable = () => base.unprojectable === true
    const current = seen => base.current(seen)
    const frames = base.frames ?? empty
    const evaluateAt = (poseOf, seen = new Map()) => {
        if (isUnprojectable()) return fail('unprojectable')
        if (!current()) return fail('stale')
        const res = base.evaluate(poseOf, seen)
        if (!res.ok) return res
        const value = derived(res.value)
        return Number.isFinite(value) ? { ok: true, value } : fail('domain')
    }
    return Object.freeze({
        expr, kind: 'component', base, initialReading,
        get live() { return base.live === true },
        get unprojectable() { return isUnprojectable() },
        frames, baseFrames: frames,
        readIds: () => base.readIds?.() ?? [],
        current,
        evaluate: evaluateAt,
        readAt: evaluateAt,
        readNodeAt: (node, poseOf, seen) => evaluateAt(poseOf, seen),
        sameSupport: other => other?.kind === 'component' && other.base === base && other.index === index,
        index,
        exactAt: (poseOf, node, seen) => {
            const res = base.exactAt?.(poseOf, undefined, seen)
            if (!res?.ok) return res ?? fail('unsupported')
            const part = Array.isArray(res.value) ? res.value[index] : null
            return part && isExact(part) ? { ok: true, value: part } : fail('unsupported')
        },
    })
}

export function makeUse(expr, reading, scope, deps, { domain = 'measure', term = null, kind = null, captured = false } = {}) {
    if (!reading || reading.error) return unavailableUse(expr, reading?.error?.message ?? 'unavailable', reading?.reads?.tree ?? null)
    const reads = reading.reads
    if (!reads || reads.waiting) return unavailableUse(expr, 'waiting', reads?.tree ?? null)
    if ((reads.samples?.length ?? 0) > 0) {
        return deps.inFigure
            ? unavailableUse(expr, 'sampled', reads.tree ?? null, reads)
            : constantUse(reading.value, expr, reads.tree ?? null)
    }

    const tree = reads.tree ?? parseMemo(deps.mathParser, expr, term)
    const occurrences = reads.occurrences ?? new Map()
    const functionSnapshot = reads.functions ? new Map(reads.functions) : null
    const initialReading = Object.freeze({ value: snapshot(reading.value), at: 'construction' })

    let unsupported = false
    const tokens = []
    const dependencies = []
    const frameSet = new Set()
    const descriptors = new Map()
    const nodeDescriptors = new Map()
    const projectionDescs = new Map()

    const readoutDescriptor = (key, target) => {
        const bound = readoutUseOf(deps.readouts, target)
        if (bound?.use) {
            if (bound.token) tokens.push(bound.token)
            return { kind: 'use', use: bound.use, key }
        }
        const projection = deps.readouts?.projectionOf?.(target) ?? null
        if (!projection || !projection.project) return null
        return { kind: 'projection', id: target, projection, key }
    }

    const bindingToDescriptor = (name, binding, value) => {
        if (binding.token) tokens.push(binding.token)
        if (binding.use) return { kind: 'use', use: binding.use, key: name }
        if ('value' in binding) return { kind: 'constant', value: snapshot(binding.value), key: name }
        if (binding.kind === 'constant') return { kind: 'constant', value: snapshot(binding.value), key: name }
        if (value !== undefined) return { kind: 'constant', value: snapshot(value), key: name }
        return null
    }

    const direct = dynamicLeaves(tree, occurrences) &&
        directFunctions(tree, occurrences, functionSnapshot, deps.mathEvaluator)
    if (!direct) return unavailableUse(expr, 'unsupported expression', tree, reads)

    for (const [node, occ] of occurrences) {
        if (occ.kind === 'local') {
            nodeDescriptors.set(node, { kind: 'local', name: occ.name })
            continue
        }
        let desc = null
        if (occ.kind === 'facet' && occ.facet) {
            const facet = occ.facet
            if (typeof facet.target === 'number') desc = readoutDescriptor(occ.name, facet.target)
            else if (facet.target) desc = { kind: 'facet', target: facet.target, read: facet.read, key: occ.name }
        } else if (occ.kind === 'reference') {
            desc = occ.binding ? bindingToDescriptor(occ.name, occ.binding, occ.value)
                : { kind: 'constant', value: snapshot(occ.value), key: occ.name }
        } else if (occ.kind === 'value' || occ.kind === 'constant' || occ.kind === 'external') {
            desc = { kind: 'constant', value: snapshot(occ.value), key: occ.name }
        } else if (occ.kind === 'sample') {
            unsupported = true
        }
        if (!desc) { unsupported = true; continue }
        if (!descriptors.has(occ.name)) descriptors.set(occ.name, desc)
        nodeDescriptors.set(node, desc)
    }

    const currentFunctions = () => {
        if (!functionSnapshot) return true
        for (const [key, entry] of functionSnapshot) {
            if (deps.mathEvaluator?.userFunctions?.get(key) !== entry) return false
        }
        return true
    }

    const noteDescriptor = desc => {
        if (!desc) return
        if (desc.kind === 'use') {
            dependencies.push(desc.use)
            for (const frame of desc.use.frames ?? []) frameSet.add(frame)
            if (desc.use.unprojectable) unsupported = true
        } else if (desc.kind === 'projection') {
            projectionDescs.set(desc.id, desc)
            for (const input of desc.projection.inputs ?? []) {
                if (typeof input === 'number') {
                    if (!projectionDescs.has(input)) {
                        const nested = readoutDescriptor(`#${input}`, input)
                        if (!nested) unsupported = true
                        else {
                            projectionDescs.set(input, nested)
                            noteDescriptor(nested)
                        }
                    }
                } else if (input) frameSet.add(input)
            }
        } else if (desc.kind === 'facet') {
            frameSet.add(desc.target)
        }
    }
    for (const desc of descriptors.values()) noteDescriptor(desc)

    const live = [...descriptors.values()].some(d => d.kind === 'use' ? d.use.live === true
        : d.kind === 'facet' || d.kind === 'projection')

    const baseFrames = Object.freeze([...frameSet])
    const tokensFrozen = Object.freeze(tokens)
    const dependenciesFrozen = Object.freeze(dependencies)
    const descriptorsFrozen = Object.freeze(new Map(descriptors))

    let cachedReadIds = null
    const readIds = () => {
        if (cachedReadIds) return cachedReadIds
        const out = new Set()
        for (const frame of baseFrames) if (frame && typeof frame === 'object' && frame.id != null) out.add(frame.id)
        for (const use of dependenciesFrozen) {
            const readIds = use.readIds
            const ids = typeof readIds === 'function' ? readIds() : (readIds ?? [])
            for (const id of ids) out.add(id)
        }
        cachedReadIds = [...out]
        return cachedReadIds
    }

    const isUnprojectable = () => unsupported
    const current = (seen = new Set()) => {
        if (seen.has(useObj)) return true
        if (isUnprojectable()) return false
        if (!currentFunctions()) return false
        for (const token of tokensFrozen) if (token && token.alive === false) return false
        for (const use of dependenciesFrozen) if (!use.current(seen)) return false
        for (const { projection } of projectionDescs.values()) {
            if (projection?.current?.(seen) === false) return false
        }
        for (const frame of baseFrames) if (frame && typeof frame === 'object' && frame.id != null) {
            if (frame.retired === true) return false
        }
        seen.add(useObj)
        return true
    }

    const read = (poseOf, root, seen, exact) => {
        if (unsupported) return fail('unprojectable')
        if (!currentFunctions() || tokensFrozen.some(t => t.alive === false)) return fail('stale')
        let memo = seen.get(useObj)
        if (!memo) seen.set(useObj, memo = new Map())
        const evaluator = deps.mathEvaluator
        const convert = exact ? exactValue : snapshot
        const pose = target => {
            if (target.retired) throw fail('stale')
            const result = poseOf(target)
            if (!finite3(result?.position)) throw fail('invalid')
            return result
        }
        const resolve = (desc, locals) => {
            if (!desc) throw fail('unresolved')
            if (desc.kind === 'local') {
                if (!locals?.has(desc.name)) throw fail('unresolved')
                return locals.get(desc.name)
            }
            if (desc.kind === 'constant') return convert(desc.value)
            if (desc.kind === 'use') {
                const result = exact ? desc.use.exactAt(poseOf, undefined, seen) : desc.use.evaluate(poseOf, seen)
                if (!result.ok) throw result
                return result.value
            }
            if (desc.kind === 'facet') {
                const value = desc.read(pose(desc.target))
                if (value === undefined) throw fail('domain')
                return convert(value)
            }
            if (exact || desc.kind !== 'projection') throw fail('unsupported')
            if (desc.projection.current?.() === false) throw fail('stale')
            if (seen.has(desc)) throw fail('cycle')
            seen.set(desc, true)
            try {
                const value = desc.projection.project(input => typeof input === 'number'
                    ? resolve(projectionDescs.get(input), locals) : pose(input))
                if (value === undefined) throw fail('domain')
                return snapshot(value)
            } finally { seen.delete(desc) }
        }
        const compute = (node, locals, depth) => {
            if (depth > 256) throw fail('unresolved', 'function recursion limit')
            const { type, value, children } = node
            if (type === 'literal') return convert(value)
            if (type === 'operand' || nodeDescriptors.has(node)) return resolve(nodeDescriptors.get(node), locals)
            const args = children.map(child => visit(child, locals, depth))
            if (type === 'point' || type === 'vector') return asKind(args, type)
            if (type === 'unary_operator' || type === 'operator') {
                if (exact) return exactOperator(value, ...args)
                return type === 'operator' ? evaluator.applyOperator(value, ...args)
                    : evaluator.applyUnaryOperator(value, ...args)
            }
            if (type === 'access' && args[0] && Object.hasOwn(args[0], value)) return args[0][value]
            if (type !== 'function') throw fail('unsupported')
            if (args.some(x => x == null)) return null
            const entry = functionSnapshot?.get(`${value}:${args.length}`)
            const builtin = evaluator.tower.known(value)
            if (!entry || (builtin && !evaluator.shadowable?.has(value))) {
                if (!builtin || exact) throw fail('unsupported')
                return evaluator.tower.apply(value, ...args)
            }
            const [body, params] = entry
            const child = new Map(locals)
            params.forEach((name, i) => {
                const arg = args[i] ?? convert(0)
                child.set(name, arg)
                if (Array.isArray(arg)) for (const [j, axis] of ['x', 'y', 'z'].entries())
                    child.set(`${name}.${axis}`, arg[j] ?? null)
            })
            return visit(body, child, depth + 1)
        }
        const visit = (node, locals, depth) => {
            if (locals) return compute(node, locals, depth)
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
        try { return { ok: true, value: visit(root, null, 0) } }
        catch (error) { return error }
    }
    const evaluate = (poseOf, seen = new Map()) => read(poseOf, tree, seen, false)
    const readNodeAt = (node, poseOf, seen = new Map()) => read(poseOf, node, seen, false)
    const exactAt = (poseOf, node = tree, seen = new Map()) => read(poseOf, node, seen, true)
    const sameDescriptor = (a, b, seen) => {
        if (a === b) return true
        if (!a || !b || a.kind !== b.kind) return false
        if (a.kind === 'constant') return sameSnapshot(a.value, b.value)
        if (a.kind === 'use') return a.use.sameSupport?.(b.use, seen) === true
        if (a.kind === 'facet') return a.target === b.target && a.read === b.read && a.key === b.key
        if (a.kind === 'projection') return a.id === b.id && a.projection === b.projection
        if (a.kind === 'local') return a.name === b.name
        return false
    }
    const sameSupport = (other, seen = new Map()) => {
        if (!other) return false
        if (useObj === other || seen.get(useObj)?.has(other)) return true
        if (tokensFrozen.length !== (other.tokens?.length ?? 0)) return false
        for (let i = 0; i < tokensFrozen.length; i++) if (tokensFrozen[i] !== other.tokens[i]) return false
        if (descriptorsFrozen.size !== (other.descriptors?.size ?? 0)) return false
        for (const [key, desc] of descriptorsFrozen) {
            const peer = other.descriptors.get(key)
            if (!sameDescriptor(desc, peer, seen)) return false
        }
        if (!seen.has(useObj)) seen.set(useObj, new Set())
        seen.get(useObj).add(other)
        return true
    }
    const useObj = Object.freeze({
        tokens: tokensFrozen,
        sameSupport,
        expr, tree, kind: kind ?? (Array.isArray(reading.value) ? 'vector' : 'scalar'),
        initialReading, live,
        captured: !!reads.captured?.size || dependenciesFrozen.some(use => use.captured),
        get unprojectable() { return isUnprojectable() },
        get reason() { return isUnprojectable() ? 'unresolved support' : null },
        frames: baseFrames, baseFrames,
        descriptors: descriptorsFrozen,
        current,
        evaluate,
        readAt: evaluate,
        readNodeAt,
        exactAt,
        readIds,
        stableAt: worldById => {
            const poseOf = target => {
                const id = target && typeof target === 'object' ? target.id : target
                const position = worldById(id)
                return position ? { position } : null
            }
            const res = evaluate(poseOf)
            return res.ok && sameSnapshot(res.value, initialReading.value)
        },
        sameValue: other => sameSnapshot(useObj.initialReading.value, other.initialReading.value),
        print: node => printTree(node ?? tree),
    })
    return useObj
}


function sameTree(a, b) {
    if (a === b) return true
    return !!a && !!b && a.type === b.type && sameSnapshot(a.value, b.value) &&
        a.children.length === b.children.length && a.children.every((child, i) => sameTree(child, b.children[i]))
}

export function sameUse(a, b) {
    if (a === b) return true
    return !!a && !!b && sameTree(a.tree, b.tree) && a.current() && b.current() && a.sameSupport(b)
}

export function useFrames(use, out = new Set(), seen = new Set()) {
    if (!use || seen.has(use)) return out
    seen.add(use)
    for (const f of use.frames ?? []) if (f && typeof f === 'object') out.add(f)
    if (use.base) useFrames(use.base, out, seen)
    for (const desc of use.descriptors?.values?.() ?? []) {
        if (desc?.kind === 'use') useFrames(desc.use, out, seen)
    }
    return out
}
