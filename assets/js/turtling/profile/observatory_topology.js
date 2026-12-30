const frame = id => 'f' + id
const readout = id => 'r' + id

function index(rows, field) {
    const ids = {}
    for (const row of rows) {
        for (const id of row[field]) (ids[id] ??= []).push(row.id)
    }
    for (const list of Object.values(ids)) Object.freeze(list)
    return Object.freeze(ids)
}

export function topology(scheduler, cap = 256) {
    const snapshot = scheduler?.readouts?.connections?.(cap)
    const { total, rows } = snapshot ?? { total: 0, rows: [] }
    const nodes = rows.map(({ id, source, deps, frames, targets, ...state }) => Object.freeze({
        ...state,
        id: readout(id), source: source == null ? null : frame(source),
        dependencies: Object.freeze([...deps.map(readout), ...frames.map(input => frame(input.id))]),
        frames: Object.freeze(frames.map(input => Object.freeze({ id: frame(input.id), mask: input.mask }))),
        targets: Object.freeze(targets.map(frame)),
    }))
    const dropped = total - nodes.length
    return Object.freeze({
        total, dropped, available: !!snapshot, truncated: dropped > 0 || nodes.some(n => n.omitted > 0),
        nodes: Object.freeze(nodes), consumers: index(nodes, 'dependencies'), producers: index(nodes, 'targets'),
    })
}
