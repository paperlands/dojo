export let methodEpoch = 0

const mutation = apply => (...args) => {
    const changed = apply(...args)
    if (changed) methodEpoch++
    return changed
}

const writes = {
    defineProperty: mutation(Reflect.defineProperty),
    deleteProperty: mutation(Reflect.deleteProperty),
    setPrototypeOf: mutation(Reflect.setPrototypeOf),
}

function inspectMethods(table, expected) {
    if (Object.getPrototypeOf(table) !== Object.prototype) return false
    for (const [key, value] of expected) {
        if (Object.getOwnPropertyDescriptor(table, key)?.value !== value) return false
    }
    return true
}

function contract(table, keys) {
    const expected = [], absent = []
    for (const key of keys) {
        if (Object.hasOwn(table, key)) expected.push([key, table[key]])
        else absent.push(key)
    }
    let epoch, valid
    return () => {
        if (epoch !== methodEpoch) {
            valid = inspectMethods(table, expected)
            epoch = methodEpoch
        }
        if (!valid) return false
        for (const key of absent) if (key in table) return false
        return true
    }
}

export function methodTable(table, groups) {
    const api = new Proxy(table, writes)
    const read = key => Reflect.get(table, key, api)
    const checks = {}
    for (const [name, keys] of Object.entries(groups)) checks[name] = contract(table, keys)
    return { api, read, ...checks }
}
