import { asKind, kindOf, sameValue } from '../mafs/tower.js'
import { slotFrames, slotRebound } from '../bindings.js'
import { finite3 } from './vec3.js'

const snapshot = value => Array.isArray(value)
    ? asKind(value.map(snapshot), kindOf(value)) : value

const unwrapSlot = entry => (entry && typeof entry === 'object' && 'rebound' in entry)
    ? entry : { producer: entry ?? null, deps: [], frames: [], rebound: false, replacements: null }

const lookupSlot = (producers, origin, name) => {
    if (!producers) return null
    if (producers instanceof Map) return producers.get(name) ?? null
    const map = origin === 'scope' ? producers.scope : origin === 'external' ? producers.frame : null
    return map?.get(name) ?? null
}

export function producerUnprojectable(p, memo = new Map(), slotMemo = new Map()) {
    if (!p) return false
    if (memo.has(p)) return memo.get(p)
    if (p.isUnprojectable) return p.isUnprojectable(memo, slotMemo)
    const res = !!p.unprojectable
    memo.set(p, res)
    return res
}

const missingSample = Object.assign(new Error('unsampled input'), { blocked: true })
const projectionAbort = new Error('projection aborted')
export function unsampled() { throw missingSample }
export function reactiveReading(initial, evaluate, scopeProducers = null) {
    let samples = snapshot(initial.reads.samples)
    const context = new Map()
    const remember = inputs => {
        for (const [origin, name, value] of inputs) {
            if (origin !== 'scope' && origin !== 'constant') continue
            const key = `${origin}:${name}`
            if (!context.has(key)) context.set(key, snapshot(value))
        }
    }
    remember(initial.reads.inputs)
    const bind = (origin, name, provide) => {
        const key = `${origin}:${name}`
        return context.has(key) ? context.get(key) : provide()
    }
    const questionOf = reading => {
        const inputs = snapshot(reading.reads.inputs)
        if (reading.error) inputs.push(['failure', reading.error.name, reading.error.message])
        return inputs
    }
    const { facets = new Map(), scoped = new Map(), inputs } = initial.reads
    const functions = initial.reads.functions
    const usedScope = new Map()
    const usedExternal = new Map()
    if (scopeProducers) {
        for (const [origin, name] of inputs) {
            if (origin !== 'scope' && origin !== 'external') continue
            const target = origin === 'scope' ? usedScope : usedExternal
            if (target.has(name)) continue
            const slot = lookupSlot(scopeProducers, origin, name)
            if (!slot) continue
            const { producer } = unwrapSlot(slot)
            if (producer) target.set(name, producer)
        }
    }
    const usedList = [...new Set([...usedScope.values(), ...usedExternal.values()])]
    const staticScoped = [...scoped.entries()]
        .filter(([name]) => !usedExternal.has(name))
        .map(([name, value]) => [name, snapshot(value)])
    const staticContext = [...context.entries()]
        .filter(([key]) => !(key.startsWith('scope:') && usedScope.has(key.slice(6))))
    const upMemo = new Map(), upSlots = new Map()
    const scopeUnprojectable = usedList.some(sp => producerUnprojectable(sp, upMemo, upSlots))
    const current = functions || usedList.length || (staticScoped.length && evaluate.scopedCurrent) ? (seen = new Set()) => {
        if (functions && !evaluate.current(functions)) return false
        if (staticScoped.length && evaluate.scopedCurrent && !evaluate.scopedCurrent(staticScoped)) return false
        for (const sp of usedList) {
            if (sp.current && !sp.current(seen)) return false
        }
        return true
    } : null
    const project = !samples.length && !scopeUnprojectable && inputs.every(([origin, name]) =>
        origin === 'function' || origin === 'scope' || origin === 'constant' ||
        (origin === 'external' && (usedExternal.has(name) || facets.has(name) || scoped.has(name))))
        ? (pose, domain) => {
            const bindProjected = (origin, name, provide) => {
                if (origin === 'scope' && usedScope.has(name)) {
                    const value = usedScope.get(name).project(pose, domain)
                    if (value === undefined) throw projectionAbort
                    return value
                }
                return bind(origin, name, provide)
            }
            const reading = evaluate(unsampled, bindProjected, name => {
                if (usedExternal.has(name)) {
                    const value = usedExternal.get(name).project(pose, domain)
                    if (value === undefined) throw projectionAbort
                    return value
                }
                const input = facets.get(name)
                if (input) return input.read(pose(input.target))
                if (scoped.has(name)) return scoped.get(name)
                return undefined
            }, domain, functions)
            return reading.error ? undefined : reading.value
        } : null
    const projectionInputs = new Set()
    for (const [name, f] of facets) if (!usedExternal.has(name)) projectionInputs.add(f.target)
    for (const sp of usedList) {
        for (const frame of sp.frames ?? []) projectionInputs.add(frame)
        for (const id of sp.captured?.keys() ?? []) projectionInputs.add(id)
    }
    return {
        initial: { question: questionOf(initial), value: initial.value },
        projection: project || projectionInputs.size
            ? { project, current, inputs: projectionInputs, scoped: staticScoped, context: staticContext } : null,
        capture: () => {
            let index = 0
            const reading = evaluate(name => {
                const entry = samples[index++]
                return entry?.[0] === name ? entry[1] : unsampled()
            }, bind)
            const absent = reading.reads.inputs.some(input =>
                (input[0] === 'external' && input[3] == null) ||
                ((input[0] === 'scope' || input[0] === 'constant') && input[2] == null))
            if (!absent && reading.error === missingSample) return null
            const domain = ['TowerRefusal', 'DomainRefusal'].includes(reading.error?.name)
            if (absent || (reading.error && !domain)) {
                throw reading.error ?? new Error('a driven input has no current value')
            }
            return questionOf(reading)
        },
        compute: () => {
            const reading = evaluate(null, bind)
            remember(reading.reads.inputs)
            samples = snapshot(reading.reads.samples)
            return { question: questionOf(reading), value: reading.value, error: reading.error }
        },
    }
}

export function bindFactorProducer(expr, initial, evaluate, scopeProducers, readouts, derivedOnly = false, isLocalFrame = null) {
    if (!initial?.reads) return null
    const { facets = new Map(), frames = new Set(), inputs = [], consumed = null, captured: frameCaptured = null, scoped = new Map() } = initial.reads
    const functions = initial.reads.functions
    const usedSlots = []
    const seenSlots = new Set()
    const usedScopeMap = new Map()
    const usedExternalMap = new Map()
    if (scopeProducers) {
        for (const [origin, name] of inputs) {
            if (origin !== 'scope' && origin !== 'external') continue
            const key = `${origin}:${name}`
            if (seenSlots.has(key)) continue
            const rawSlot = lookupSlot(scopeProducers, origin, name)
            if (!rawSlot) continue
            seenSlots.add(key)
            const slot = unwrapSlot(rawSlot)
            usedSlots.push(slot)
            if (slot.producer) (origin === 'scope' ? usedScopeMap : usedExternalMap).set(name, slot.producer)
        }
    }
    const usedScope = [...new Set([...usedScopeMap.values(), ...usedExternalMap.values()])]
    const hasConsumed = (consumed?.size ?? 0) > 0
    const hasFrameCaptured = (frameCaptured?.size ?? 0) > 0
    const hasLocalFrame = isLocalFrame ? [...frames].some(isLocalFrame) : false
    const initSlots = new Map()
    const initiallyRebound = usedSlots.some(slot => slotRebound(slot, initSlots))
    if (derivedOnly && usedScope.length === 0 && !hasConsumed && !initiallyRebound && !hasFrameCaptured && !hasLocalFrame) return null
    const hasLive = initial.reads.live === true || facets.size > 0 || frames.size > 0 || usedScope.length > 0 || hasConsumed || initiallyRebound || hasFrameCaptured || hasLocalFrame
    if (!hasLive) return null

    const ownCaptured = new Map()
    const captured = new Map()
    const frameSet = new Set(frames)
    let staticUnprojectable = (initial.reads.samples?.length ?? 0) > 0 || initiallyRebound || hasFrameCaptured || hasLocalFrame
    const collectTarget = target => {
        if (typeof target === 'number') {
            if (ownCaptured.has(target)) return
            const proj = readouts?.projectionOf?.(target)
            if (!proj || !proj.project) {
                staticUnprojectable = true
                for (const frame of readouts?.framesOf?.(target) ?? []) frameSet.add(frame)
                return
            }
            ownCaptured.set(target, proj)
            captured.set(target, proj)
            for (const upstream of proj.inputs) collectTarget(upstream)
            return
        }
        if (target) frameSet.add(target)
    }
    for (const [name, { target }] of facets) {
        if (!usedExternalMap.has(name)) collectTarget(target)
    }
    const initMemo = new Map()
    const frameSeen = new Set(), frameSlotSeen = new Set()
    for (const slot of usedSlots) slotFrames(slot, frameSet, frameSlotSeen, frameSeen)
    for (const sp of usedScope) {
        if (producerUnprojectable(sp, initMemo, initSlots)) staticUnprojectable = true
        if (sp.collectFrames) sp.collectFrames(frameSet, frameSeen, frameSlotSeen)
        else for (const frame of sp.frames) frameSet.add(frame)
        for (const [id, proj] of sp.captured ?? []) if (!captured.has(id)) captured.set(id, proj)
    }

    const reactive = reactiveReading(initial, evaluate, { scope: usedScopeMap, frame: usedExternalMap })
    if (!reactive.projection?.project) staticUnprojectable = true
    const staticScoped = reactive.projection?.scoped ?? [...scoped.entries()]
        .filter(([name]) => !usedExternalMap.has(name))
        .map(([name, value]) => [name, snapshot(value)])
    const staticContext = reactive.projection?.context ?? []

    const baseFrames = Object.freeze([...frameSet])
    let producer
    const isUnprojectable = (memo = new Map(), slotMemo = new Map()) => {
        if (memo.has(producer)) return memo.get(producer)
        memo.set(producer, false)
        let result = staticUnprojectable
        if (!result) {
            for (const slot of usedSlots) {
                if (slotRebound(slot, slotMemo)) { result = true; break }
            }
        }
        if (!result) {
            for (const sp of usedScope) {
                if (producerUnprojectable(sp, memo, slotMemo)) { result = true; break }
            }
        }
        memo.set(producer, result)
        return result
    }

    const collectFrames = (out = new Set(), seen = new Set(), slotSeen = new Set()) => {
        if (seen.has(producer)) return out
        seen.add(producer)
        for (const f of baseFrames) out.add(f)
        for (const slot of usedSlots) slotFrames(slot, out, slotSeen, seen)
        for (const sp of usedScope) {
            if (sp.collectFrames) sp.collectFrames(out, seen, slotSeen)
            else for (const f of sp.frames ?? []) out.add(f)
        }
        return out
    }

    const current = (seen = new Set()) => {
        if (seen.has(producer)) return true
        seen.add(producer)
        if (functions && !evaluate.current(functions)) return false
        if (staticScoped.length && evaluate.scopedCurrent && !evaluate.scopedCurrent(staticScoped)) return false
        for (const [id, proj] of ownCaptured) {
            if (seen.has(id)) continue
            seen.add(id)
            if (!proj.current(seen)) return false
        }
        for (const sp of usedScope) {
            if (!sp.current(seen)) return false
        }
        return true
    }

    const project = (pose, domain) => {
        const cache = !domain && pose?._producers
        if (cache?.has(producer)) return cache.get(producer)
        if (isUnprojectable(pose?._unprojectable, pose?._slots)) return undefined
        const value = reactive.projection.project(pose, domain)
        if (cache) cache.set(producer, value)
        return value
    }

    const evaluateAt = worldOf => {
        const unproj = new Map(), slots = new Map()
        if (isUnprojectable(unproj, slots)) return { ok: false, kind: 'unprojectable' }
        if (!current()) return { ok: false, kind: 'stale' }
        const memo = new Map(), visiting = new Set()
        let failed = null
        const pose = target => {
            if (typeof target === 'number') {
                if (memo.has(target)) return memo.get(target)
                if (visiting.has(target)) { failed = 'cycle'; throw projectionAbort }
                const proj = captured.get(target)
                if (!proj || !proj.project || !proj.current()) { failed = 'stale'; throw projectionAbort }
                visiting.add(target)
                const value = proj.project(pose)
                visiting.delete(target)
                if (value === undefined) { failed = 'domain'; throw projectionAbort }
                memo.set(target, value)
                return value
            }
            const pos = worldOf(target)
            if (!finite3(pos)) { failed = 'invalid'; throw projectionAbort }
            return { position: pos }
        }
        pose._producers = new Map()
        pose._unprojectable = unproj
        pose._slots = slots
        try {
            const value = project(pose)
            if (failed) return { ok: false, kind: failed }
            if (value === undefined || !Number.isFinite(value)) return { ok: false, kind: 'domain' }
            return { ok: true, value }
        } catch (error) {
            if (error === projectionAbort) return { ok: false, kind: failed ?? 'domain' }
            throw error
        }
    }

    const directTargets = Object.freeze([...facets.entries()].filter(([name]) => !usedExternalMap.has(name)).map(([, f]) => f.target))
    producer = Object.freeze({
        expr,
        baseFrames,
        get frames() { return isUnprojectable() ? [...collectFrames()] : baseFrames },
        collectFrames,
        directTargets,
        captured,
        scoped: staticScoped,
        context: staticContext,
        get unprojectable() { return isUnprojectable() },
        isUnprojectable,
        scopeProducers: Object.freeze(usedScope),
        current,
        project,
        evaluate: evaluateAt,
    })
    return producer
}

export function constantFactorProducer(value) {
    const empty = Object.freeze([])
    return Object.freeze({
        expr: null,
        baseFrames: empty,
        frames: empty,
        collectFrames: (out = new Set()) => out,
        directTargets: empty,
        scoped: empty,
        context: empty,
        unprojectable: false,
        isUnprojectable: () => false,
        scopeProducers: empty,
        current: () => true,
        project: () => value,
        evaluate: () => Number.isFinite(value) ? { ok: true, value } : { ok: false, kind: 'domain' },
    })
}

export function unprojectableFactorProducer(expr, frames = [], slots = []) {
    const baseFrames = Object.freeze([...frames])
    const usedSlots = Object.freeze([...slots])
    const empty = Object.freeze([])
    const collectFrames = (out = new Set(), seen = new Set(), slotSeen = new Set()) => {
        for (const f of baseFrames) out.add(f)
        for (const slot of usedSlots) slotFrames(slot, out, slotSeen, seen)
        return out
    }
    return Object.freeze({
        expr,
        baseFrames,
        get frames() { return usedSlots.length ? [...collectFrames()] : baseFrames },
        collectFrames,
        directTargets: empty,
        scoped: empty,
        context: empty,
        unprojectable: true,
        isUnprojectable: () => true,
        scopeProducers: empty,
        current: () => true,
        project: () => undefined,
        evaluate: () => ({ ok: false, kind: 'unprojectable' }),
    })
}

export function componentFactorProducer(base, index, expr) {
    if (!base) return null
    const empty = Object.freeze([])
    const isUnprojectable = (memo = new Map(), slotMemo = new Map()) => producerUnprojectable(base, memo, slotMemo)
    const collectFrames = (out = new Set(), seen = new Set(), slotSeen = new Set()) => {
        if (base.collectFrames) return base.collectFrames(out, seen, slotSeen)
        for (const f of base.frames ?? []) out.add(f)
        return out
    }
    const project = (pose, domain) => {
        if (isUnprojectable(pose?._unprojectable, pose?._slots)) return undefined
        const value = base.project(pose, domain)
        return Array.isArray(value) ? (value[index] ?? null) : undefined
    }
    const current = (seen = new Set()) => base.current ? base.current(seen) : true
    const evaluateAt = worldOf => {
        const unproj = new Map(), slots = new Map()
        if (isUnprojectable(unproj, slots)) return { ok: false, kind: 'unprojectable' }
        if (!current()) return { ok: false, kind: 'stale' }
        const memo = new Map(), visiting = new Set()
        let failed = null
        const pose = target => {
            if (typeof target === 'number') {
                if (memo.has(target)) return memo.get(target)
                if (visiting.has(target)) { failed = 'cycle'; throw projectionAbort }
                const proj = base.captured?.get(target)
                if (!proj || !proj.project || !proj.current()) { failed = 'stale'; throw projectionAbort }
                visiting.add(target)
                const value = proj.project(pose)
                visiting.delete(target)
                if (value === undefined) { failed = 'domain'; throw projectionAbort }
                memo.set(target, value)
                return value
            }
            const pos = worldOf(target)
            if (!finite3(pos)) { failed = 'invalid'; throw projectionAbort }
            return { position: pos }
        }
        pose._producers = new Map()
        pose._unprojectable = unproj
        pose._slots = slots
        try {
            const value = project(pose)
            if (failed) return { ok: false, kind: failed }
            if (value === undefined || !Number.isFinite(value)) return { ok: false, kind: 'domain' }
            return { ok: true, value }
        } catch (error) {
            if (error === projectionAbort) return { ok: false, kind: failed ?? 'domain' }
            throw error
        }
    }
    return Object.freeze({
        expr,
        get baseFrames() { return base.baseFrames ?? base.frames },
        get frames() { return base.frames },
        collectFrames,
        directTargets: base.directTargets ?? empty,
        captured: base.captured,
        scoped: empty,
        context: empty,
        get unprojectable() { return isUnprojectable() },
        isUnprojectable,
        scopeProducers: Object.freeze([base]),
        current,
        project,
        evaluate: evaluateAt,
    })
}

export function sameProducer(a, b, seenA = new Set(), seenB = new Set(), pairs = new Map(), memoA = new Map(), memoB = new Map(), slotMemo = new Map()) {
    if (!a && !b) return true
    if (!a || !b) return false
    if (a === b) return a.current(seenA)
    if (pairs.get(a)?.has(b)) return true
    const upA = producerUnprojectable(a, memoA, slotMemo)
    const upB = producerUnprojectable(b, memoB, slotMemo)
    if (a.expr !== b.expr || upA !== upB) return false
    if (!sameValue(a.scoped ?? [], b.scoped ?? []) || !sameValue(a.context ?? [], b.context ?? [])) return false
    if (!a.current(seenA) || !b.current(seenB)) return false
    const framesA = upA ? a.frames : (a.baseFrames ?? a.frames)
    const framesB = upB ? b.frames : (b.baseFrames ?? b.frames)
    if (framesA.length !== framesB.length || a.directTargets.length !== b.directTargets.length) return false
    if (a.scopeProducers.length !== b.scopeProducers.length) return false
    for (let i = 0; i < framesA.length; i++) if (framesA[i] !== framesB[i]) return false
    for (let i = 0; i < a.directTargets.length; i++) if (a.directTargets[i] !== b.directTargets[i]) return false
    let set = pairs.get(a)
    if (!set) { set = new Set(); pairs.set(a, set) }
    set.add(b)
    for (let i = 0; i < a.scopeProducers.length; i++) {
        if (!sameProducer(a.scopeProducers[i], b.scopeProducers[i], seenA, seenB, pairs, memoA, memoB, slotMemo)) return false
    }
    return true
}

export function sameFactorValues(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
        if (!sameValue(a[i], b[i])) return false
    }
    return true
}

