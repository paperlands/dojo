import { handTrace } from '../turtling/profile/hand_trace.js'
import { operandsOf, unfold, witnessClosed } from '../turtling/witness.js'
import { finiteScalar } from '../turtling/mafs/number.js'

export function followWrites(witness, seeds) {
    return unfold(witness, seeds, handTrace?.flow?.follow)
}
export function singleSupplier(reads) {
    const first = reads[0]
    return first?.write?.name && finiteScalar(first.value) && reads.every(read => read.write === first.write)
        ? first : null
}

export function guardOf(row, member) {
    const { line, endLine, condition } = row
    const inputs = row.termsTruncated ? [] : operandsOf(row).filter(read => read.write && !read.discarded)
    const selected = inputs.filter(member.consumes)
    const reads = selected.length ? selected : inputs
    return { line, endLine, condition, reads, input: singleSupplier(reads) }
}

function selectedWrite(sighting, term) {
    if (!sighting?.nameRange || sighting.termsTruncated) return null
    const write = sighting.writes?.[0]
    if (!write) return null
    const selected = span => span.from === term.from && span.to === term.to
    if (selected(sighting.nameRange)) return write
    return sighting.terms?.some(t => t.argument && t.slot === write.slot && selected(t)) ? write : null
}

export function scalarOverview(witness, visits, term) {
    const site = visits[0]?.nameRange?.from
    if (!term || site == null) return null
    const seeds = []
    for (const row of visits) {
        if (row.nameRange?.from !== site) return null
        const write = selectedWrite(row, term)
        if (!write) return null
        seeds.push(write)
    }
    const path = followWrites(witness, seeds)
    if (!path) return null
    const moves = path.moves.filter(row => row.nameRange?.from !== site)
    const { consumed } = path
    return { moves, consumes: read => consumed.has(read) }
}

export function scalarPassage(witness, visits, term) {
    if (!term || !selectedWrite(visits[0], term)) return null
    const bindings = visits.map(row => ({
        row, write: selectedWrite(row, term),
        term: { ...row.nameRange, value: row.scalar },
    }))
    const graph = bindingPassage(witness, bindings)
    return graph && passageOf(witness, graph.members)
}

export function bindingPassage(witness, bindings, inlet = null) {
    if (!witnessClosed(witness)) return null
    const incoming = new Map(), starts = new Map(), members = []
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
        const path = followWrites(witness, [write])
        if (!path) return null
        const index = members.length
        const moves = row.nameRange ? path.moves.filter(r => r.nameRange?.from !== row.nameRange.from) : path.moves
        members.push({
            row, write, term, roots: Object.freeze([...roots]), moves: Object.freeze(moves),
            index, children: [], parents, consumed: path.consumed,
        })
        for (const parent of parents) members[parent].children.push(index)
        for (const next of path.returns.keys()) {
            if (!incoming.has(next)) incoming.set(next, [])
            incoming.get(next).push(index)
        }
    }
    if (!members.length) return null
    for (const member of members) {
        Object.freeze(member.children)
        Object.freeze(member.parents)
    }
    return { starts, members }
}

function seal({ consumed, ...fields }) {
    return Object.freeze({ ...fields, consumes: read => consumed.has(read) })
}
export function passageOf(witness, members, details = {}) {
    const sightings = [], indices = new Map(), consumed = new Set()
    for (const member of members) {
        const { index, moves, walk } = member
        for (const read of member.consumed) consumed.add(read)
        members[index] = seal(member)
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
    return seal({
        ...details, witness, members: Object.freeze(members), consumed,
        ink: Object.freeze({ basisDigest: witness.basisDigest, sightings: Object.freeze(sightings) }),
        indexOf: seq => indices.get(seq)?.[0], indicesOf: seq => indices.get(seq),
    })
}
