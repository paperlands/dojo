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

const scopeUses = new WeakMap()

export function bindUse(scope, name, use, value = undefined) {
    if (scope == null) return null
    let map = scopeUses.get(scope)
    if (!map) { map = new Map(); scopeUses.set(scope, map) }
    const prev = map.get(name)
    const token = { alive: true }
    const descriptor = use ? { use, token, ...(value !== undefined ? { value } : {}) }
        : { value, token }
    if (prev?.token) {
        prev.token.alive = false
        prev.token.replacedBy = descriptor
    }
    map.set(name, descriptor)
    return descriptor
}

export function clearUse(scope, name) {
    const map = scopeUses.get(scope)
    if (!map) return
    const prev = map.get(name)
    if (prev?.token) prev.token.alive = false
    map.delete(name)
}

export function useOf(scope, name) {
    return scopeUses.get(scope)?.get(name) ?? null
}

export function usesIn(scope) {
    return scopeUses.get(scope) ?? null
}

export function bindParameter(scope, name, value, locals) {
    scope[name] = value
    clearUse(scope, name)
    if (!Array.isArray(value)) return
    for (const [index, axis] of ['x', 'y', 'z'].entries()) {
        const key = name + '.' + axis
        clearUse(scope, key)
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
    const useSource = scopeUses.get(scope)
    if (useSource?.size) {
        const shadowed = new Set(shadow)
        const carried = new Map()
        for (const [name, descriptor] of useSource) {
            const dot = name.indexOf('.')
            if (shadowed.has(name) || (dot > 0 && shadowed.has(name.slice(0, dot)))) continue
            carried.set(name, descriptor)
        }
        if (carried.size) scopeUses.set(child, carried)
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
