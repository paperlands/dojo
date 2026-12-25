import { hasMovement } from './witness.js'

export function callPaths(witness, site, visits) {
    const calls = visits.map((row, index) => ({ row, index, tests: [], moves: [], parent: null, resume: null }))
    const selected = new Map(calls.map(call => [call.row.invocation, call]))
    const owners = new Map()
    const runs = new Map()
    for (const call of calls) {
        const { owner } = call.row
        if (!runs.has(owner)) runs.set(owner, { calls: [], steps: [], gaps: new Set() })
        runs.get(owner).calls.push(call)
    }

    function owner(mark) {
        const start = mark
        while (mark && !owners.has(mark)) mark = mark.parent
        const call = owners.get(mark)
        if (start && start !== mark) owners.set(start, call)
        return call
    }

    for (const row of witness.sightings) {
        const call = owner(row.context)
        if (row.invocation && row.writes.some(write => write.site === site)) {
            const child = selected.get(row.invocation)
            owners.set(row.invocation, child)
            if (child) {
                child.start = runs.get(row.owner).steps.length
                if (call && call.row.owner === row.owner) child.parent = call.index
            }
        }
        if (call && row.condition != null) {
            let scope = row.context
            while (scope?.index != null) scope = scope.parent
            if (scope === call.row.invocation) call.tests.push(row)
        }
        if (!row.sweep && !hasMovement(row)) continue
        const run = runs.get(row.owner)
        if (!run) continue
        const { steps, gaps } = run
        if (!call || call.row.owner !== row.owner) {
            gaps.add(steps.length)
            continue
        }
        call.end = steps.length + 1
        call.moves.push(row)
        steps.push({ index: call.index, move: row })
    }
    const sibling = new Map()
    for (let i = calls.length - 1; i >= 0; i--) {
        const call = calls[i]
        call.end ??= call.start
        if (call.parent == null || call.end === call.start) continue
        const parent = calls[call.parent]
        parent.end = Math.max(parent.end ?? parent.start, call.end)
        const { steps, gaps } = runs.get(call.row.owner)
        const next = sibling.get(parent)
        if (!gaps.has(call.end)) {
            if (steps[call.end]?.index === call.parent) call.resume = call.end
            else if (next?.start === call.end) {
                call.resume = call.end
                call.continueAt = next.row.line
            }
        }
        sibling.set(parent, call)
    }
    return runs.values()
}
