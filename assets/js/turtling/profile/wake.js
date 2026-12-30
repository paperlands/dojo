const count = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n)
const show = map => [...map].map(([k,v]) => k + ' ' + v).join(' · ') || '—'

function index(rows, key) {
    const byId = new Map()
    for (const row of rows) {
        const id = key(row)
        if (id) byId.set(id, byId.has(id) ? null : row)
    }
    return byId
}

export function wakeSummary({ events, rendering }) {
    const views = index(events.filter(e => e.stage === 'view'), e => e.roles?.to?.render)
    const timings = index(rendering?.recent ?? [], f => f.id == null ? null : 'v' + f.id)
    const decisions = events.filter(e => e.stage === 'cadence')
    const clocks = events.filter(e => e.stage === 'wait-clock')
    const coasting = new Set(clocks.map(e => e.roles?.about?.render).filter(Boolean))
    const byRender = index(decisions, e => e.roles?.from?.render)
    const groups = new Map(), arrivals = new Map(), pending = new Map()
    let received = 0, combined = 0, unknown = 0
    for (const event of decisions) {
        const { reasons, status } = event
        const key = reasons.length ? reasons.join('+') : status
        if (!groups.has(key)) groups.set(key, { decisions:0, next:0, same:0, compared:0, timed:0, ms:0 })
        const group = groups.get(key)
        group.decisions++
        let n = 0
        for (const [source,total] of Object.entries(event.arrivals ?? {})) {
            count(arrivals,source,total)
            n += total
        }
        if (n) received++
        if (n > 1) combined++
        if (event.reflection === 'later') count(pending,'future reflection')
        if (event.capture) count(pending,'capturing')
        if (event.snap) count(pending,'snap waiting')
        if (event.flash && !reasons.includes('fade')) count(pending,'flash without fade')
        if (status !== 'again') continue
        const id = event.roles?.from?.render
        if (coasting.has(id)) continue
        const next = /^v\d+$/.test(id) && 'v' + (Number(id.slice(1)) + 1)
        const receipt = byRender.get(next), view = views.get(next)
        if (byRender.get(id) !== event || !receipt || !view ||
            !(event.seq < view.seq && view.seq < receipt.seq)) {
            unknown++
            continue
        }
        group.next++
        if (view.status === 'ready' && typeof view.changed === 'boolean') {
            group.compared++
            if (!view.changed) group.same++
        }
        const f = timings.get(next)
        if (Number.isFinite(f?.duration)) {
            group.timed++
            group.ms += f.duration
        }
    }
    return { decisions, clocks, groups, arrivals, pending, received, combined, unknown }
}

export function wakeLines(data) {
    const { decisions, clocks, groups, arrivals, pending, received, combined, unknown } = wakeSummary(data)
    const lines = ['WAKE  ·  who asked for another draw?']
    if (clocks.length) {
        const last = clocks.at(-1)
        let scans = 0, checked = 0, reuse = 0
        for (const pulse of clocks) {
            if (pulse.checked === 0) reuse++
            else if (Number.isSafeInteger(pulse.checked) && pulse.checked > 0) {
                scans++
                checked += pulse.checked
            }
        }
        lines.push('Clock only  ' + clocks.length + (clocks.length === 1 ? ' pulse' : ' pulses') + ' without a draw · last #' + last.seq,
            'Logical time ' + last.toMs.toFixed(1) + ' ms · next turn ' + last.dueMs.toFixed(1) + ' ms')
        if (reuse + scans) lines.push('Wait proof   built ' + scans + ' · reused ' + reuse +
            ' · registry entries read ' + checked + ' · unknown ' + (clocks.length - reuse - scans))
    }
    if (!decisions.length) return [...lines, clocks.length ? 'No draw decisions in this window.' :
        'No frame decisions in this window. Capture live draws in the shell.']
    lines.push(decisions.length + ' decisions · ' + received + ' draws with requests · ' + combined + ' with multiple',
        'Requests   ' + show(arrivals), 'Present    ' + show(pending), '',
        'Decision                  count   next  same/view   onFrame ms (n)')
    for (const [key,g] of groups) {
        const time = g.timed ? g.ms.toFixed(1) + ' (' + g.timed + ')' : '—'
        lines.push(key.padEnd(25) + String(g.decisions).padStart(6) + String(g.next).padStart(7) +
            (g.compared ? g.same + '/' + g.compared : '—').padStart(11) + time.padStart(17))
    }
    lines.push('Next = consecutive draw, excluding clock-only continuations.',
        'Its projection and measured time, not proof of wasted work.',
        'Other requests can join. Missing next draw: ' + unknown + '.', '', 'Latest decisions')
    for (const e of decisions.slice(-8).reverse()) {
        const when = e.alarm != null ? ' · alarm in ' + Math.round(e.alarm) + 'ms' : ''
        lines.push('#' + e.seq + '  ' + e.roles.from.render + '  ' + (e.reasons.join('+') || e.status) + when)
    }
    return lines
}
