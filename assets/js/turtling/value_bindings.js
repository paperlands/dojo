export const ABSENT = Symbol('absent')

const readoutUses = new WeakMap()

export function readoutUseOf(readouts, id) {
    if (!readouts || id == null) return null
    return readoutUses.get(readouts)?.get(id) ?? null
}

function noteReadoutUse(readouts, id, use, token) {
    if (!readouts || id == null) return
    let map = readoutUses.get(readouts)
    if (!use) { map?.delete(id); return }
    if (!map) { map = new Map(); readoutUses.set(readouts, map) }
    map.set(id, { use, token })
}

export function createValueBindings(readouts, retract) {
    const scopes = new WeakMap()
    const versions = new WeakMap()
    const bump = frame => { if (frame) versions.set(frame, (versions.get(frame) ?? 0) + 1) }
    const own = (frame, name) => scopes.get(frame)?.get(name)
    const lexical = (frame, name) => {
        for (let owner = frame; owner; owner = owner.parent) {
            const entry = own(owner, name)
            if (entry) return entry
        }
    }
    const currentUse = entry => {
        const use = entry.useProvider?.() ?? entry.use ?? null
        if (entry.kind === 'readout') noteReadoutUse(readouts, entry.id, use, entry.token)
        return use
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
        const previousId = oldEntry?.id
        if (previous && (previous.kind !== mark?.kind || previous.spec.frame !== mark?.spec.frame || previous.spec.trace)) {
            retract(previous)
        }
        let table = scopes.get(frame)
        const had = !!table?.has(name) || !!previous
        let id = null
        if (mark || entry?.kind === 'readout') {
            id = readouts.register(frame.id, name, compute, mark)
            if (entry?.kind === 'readout') entry.id = id
        } else if (previous || table?.get(name)?.kind === 'readout') {
            readouts.retire(frame.id, name)
        }
        if (previousId != null && previousId !== id) {
            const prevUse = readoutUses.get(readouts)?.get(previousId)
            if (prevUse?.token === oldEntry?.token) noteReadoutUse(readouts, previousId, null)
        }
        if (entry) {
            entry.token = entry.token ?? { alive: true }
            if (use) entry.use = use
            if (useProvider) entry.useProvider = useProvider
            if (entry.kind === 'readout') noteReadoutUse(readouts, entry.id, entry.use, entry.token)
        }
        if (entry || had) bump(frame)
        if (!entry) { if (previousId != null) noteReadoutUse(readouts, previousId, null); return table?.delete(name) }
        if (!table) scopes.set(frame, table = new Map())
        table.set(name, entry)
    }
    return {
        bindStatic: (frame, name, value, mark, use = null, useProvider = null) => replace(frame, name, { kind: 'static', value }, mark, null, use, useProvider),
        bindReadout: (frame, name, compute, mark, view, use = null, useProvider = null) => replace(frame, name, { kind: 'readout', view }, mark, compute, use, useProvider),
        bindTrace: (frame, name, value, mark) => replace(frame, name, value && { kind: 'trace', value }, mark),
        remove: (frame, name) => replace(frame, name, null),
        clear: frame => {
            const table = scopes.get(frame)
            for (const entry of table?.values() ?? []) if (entry?.token) entry.token.alive = false
            if (table) for (const entry of table.values()) if (entry?.id != null) noteReadoutUse(readouts, entry.id, null)
            if (scopes.delete(frame)) bump(frame)
        },
        versionOf(frame) {
            let sum = 0
            for (let owner = frame; owner; owner = owner.parent) sum += versions.get(owner) ?? 0
            return sum
        },
        has: (frame, name) => !!own(frame, name),
        ownsInChain: (frame, name) => !!lexical(frame, name),
        staticOf(frame, name) {
            const entry = lexical(frame, name)
            return entry?.kind === 'static' ? { ok: true, value: entry.value } : { ok: false }
        },
        readoutId: (frame, name) => own(frame, name)?.id,
        useOf(frame, name) {
            const entry = lexical(frame, name)
            if (!entry) return null
            return { use: currentUse(entry), token: entry.token ?? null, value: entry.kind === 'static' ? entry.value : undefined }
        },
        noteUse(frame, name, reads) {
            const entry = own(frame, name)
            if (!entry || !reads) return
            const descriptor = { token: entry.token ?? null }
            const use = currentUse(entry)
            if (use) descriptor.use = use
            else if (entry.kind === 'static') descriptor.value = entry.value
            if (descriptor.use || 'value' in descriptor) (reads.uses ??= new Map()).set(name, descriptor)
        },
        raw: (frame, name) => own(frame, name)?.value,
        readOwn: (frame, name, reads = null) => {
            const entry = own(frame, name)
            if (reads && entry) {
                const descriptor = { token: entry.token ?? null }
                const use = currentUse(entry)
                if (use) descriptor.use = use
                else if (entry.kind === 'static') descriptor.value = entry.value
                if (descriptor.use || 'value' in descriptor) (reads.uses ??= new Map()).set(name, descriptor)
            }
            return read(entry)
        },
        readLexical(frame, name, reads) {
            const entry = lexical(frame, name)
            if (reads && entry?.kind === 'readout') {
                ;(reads.facets ??= new Map()).set(name, { target: entry.id, read: value => value })
                const descriptor = { token: entry.token ?? null }
                const use = currentUse(entry)
                if (use) descriptor.use = use
                if (descriptor.use) (reads.uses ??= new Map()).set(name, descriptor)
            } else if (reads && entry?.kind === 'static') {
                ;(reads.scoped ??= new Map()).set(name, entry.value)
                ;(reads.uses ??= new Map()).set(name, { token: entry.token ?? null, value: entry.value })
            }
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
