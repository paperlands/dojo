function add(index, key, id) {
    let readers = index.get(key)
    if (!readers) index.set(key, readers = new Set())
    readers.add(id)
}

function remove(index, key, id) {
    const readers = index.get(key)
    if (readers?.delete(id) && !readers.size) index.delete(key)
}

function replace(index, id, before, after) {
    if (before === after) return false
    let changed = false
    for (const key of before.keys()) if (!after.has(key)) {
        remove(index, key, id)
        changed = true
    }
    for (const key of after.keys()) if (!before.has(key)) {
        add(index, key, id)
        changed = true
    }
    return changed
}


export function stillBound(reader, rule) {
    if (!reader.bound?.() || rule.current && !rule.current()) return false
    for (const token of rule.slots) if (!token.alive) return false
    return true
}
export function createReaders() {
    const values = new Map(), frames = new Map()
    const bindings = new Map(), uncertain = new Set()

    function downstream(ids) {
        for (const id of ids) {
            const readers = values.get(id)
            if (readers) for (const reader of readers) ids.add(reader)
        }
        return ids
    }

    function bind(node, before, after) {
        if (before === after) return
        if (before) for (const token of before.slots) remove(bindings, token, node.id)
        if (after) for (const token of after.slots) add(bindings, token, node.id)
    }

    return {
        ofFrame: frame => frames.get(frame),
        dependentsOf: id => downstream(new Set([id])),
        connect(node, deps, inputs, basis) {
            const changed = replace(values, node.id, deps, node.deps)
            const moved = replace(frames, node.id, inputs, node.frames)
            const rule = node.basis?.[0]
            bind(node, basis?.[0], rule)
            if (!rule) uncertain.add(node.id)
            else uncertain.delete(node.id)
            return changed || moved
        },
        forget(node) {
            for (const dep of node.deps) remove(values, dep, node.id)
            for (const frame of node.frames.keys()) remove(frames, frame, node.id)
            bind(node, node.basis?.[0], null)
            uncertain.delete(node.id)
        },
        clear() {
            values.clear()
            frames.clear()
            bindings.clear()
            uncertain.clear()
        },
        observesName(name) {
            for (const frame of frames.keys()) if (frame?.name === name) return true
            return false
        },
        affected(change, ids, selection) {
            if (selection) for (const id of ids) selection.set(id, 'revision')
            if (change.frames) {
                for (const frame of change.frames) {
                    for (const id of frames.get(frame) ?? []) ids.add(id)
                }
            } else {
                for (const id of bindings.get(change.token) ?? []) ids.add(id)
            }
            if (selection) {
                for (const id of ids) if (!selection.has(id)) selection.set(id, change.frames ? 'frame' : 'binding')
                for (const id of downstream(new Set(ids))) if (!selection.has(id)) selection.set(id, 'downstream')
            }
            for (const id of uncertain) ids.add(id)
            return downstream(ids)
        },
        varying(moving) {
            const ids = new Set()
            for (const [frame, readers] of frames) if (moving(frame)) {
                for (const reader of readers) ids.add(reader)
            }
            return downstream(ids)
        },
        invalid(cycle) {
            const ids = new Set()
            for (const entity of cycle) if (typeof entity === 'number') ids.add(entity)
            return downstream(ids)
        },
    }
}
