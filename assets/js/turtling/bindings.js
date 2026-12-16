export class Drawing {
    constructor(name, parameters, body) {
        this.name = name
        this.parameters = parameters
        this.body = body
    }
}

export const LOCAL = Symbol.for('dojo.localBindings')

const localsOf = (scope) => scope?.[LOCAL]

export function markLocal(scope, name) {
    if (scope == null) return
    let set = localsOf(scope)
    if (!set) {
        set = new Set()
        Object.defineProperty(scope, LOCAL, { value: set, enumerable: false, configurable: true })
    }
    set.add(name)
}

export function isLocal(scope, name) {
    return localsOf(scope)?.has(name) === true
}

const producers = new WeakMap()

export function slotRebound(slot, memo = new Map()) {
    if (!slot) return false
    if (memo.has(slot)) return memo.get(slot)
    memo.set(slot, false)
    let result = !!slot.rebound
    if (!result) {
        for (const dep of slot.deps ?? []) {
            if (slotRebound(dep, memo)) { result = true; break }
        }
    }
    memo.set(slot, result)
    return result
}

export function slotFrames(slot, out = new Set(), slotSeen = new Set(), prodSeen = new Set()) {
    if (!slot || slotSeen.has(slot)) return out
    slotSeen.add(slot)
    for (const f of slot.frames ?? []) out.add(f)
    if (slot.producer) {
        if (slot.producer.collectFrames) slot.producer.collectFrames(out, prodSeen, slotSeen)
        else for (const f of slot.producer.frames ?? []) out.add(f)
    }
    for (const dep of slot.deps ?? []) slotFrames(dep, out, slotSeen, prodSeen)
    for (const next of slot.replacements ?? []) slotFrames(next, out, slotSeen, prodSeen)
    return out
}

export function bindProducer(scope, name, producer, deps = [], track = false, frames = []) {
    if (scope == null) return null
    const map = producers.get(scope)
    const prev = map?.get(name)
    if (prev) prev.rebound = true
    if (!producer && !deps.length && !frames.length && !track) {
        map?.delete(name)
        return null
    }
    const nextMap = map ?? new Map()
    if (!map) producers.set(scope, nextMap)
    const slot = {
        producer: producer ?? null,
        deps: Object.freeze([...deps]),
        frames: Object.freeze([...frames]),
        rebound: false,
        replacements: null,
    }
    if (prev) (prev.replacements ??= []).push(slot)
    nextMap.set(name, slot)
    return slot
}

export function producerSlotOf(scope, name) {
    return producers.get(scope)?.get(name) ?? null
}

export function producerOf(scope, name) {
    return producers.get(scope)?.get(name)?.producer ?? null
}

export function producersIn(scope) {
    return producers.get(scope) ?? null
}

export function snapshotProducers(scope) {
    const map = producers.get(scope)
    return map?.size ? new Map(map) : null
}

export function restoreProducers(scope, snapshot) {
    if (scope == null || !snapshot?.size) return
    producers.set(scope, new Map(snapshot))
}

export function bindParameter(scope, name, value, locals) {
    scope[name] = value
    if (!Array.isArray(value)) return
    for (const [index, axis] of ['x', 'y', 'z'].entries()) {
        const key = name + '.' + axis
        scope[key] = value[index] ?? null
        locals?.add(key)
    }
}

export function extend(scope, shadow = []) {
    const child = { ...scope }
    for (const name of shadow) {
        if (!Array.isArray(child[name])) continue
        for (const field of ['x', 'y', 'z', 'start']) delete child[name + '.' + field]
    }
    const marks = localsOf(scope)
    if (marks?.size) {
        const carried = new Set(marks)
        for (const name of shadow) carried.delete(name)
        if (carried.size) {
            Object.defineProperty(child, LOCAL, { value: carried, enumerable: false, configurable: true })
        }
    }
    const source = producers.get(scope)
    if (source?.size) {
        const shadowed = new Set(shadow)
        const carried = new Map()
        for (const [name, slot] of source) {
            const dot = name.indexOf('.')
            if (shadowed.has(name) || (dot > 0 && shadowed.has(name.slice(0, dot)))) continue
            carried.set(name, slot)
        }
        if (carried.size) producers.set(child, carried)
    }
    return child
}

export function project(scope) {
    const out = {}
    const marks = localsOf(scope)
    for (const [name, value] of Object.entries(scope ?? {})) {
        if (marks?.has(name)) continue
        out[name] = value
    }
    return out
}
