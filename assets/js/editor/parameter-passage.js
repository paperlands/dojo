const contains = (span, head) => span && span.from <= head && head <= span.to

function subjectAt(witness, line, head) {
    for (const row of witness.sightings) {
        for (const term of row.terms ?? []) {
            const target = row.invocation && term.argument && row.writes[term.slot]
            if (target?.site?.line === line && contains(target.site, head))
                return { write: target, anchor: target.site }
            if (row.line !== line || !contains(term, head)) continue
            if (row.invocation) {
                if (target?.site) return { write: target, anchor: term, inlet: true }
            } else if (term.write?.site) return { write: term.write, anchor: term }
        }
    }
}

export function familyAt(witness, line, head) {
    if (!witness || witness.truncated || witness.filtered) return null
    const subject = subjectAt(witness, line, head)
    if (!subject) return null
    const { write: { name, site }, anchor, inlet } = subject
    const carriers = new Map(), starts = new Map(), members = []
    for (const row of witness.sightings) {
        if (row.termsTruncated) return null
        const inputs = new Map()
        for (const read of row.terms ?? []) {
            const owners = carriers.get(read.write)
            if (!owners) continue
            if (!inputs.has(read.slot)) inputs.set(read.slot, new Set())
            for (const owner of owners) {
                owner.moves.add(row)
                inputs.get(read.slot).add(owner)
            }
        }
        if (!row.invocation) continue
        for (const term of row.terms ?? []) {
            if (!term.argument) continue
            const write = row.writes[term.slot]
            if (!write?.site) continue
            const parents = inputs.get(term.slot)
            if (write.site !== site) {
                if (parents) carriers.set(write, parents)
                continue
            }
            const roots = new Set()
            if (parents) {
                for (const parent of parents)
                    for (const root of parent.roots) roots.add(root)
            } else {
                if (inlet && term.from !== anchor.from) continue
                if (!starts.has(term.from)) starts.set(term.from, { line: row.line, values: [] })
                roots.add(starts.get(term.from))
            }
            for (const root of roots) root.values.push(term.value)
            const member = { row, write, term, roots: Object.freeze([...roots]), moves: new Set() }
            members.push(member)
            carriers.set(write, new Set([member]))
        }
    }
    if (!members.length) return null
    const sightings = [], indices = new Map()
    for (const [index, member] of members.entries()) {
        member.moves = Object.freeze([...member.moves])
        for (const row of member.moves) {
            if (!row.drew || indices.has(row.seq)) continue
            indices.set(row.seq, index)
            sightings.push(row)
        }
        Object.freeze(member)
    }
    const ink = Object.freeze({ basisDigest: witness.basisDigest, sightings: Object.freeze(sightings) })
    const family = Object.freeze({
        site, members: Object.freeze(members), ink, indexOf: seq => indices.get(seq),
        starts: starts.size > 1 && members.length > starts.size ? [...starts.values()] : null,
        owns(write, member) {
            const owners = carriers.get(write)
            return !!owners && (!member || owners.has(member))
        },
    })
    const { from, to } = anchor
    const text = witness.experiment?.source?.slice(from, to) ?? name
    return {
        family, term: Object.freeze({ from, to, text, label: name }),
        visits: Object.freeze(members.map(m => m.row)),
        values: Object.freeze(members.map(m => m.term.value)),
        visitIndex: members.length === 1 ? 0 : null,
    }
}

export function projectFamily({ family, visitIndex, selectedSighting, reached, term, line, basisDigest, following }) {
    const member = family.members[visitIndex]
    const starts = visitIndex === null ? family.starts : null
    const lens = { term, line, visitIndex, visitCount: family.members.length, basisDigest, reached, starts }
    if (following && !member) return { lens, highlight: null }
    const spans = new Map([[family.site.from, family.site]])
    const moves = new Set()
    for (const m of member ? [member] : family.members) {
        for (const row of reached == null ? m.moves : m.moves.slice(0, reached)) {
            moves.add(row)
            for (const read of row.terms)
                if (family.owns(read.write, m)) spans.set(read.from, read)
        }
    }
    return {
        lens: { ...lens, argument: member?.term, spans: [...spans.values()] },
        highlight: moves.size ? {
            moves: [...moves], sighting: selectedSighting, basisDigest,
            relatives: member && !following ? family.ink.sightings : null,
        } : null,
    }
}
