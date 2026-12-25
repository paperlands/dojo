import { unfold } from '../turtling/witness.js'
import { passageInk } from './binding-passage.js'

const covers = (span, head) => span.from <= head && head <= span.to

function resultOf({ head, name }) {
    return { from: head.from, to: head.from + name.length, name, result: true }
}

function partAt(call, head) {
    const { rule, terms } = call
    const slot = rule.inputs.findIndex(input => covers(input, head))
    if (slot >= 0) return { ...rule.inputs[slot], slot }
    if (covers(resultOf(rule), head)) return resultOf(rule)
    if (!covers(rule.body, head)) return null
    if (head === rule.body.to) return { ...rule.body, name: rule.name, result: true }
    const part = terms.filter(t => covers(t, head)).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0]
    return part ? { from: part.from, to: part.to, slot: part.input } : { ...rule.body, result: true }
}


export function ruleInlet(row, head) {
    for (const { rule, site } of row?.applications ?? []) {
        if (!site || !covers(site, head)) continue
        const slot = site.inputs.findIndex(input => input && covers(input, head))
        if (slot < 0) return { line: rule.head.line, site, part: resultOf(rule), anchor: site }
        const input = site.inputs[slot]
        const read = head < input.to && row.terms?.find(t =>
            t.write && covers(t, head) && input.from <= t.from && t.to <= input.to)
        if (read && read.write.site) return { write: read.write, anchor: read }
        return { line: rule.head.line, site, part: { ...rule.inputs[slot], slot }, anchor: read || input }
    }
    return null
}

function reading(call, part, row, anchor) {
    if (part.result) return { value: call.value, reads: [], used: true }
    if (part.slot != null && !anchor?.write) {
        const reads = call.terms.filter(t => t.input === part.slot)
        return { value: call.inputs[part.slot], reads, used: reads.some(t => !t.discarded) }
    }
    const terms = anchor ? row.terms : call.terms
    const { from, to } = anchor ?? part
    const sample = terms?.find(t => t.from === from && t.to === to)
    return { value: sample?.value, reads: [], used: sample && !sample.discarded }
}
export function ruleAt(witness, line, head, inlet) {
    const members = [], owners = new Set()
    let part = inlet?.part, site, name
    for (const row of witness.sightings) {
        if (row.callsTruncated) return null
        for (const call of row.applications ?? []) {
            if (call.rule.head.line !== (inlet?.line ?? line)) continue
            if (inlet && (call.site?.from !== inlet.site.from || call.site?.to !== inlet.site.to)) continue
            if (call.unavailable || row.termsTruncated) return null
            part ??= partAt(call, head)
            if (!part) return null
            const { value, reads, used } = reading(call, part, row, inlet?.anchor)
            if (value == null) return null
            site ??= { ...part, line: call.rule.head.line }
            name ??= inlet?.anchor.write?.name ?? part.name ?? witness.experiment.source.slice(part.from, part.to)
            const contributes = used && !call.discarded
            const write = contributes && row.writes.find(w => w.slot === call.slot)
            const path = write && unfold(witness, [write])
            if (write && !path) return null
            const writes = path?.writes ?? new Set()
            for (const token of writes) owners.add(token)
            const moves = contributes ? [row, ...(path?.moves ?? [])] : []
            const supplied = part.slot == null ? call.site : call.site?.inputs[part.slot]
            if (supplied) reads.push(supplied)
            if (part.slot != null) reads.push(call.rule.inputs[part.slot])
            members.push(Object.freeze({
                index: members.length, row, application: call, writes, reads,
                term: { ...part, name, value },
                moves: Object.freeze(moves), parents: [], children: [],
                tests: moves.filter(r => r.condition != null),
            }))
        }
    }
    if (!members.length) return null
    const { from, to } = inlet?.anchor ?? part
    const text = witness.experiment.source.slice(from, to)
    return {
        family: Object.freeze({
            site, rule: true, witness, members: Object.freeze(members), ...passageInk(witness, members),
            owns: (write, member) => (member?.writes ?? owners).has(write),
        }),
        term: Object.freeze({ from, to, text, label: name }),
        visits: Object.freeze(members.map(m => m.row)),
        values: Object.freeze(members.map(m => m.term.value)),
        visitIndex: members.length === 1 ? 0 : null,
    }
}
