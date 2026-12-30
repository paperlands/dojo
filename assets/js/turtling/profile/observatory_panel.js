import { startObservatory } from './observatory.js'
import { captureFrames } from './trace_spans.js'
import { eventLabel, inventory, isRefusal, profile, references, route } from './observatory_model.js'
import { shortcuts } from './journey.js'
import { style } from './observatory_style.js'
import { inspectCapture, needsInventory } from './observatory_report.js'
import { explanations, parsePath } from './paths.js'

const pageSize = 48
const ms = n => Number.isFinite(n) ? n.toFixed(1) : '—'
const node = (tag, value, cls = '') => {
    const el = document.createElement(tag)
    el.className = cls
    if (value != null) el.textContent = value
    return el
}
const button = (label, action, value, cls) => {
    const el = node('button', label, cls)
    el.dataset.action = action
    if (value != null) el.dataset.value = value
    return el
}
const stats = items => Object.entries(items).map(([key, value]) => {
    const el = node('div', key)
    el.prepend(node('b', value ?? '—'))
    return el
})

function activity(events) {
    if (!events.length) return []
    const bins = Array.from({ length: 48 }, () => ({ hand: 0, world: 0 }))
    const from = events[0].at, span = events.at(-1).at - from
    for (const e of events) {
        const i = span ? Math.min(47, Math.floor(48 * (e.at - from) / span)) : 47
        bins[i][e.lane]++
    }
    const peak = Math.max(...bins.map(b => b.hand + b.world))
    return bins.map(({ hand, world }, i) => {
        const bar = node('span')
        bar.title = '+' + ms(i * span / 48) + ' ms · ' + hand + ' hand, ' + world + ' world'
        for (const [k, count] of Object.entries({ hand, world })) {
            const part = node('i', null, k)
            part.style.background = 'currentColor'
            part.style.height = 34 * count / peak + 'px'
            bar.append(part)
        }
        return bar
    })
}

function flowRow(e, start) {
    const row = node('div', null, 'edge ' + e.lane)
    const [from, to] = route(e)
    const action = button(eventLabel(e), 'event', e.seq, isRefusal(e) ? 'warn' : '')
    action.append(node('small', '#' + e.seq + ' · +' + ms(e.at - start)))
    const refs = references(e)
    const group = ids => {
        const col = node('div')
        for (const id of ids.slice(0, 3)) {
            if (id === '…') continue
            const b = button((refs.get(id) ?? 'ref') + ' ' + id, 'follow', id, 'ref')
            b.title = (refs.get(id) ?? 'reference') + ' · filter by identity'
            col.append(b)
        }
        if (ids.length > 3 || ids.includes('…')) col.append(node('small', '…'))
        return col
    }
    const right = group(to)
    if (e.stage === 'cue' && e.paint == null) right.append(node('small', 'removed', 'exit'))
    if (e.stage === 'submit') right.append(node('small', ms(e.submitMs) + ' ms'))
    row.append(group(from), node('span', from.length ? '→' : '', 'arrow'), action,
        node('span', right.childElementCount ? '→' : '', 'arrow'), right)
    return row
}

function traceRow(e, start) {
    const row = button('', 'event', e.seq, 'row event')
    row.title = e.lane + ' · ' + eventLabel(e)
    row.append(node('code', '#' + e.seq), node('i', null, 'dot ' + e.lane),
        node('span', eventLabel(e), isRefusal(e) ? 'warn' : ''),
        node('small', e.hand == null ? e.target ?? '' : 'h' + e.hand),
        node('time', ms(e.at - start)))
    return row
}

function facts(fields) {
    const table = node('dl')
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue
        const name = key === 'time' ? 'logical ms' : key === 'at' ? 'clock ms' : key
        const formatted = JSON.stringify(value, (_, x) => typeof x === 'number' ? +x.toFixed(3) : x)
        table.append(node('dt', name), node('dd', typeof value === 'string' ? value : formatted))
    }
    return table
}

function details(el, entry, held, { pinned, cursor, tab }) {
    el.hidden = !entry
    if (!entry) return
    const close = button('×', 'dismiss', null, 'right')
    close.title = 'Dismiss selection'
    const heading = node('div', null, 'tabs')
    const refs = new Map()
    if (entry.spans) {
        heading.append(node('strong', 'Render v' + entry.id + ' · ' + ms(entry.duration) + ' ms'), close)
        refs.set('v' + entry.id, 'draw events')
    } else if (entry.lane) {
        heading.append(node('strong', '#' + entry.seq + ' · ' + eventLabel(entry)))
        if (cursor) heading.append(node('small', entry.seq <= cursor ? 'Before mark' : 'After mark'))
        heading.append(close)
        for (const [key, role] of references(entry)) refs.set(key, role)
    } else {
        heading.append(node('strong', entry.id + ' · ' + entry.name), close)
        refs.set(entry.id, 'trace')
        if (entry.parent) refs.set(entry.parent, 'parent')
    }
    el.replaceChildren(heading)
    const tags = node('div', null, 'tags')
    if (entry.lane) {
        if (tab === 'World') tags.append(button('Timeline', 'locate', entry.seq))
        tags.append(button('← Upstream', 'upstream', '#' + entry.seq), button('Downstream →', 'downstream', '#' + entry.seq))
        if (!pinned) tags.append(button('Pin #' + entry.seq, 'pin', entry.seq))
        else if (pinned !== entry.seq) {
            const a = '#' + Math.min(pinned, entry.seq), b = '#' + Math.max(pinned, entry.seq)
            tags.append(button(a + ' → ' + b, 'between', a + ' ' + b), button('Common ancestry', 'common', a + ' ' + b))
        }
    }
    for (const [id, label] of refs) {
        const link = button(label + ' ' + id, 'follow', id)
        link.title = 'Filter retained events by this identity'
        tags.append(link)
        const frame = held.world?.frames.find(f => f.id === id)
        if (frame && frame !== entry) tags.append(button('↗ ' + frame.name, 'frame', id))
        if (frame || held.world?.topology.nodes.some(r => r.id === id)) tags.append(button('Why ' + id, 'why', id))
        if (!entry.spans && id.startsWith('v') && held.rendering?.recent.some(f => 'v' + f.id === id)) {
            tags.append(button('↗ timing', 'timing', id.slice(1)))
        }
    }
    if (tags.childElementCount) el.append(tags)
    if (entry.stage === 'submit') el.append(node('p', entry.paint == null ? 'Removal submitted to the cue pass.' : 'Submitted to the cue pass. Screen presentation is not measured here.'))
    const { links, ...fields } = entry
    if (links?.length) {
        for (const link of links) {
            const path = [link.from, link.via, link.to].filter(x => x != null).map(x => 'L' + x)
            el.append(node('p', path.join(' → ') + ' · ' + link.reads + ' spans · first #' + link.firstWrite + ' → #' + link.firstRead))
        }
    }
    if (!entry.lane && !entry.spans) {
        for (const l of held.world.laws.filter(l => l.sources.includes(entry.id) || l.endpoints.includes(entry.id))) el.append(lawRow(l))
    }
    el.append(facts(fields))
    el.scrollTop = 0
}

function lawRow(l) {
    const row = node('div', null, 'row entity')
    const path = node('div', null, 'tags')
    for (const id of new Set([...l.sources, ...l.endpoints])) path.append(button(id, 'frame', id))
    row.append(node('code', l.line ? 'L' + l.line : '—'), node('span', [l.feature, l.axis, l.op].filter(Boolean).join(' ')), path)
    return row
}

function worldRows(world) {
    const rows = [node('p', 'Inventory at capture · local committed positions, not sampled world poses.'),
        node('h3', 'Beings · ' + world.frames.length + ' of ' + world.frameCount)]
    for (const f of world.frames) {
        const row = button('', 'frame', f.id, 'row entity')
        row.append(node('code', f.id), node('span', f.name + (f.parent ? '  ← ' + f.parent : '')),
            node('small', (f.driven ? 'driven · ' : '') + f.state, f.driven ? 'world' : ''))
        rows.push(row)
    }
    rows.push(node('h3', 'Active laws · ' + world.laws.length + ' of ' + world.lawCount))
    for (const l of world.laws) rows.push(lawRow(l))
    rows.push(node('h3', 'Logical time · revisions · readouts · renderer'))
    const { frames, laws, topology, ...metadata } = world
    rows.push(facts(metadata))
    return rows
}

function mapRows(data, query) {
    const report = node('pre', null, 'report')
    const text = inspectCapture(data, query)
    const diff = /^diff\b/.test(query)
    const journey = /^journey\b/.test(query)
    const ids = new Set()
    for (const event of data.events) {
        ids.add('#' + event.seq)
        for (const id of references(event).keys()) ids.add(id)
    }
    const lines = diff ? text.split(/(?<=\n)/) : [text]
    for (const line of lines) {
        const target = diff ? node('span', null, line.startsWith('−') ? 'minus' : line.startsWith('+') ? 'plus' : '') : report
        for (const part of line.split(/(#\d+|[\p{L}_][\p{L}\p{N}_-]*(?:[.:/][\p{L}\p{N}_-]+)*)/gu)) {
            if (/^[fr]\d+$/.test(part)) target.append(button(part, 'why', part))
            else if (part.startsWith('#') && ids.has(part)) {
                const link = button(part, 'event', part.slice(1))
                link.title = 'Inspect ' + part + ' here'
                target.append(link)
            }
            else if (ids.has(part)) target.append(button(part, journey ? 'journey' : 'follow', part))
            else target.append(document.createTextNode(part))
        }
        if (diff) report.append(target)
    }
    const path = parsePath(query)
    if (path?.kind) {
        const options = node('div', null, 'tools')
        options.append(node('span', 'Reading'))
        for (const [lens, title] of Object.entries(explanations)) {
            const pick = button(lens, 'reading', [path.kind, ...path.ids, lens].join(' '))
            pick.title = title
            pick.setAttribute('aria-pressed', String(lens === path.lens))
            options.append(pick)
        }
        return [options, report]
    }
    return [report]
}

function frameRows(rendering, events) {
    const rows = [node('p', 'Latest 120 draws, independent of mark. Time inside onFrame, not preview evaluation or GPU presentation. Spans may overlap.'),
        button('Why another draw?', 'journey', 'wake'), node('h3', 'Render · scheduler / cue / total (ms)')]
    const submissions = new Set(events.filter(e => e.stage === 'submit').map(e => e.frame))
    for (const f of rendering?.recent ?? []) {
        const row = button('', 'timing', f.id, 'row timing')
        row.disabled = f.id == null
        const linked = submissions.has(f.id)
        row.append(node('span', f.id == null ? 'No view' : 'v' + f.id + (linked ? ' · cue' : ''), linked ? 'hand' : ''))
        for (const v of [f.spans.scheduler, f.spans['cue-draw'], f.duration]) row.append(node('time', ms(v)))
        rows.push(row)
    }
    return rows
}

function profileRows(summary, baseline) {
    const rows = [node('h3', 'Hand · compute / last offer / submit (ms)'),
        node('p', 'Observed with tracing on. A dash means no matching evidence. Select a hand to see its events.', 'flow-note')]
    if (!summary.gestures.length) rows.push(node('p', 'No hand events in this window. Drag a number in the editor.'))
    for (const g of summary.gestures.slice(0, pageSize)) {
        const row = button('', 'follow', 'h' + g.id, 'row timing')
        row.append(node('span', 'h' + g.id + ' · ' + (g.outcome ?? g.kind ?? 'partial')))
        for (const v of [g.compute, g.publish, g.submit]) row.append(node('time', ms(v)))
        rows.push(row)
    }
    rows.push(node('h3', 'Events by stage · count' + (baseline ? ' / Δ vs mark' : '')))
    const stages = new Set([...summary.stages.keys(), ...baseline?.keys() ?? []])
    const count = k => summary.stages.get(k) ?? 0
    const peak = Math.max(1, ...summary.stages.values())
    for (const k of [...stages].sort((a, b) => count(b) - count(a))) {
        const delta = count(k) - (baseline?.get(k) ?? 0)
        const row = button('', 'stage', k, 'row metric')
        const label = node('span', k)
        const bar = node('div', null, 'bar'), fill = node('div', null, 'fill ' + k.split(' ')[0])
        fill.style.width = count(k) / peak * 100 + '%'
        bar.append(fill)
        label.append(bar)
        row.append(label, node('time', count(k)), node('time', baseline ? (delta > 0 ? '+' : '') + delta : ''))
        rows.push(row)
    }
    return rows
}

export function openObservatory(turtle, onClose) {
    const host = node('div')
    host.id = 'dojo-observatory'
    const root = host.attachShadow({ mode: 'open' })
    root.innerHTML = `
        <button id="compact" data-action="expand" hidden></button>
        <aside aria-label="Dojo Observatory">
          <header><strong>DOJO OBSERVATORY</strong><small id="state"></small><small id="draw"></small>
            <button class="right" data-action="pause"></button>
            <button data-action="side" title="Switch side">⇄</button>
            <button data-action="minimize" title="Minimize">−</button>
            <button data-action="close" title="Stop and close">×</button>
          </header>
          <nav><button data-action="tab" data-value="World">World</button>
            <button data-action="tab" data-value="Beings">Beings</button>
            <button data-action="tab" data-value="Laws">Laws</button>
            <button data-action="tab" data-value="Flow">Flow</button>
            <button data-action="tab" data-value="Trace">Timeline</button>
            <button data-action="tab" data-value="Memory">Memory</button>
            <button data-action="tab" data-value="Frames">Frames</button>
            <button data-action="tab" data-value="Profile">Profile</button></nav>
          <form id="command" class="tools">
            <input aria-label="Inspect" placeholder="why B · journey grip · diff h2 h4">
            <button>Inspect</button><button type="button" data-action="journey">Journeys</button>
            <button type="button" data-action="home">Home</button>
          </form>
          <div id="inputs" class="tools" hidden></div>
          <div id="pin" class="tools" hidden>
            <button data-action="pin" class="tag"></button><span>Select another event for a path or common ancestry.</span>
          </div>
          <div id="stats" class="stats"></div>
          <div id="chart" title="Retained activity"></div>
          <div id="gap" class="warn"></div>
          <div id="controls">
            <div class="tools"><input type="search" aria-label="Filter events" placeholder="Find stage, status, f12, h3…">
              <button data-action="lane" data-value="hand" class="hand">■ Hand</button>
              <button data-action="lane" data-value="world" class="world">■ World</button>
            </div>
            <div class="pages"><button data-action="reset" class="tag"></button><span id="range"></span>
              <button class="right" data-action="newer">Newer</button><button data-action="older">Older</button></div>
          </div>
          <div id="body"></div><section id="detail" hidden></section>
          <footer><span id="window"></span>
            <div id="scope" role="group" aria-label="Event window" hidden>
              <button data-action="all">All</button><button data-action="since"></button>
            </div>
            <button class="right" data-action="mark">Mark</button>
            <button data-action="diff" title="Compare retained work before and after Mark" hidden>Diff</button>
            <button data-action="export">Export</button><button data-action="new">New capture</button></footer>
        </aside>`
    root.prepend(node('style', style))
    const $ = selector => root.querySelector(selector)
    const control = name => $('[data-action="' + name + '"]')
    for (const kind of shortcuts) {
        const pick = button(kind, 'journey', kind)
        pick.title = kind === 'wake' ? 'Why another draw?' : 'Latest retained ' + kind
        $('#inputs').append(pick)
    }
    let recorder, snapshot, held, timer, baseline, cursor = 0, after = 0
    let pinned, binding, frames, timingError, query = ''
    const mark = () => baseline ? { cursor, stages: Object.fromEntries(baseline) } : null
    const whole = command => /^(diff|memory)(?:\s|$)/.test(command)
    function ask(command) {
        if (/^diff(?:\s|$)/.test(command)) after = 0
        selected = null
        tab = 'World'
        query = $('#command input').value = command
    }
    function windowOf(data, command) {
        const start = whole(command) ? 0 : after
        const events = start ? data.events.filter(e => e.seq > start) : data.events
        return { ...data, events, after: start, mark: mark() }
    }
    function read() {
        const next = recorder.read()
        if (!next.active) frames?.stop()
        return { ...next, rendering: frames?.read() }
    }
    let tab = 'World', lane, identity, stage, selected, page = 0, closed = false
    const body = $('#body'), input = $('#controls input')
    const freeze = () => {
        if (held) return
        const latest = read()
        held = { ...latest, world: latest.active ? inventory(turtle) : null }
    }
    function clearFilter() {
        identity = stage = lane = selected = null
        input.value = ''
        page = 0
    }
    function showSelection() {
        $('#pin').hidden = !pinned || !['Trace', 'Flow', 'World'].includes(tab)
        $('#pin button').textContent = 'Pinned #' + pinned + ' ×'
        for (const link of body.querySelectorAll('[data-action=event]')) {
            link.setAttribute('aria-pressed', String(Number(link.dataset.value) === selected?.seq))
        }
        details($('#detail'), selected, held, { pinned, cursor, tab })
    }
    function render() {
        const data = held ?? snapshot
        if (!data || !recorder) return
        const command = tab === 'Memory' ? 'memory' : tab === 'World' ? query : ''
        const cut = windowOf(data, command)
        const { events } = cut
        const status = !data.active ? 'Stopped' : held ? 'Frozen' : 'Live'
        $('#state').textContent = '● ' + status
        $('#state').className = status === 'Live' ? 'live' : 'warn'
        $('#compact').textContent = 'Observatory · ' + status + ' · ' + data.total
        if ($('aside').hidden) return
        control('pause').textContent = held ? 'Resume' : 'Freeze'
        control('pause').disabled = !data.active
        const report = tab === 'World' || tab === 'Memory'
        const summary = report ? null : profile(events)
        const needsWorld = tab === 'World' ? needsInventory(query) : ['Beings', 'Laws', 'Memory'].includes(tab)
        const world = held ? held.world : needsWorld && data.active && recorder.read().active ? inventory(turtle) : null
        const latest = data.rendering?.recent[0]
        $('#draw').textContent = latest ? 'draw ' + ms(latest.duration) + ' ms' : ''
        $('#command').hidden = tab !== 'World'
        $('#inputs').hidden = tab !== 'World' || !/^journey\b/.test(query)
        if (!$('#inputs').hidden) {
            for (const pick of $('#inputs').children) pick.setAttribute('aria-pressed', String(query === 'journey ' + pick.dataset.value))
        }
        $('#stats').hidden = report
        if (summary) $('#stats').replaceChildren(...stats({
            Offers: summary.offers, 'Scrub submits': summary.submissions,
            Projections: summary.projections, 'Refusal events': summary.refusals,
        }))
        $('#chart').hidden = report || needsWorld || tab === 'Frames' || !events.length
        if (!$('#chart').hidden) $('#chart').replaceChildren(...activity(events))
        $('#gap').hidden = !data.gaps.length && !timingError
        $('#gap').textContent = [...data.gaps, ...(timingError ? ['frame timing unavailable'] : [])].join(' · ') +
            (data.dropped ? ' · ' + data.dropped + ' discarded' : '')
        $('#window').textContent = 'S' + data.session + ' · ' + events.length + (cut.after ? ' events' : ' retained')
        $('#scope').hidden = !baseline || whole(command)
        control('all').setAttribute('aria-pressed', String(!after))
        control('since').setAttribute('aria-pressed', String(!!after))
        control('since').textContent = 'Since #' + cursor
        control('mark').textContent = baseline ? 'Unmark' : 'Mark'
        control('mark').disabled = !baseline && (!data.active || !events.length)
        control('diff').hidden = !baseline
        $('#controls').hidden = tab !== 'Trace' && tab !== 'Flow'
        for (const btn of root.querySelectorAll('[data-action=tab]')) btn.setAttribute('aria-pressed', String(btn.dataset.value === tab))
        const scroll = body.scrollTop
        if (!$('#controls').hidden) {
            const query = input.value.trim().toLowerCase()
            const start = events[0]?.at
            const matches = events.filter(e => {
                if (tab === 'Flow' && !route(e)) return false
                if (lane && lane !== e.lane || stage && stage !== e.lane + ' / ' + (e.stage === 'stage' ? e.name : e.stage)) return false
                if (identity && !references(e).has(identity)) return false
                return !query || eventLabel(e).toLowerCase().includes(query) || references(e).has(query) || '#' + e.seq === query
            }).reverse()
            page = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1))
            const offset = page * pageSize
            const visible = matches.slice(offset, offset + pageSize)
            for (const btn of root.querySelectorAll('[data-action=lane]')) btn.setAttribute('aria-pressed', String(lane === btn.dataset.value))
            control('reset').hidden = !identity && !stage
            control('reset').textContent = (identity ?? stage) + ' ×'
            control('newer').disabled = !offset
            control('older').disabled = matches.length <= offset + pageSize
            $('#range').textContent = (matches.length ? (offset + 1) + '–' + (offset + visible.length) + ' / ' + matches.length : '0') + ' · +ms'
            if (tab === 'Flow') {
                const legend = node('p', 'Recorded inputs → event → outputs · oldest first in page. Select an event to trace upstream or downstream.', 'flow-note')
                body.replaceChildren(legend, ...visible.reverse().map(e => flowRow(e, start)))
            } else body.replaceChildren(...visible.map(e => traceRow(e, start)))
            if (!visible.length) body.append(node('p', events.length ? 'No matching events in this window.' : 'Drag a number or move a point. Select an event to freeze the trace and follow its references.'))
        } else if (tab === 'Profile') body.replaceChildren(...profileRows(summary, after ? baseline : null))
        else if (tab === 'Frames') body.replaceChildren(...frameRows(data.rendering, events))
        else if (tab === 'World' || tab === 'Memory') {
            body.replaceChildren(...mapRows({ ...cut, world }, command))
        } else if (tab === 'Laws' && world) {
            body.replaceChildren(node('h3', 'Installed laws · source line / relation / participants'), ...world.laws.map(lawRow))
            if (!world.laws.length) body.append(node('p', 'No active laws at this cut.'))
        } else body.replaceChildren(...(world ? worldRows(world) : [node('p', 'The original scheduler is no longer attached.')]))
        body.scrollTop = scroll
        showSelection()
    }
    function refresh(force = false) {
        if (held || closed) return
        const next = read()
        const dirty = next.total !== snapshot?.total || next.active !== snapshot?.active ||
            next.rendering?.total !== snapshot?.rendering?.total
        snapshot = next
        if (force || dirty) render()
        if (!next.active) clearInterval(timer)
    }
    function restart() {
        recorder?.stop()
        frames?.stop()
        frames = null
        timingError = false
        query = $('#command input').value = ''
        clearInterval(timer)
        snapshot = null
        try {
            recorder = startObservatory(turtle)
            const current = recorder
            queueMicrotask(() => {
                if (closed || recorder !== current || !current.read().active) return
                try { frames = captureFrames(turtle) } catch { timingError = true }
            })
        } catch (err) {
            recorder = held = null
            $('#state').textContent = 'Stopped'
            $('#stats').replaceChildren()
            $('#chart').hidden = $('#controls').hidden = $('#gap').hidden = true
            $('#window').textContent = ''
            body.replaceChildren(node('p', err.message, 'warn'))
            $('#detail').hidden = true
            return
        }
        pinned = held = baseline = null
        cursor = after = 0
        clearFilter()
        refresh(true)
        timer = setInterval(refresh, 500)
    }
    function close() {
        if (closed) return
        closed = true
        clearInterval(timer)
        recorder?.stop()
        frames?.stop()
        binding?.dispose()
        host.remove()
        onClose()
    }
    function select(action, value) {
        if (!recorder && !['close', 'new', 'side', 'expand'].includes(action)) return
        const frozen = !!held
        const previous = body.querySelector('[data-action=event][aria-pressed=true]')
        switch (action) {
            case 'close': return close()
            case 'new': return restart()
            case 'pause':
                if (held) {
                    pinned = held = null
                    if (/^diff\b/.test(query) || parsePath(query)) query = $('#command input').value = ''
                    clearFilter()
                    return refresh(true)
                }
                freeze()
                break
            case 'minimize': case 'expand':
                $('aside').hidden = action === 'minimize'
                $('#compact').hidden = !$('aside').hidden
                break
            case 'side': host.toggleAttribute('left'); return
            case 'journey':
                if (value) freeze()
                ask(value ? 'journey ' + value : 'journey')
                break
            case 'home': ask(''); break
            case 'pin':
                pinned = value ? Number(value) : null
                selected = null
                break
            case 'common': case 'between': case 'reading':
            case 'upstream': case 'downstream': case 'why':
                freeze()
                ask(action === 'reading' ? value : action + ' ' + value)
                break
            case 'diff': freeze(); ask('diff'); break
            case 'locate':
                freeze()
                clearFilter()
                tab = 'Trace'
                input.value = '#' + value
                selected = held.events.find(e => e.seq === Number(value))
                break
            case 'tab': tab = value; selected = null; break
            case 'reset': clearFilter(); break
            case 'lane': lane = lane === value ? null : value; selected = null; page = 0; break
            case 'newer': case 'older': freeze(); page += action === 'older' ? 1 : -1; break
            case 'dismiss': selected = null; break
            case 'event':
                freeze()
                selected = held.events.find(e => e.seq === Number(value))
                break
            case 'timing':
                freeze()
                selected = held.rendering?.recent.find(f => f.id === Number(value))
                break
            case 'frame':
                freeze()
                selected = held.world?.frames.find(f => f.id === value)
                break
            case 'stage': case 'follow':
                freeze()
                clearFilter()
                if (tab !== 'Flow') tab = 'Trace'
                if (action === 'stage') stage = value
                else identity = value
                break
            case 'all': case 'since':
                after = action === 'all' ? 0 : cursor
                if (pinned <= after) pinned = null
                if (selected?.seq <= after) selected = null
                if (after && /^diff\b/.test(query)) query = $('#command input').value = ''
                page = 0
                break
            case 'mark':
                pinned = null
                if (/^diff\b/.test(query) || !baseline && parsePath(query)) query = $('#command input').value = ''
                if (baseline) {
                    baseline = null
                    cursor = after = 0
                } else {
                    const before = held ?? recorder.read()
                    baseline = profile(before.events).stages
                    cursor = after = before.total
                    held = null
                    snapshot = read()
                    tab = 'Profile'
                }
                clearFilter()
                break
            case 'export': {
                const data = held ?? read()
                const a = document.createElement('a')
                a.download = 'dojo-observatory-' + data.session + '.json'
                const capture = {
                    ...data, world: data.world ?? (data.active ? inventory(turtle) : null),
                    mark: mark(),
                    path: tab === 'World' && parsePath(query)?.kind ? { version: 1, query, after } : undefined,
                }
                a.href = URL.createObjectURL(new Blob([JSON.stringify(capture)], { type: 'application/json' }))
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                return
            }
        }
        if (frozen && ['event', 'dismiss', 'pin'].includes(action)) showSelection()
        else {
            if (!['event', 'frame', 'timing'].includes(action)) body.scrollTo(0, 0)
            render()
        }
        if (action === 'event' || action === 'locate') {
            const link = body.querySelector('[data-action=event]:focus') ?? body.querySelector('[data-action=event][aria-pressed=true]')
            link?.focus({ preventScroll: true })
            link?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        } else if (action === 'dismiss' || action === 'pin') previous?.focus({ preventScroll: true })
    }
    $('#command').addEventListener('submit', e => {
        e.preventDefault()
        if (!recorder) return
        freeze()
        ask($('#command input').value.trim())
        body.scrollTo(0, 0)
        render()
    })
    root.addEventListener('click', e => {
        const btn = e.target.closest('button')
        if (btn?.dataset.action) select(btn.dataset.action, btn.dataset.value)
    })
    root.addEventListener('keydown', e => {
        if (e.key === 'Escape' && selected) select('dismiss')
    })
    input.addEventListener('input', () => { page = 0; selected = null; render() })
    for (const name of ['pointerdown', 'pointermove', 'pointerup', 'click', 'keydown', 'keyup', 'wheel']) {
        host.addEventListener(name, e => e.stopPropagation())
    }
    if (turtle.scheduler?.root) restart()
    else {
        $('#state').textContent = 'Waiting'
        body.append(node('p', 'Waiting for the first world.'))
        binding = turtle.plug(({ onScheduler }) => {
            onScheduler(s => { if (s && !recorder && !closed) restart() })
        })
    }
    document.body.append(host)
    return {
        close,
        read(command) {
            if (!recorder) return null
            const data = held ? structuredClone(held) : read()
            if (!held && (typeof command !== 'string' || needsInventory(command.trim())))
                data.world = data.active ? inventory(turtle) : null
            if (command == null) return { ...data, mark: mark() }
            return windowOf(data, typeof command === 'string' ? command.trim() : '')
        },
    }
}
