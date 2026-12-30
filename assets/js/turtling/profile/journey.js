import { eventLabel } from './observatory_model.js'
import { followJourney, references } from './relations.js'
export { followJourney } from './relations.js'

export const shortcuts = ['rhythm', 'wake', 'grip', 'pointer', 'camera', 'eye', 'view', 'scrub', 'seek']
const ms = n => Number.isFinite(n) ? +n.toFixed(1) + 'ms' : '—'

function landmark(e) {
    const { to, about } = e.roles ?? {}
    if (e.stage === 'begin') return [e.kind, about?.hand]
    if (to?.grip) return ['grip', to.grip]
    if (to?.pointer) return ['pointer', to.pointer]
    if (to?.selection) return ['eye', to.selection]
    if (to?.seek) return ['seek', to.seek]
    if (e.stage === 'camera' && e.status === 'start') return ['camera', about?.control]
    if (e.stage === 'transport') return ['time', '#' + e.seq]
    if (e.stage === 'view' && to?.render) return ['view', to.render]
}


function describe(e) {
    if (e.stage === 'passage-plan') return 'passage for ' + e.target + ' · ' + e.status
    if (e.stage === 'landing') {
        const where = e.landed?.map(n => +n.toFixed(2)).join(', ')
        return where ? e.status + ' · (' + where + ')' : 'hand · ' + e.status
    }
    if (e.stage === 'camera' && e.status === 'change') {
        const parts = [e.rotated && 'rotation', e.zoomed && 'distance', e.shifted && 'target'].filter(Boolean)
        return 'camera · ' + (parts.join(' + ') || 'change')
    }
    if (e.stage === 'view') return [e.origin !== 'desk' && e.origin, e.kind, e.held && 'held', e.mirrored && 'mirror', e.fixed && 'fixed',
        e.status === 'ready' ? e.changed == null ? 'ready' : e.changed ? 'projection Δ' : 'projection =' : e.status].filter(Boolean).join(' · ')
    if (e.stage === 'ambient') return e.name + ' · ' + e.status + (e.observed ? ' · wake' : ' · no wake')
    if (e.stage === 'pointer-move') return e.source + ' · ' + e.zone + ' · move'
    if (e.stage === 'pointer') return e.source + ' · ' + e.zone + ' · ' + e.status
    if (e.stage === 'passage') return 'passage · ' + e.status + ' · ' + e.steps + ' steps' + (e.separated ? ' · separated' : '')
    if (e.stage === 'deposit') return e.status + ' · ' + e.count + ' places'
    if (e.stage === 'react' && e.count > 1) return 'react · ' + e.count + ' wakes together'
    if (e.stage === 'sample') return e.mode + ' · ' + e.status + ' at ' + ms(e.time)
    if (e.stage === 'seek' || e.stage === 'transport') {
        const target = e.to == null ? '' : ' → ' + ms(e.to)
        return e.status + target + ' · ' + e.mode + ' ' + ms(e.time) + ' / H ' + ms(e.horizon)
    }
    if (e.stage === 'submit') return eventLabel(e) + ' · ' + ms(e.submitMs)
    return eventLabel(e)
}

function rhythmLines(events) {
    const counts = new Map(), samples = new Map(), batches = new Map(), paths = new Map()
    for (const e of events) {
        counts.set(e.stage, (counts.get(e.stage) ?? 0) + 1)
        const { to, from } = e.roles ?? {}
        if (to?.pointer) {
            const row = samples.get(to.pointer) ?? { moves: 0 }
            if (e.stage === 'pointer-move') row.moves++
            if (e.stage === 'pointer') row.status = e.status
            samples.set(to.pointer, row)
        }
        if (from?.batch && e.stage === 'react') batches.set(from.batch, e)
        if (e.stage === 'passage' || e.stage === 'deposit') paths.set(e.passage, e)
    }
    const lines = ['RHYTHM  ·  retained crossings, not totals for the world', '']
    const groups = [
        ['Input', 'pointer-move', 'pointer', 'request', 'landing'],
        ['Optics', 'camera', 'view', 'ambient'],
        ['Response', 'react', 'readout', 'queue', 'publish'],
        ['Drawing', 'deposit', 'mark', 'reconcile'],
        ['Preview', 'offer', 'submit', 'seek'],
    ]
    for (const [title, ...keys] of groups) {
        const terms = keys.filter(k => counts.has(k)).map(k => k + ' ' + counts.get(k))
        if (terms.length) lines.push(title.padEnd(12) + terms.join('   '))
    }
    if (samples.size) {
        lines.push('', 'Pointer  ·  moves sharing a resolution')
        for (const [id, row] of [...samples].slice(-6).reverse()) {
            lines.push('  ' + id + '   ' + row.moves + ' moves · ' + (row.status ?? 'no resolution in cut'))
        }
    }
    if (batches.size) {
        lines.push('', 'Service  ·  wakes sharing a turn')
        for (const [id, e] of [...batches].slice(-6).reverse()) {
            lines.push('  ' + id + '   ' + e.count + ' wakes · #' + e.seq)
        }
    }
    if (paths.size) {
        lines.push('', 'Passages  ·  last evidence per path')
        for (const [id, e] of [...paths].sort((a, b) => b[1].seq - a[1].seq).slice(0, 8)) {
            lines.push('  ' + id + '   ' + describe(e) + ' · #' + e.seq)
        }
    }
    if (lines.length === 2) lines.push('No interaction boundaries recorded in this cut.')
    return lines
}
export function journeyLines(events, subject = '', gaps = []) {
    if (subject === 'rhythm') return rhythmLines(events)
    const moments = [], latest = new Map()
    for (const e of events) {
        const hit = landmark(e)
        if (!hit?.[1]) continue
        const [kind, id] = hit
        latest.set(kind, id)
        if (e.roles?.from?.gesture) latest.set('scrub', e.roles.from.gesture)
        if (kind === 'view' && e.origin === 'authored') latest.set('eye', id)
        if (kind !== 'view') {
            if (moments.at(-1)?.id === id) moments.pop()
            moments.push({ e, id })
        }
    }
    if (!subject) {
        const lines = ['JOURNEYS  ·  choose an ID to follow recorded crossings', '']
        for (const kind of latest.keys()) {
            if (latest.has(kind)) lines.push('  ' + kind.padEnd(10) + latest.get(kind))
        }
        lines.push('', 'Recent inputs  ·  newest first')
        for (const { e, id } of moments.slice(-30).reverse()) {
            lines.push(('#' + e.seq).padStart(6) + '  ' + id.padEnd(8) + describe(e))
        }
        if (!moments.length) lines.push('Drag a point, move the camera or scrub a number.')
        return lines
    }
    const id = latest.get(subject) ?? subject
    const rows = followJourney(events, id)
    if (!rows.length) return ['No matching journey in this window: ' + subject]
    const counts = new Map()
    for (const e of rows) counts.set(e.stage, (counts.get(e.stage) ?? 0) + 1)
    const work = ['request', 'readout', 'queue', 'publish', 'mark', 'reconcile', 'offer', 'submit']
        .filter(key => counts.has(key)).map(key => key + ' ' + counts.get(key))
    const lines = ['JOURNEY  ' + id + '   ·   ' + rows.length + ' retained events']
    if (work.length) lines.push(work.join('   '))
    lines.push('Scope and shared IDs, not proof of causation or pixels.', '')
    const measured = !gaps.includes('clock-unavailable')
    const views = events.filter(e => e.stage === 'view' && e.roles?.to?.render)
    let index = 0
    if (rows.length > 96) lines.push('Showing the last 96 events.')
    for (const e of rows.slice(-96)) {
        while (index < views.length && views[index].seq <= e.seq) index++
        const view = views[index]
        const pass = view && e.seq > view.since ? ' · in draw ' + view.roles.to.render : ''
        const ids = [...references(e).keys()].filter(key => key !== id)
        const time = measured ? ms(e.at - rows[0].at).padStart(9) : ''
        lines.push(('#' + e.seq).padStart(6) + ' ' + time + '  ' + describe(e) + (ids.length ? '   ' + ids.join(' ') : '') + pass)
    }
    return lines
}
