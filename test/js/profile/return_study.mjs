import assert from 'node:assert/strict'
import { between, upstream } from '../../../assets/js/turtling/profile/relations.js'
import { tracePath } from '../../../assets/js/turtling/profile/paths.js'
import { journey } from './force_journey.mjs'
import { complete, cross } from './inquiry.mjs'

export function* experiments() {
    for (const xs of [[2, 3, 2, 3], [2, 3, 4, 3], [2, 3, 2, 4, 2]]) {
        const turns = xs.slice(1).map((_, i) => i + 1)
        for (let mask = 0; mask < 2 ** turns.length; mask++) {
            yield { xs, after: turns.filter((_, i) => mask & 1 << i) }
        }
    }
}

export function check({ xs, cuts, capture }) {
    const events = complete(capture)
    const initial = cuts.find(c => c.action === 'initial')
    const flush = cuts.find(c => c.action === 'flush')
    assert.equal(flush.line, xs.at(-1) + 1)
    assert.equal(flush.line, flush.sheet)
    assert.ok(initial.through < flush.through && flush.through <= events.length)
    const window = events.slice(initial.through, flush.through)
    const at = stage => window.filter(e => e.stage === stage)
    const requests = at('request')
    assert.equal(requests.length, xs.length)
    const after = [], ink = [], points = []
    let moves = 0
    for (const [i, cut] of cuts.entries()) {
        if (cut.action.startsWith('A.x=')) {
            assert.equal(cut.action, 'A.x=' + xs[moves])
            const request = requests[moves++]
            const prior = cuts[i - 1]
            assert.ok(prior.through < request.seq && request.seq <= cut.through)
            const issued = events.slice(prior.through, cut.through).filter(e => e.stage === 'queue')
            for (const queue of issued) {
                assert.equal(queue.roles.about.request, request.roles.to.request)
                assert.ok(queue.roles.scopes?.includes('request'))
            }
        }
        if (cut.action === 'tick') after.push(moves)
        if (cut.action === 'tick' || cut.action === 'settled') {
            points.push(cut.x)
            assert.equal(cut.sheet, cut.x)
            if (ink.at(-1) !== cut.sheet) ink.push(cut.sheet)
        }
    }
    assert.equal(moves, requests.length)
    const drawings = at('reconcile').filter(e => e.kind === 'vector' && e.status === 'update')
    const ends = e => e === drawings.at(-1)
    const suppliers = upstream(window, ends).filter(e => requests.includes(e))
    const reason = !drawings.length ? 'no recorded vector update'
        : !suppliers.length ? 'no recorded request path'
        : suppliers.length > 1 ? 'multiple recorded request paths' : null
    const supplier = reason ? null : requests.indexOf(suppliers[0]) + 1
    if (supplier) assert.equal(xs[supplier - 1] + 1, flush.line)
    const path = between(window, e => suppliers.includes(e), ends)
    const work = [at('queue').length, at('publish').length, at('mark').length, drawings.length]
    return [{
        label: xs.join('') + '/' + (after.join('-') || 'late'),
        record: { start: initial.through, end: flush.through, requests: requests.map(e => e.seq), update: drawings.at(-1)?.seq ?? null },
        seen: { requests: xs, line: flush.line, ink, work, points, after },
        answers: { supplier, last: reason ? null : supplier === xs.length, reused: flush.original },
        unavailable: reason ? { supplier: reason, last: reason } : {},
        note: path.map(e => '#' + e.seq + ' ' + e.stage).join(' → '),
    }]
}

export function origins({ history: { capture }, trials: [trial] }) {
    const { start, end, requests } = trial.record
    const events = capture.events.slice(start, end)
    const axes = { lens: ['direct', 'scoped', 'writes'], omit: ['none', 'readout', 'publish', 'queue'] }
    return [...cross(axes)].map(({ lens, omit }) => {
        const query = { kind: 'upstream', ids: ['#' + trial.record.update], lens }
        const cut = { ...capture, events: events.filter(e => e.stage !== omit) }
        const { rows, missing } = tracePath(cut, query)
        const reached = rows.filter(e => requests.includes(e.seq)).map(e => requests.indexOf(e.seq) + 1)
        return {
            label: [trial.label, lens, omit].join('/'),
            seen: { ...trial.seen, lens, omit },
            answers: { reached, count: reached.length },
            unavailable: missing.length ? { reached: 'missing endpoint', count: 'missing endpoint' } : {},
            note: rows.map(e => '#' + e.seq + ' ' + e.stage).join(' → '),
        }
    })
}

export function compare(spec) {
    const history = journey(spec)
    const without = journey({ ...spec, record: false })
    assert.deepEqual(history.cuts.map(cut => ({ ...cut, through: null })), without.cuts)
    return { history, trials: check(history) }
}
