import { frameChange, operandsOf } from '../turtling/witness.js'
import { bindingPassage, passageInk } from './binding-passage.js'
import { callPaths } from '../turtling/call_path.js'
import { branchWalk } from './branch-walk.js'
import { ruleAt, ruleInlet } from './rule-passage.js'
import { singleMovement } from './movement-reading.js'

const contains = (span, head) => span && span.from <= head && head <= span.to

function subjectAt(witness, line, head) {
    for (const row of witness.sightings) {
        for (const term of row.terms ?? []) {
            const target = row.invocation && term.argument && row.writes[term.slot]
            if (target?.site?.line === line && contains(target.site, head))
                return { write: target, anchor: target.site }
            if (row.line !== line || !contains(term, head)) continue
            if (row.invocation) {
                if (target?.site) return { write: target, anchor: term, inlet: true, row }
            } else if (term.write?.site) return { write: term.write, anchor: term }
        }
    }
}

export function familyAt(witness, line, head, inspectFork = false) {
    if (!witness || witness.truncated || witness.filtered) return null
    const row = witness.sightings.find(r => r.line === line)
    const focus = ruleInlet(row, head)
    if (focus?.part || (row && !row.nameRange && (row.nodeValue === 'fn' || row.nodeValue === 'func')))
        return ruleAt(witness, line, head, focus)
    const subject = focus ?? subjectAt(witness, line, head)
    if (!subject) return null
    const { write: { name, site }, anchor, inlet } = subject
    if (inspectFork && inlet && subject.row.terms.some(t => t.slot === anchor.slot && t.write?.site === site)) {
        const whole = familyAt(witness, site.line, site.from)
        if (whole && !whole.family.starts) {
            const { members } = whole.family
            const fork = members.find(m => m.children.length > 1 && m.children.some(i => {
                const child = members[i]
                return child.term.from === anchor.from && child.caller === m.index
            }))
            if (fork) return { ...whole, line: site.line, visitIndex: fork.index }
        }
    }
    const declaration = witness.sightings.find(row => row.line === site.line && row.nodeType === 'Define')
    const bindings = []
    for (const row of witness.sightings) {
        if (row.termsTruncated) return null
        if (!row.invocation) continue
        for (const term of row.terms ?? []) {
            const write = term.argument && row.writes[term.slot]
            if (write?.site === site) bindings.push({ row, write, term })
        }
    }
    const graph = bindingPassage(witness, bindings, inlet ? anchor : null)
    if (!graph) return null
    const { members, starts, owns } = graph
    const visits = Object.freeze(members.map(m => m.row))
    for (const run of callPaths(witness, site, visits)) {
        const walk = branchWalk(witness, members, run)
        for (const call of run.calls) {
            const member = members[call.index]
            member.caller = call.parent
            member.tests = Object.freeze(call.tests)
            member.walk = walk
            Object.freeze(member)
        }
    }
    const walk = members.every(m => m.walk === members[0].walk) ? members[0].walk : null
    const family = Object.freeze({
        site, endLine: declaration?.endLine, members: Object.freeze(members), walk, owns, witness,
        ...passageInk(witness, members),
        starts: starts.size > 1 && members.length > starts.size ? [...starts.values()] : null,
    })
    const { from, to } = anchor
    const text = witness.experiment?.source?.slice(from, to) ?? name
    return {
        family, term: Object.freeze({ from, to, text, label: name }),
        visits,
        values: Object.freeze(members.map(m => m.term.value)),
        visitIndex: members.length === 1 || (inspectFork && walk?.retracing && anchor === site && starts.size === 1) ? 0 : null,
    }
}

const occurrence = member => member.application ?? member.row

export function switchParameter({ family, term, visitIndex }, head) {
    const current = family.members[visitIndex]
    if (!current || contains(term, head)) return null
    const { site } = family
    if (!family.rule && !current.row.writes.some(w => w.site !== site && contains(w.site, head))) return null
    const series = familyAt(family.witness, site.line, head)
    if (!series) return null
    const held = occurrence(current)
    const index = series.family.members.findIndex(m => occurrence(m) === held)
    return index < 0 ? null : { ...series, visitIndex: index }
}
export function walkOf({ family, visitIndex }) {
    return family?.members[visitIndex]?.walk ?? family?.walk
}

export function projectFamily(state, back = null) {
    const { family, visitIndex, selectedSighting, reached, term, line, basisDigest, following, walkIndex } = state
    const member = family.members[visitIndex]
    const starts = visitIndex === null ? family.starts : null
    const lens = { term, line, visitIndex, visitCount: family.members.length, basisDigest, reached, starts, site: family.site }
    const mapped = span => !span || !back ? span : { from: back.mapPos(span.from), to: back.mapPos(span.to, 1) }
    const spans = new Map([[family.site.from, family.site]])
    function light(row) {
        for (const read of row.terms ?? []) {
            if (!read.write || row.termsTruncated || (row.condition == null && !member.row.writes.includes(read.write))) continue
            const site = read.write.site
            if (site) spans.set(site.from, site)
            spans.set(read.from, read)
        }
    }
    if (following && !member) return { lens, highlight: null }
    const walk = !following && !back ? walkOf(state) : null
    if (walk && (member || walk.retracing)) {
        lens.walk = walk
        lens.walkIndex = walkIndex
    }
    const view = member && walk?.at(visitIndex, walkIndex)
    if (!following && member) {
        lens.tests = view?.action ? member.tests.filter(test => test.seq < view.move.seq) : member.tests
        for (const read of member.reads ?? []) spans.set(read.from, read)
        for (const test of lens.tests) light(test)
        if (view) {
            if (view.move) light(view.move)
            if (view.action) {
                lens.action = view.action
                lens.endLine = family.endLine
                lens.callerHook = view.caller
                lens.spans = [...spans.values()]
                return { lens, highlight: { ...view.cue, moves: [view.move], sighting: view.move, basisDigest } }
            }
            lens.route = view.route
        }
        if (family.endLine && family.endLine > family.site.line) {
            const change = frameChange(member.row)
            if (change) lens.frame = { line: family.endLine, ...change }
        }
        lens.links = [
            ...member.parents.map(index => {
                const parent = family.members[index]
                return { line: walk ? family.site.line : parent.row.line, index, value: parent.term.value, prior: true }
            }),
            ...member.children.map(index => {
                const { row, term } = family.members[index]
                return { line: row.line, index, value: term.value, from: term.from, to: term.to }
            }),
        ]
    }
    const moves = new Set()
    for (const m of member ? [member] : family.members) {
        for (const row of reached == null ? m.moves : m.moves.slice(0, reached)) {
            if (member && !following && row === walk?.retrace(m.index)) continue
            moves.add(row)
            for (const read of operandsOf(row))
                if (!read.discarded && family.owns(read.write, m)) spans.set(read.from, read)
        }
    }
    return {
        lens: { ...lens, callLine: member?.row.line, spans: [...spans.values()].map(mapped) },
        highlight: moves.size || view ? {
            ...(member && !view?.move && !following && !back && singleMovement(family.witness, moves, member)),
            ...view?.cue,
            moves: [...moves].sort((a, b) => a.seq - b.seq), sighting: selectedSighting, basisDigest,
            relatives: member && !following && !walk ? family.ink.sightings : null,
        } : null,
    }
}
