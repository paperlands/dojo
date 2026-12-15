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
