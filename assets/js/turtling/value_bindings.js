export const ABSENT = Symbol('absent')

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
    const read = (entry, project = true) => {
        if (!entry) return ABSENT
        if (entry.kind === 'trace') return entry.value.read()
        if (entry.kind === 'static') return entry.value
        const value = project ? readouts.sample(entry.id) : readouts.value(entry.id)
        return entry.view ? entry.view(value) : value
    }
    const replace = (frame, name, entry, mark, compute) => {
        const previous = readouts.drivesOf(frame.id, name)
        if (previous && (previous.kind !== mark?.kind || previous.spec.frame !== mark?.spec.frame || previous.spec.trace)) {
            retract(previous)
        }
        let table = scopes.get(frame)
        const had = !!table?.has(name) || !!previous
        if (mark || entry?.kind === 'readout') {
            const id = readouts.register(frame.id, name, compute, mark)
            if (entry?.kind === 'readout') entry.id = id
        } else if (previous || table?.get(name)?.kind === 'readout') {
            readouts.retire(frame.id, name)
        }
        if (entry || had) bump(frame)
        if (!entry) return table?.delete(name)
        if (!table) scopes.set(frame, table = new Map())
        table.set(name, entry)
    }
    return {
        bindStatic: (frame, name, value, mark) => replace(frame, name, { kind: 'static', value }, mark),
        bindReadout: (frame, name, compute, mark, view) => replace(frame, name, { kind: 'readout', view }, mark, compute),
        bindTrace: (frame, name, value, mark) => replace(frame, name, value && { kind: 'trace', value }, mark),
        remove: (frame, name) => replace(frame, name, null),
        clear: frame => { if (scopes.delete(frame)) bump(frame) },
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
        raw: (frame, name) => own(frame, name)?.value,
        readOwn: (frame, name) => read(own(frame, name)),
        readLexical(frame, name, reads) {
            const entry = lexical(frame, name)
            if (reads && entry?.kind === 'readout') {
                ;(reads.facets ??= new Map()).set(name, { target: entry.id, read: value => value })
            } else if (reads && entry?.kind === 'static') {
                ;(reads.scoped ??= new Map()).set(name, entry.value)
            }
            return read(entry)
        },
        capture(frame) {
            const captured = new Map()
            for (let owner = frame; owner; owner = owner.parent) {
                const table = scopes.get(owner)
                if (!table) continue
                for (const [name, entry] of table) {
                    if (captured.has(name)) continue
                    try { captured.set(name, read(entry, false)) }
                    catch (error) {
                        if (!error?.blocked) throw error
                        captured.set(name, undefined)
                    }
                }
            }
            return captured
        },
    }
}
