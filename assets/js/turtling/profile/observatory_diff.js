import { eventLabel, profile, references } from './observatory_model.js'

const fields = `kind name origin status path outcome key work changed moved feature line local affected total
    count distinct nodes sources steps required rows writes reads readerPairs discarded unresolved unobservedLoops
    incomplete unread omittedReads calls seeds inspected moves values effects ticks drained indexed svgChars slices`.split(/\s+/)

function factsOf(e) {
    const facts = { lane: e.lane, stage: e.stage }
    for (const key of fields) if (e[key] !== undefined && !Array.isArray(e[key])) facts[key] = e[key]
    if (typeof e.frames === 'number') facts.frames = e.frames
    if (e.stage === 'cadence') {
        facts.reasons = e.reasons
        facts.arrivals = Object.entries(e.arrivals ?? {}).sort()
        facts.pending = [e.reflection, e.capture, e.snap, e.flash]
    }
    if (e.stage === 'plan' && e.unsupported?.length) facts.unsupported = e.unsupported.length
    if (e.stage === 'readout' && e.frames) facts.masks = e.frames.map(f => f.split(':')[1])
    if (e.links) facts.links = e.links.map(l => [l.from, l.via, l.to, l.reads])
    return facts
}

function windowOf(data, selector) {
    let events = data.events, label = selector
    const range = /^#(\d+)\.\.#?(\d+)$/.exec(selector)
    const step = selector === 'ask' ? data.observation : data.moves?.find(m => m.id === selector)
    if (step || range) {
        if (step && !Number.isInteger(step.first)) throw new Error(selector + ': boundaries not recorded')
        const first = step?.first ?? Number(range[1]), last = step?.last ?? Number(range[2])
        events = events.filter(e => first <= e.seq && e.seq <= last)
        if (step?.input) label += ' ' + step.input
        if (events.length !== last - first + 1) throw new Error(selector + ': range not fully retained')
    } else if (/^h\d+$/.test(selector)) {
        events = events.filter(e => e.hand === Number(selector.slice(1)))
    } else if (selector === 'before' || selector === 'after') {
        if (data.mark?.cursor == null) throw new Error('Mark a baseline first, or use diff h1 h2')
        events = events.filter(e => (e.seq <= data.mark.cursor) === (selector === 'before'))
    } else if (selector !== 'all') throw new Error('No such window: ' + selector + ' · use all, ask, hN, moveN, before, after or #first..last')
    if (!events.length && selector !== 'all') throw new Error(selector + ': no retained events')
    const gaps = new Set(data.gaps)
    if (data.dropped) gaps.add('ring-evicted')
    if (events.some(e => !Object.hasOwn(e, 'roles') && ['readout', 'offer', 'project', 'ask'].includes(e.stage))) gaps.add('roles-unavailable')
    return { label, events, gaps: [...gaps] }
}

function align(a, b) {
    let head = 0, endA = a.length, endB = b.length
    while (head < endA && head < endB && a[head] === b[head]) head++
    while (endA > head && endB > head && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
    const rows = endA - head, cols = endB - head
    const hunks = []
    if (!rows && !cols) return { head, hunks }
    if (!rows || !cols || rows * cols > 1_048_576) {
        hunks.push([head, endA, head, endB])
        return { head, hunks, coarse: !!(rows && cols) }
    }
    const stride = cols + 1, lengths = new Uint32Array((rows + 1) * stride)
    for (let i = rows - 1; i >= 0; i--) {
        for (let j = cols - 1; j >= 0; j--) {
            const k = i * stride + j
            lengths[k] = a[head + i] === b[head + j] ? 1 + lengths[k + stride + 1] : Math.max(lengths[k + 1], lengths[k + stride])
        }
    }
    let i = 0, j = 0
    while (i < rows || j < cols) {
        const startA = i, startB = j
        while (i < rows || j < cols) {
            if (i < rows && j < cols && a[head + i] === b[head + j]) break
            const k = i * stride + j
            if (j === cols || i < rows && lengths[k + stride] >= lengths[k + 1]) i++
            else j++
        }
        if (i !== startA || j !== startB) hunks.push([head + startA, head + i, head + startB, head + j])
        i++; j++
    }
    return { head, hunks }
}

function rolePattern(events, shared) {
    const seen = new Map()
    function alias(id) {
        if (id == null || id === '…') return id
        if (shared && /^[frd]\d+$/.test(id)) return id
        if (!seen.has(id)) seen.set(id, seen.size + 1)
        return seen.get(id)
    }
    return events.map(e => JSON.stringify(['from', 'to', 'about', 'scopes', 'states', 'returns'].map(side => {
        const group = e.roles?.[side] ?? {}
        if (Array.isArray(group)) return group.toSorted()
        return Object.keys(group).sort().map(key => [key, Array.isArray(group[key]) ? group[key].map(alias) : alias(group[key])])
    })))
}

function suppliers({ world, observation }) {
    const graph = world?.topology
    if (!graph?.available || graph.truncated || world.frames.length !== world.frameCount) return null
    const frames = new Map(world.frames.map(f => [f.id, f]))
    const nodes = new Map(graph.nodes.map(n => [n.id, n]))
    const names = new Map()
    for (const f of world.frames) {
        const path = []
        let current = f
        while (current.parent) {
            if (!current.name || current.name.length >= 100 || /[/.]/.test(current.name) || path.length >= frames.size) return null
            path.push(current.name)
            current = frames.get(current.parent)
            if (!current) return null
        }
        names.set(f.id, path.reverse().join('/') || '<root>')
    }
    if (new Set(names.values()).size !== names.size) return null
    const edges = [], seen = new Set(), pending = [...observation.subjects]
    while (pending.length) {
        const id = pending.pop()
        if (seen.has(id)) continue
        seen.add(id)
        const frame = frames.get(id), owner = names.get(id)
        if (!frame) return null
        if (!frame.anchored && frame.parent) {
            edges.push(owner + ' ← parent ' + names.get(frame.parent))
            pending.push(frame.parent)
        }
        const reads = [...graph.producers[id] ?? []], visited = new Set()
        while (reads.length) {
            const reader = reads.pop()
            if (visited.has(reader)) continue
            visited.add(reader)
            const node = nodes.get(reader)
            if (!node) return null
            for (const dep of node.dependencies) if (dep.startsWith('r')) reads.push(dep)
            for (const input of node.frames) {
                const mask = input.mask === 7 ? '.*' : '.' + [...'xyz'].filter((_, i) => input.mask & (1 << i)).join('')
                edges.push(owner + ' ← ' + names.get(input.id) + mask)
                pending.push(input.id)
            }
        }
    }
    return new Set(edges)
}

function positionDelta(a, b) {
    const { names, time } = a
    if (!a.positions || !b.positions) return { status: 'unavailable', before: !!a.positions, after: !!b.positions }
    const changes = []
    for (const [i, name] of names.entries()) {
        if (JSON.stringify(a.positions[i]) !== JSON.stringify(b.positions[i]))
            changes.push({ name, before: a.positions[i], after: b.positions[i] })
    }
    return { status: changes.length ? 'changed' : 'same', names, time, changes }
}
function answers(before, after) {
    const a = before.observation, b = after.observation
    if (!a && !b) return {}
    if (!a?.names || !b?.names || a.time !== b.time || JSON.stringify(a.names) !== JSON.stringify(b.names))
        return { positions: { status: 'unmatched' } }
    const l = suppliers(before), r = suppliers(after)
    const wiring = l && r ? {
        removed: [...l].filter(edge => !r.has(edge)), added: [...r].filter(edge => !l.has(edge)),
    } : null
    return { wiring, positions: positionDelta(a, b) }
}

export function compareCaptures(before, after, left = 'all', right = 'all') {
    const a = windowOf(before, left), b = windowOf(after, right)
    const key = e => JSON.stringify(factsOf(e))
    const keysA = a.events.map(key), keysB = b.events.map(key)
    const { head, hunks, coarse } = align(keysA, keysB)
    const stagesA = profile(a.events).stages, stagesB = profile(b.events).stages
    const counts = [...new Set([...stagesA.keys(), ...stagesB.keys()])].map(stage => ({
        stage, before: stagesA.get(stage) ?? 0, after: stagesB.get(stage) ?? 0,
    })).filter(r => r.before !== r.after)
    const rolesA = rolePattern(a.events.slice(0, head), before === after)
    const rolesB = rolePattern(b.events.slice(0, head), before === after)
    const split = rolesA.findIndex((r, i) => r !== rolesB[i])
    const route = a.events.findIndex((e, i) => i < head && e.stage === 'readout' &&
        e.selection && b.events[i].selection && e.selection !== b.events[i].selection)
    const describe = win => ({ label: win.label, size: win.events.length, gaps: win.gaps })
    const sample = (events, i, j) => ({ size: j - i, events: events.slice(i, Math.min(i + 4, j)) })
    return {
        before: describe(a), after: describe(b), head, coarse: !!coarse, changes: hunks.length, counts,
        ...(left === right && ['all', 'ask'].includes(left) ? answers(before, after) : {}),
        ...(left === 'all' && right === 'all' && (before.errors !== after.errors || before.settled !== after.settled) ? {
            settlement: [before, after].map(({ settled, errors }) => ({ settled, errors })),
        } : {}),
        roles: split < 0 ? null : { before: a.events[split], after: b.events[split] },
        ...(route < 0 ? {} : { selection: { before: a.events[route], after: b.events[route] } }),
        hunks: hunks.slice(0, 6).map(([i, j, k, l]) => ({
            previous: i ? [a.events[i - 1], b.events[k - 1]] : null,
            removed: sample(a.events, i, j), added: sample(b.events, k, l),
            next: j < a.events.length ? [a.events[j], b.events[l]] : null,
        })),
    }
}

export function difference(data, selectors, prior) {
    if (selectors.length && selectors.length !== 2) throw new Error('Use diff h1 h2, diff move1 move2 or diff #1..8 #9..16')
    const [left, right] = selectors.length ? selectors : prior ? ['all', 'all'] : ['before', 'after']
    return compareCaptures(prior ?? data, data, left, right)
}
function row(e) {
    const ids = [...references(e).keys()].slice(0, 5).join(' ')
    return ('#' + e.seq).padEnd(7) + e.lane + ' · ' + eventLabel(e) + (ids ? '  ' + ids : '')
}

export function formatDiff(diff) {
    const { before, after, positions, roles, changes, head, counts, hunks } = diff
    const side = s => s.label + ' (' + s.size + ')'
    const lines = ['− ' + side(before) + '  →  + ' + side(after)]
    for (const [tag, win] of [['Left', before], ['Right', after]]) {
        if (win.gaps.length) lines.push(tag + ' partial · ' + win.gaps.join(', '))
    }
    if (diff.settlement) {
        const state = cut => cut.settled == null ? 'unknown' : (cut.settled ? 'settled' : 'unsettled') + ' · errors ' + cut.errors
        lines.push('World: ' + diff.settlement.map(state).join(' → '))
    }
    if (positions) {
        const { status, names, time, changes, before, after } = positions
        if (status === 'unmatched') lines.push('Positions: different or unknown questions')
        if (status === 'unavailable') lines.push('Positions: unavailable on ' + (!before && !after ? 'both sides' : !before ? 'left' : 'right'))
        if (status === 'same') lines.push('Positions: same · ' + names.join(', ') + ' at ' + time + ' ms')
        if (status === 'changed') {
            lines.push('Positions: ' + changes.length + ' changed at ' + time + ' ms')
            for (const c of changes.slice(0, 4)) lines.push('  ' + c.name + ' [' + c.before + '] → [' + c.after + ']')
        }
    }
    const { wiring } = diff
    if (wiring === null) lines.push('Named suppliers unavailable or ambiguous at cut')
    if (wiring && (wiring.removed.length || wiring.added.length)) {
        lines.push('Named suppliers at cut:')
        for (const [sign, edges] of [['−', wiring.removed], ['+', wiring.added]]) {
            for (const edge of edges.slice(0, 4)) lines.push(sign + ' ' + edge)
            if (edges.length > 4) lines.push(sign + ' … ' + (edges.length - 4) + ' more')
        }
    }
    if (roles) lines.push('Role pattern differs in matching work:', '− ' + row(roles.before), '+ ' + row(roles.after))
    if (diff.selection) lines.push('Selection differs in matching work:', '− ' + row(diff.selection.before), '+ ' + row(diff.selection.after))
    if (!changes) lines.push(head ? 'Same retained work shape · ' + head + ' events' : 'No retained work to compare')
    else lines.push('First work difference after ' + head + ' matches · ' + changes + ' change block' + (changes > 1 ? 's' : ''))
    if (diff.coarse) lines.push('Large middle · unaligned between common prefix and suffix')
    const context = ([a, b]) => '  #' + a.seq + ' / #' + b.seq + '  ' + eventLabel(a)
    for (const { previous, removed, added, next } of hunks) {
        lines.push('─'.repeat(48))
        if (previous) lines.push(context(previous))
        for (const [sign, group] of [['−', removed], ['+', added]]) {
            for (const e of group.events) lines.push(sign + ' ' + row(e))
            if (group.size > group.events.length) lines.push(sign + ' … ' + (group.size - group.events.length) + ' more')
        }
        const x = removed.events[0], y = added.events[0]
        if (x && y && x.stage === y.stage && x.lane === y.lane) {
            const a = factsOf(x), b = factsOf(y)
            for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
                const l = JSON.stringify(a[key]), r = JSON.stringify(b[key])
                if (l !== r) lines.push('  ' + key + ': ' + (l ?? '—').slice(0, 22) + ' → ' + (r ?? '—').slice(0, 22))
            }
        }
        if (next) lines.push(context(next))
    }
    if (hunks.length < changes) lines.push('… ' + (changes - hunks.length) + ' more change blocks')
    lines.push(counts.length ? 'Stage counts · before → after' : 'Stage counts unchanged')
    for (const c of counts) lines.push('  ' + c.stage.padEnd(30) + c.before + ' → ' + c.after + '  (' + (c.after > c.before ? '+' : '') + (c.after - c.before) + ')')
    return lines.join('\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
}
