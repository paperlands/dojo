import { eventLabel, isRefusal, profile, references, route } from './observatory_model.js'
import { journeyLines } from './journey.js'
import { wakeLines } from './wake.js'
import { explanations, parsePath, tracePath } from './paths.js'
import { difference, formatDiff } from './observatory_diff.js'

const width = 68
const rule = '─'.repeat(width)
const clean = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
const short = (text, size) => text.length <= size ? text : text.slice(0, size - 1) + '…'
const centered = text => ' '.repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text
const field = (name, value) => {
    let row = name.padEnd(15)
    for (const word of String(value).split(' ')) {
        if (row.length - row.lastIndexOf('\n') + word.length > width) row = row.trimEnd() + '\n' + ' '.repeat(15)
        row += word + ' '
    }
    return row.trimEnd()
}
const unique = values => [...new Set(values)]
const ms = value => Number.isFinite(value) ? value.toFixed(1) + ' ms' : '—'
const show = values => values.length ? values.join(', ') : '—'
const timeline = events => events.map(e => ('#' + e.seq).padStart(6) + '  ' + eventLabel(e).padEnd(26) + '  ' + [...references(e).keys()].join(' '))

function fork(names, above) {
    if (!names.length) return []
    if (names.length === 1) return [centered(short(names[0], width)), centered('│')]
    const labels = names.length > 3 ? [...names.slice(0, 2), '+' + (names.length - 2) + ' more'] : names
    const mid = width / 2, step = 23
    const positions = labels.length === 2 ? [mid - 15, mid + 15] : [mid - step, mid, mid + step]
    let line = ''
    labels.forEach((label, i) => {
        const text = short(label, step - 2)
        line = line.padEnd(positions[i] - Math.floor(text.length / 2)) + text
    })
    const [end, center] = above ? ['╰╯', labels.length === 3 ? '┼' : '┬'] : ['╭╮', labels.length === 3 ? '┼' : '┴']
    const half = '─'.repeat(mid - positions[0] - 1)
    return [line, ' '.repeat(positions[0]) + end[0] + half + center + half + end[1]]
}

export function neighborhood(world, selector) {
    const graph = world.topology
    const seats = [...world.frames, ...graph.nodes]
    const byId = new Map(seats.map(s => [s.id, s]))
    let selected = byId.get(selector)
    if (!selected && selector) {
        const name = selector.replace(/^@/, '')
        const found = seats.filter(s => s.name === name || s.key === name)
        if (found.length !== 1) return { error: found.length ? 'Ambiguous name · choose ' + show(found.map(s => s.id)) : 'Not in inventory: ' + clean(selector) }
        selected = found[0]
    }
    selected ??= world.frames.find(f => f.driven) ?? graph.nodes[0] ?? world.frames.at(-1)
    if (!selected) return { error: 'No registered beings.' }
    const id = selected.id
    const rules = world.laws.filter(l => l.endpoints.includes(id))
    const inputs = key => {
        const seat = byId.get(key)
        const parent = seat?.parent && !seat.anchored ? [seat.parent] : []
        return unique([...(seat?.dependencies ?? []), ...(graph.producers[key] ?? []), ...parent])
    }
    const outputs = key => unique([...(graph.consumers[key] ?? []), ...(byId.get(key)?.targets ?? []),
        ...world.frames.filter(f => f.parent === key && !f.anchored).map(f => f.id)])
    function label(key, reader) {
        const seat = byId.get(key)
        const mask = byId.get(reader)?.frames?.find(f => f.id === key)?.mask
        const axis = mask && mask < 7 ? '.' + ['x', 'y', 'z'].filter((_, i) => mask & 1 << i).join('') : ''
        const target = seat?.targets?.length === 1 ? byId.get(seat.targets[0]) : null
        const driver = target ? '→ ' + target.name : 'readout'
        return key + ' ' + clean(seat?.name ?? seat?.key ?? (seat ? driver : 'outside window')) + axis
    }
    const path = (next, above) => {
        const seen = new Set([id])
        let cursor = id
        const lines = []
        for (let depth = 0; depth < 4; depth++) {
            const keys = next(cursor)
            if (!keys.length) break
            lines.push(...fork(keys.map(k => (seen.has(k) ? '↩ ' : '') + label(k, above ? cursor : null)), above).reverse())
            if (keys.length !== 1 || seen.has(keys[0])) break
            cursor = keys[0]
            seen.add(cursor)
            if (depth === 3 && next(cursor).length) lines.push(centered('⋮'))
        }
        return above ? lines.reverse() : lines
    }
    const name = label(id)
    const focus = name + (rules.length === 1 ? ' · ' + rules[0].feature : '')
    return {
        id, name, rules, selected, inputs: inputs(id).map(k => label(k, id)), outputs: outputs(id).map(k => label(k)),
        lines: [...path(inputs, true), centered('[ ' + short(focus, width - 4) + ' ]'), ...path(outputs, false)],
    }
}

function lastEqualShift(work) {
    for (let i = work.length - 1; i > 0; i--) {
        const a = work[i - 1], b = work[i]
        if (b.changed !== false || a.work !== 'evaluate' || b.work !== 'evaluate' ||
            a.node !== b.node || a.definition == null || a.definition !== b.definition) continue
        if (![a.dependencies, b.dependencies, a.frames, b.frames].every(xs => Array.isArray(xs) && !xs.includes('…'))) continue
        const before = new Set([...a.dependencies, ...a.frames])
        const after = new Set([...b.dependencies, ...b.frames])
        const removed = [...before].filter(k => !after.has(k))
        const added = [...after].filter(k => !before.has(k))
        if (removed.length || added.length) {
            return '#' + a.seq + ' → #' + b.seq + ' · same result · removed ' + clean(show(removed)) + ' · added ' + clean(show(added))
        }
    }
}

function explain({ world, events, gaps }, selector) {
    if (!world?.topology) return ['No topology in this capture.']
    const view = neighborhood(world, selector)
    if (view.error) return [view.error]
    const { id, name, selected, lines, inputs, outputs, rules } = view
    const touches = events.filter(e => e.lane === 'world' && references(e).has(id))
    const writes = touches.filter(e => e.stage === 'write' && e.moved ||
        e.stage === 'readout' && 'r' + e.node === id && e.changed)
    const evals = touches.filter(e => e.stage === 'project' && e.target === id || e.stage === 'readout' && 'r' + e.node === id && e.work === 'evaluate')
    const change = writes.at(-1)
    const work = touches.filter(e => e.stage === 'readout' && ('r' + e.node === id || e.targets?.includes(id)))
    const counts = new Map()
    for (const e of work) {
        const key = e.work + (e.changed ? ' Δ' : ' =') + (e.selection ? ' · ' + clean(e.selection) : '')
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const tally = [...counts].map(([key, count]) => key + ' ×' + count)
    const result = ['SUPPLIERS' + ' '.repeat(42) + 'CURRENT TOPOLOGY', ...lines, rule,
        field('Selected', name),
        field('Active laws', show(rules.map(l => [l.feature, l.axis, l.op, l.line && 'L' + l.line].filter(Boolean).join(' ')))),
        field('Depends on', show(inputs)),
        field('Consumers', show(outputs))]
    if (selected.local) result.push(field('Local pose', selected.local.map(x => +x.toFixed(4)).join(', ') + ' · committed'))
    result.push(field('Last change', change ? '#' + change.seq + ' · ' + ms(events.at(-1).at - change.at) + ' before trace end' : 'not in window'),
        field('Evaluations', evals.length + ' involving ' + id + ' as target'),
        field('Slot work¹', show(tally)))
    const shift = !gaps.length && id.startsWith('r') && lastEqualShift(work)
    if (shift) result.push(field('Input shift', shift))
    const refused = touches.filter(isRefusal)
    refused.slice(-4).forEach((e, i) => {
        result.push(field(i ? '' : 'Refusals (' + refused.length + ')', '#' + e.seq + ' ' + eventLabel(e)))
    })
    result.push(field('Recent events', show(touches.slice(-4).map(e => '#' + e.seq + ' ' + e.stage))))
    result.push('¹ All retained definitions. Use hot for per-definition counts.')
    if (world.topology.truncated || world.frames.length < world.frameCount || world.laws.length < world.lawCount) result.push('Partial inventory · edges or entities omitted.')
    return result
}

function handPath(events, id) {
    const related = events.filter(e => references(e).has(id))
    const lines = [field('Identity', id + ' · ' + related.length + ' events'), rule]
    for (const e of related) {
        const edge = route(e)
        if (!edge) continue
        const [from, to] = edge
        const left = short(from.join(' + '), 17).padStart(17)
        const right = to.length ? short(to.join(' + '), 16) : e.stage === 'submit' ? ms(e.submitMs) : ''
        lines.push(('#' + e.seq).padEnd(6) + left + (from.length ? ' → ' : '   ') +
            short(eventLabel(e), 22).padEnd(22) + (right ? ' → ' + right : ''))
        for (const link of e.links ?? []) {
            const span = [link.from, link.via, link.to].filter(x => x != null).map(i => 'L' + i).join(' → ')
            lines.push('      ' + span + ' · ' + link.reads + ' operand spans')
        }
    }
    if (lines.length === 2) lines.push(...timeline(related.slice(-12)))
    return lines
}

export function needsInventory(query) {
    return !/^(?:journey|wake|event|timeline|hot|profile|flow)(?:\s|$)/.test(query) && !parsePath(query)
}
export function inspectCapture(data, query = '', prior) {
    const { events, world, dropped, gaps } = data
    const [verb, ...rest] = query.trim().split(/\s+/)
    if (verb === 'diff') {
        try { return formatDiff(difference(data, rest, prior)) }
        catch (err) { return 'Diff: ' + clean(err.message) }
    }
    const subject = rest.join(' ')
    const path = parsePath(query)
    const wake = verb === 'wake' || (verb === 'journey' && subject === 'wake')
    const stats = path || verb === 'journey' || wake ? null : profile(events)
    const title = 'DOJO OBSERVATORY   S' + data.session + '    ' + events.length + ' events · ' + dropped + ' evicted'
    const detail = [title, rule]
    if (data.errors || data.settled === false) detail.push('World: ' + data.errors + ' errors · ' + (data.settled ? 'settled' : 'not settled'))
    if (gaps.length) detail.push('Gaps: ' + gaps.join(', '))
    if (wake) detail.push(...wakeLines(data))
    else if (verb === 'journey') detail.push(...journeyLines(events, subject, gaps))
    else if (path?.error) detail.push(path.error)
    else if (path) {
        const { rows, sides, missing, unlinked } = tracePath(data, path)
        detail.push(query + ' · ' + rows.length + ' retained · ' + explanations[path.lens])
        detail.push('In record order · possible links, not proof of causation.')
        if (data.after) detail.push('Window starts after #' + data.after + ' · earlier records excluded.')
        if (dropped || gaps.length) detail.push('Partial evidence. Other paths may be missing.')
        if (missing.length) detail.push((data.after ? 'Not in this window: ' : 'Not retained: ') + missing.join(', '))
        if (unlinked.length) detail.push('Present but no port in this direction: ' + unlinked.join(', '))
        if (!rows.length && !missing.length) detail.push('No matching route in this cut.')
        if (rows.length > 64) detail.push('Showing last 64 of ' + rows.length)
        for (let i = Math.max(0, rows.length - 64); i < rows.length; i++) {
            const [inputs, outputs] = sides[i]
            const e = rows[i]
            detail.push(('#' + e.seq).padStart(6) + '  ' + show(inputs) + ' → ' + eventLabel(e) + ' → ' + show(outputs))
        }
    } else if (verb === 'event') {
        const event = events.find(e => e.seq === Number(subject.replace(/^#/, '')))
        detail.push(event ? JSON.stringify(event, null, 2) : 'No such event in the retained window.')
    } else if (verb === 'timeline') {
        const rows = events.filter(e => !subject || references(e).has(subject) || e.stage === subject)
        if (rows.length > 64) detail.push('Showing last 64 of ' + rows.length)
        detail.push(...timeline(rows.slice(-64)))
    } else if (verb === 'hot') {
        const work = new Map()
        for (const e of events) {
            if (e.lane !== 'world') continue
            const key = e.stage === 'readout' ? 'r' + e.node + ' d' + e.definition : e.stage === 'project' ? e.target : null
            if (!key) continue
            if (!work.has(key)) work.set(key, { evaluate: 0, equal: 0, fallback: 0, reuse: 0, project: 0, other: 0 })
            const row = work.get(key)
            if (e.stage === 'project') row.project++
            else if (e.work === 'evaluate') {
                row.evaluate++
                if (!e.changed) row.equal++
                if (!e.selection) row.fallback = '—'
                else if (row.fallback !== '—' && e.selection === 'fallback') row.fallback++
            } else if (e.work === 'same-question' || e.work === 'reuse') row.reuse++
            else row.other++
        }
        detail.push('World work by identity · equal and fallback can overlap within eval',
            'Target           eval    equal fallback    reuse  project    other')
        const ranked = [...work].sort(([, a], [, b]) => b.evaluate + b.project - a.evaluate - a.project)
        for (const [id, row] of ranked.slice(0, 32)) detail.push(id.padEnd(12) + Object.values(row).map(n => String(n).padStart(9)).join(''))
        if (ranked.length > 32) detail.push('Showing 32 of ' + ranked.length)
    } else if (verb === 'profile') {
        detail.push(...[...stats.stages].sort((a, b) => b[1] - a[1]).map(([k, v]) => k.padEnd(34) + v))
    } else if (verb === 'memory') {
        detail.push(field('Events', events.length + ' retained / ' + data.total + ' received'),
            field('Draws', (data.rendering?.recent.length ?? 0) + ' retained / ' + (data.rendering?.total ?? 0) + ' received'),
            field('Readouts', world?.topology?.total ?? '—'),
            field('Answers reused', stats.stages.get('hand / reuse-answer') ?? 0),
            field('Views reused', stats.stages.get('hand / reuse-view') ?? 0),
            'Evidence retained by the probe, not a heap or liveness measurement.')
    } else if (verb === 'flow') {
        const id = subject || (stats.gestures.length ? 'h' + stats.gestures[0].id : null)
        detail.push(...(id ? handPath(events, id) : ['No hand events in this window.']))
    } else {
        detail.push(...explain(data, verb === 'why' ? subject : query))
    }
    if (stats) {
        detail.push(rule, 'Projected ' + stats.projections + '   Offers ' + stats.offers + '   Scrub submits ' + stats.submissions + '   Refusal events ' + stats.refusals)
    }
    return detail.join('\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
}
