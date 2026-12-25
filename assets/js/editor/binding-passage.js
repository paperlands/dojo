import { unfold } from '../turtling/witness.js'

export function bindingPassage(witness, bindings, inlet = null) {
    if (witness.truncated || witness.filtered) return null
    const incoming = new Map(), starts = new Map(), members = [], owners = new Set()
    for (const { row, write, term } of bindings) {
        if (!write || !term || row.termsTruncated) return null
        const parents = incoming.get(write) ?? []
        const roots = new Set()
        if (parents.length) {
            for (const parent of parents)
                for (const root of members[parent].roots) roots.add(root)
        } else {
            if (inlet && term.from !== inlet.from) continue
            if (!starts.has(term.from)) starts.set(term.from, { line: row.line, values: [] })
            roots.add(starts.get(term.from))
        }
        for (const root of roots) root.values.push(term.value)
        const path = unfold(witness, [write])
        if (!path) return null
        const index = members.length
        const moves = row.nameRange ? path.moves.filter(r => r.nameRange?.from !== row.nameRange.from) : path.moves
        members.push({
            row, write, term, roots: Object.freeze([...roots]), moves: Object.freeze(moves),
            index, children: [], parents, writes: path.writes,
        })
        for (const parent of parents) members[parent].children.push(index)
        for (const next of path.returns.keys()) {
            if (!incoming.has(next)) incoming.set(next, [])
            incoming.get(next).push(index)
        }
        for (const token of path.writes) owners.add(token)
    }
    if (!members.length) return null
    for (const member of members) {
        Object.freeze(member.children)
        Object.freeze(member.parents)
    }
    return { starts, members, owns: (write, member) => (member?.writes ?? owners).has(write) }
}

export function passageInk(witness, members) {
    const sightings = [], indices = new Map()
    for (const { index, moves, walk } of members) {
        const strokes = moves.filter(row => row.drew)
        if (!strokes.length && walk) strokes.push(...walk.strokes(index))
        for (const row of strokes) {
            const tied = indices.get(row.seq)
            if (tied) tied.push(index)
            else {
                indices.set(row.seq, [index])
                sightings.push(row)
            }
        }
    }
    for (const tied of indices.values()) Object.freeze(tied)
    return {
        ink: Object.freeze({ basisDigest: witness.basisDigest, sightings: Object.freeze(sightings) }),
        indexOf: seq => indices.get(seq)?.[0], indicesOf: seq => indices.get(seq),
    }
}
