import { snapshotValue as snapshot, sameValue } from '../mafs/value.js'
import { referent } from '../reference.js'
import { Rule } from '../mafs/rule.js'
import { replay, stabilityOf } from '../mafs/calculation.js'
import { finiteScalar } from '../mafs/number.js'
import { finite3 } from './vec3.js'
import { exactOperator, exactValue, isExact } from './exact.js'
import { printTree } from '../mafs/print.js'

export { printTree }


const fail = (kind, message = null) => ({ ok: false, kind, message })
const SUPPORT = Symbol('useSupport')

export function walkTree(node, visit) {
    if (!node) return
    visit(node)
    for (const child of node.children ?? []) walkTree(child, visit)
}



export function constantUse(value, expr = null, tree = null) {
    const frozen = snapshot(value)
    const initialReading = Object.freeze({ value: frozen, at: 'construction' })
    const empty = Object.freeze([])
    const use = {
        expr, tree, kind: 'constant', live: false, unprojectable: false,
        initialReading, frames: empty, baseFrames: empty, facetTargets: empty, dependencies: empty, wrappedUse: null,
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
        sameSupport: other => other?.[SUPPORT]?.kind === 'constant' && sameValue(frozen, other[SUPPORT].value),
    }
    Object.defineProperty(use, SUPPORT, { value: { kind: 'constant', value: frozen }, enumerable: false })
    return Object.freeze(use)
}

export function unavailableUse(expr, reason = 'unavailable', tree = null, reads = null) {
    const empty = Object.freeze([])
    const support = new Set()
    for (const frame of reads?.frames ?? []) if (frame?.id != null) support.add(frame)
    for (const source of reads?.sources ?? []) useFrames(source.use, support)
    const frames = Object.freeze([...support])
    const initialReading = Object.freeze({ value: undefined, at: 'construction', unavailable: reason })
    return Object.freeze({
        expr, tree, kind: 'unavailable', live: false, unprojectable: true, reason,
        initialReading, frames, baseFrames: frames, facetTargets: empty, dependencies: empty, wrappedUse: null,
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
    const wrapped = {
        ...base,
        expr: expr ?? base.expr,
        token,
        get live() { return base.live === true },
        get unprojectable() { return token.alive === false || base.unprojectable === true },
        current,
        evaluate: (poseOf, seen) => evaluate(poseOf, seen),
        readAt: (poseOf, node = null) => evaluate(poseOf, new Map(), node ?? null),
        readNodeAt: (node, poseOf, seen) => evaluate(poseOf, seen, node),
        sameSupport: (other, seen) => {
            if (token.alive === false) return false
            const peer = other?.[SUPPORT]
            return peer?.kind === 'guard' && peer.token === token && base.sameSupport?.(peer.base, seen) === true
        },
        exactAt: (poseOf, node, seen) => token.alive === false ? fail('stale')
            : base.exactAt(poseOf, node ?? undefined, seen),
        readIds: () => base.readIds(),
        stableAt: (worldById) => {
            const res = evaluate(target => {
                const id = target && typeof target === 'object' ? target.id : target
                const position = worldById(id)
                return position ? { position } : null
            })
            return res.ok && sameValue(res.value, base.initialReading.value)
        },
    }
    Object.defineProperty(wrapped, SUPPORT, { value: { kind: 'guard', base, token }, enumerable: false })
    return Object.freeze(wrapped)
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
        return finiteScalar(value) ? { ok: true, value } : fail('domain')
    }
    const use = {
        expr, kind: 'component', base, initialReading,
        get live() { return base.live === true },
        get unprojectable() { return isUnprojectable() },
        frames, baseFrames: frames, facetTargets: empty, dependencies: empty, wrappedUse: null,
        readIds: () => base.readIds?.() ?? [],
        current,
        evaluate: evaluateAt,
        readAt: evaluateAt,
        readNodeAt: (node, poseOf, seen) => evaluateAt(poseOf, seen),
        sameSupport: other => other?.[SUPPORT]?.kind === 'component' &&
            other[SUPPORT].base === base && other[SUPPORT].index === index,
        index,
        exactAt: (poseOf, node, seen) => {
            const res = base.exactAt?.(poseOf, undefined, seen)
            if (!res?.ok) return res ?? fail('unsupported')
            const part = Array.isArray(res.value) ? res.value[index] : null
            return part && isExact(part) ? { ok: true, value: part } : fail('unsupported')
        },
    }
    Object.defineProperty(use, SUPPORT, { value: { kind: 'component', base, index }, enumerable: false })
    return Object.freeze(use)
}

const exactInput = value => value instanceof Rule ? value : exactValue(value)

const lookupGuards = (tokens, misses) => misses ? [...tokens, ...misses] : tokens
export function projectionOfReading({ reads, error, value }, evaluator, interpret = value => value) {
    const { calc, sources = [], samples, functions, tokens = [] } = reads
    const inputs = new Set()
    let supported = !error && !samples.length && !reads.requiresConstruction
    let observations
    for (const source of sources) {
        if (source.target != null) inputs.add(source.target)
        if (source.kind === 'observation') {
            observations ??= []
            observations.push(source)
            supported = false
        } else if (source.kind === 'unavailable') supported = false
    }
    const local = !!calc && !error && !samples.length && !reads.waiting && !reads.hasCapture &&
        sources.every(source => source.kind === 'constant' || source.kind === 'facet' || source.kind === 'observation' ||
            source.kind === 'use' && source.target != null)
    if (!supported && !inputs.size && !local) return null
    const held = sources.filter(({ use }) => use && (use.initialReading.value instanceof Rule || stabilityOf(use)))
    const guards = lookupGuards(tokens, reads.misses)
    const current = functions || tokens.size || reads.misses || held.length || observations
        ? (seen = new Set()) => (!observations || observations.every(source => source.current())) &&
            definitionsCurrent(evaluator, functions, guards) &&
            held.every(({ use }) => use.current(seen))
        : null
    const project = supported ? (supplied, domain) => {
        if (!calc) return undefined
        const result = replay(calc, source => {
            if (source.kind === 'facet') {
                const pose = supplied(source.target)
                return source.axis !== undefined && domain?.select
                    ? domain.select(pose?.position, source.axis)
                    : source.read(pose)
            }
            if (source.target != null) return supplied(source.target)
            if (source.kind === 'constant' || source.kind === 'use') return source.value
            throw fail('unsupported')
        }, { evaluator, domain })
        return result.ok ? interpret(result.value) : undefined
    } : null
    return {
        project, current, inputs, local: local ? sources : null,
        closed: local && reads.requiresConstruction && !reads.live && !inputs.size &&
            reads.inputs.every(([origin]) => origin === 'function') && Object.isFrozen(value) ? value : undefined,
        selectOnly: !!observations, slots: lookupGuards(guards, reads.callMisses),
    }
}

function definitionsCurrent(evaluator, functions, tokens) {
    for (const token of tokens) if (token.alive === false) return false
    if (functions) for (const [key, entry] of functions) {
        if (evaluator?.userFunctions?.get(key) !== entry) return false
    }
    return true
}

function sameParams(a, b) {
    return a.length === b.length && a.every((param, i) => param === b[i])
}

function sameFunctions(a, b) {
    const sizeA = a?.size ?? 0, sizeB = b?.size ?? 0
    if (sizeA !== sizeB) return false
    if (!sizeA) return true
    for (const [key, entryA] of a) {
        if (!b.has(key)) return false
        const entryB = b.get(key)
        if (entryA === entryB) continue
        if (!entryA || !entryB) return false
        if (!sameParams(entryA[1], entryB[1]) || !sameTree(entryA[0], entryB[0])) return false
    }
    return true
}

function sameSource(a, b, seen) {
    if (a == null && b == null) return true
    if (!a || !b || a.kind !== b.kind) return false
    if ((a.token ?? null) !== (b.token ?? null)) return false
    if (a.kind === 'local') return a.index === b.index && a.property === b.property
    if (a.kind === 'constant') return sameValue(a.value, b.value)
    if (a.kind === 'facet') return a.target === b.target && a.read === b.read && a.key === b.key && a.axis === b.axis
    if (a.kind === 'use') return a.use.sameSupport?.(b.use, seen) === true
    return false
}


export function makeUse(expr, reading, deps) {
    if (!reading || reading.error) return unavailableUse(expr, reading?.error?.message ?? 'unavailable', reading?.reads?.tree, reading?.reads)
    const reads = reading.reads
    if (!reads || reads.waiting) return unavailableUse(expr, 'waiting', reads?.tree, reads)
    if ((reads.samples?.length ?? 0) > 0) {
        return deps.inFigure || reads.live
            ? unavailableUse(expr, 'sampled', reads.tree ?? null, reads)
            : constantUse(reading.value, expr, reads.tree ?? null)
    }

    const { tree, calc, functions } = reads
    if (reads.requiresConstruction) return unavailableUse(expr, 'requires construction', tree, reads)
    if (!tree || !calc) return unavailableUse(expr, 'unrecorded expression', tree, reads)
    const initialReading = Object.freeze({ value: snapshot(reading.value), at: 'construction' })


    const facetTargetSet = new Set()
    const dependencies = new Set()
    const frameSet = new Set()
    let live = false, unsupported = false
    for (const source of reads.sources) {
        if (source.kind === 'use') {
            dependencies.add(source.use)
            for (const frame of source.use.frames ?? []) frameSet.add(frame)
            if (source.use.unprojectable) unsupported = true
            if (source.use.live) live = true
        } else if (source.kind === 'facet') {
            facetTargetSet.add(source.target)
            frameSet.add(source.target)
            live = true
        } else if (source.kind !== 'constant') {
            return unavailableUse(expr, 'unsupported input', tree, reads)
        }
    }
    const baseFrames = Object.freeze([...frameSet])
    const facetTargets = Object.freeze([...facetTargetSet])
    const tokensFrozen = Object.freeze([...(reads.tokens ?? [])])
    const guards = lookupGuards(lookupGuards(tokensFrozen, reads.misses), reads.callMisses)
    const dependenciesFrozen = Object.freeze([...dependencies])
    const rootSource = tree.type === 'operand' ? calc.source : null
    const wrappedUse = rootSource?.kind === 'use' && !rootSource.property ? rootSource.use : null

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

    const isFrameLive = typeof deps?.isFrameLive === 'function' ? deps.isFrameLive : null
    const frameLive = frame => !isFrameLive || !frame || typeof frame !== 'object' || frame.id == null || isFrameLive(frame)

    const current = (seen = new Set()) => {
        if (seen.has(useObj)) return true
        if (unsupported) return false
        if (!definitionsCurrent(deps.mathEvaluator, functions, guards)) return false
        for (const use of dependenciesFrozen) if (!use.current(seen)) return false
        for (const frame of baseFrames) if (!frameLive(frame)) return false
        seen.add(useObj)
        return true
    }

    let byNode
    const calculation = node => {
        if (node === tree) return calc
        if (!byNode) {
            byNode = new Map()
            function index(ast, term) {
                byNode.set(ast, term)
                ast.children.forEach((child, i) => index(child, term.children[i]))
            }
            index(tree, calc)
        }
        return byNode.get(node)
    }
    const read = (poseOf, root, seen, exact) => {
        if (unsupported) return fail('unprojectable')
        if (!definitionsCurrent(deps.mathEvaluator, functions, guards)) return fail('stale')
        for (const frame of baseFrames) if (!frameLive(frame)) return fail('stale')
        const query = exact ? exactAt : evaluate
        let memo = seen.get(query)
        if (!memo) seen.set(query, memo = new Map())
        const evaluator = deps.mathEvaluator
        const convert = exact ? exactValue : snapshot
        const pose = target => {
            if (!frameLive(target)) throw fail('stale')
            const result = poseOf(target)
            if (!finite3(result?.position)) throw fail('invalid')
            return result
        }
        const resolve = desc => {
            if (desc.kind === 'constant') return referent(desc.value) || desc.value instanceof Rule ? desc.value : convert(desc.value)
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
            throw fail('unsupported')
        }
        const term = calculation(root)
        const operation = (op, ...args) => args.some(x => x instanceof Rule)
            ? evaluator.tower.apply(op, ...args) : exactOperator(op, ...args)
        return term ? replay(term, resolve, exact ? { memo, convert: exactInput, operation } : { memo, evaluator })
            : fail('unavailable')
    }
    const evaluate = (poseOf, seen = new Map()) => read(poseOf, tree, seen, false)
    const readNodeAt = (node, poseOf, seen = new Map()) => read(poseOf, node, seen, false)
    const exactAt = (poseOf, node = tree, seen = new Map()) => read(poseOf, node, seen, true)
    const sameSupport = (other, seen = new Map()) => {
        if (!other) return false
        if (useObj === other || seen.get(useObj)?.has(other)) return true
        const peer = other?.[SUPPORT]
        if (peer?.kind !== 'use') return false
        if (tokensFrozen.length !== peer.tokens.length) return false
        for (let i = 0; i < tokensFrozen.length; i++) if (tokensFrozen[i] !== peer.tokens[i]) return false
        if (!sameFunctions(functions, peer.functions)) return false
        if (!sameTree(calc, peer.calc, seen)) return false
        if (!seen.has(useObj)) seen.set(useObj, new Set())
        seen.get(useObj).add(other)
        return true
    }
    const useObj = {
        tokens: tokensFrozen,
        sameSupport,
        expr, tree, kind: Array.isArray(reading.value) ? 'vector' : 'scalar',
        initialReading, live, stability: calc.stability,
        fixedInputs: !unsupported && !functions?.size && !guards.length && !dependenciesFrozen.length,
        captured: !!reads.hasCapture || dependenciesFrozen.some(use => use.captured),
        unprojectable: unsupported,
        reason: unsupported ? 'unresolved support' : null,
        frames: baseFrames, baseFrames, facetTargets, dependencies: dependenciesFrozen, wrappedUse,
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
            return res.ok && sameValue(res.value, initialReading.value)
        },
        sameValue: other => sameValue(useObj.initialReading.value, other.initialReading.value),
        print: node => printTree(node ?? tree),
    }
    Object.defineProperty(useObj, SUPPORT, {
        value: { kind: 'use', calc, tokens: tokensFrozen, functions },
        enumerable: false,
    })
    return Object.freeze(useObj)
}


function sameTree(a, b, seen) {
    if (a === b) return true
    return !!a && !!b && a.type === b.type && a.pointKind === b.pointKind && sameValue(a.value, b.value) &&
        sameSource(a.source, b.source, seen) && sameTree(a.body, b.body, seen) &&
        a.children.length === b.children.length && a.children.every((child, i) => sameTree(child, b.children[i], seen))
}

export function sameUse(a, b) {
    if (!a || !b) return a === b
    if (!a.current() || !b.current()) return false
    if (a === b) return true
    return (a[SUPPORT]?.kind === 'use' || sameTree(a.tree, b.tree)) && a.sameSupport(b) === true
}

export function useFrames(use, out = new Set(), seen = new Set()) {
    if (!use || seen.has(use)) return out
    seen.add(use)
    for (const f of use.frames ?? []) if (f && typeof f === 'object') out.add(f)
    if (use.base) useFrames(use.base, out, seen)
    for (const dep of use.dependencies ?? []) useFrames(dep, out, seen)
    return out
}
