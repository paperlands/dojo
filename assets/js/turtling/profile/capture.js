let nextSession = 0
const scalar = value => value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)
const identity = id => id === null || typeof id === 'string'

function record(value) {
    if (!value || typeof value !== 'object' || !Object.isFrozen(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
    return Object.values(Object.getOwnPropertyDescriptors(value)).every(field => field.enumerable && scalar(field.value))
}

function list(value, accepts) {
    if (!Array.isArray(value) || !Object.isFrozen(value)) return false
    for (let i = 0; i < value.length; i++) {
        if (!accepts(Object.getOwnPropertyDescriptor(value, i)?.value)) return false
    }
    return true
}

const detached = value => scalar(value) || record(value) || list(value, item => scalar(item) || record(item))

export function createCapture({ capacity = 1024, now = () => performance.now() } = {}) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 65536) throw new RangeError('invalid observatory capacity')
    if (typeof now !== 'function') throw new TypeError('observatory needs a clock')
    const session = ++nextSession, ring = new Array(capacity), gaps = new Set()
    let total = 0, last = 0, context, returns, snapshot
    function gap(reason) {
        if (now && typeof reason === 'string') gaps.add(reason)
    }
    function clock() {
        if (!now) return last
        try {
            const at = now()
            if (Number.isFinite(at) && at >= last) return last = at
        } catch {}
        gap('clock-unavailable')
        return last
    }
    function copy(source, accepts) {
        const fields = {}
        for (const key of Object.keys(source)) {
            const field = Object.getOwnPropertyDescriptor(source, key)
            if ('value' in field && field.value === undefined) continue
            if (key === '__proto__' || !accepts(field.value)) {
                gap('field-omitted')
                continue
            }
            if (Array.isArray(field.value) && field.value[field.value.length - 1] === '…') gap('inputs-truncated')
            fields[key] = field.value
        }
        return fields
    }
    const group = values => copy(values, value => identity(value) || list(value, identity))
    function rolesOf({ from, to, about, scope, state } = {}) {
        const roles = {}
        if (from) roles.from = Object.freeze(group(from))
        if (state) roles.states = Object.freeze(Object.keys(state))
        if (to || state) roles.to = Object.freeze(Object.assign(group(to ?? {}), state && group(state)))
        if (context || scope) {
            const enclosing = { ...context, ...scope && group(scope) }
            roles.scopes = Object.freeze(Object.keys(enclosing))
            roles.about = Object.freeze(Object.assign(group(about ?? {}), enclosing))
        } else if (about) roles.about = Object.freeze(group(about))
        if (returns) roles.returns = returns
        return Object.freeze(roles)
    }
    function emit(event, roles, at = clock()) {
        if (!now) return
        const fields = copy(event, detached)
        if (Object.hasOwn(fields, 'roles')) {
            delete fields.roles
            gap('field-omitted')
        }
        if (!Number.isFinite(at)) {
            gap('clock-unavailable')
            at = last
        }
        if (roles || context) fields.roles = rolesOf(roles)
        const seq = ++total
        if (seq > capacity) gap('ring-evicted')
        snapshot = null
        ring[(seq - 1) % capacity] = Object.freeze({ ...fields, seq, at })
        return seq
    }
    function within(scope, act, completion) {
        const outer = context, previous = returns
        try {
            context = { ...outer, ...group(scope) }
            if (completion) returns = Object.freeze({ ...previous, ...group(completion) })
            return act()
        } finally {
            context = outer
            returns = previous
        }
    }
    function read() {
        if (snapshot && snapshot.active === !!now && snapshot.gaps.length === gaps.size) return snapshot
        const dropped = Math.max(0, total - capacity), events = []
        for (let i = dropped; i < total; i++) events.push(ring[i % capacity])
        return snapshot = Object.freeze({ session, active: !!now, total, dropped, gaps: Object.freeze([...gaps]), events: Object.freeze(events) })
    }
    return { emit, gap, clock, within, scope: key => context?.[key], cursor: () => total, read, stop() { now = null } }
}
