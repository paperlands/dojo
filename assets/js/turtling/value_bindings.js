import { recordSource, valueSource } from './bindings.js'
export const ABSENT = Symbol('absent')


export function createValueBindings(readouts, retract, { onReplace, onChange } = {}) {
    const scopes = new WeakMap()
    const vacancies = new WeakMap()
    const versions = new WeakMap()
    const samples = new WeakMap()
    const bump = frame => {
        if (!frame) return
        samples.delete(frame)
        versions.set(frame, (versions.get(frame) ?? 0) + 1)
        onChange?.(frame)
    }
    const own = (frame, name) => scopes.get(frame)?.get(name)
    const currentUse = entry => entry.useProvider?.() ?? entry.use ?? null
    const record = (entry, key, reads) => {
        if (!entry || !reads || entry.kind === 'trace') return
        const use = currentUse(entry), token = entry.token
        const source = entry.kind === 'readout'
            ? { kind: use ? 'use' : 'unavailable', key, target: entry.id, use, token }
            : valueSource(key, entry.value, { use, token })
        recordSource(reads, source)
    }
    const read = (entry, project = true) => {
        if (!entry) return ABSENT
        if (entry.kind === 'trace') return entry.value.read()
        if (entry.kind === 'static') return entry.value
        const value = project ? readouts.sample(entry.id) : readouts.value(entry.id)
        return entry.view ? entry.view(value) : value
    }
    const sampleScope = (owner, table, shadowed) => {
        const cut = readouts.scalarCut, prior = samples.get(owner)
        if (cut && prior?.cut === cut) return prior.layer
        const layer = new Map()
        let share = !!cut
        for (const [name, entry] of table) {
            if (shadowed(name)) continue
            let value
            try { value = read(entry, false) }
            catch (error) {
                if (!error?.blocked) throw error
                share = false
            }
            if (entry.kind === 'trace' || entry.view) share = false
            layer.set(name, Object.freeze({ value, token: entry.token }))
        }
        if (share && layer.size === table.size) samples.set(owner, { cut, layer })
        return layer
    }
    const replace = (frame, name, entry, mark, compute, { use, useProvider, initial } = {}) => {
        const previous = readouts.drivesOf(frame.id, name)
        const oldEntry = own(frame, name)
        const missing = vacancies.get(frame)
        const previousToken = oldEntry?.token ?? missing?.get(name)
        if (previousToken) previousToken.alive = false
        missing?.delete(name)
        if (previous) retract(previous)
        let table = scopes.get(frame)
        if (mark || entry?.kind === 'readout') {
            const id = readouts.register(frame.id, name, compute, mark, initial)
            if (entry?.kind === 'readout') entry.id = id
        } else if (previous || table?.get(name)?.kind === 'readout') {
            readouts.retire(frame.id, name)
        }
        if (entry) {
            entry.token = entry.token ?? { alive: true }
            if (use) entry.use = use
            if (useProvider) entry.useProvider = useProvider
            if (!table) scopes.set(frame, table = new Map())
            table.set(name, entry)
        } else table?.delete(name)
        if (entry || oldEntry || previous) bump(frame)
        if (previousToken) onReplace?.(frame)
        return previousToken
    }
    return {
        bindStatic: (frame, name, value, mark, use, useProvider) =>
            replace(frame, name, { kind: 'static', value }, mark, null, { use, useProvider }),
        bindReadout: (frame, name, compute, mark, view, options) =>
            replace(frame, name, { kind: 'readout', view }, mark, compute, options),
        bindTrace: (frame, name, value, mark) => replace(frame, name, value && { kind: 'trace', value }, mark),
        remove: (frame, name) => replace(frame, name, null),
        clear: frame => {
            for (const token of vacancies.get(frame)?.values() ?? []) token.alive = false
            vacancies.delete(frame)
            const table = scopes.get(frame)
            for (const entry of table?.values() ?? []) if (entry?.token) entry.token.alive = false
            if (scopes.delete(frame)) bump(frame)
        },
        versionOf(frame) {
            let sum = 0
            for (let owner = frame; owner; owner = owner.parent) sum += versions.get(owner) ?? 0
            return sum
        },
        vacancy(frame, name) {
            let missing = vacancies.get(frame)
            if (!missing) vacancies.set(frame, missing = new Map())
            if (!missing.has(name)) missing.set(name, { alive: true })
            return missing.get(name)
        },
        has: (frame, name) => !!own(frame, name),
        owns: (frame, name, token) => token != null && own(frame, name)?.token === token,
        readoutId: (frame, name) => own(frame, name)?.id,
        raw: (frame, name) => own(frame, name)?.value,
        readOwn: (frame, name, reads = null) => {
            const entry = own(frame, name)
            try { return read(entry) }
            finally { record(entry, name, reads) }
        },
        capture(frame, declared = []) {
            const argumentsHere = new Map()
            for (const [name, value] of declared) argumentsHere.set(name, { value })
            const layers = [argumentsHere]
            let inherited
            const binding = name => {
                for (const layer of layers) if (layer.has(name)) return layer.get(name)
                return inherited?.binding(name)
            }
            for (let owner = frame; owner; owner = owner.parent) {
                const table = scopes.get(owner)
                if (table?.size) layers.push(sampleScope(owner, table, binding))
                if (owner.capture) {
                    inherited = owner.capture
                    break
                }
            }
            return { binding, has: name => !!binding(name), get: name => binding(name)?.value }
        },
    }
}
