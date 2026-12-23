import { recordSource, valueSource } from './bindings.js'
export const ABSENT = Symbol('absent')


export function createValueBindings(readouts, retract, onReplace) {
    const scopes = new WeakMap()
    const versions = new WeakMap()
    const bump = frame => { if (frame) versions.set(frame, (versions.get(frame) ?? 0) + 1) }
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
    const replace = (frame, name, entry, mark, compute, use = null, useProvider = null) => {
        const previous = readouts.drivesOf(frame.id, name)
        const oldEntry = own(frame, name)
        if (oldEntry?.token) oldEntry.token.alive = false
        if (previous && (previous.kind !== mark?.kind || previous.spec.frame !== mark?.spec.frame || previous.spec.trace)) {
            retract(previous)
        }
        let table = scopes.get(frame)
        if (mark || entry?.kind === 'readout') {
            const id = readouts.register(frame.id, name, compute, mark)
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
        if (oldEntry) onReplace?.(frame)
    }
    return {
        bindStatic: (frame, name, value, mark, use = null, useProvider = null) => replace(frame, name, { kind: 'static', value }, mark, null, use, useProvider),
        bindReadout: (frame, name, compute, mark, view, use = null, useProvider = null) => replace(frame, name, { kind: 'readout', view }, mark, compute, use, useProvider),
        bindTrace: (frame, name, value, mark) => replace(frame, name, value && { kind: 'trace', value }, mark),
        remove: (frame, name) => replace(frame, name, null),
        clear: frame => {
            const table = scopes.get(frame)
            for (const entry of table?.values() ?? []) if (entry?.token) entry.token.alive = false
            if (scopes.delete(frame)) bump(frame)
        },
        versionOf(frame) {
            let sum = 0
            for (let owner = frame; owner; owner = owner.parent) sum += versions.get(owner) ?? 0
            return sum
        },
        has: (frame, name) => !!own(frame, name),
        readoutId: (frame, name) => own(frame, name)?.id,
        raw: (frame, name) => own(frame, name)?.value,
        readOwn: (frame, name, reads = null) => {
            const entry = own(frame, name)
            record(entry, name, reads)
            return read(entry)
        },
        capture(frame, declared = []) {
            const captured = new Map()
            for (const [name, value] of declared) captured.set(name, { value })
            for (let owner = frame; owner; owner = owner.parent) {
                const table = scopes.get(owner)
                if (!table) continue
                for (const [name, entry] of table) {
                    if (captured.has(name)) continue
                    let value
                    try { value = read(entry, false) }
                    catch (error) { if (!error?.blocked) throw error }
                    captured.set(name, { value, token: entry.token })
                }
            }
            return {
                has: name => captured.has(name),
                get: name => captured.get(name)?.value,
                binding: name => captured.get(name),
            }
        },
    }
}
