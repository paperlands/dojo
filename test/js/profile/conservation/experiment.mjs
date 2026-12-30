import assert from 'node:assert/strict'
import { complete, runs } from '../inquiry.mjs'
import { record } from '../world_record.mjs'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { lawWorld } from '../../../../assets/js/turtling/scheduler.js'
import { AUTHORED } from '../../../../assets/js/turtling/laws/authored.js'
import { at, worldOf } from '../../laws/harness.mjs'
import { walk } from '../../laws/walk.mjs'

const names = ['B', 'C', 'E', 'D']
const position = (name, x) => [x + names.indexOf(name) + 1, 3, 0]
const equal = (a, b) => a.every((x, i) => x === b[i])

export { record }

export function journey({ order = 'BCE', after = 1, fault = null, wide = false, capacity } = {}) {
    assert.deepEqual([...order].sort(), names.slice(0, 3))
    assert.ok(!fault || names.includes(fault) && [1, 2].includes(after))
    const pins = [...order].map(name => 'let ' + name + '=(A.x+' + (names.indexOf(name) + 1) + ',3,0)')
    const w = walk(['let A', ...pins, 'let D=(9,3,0)', 'wait 2'].join('\n'))
    const { s, point } = w
    w.advance(500)
    const ids = Object.fromEntries(names.map(name => [name, point(name).id]))
    function snapshot(seq) {
        const rows = s.laws.active()
        assert.equal(rows.length, names.length)
        const pins = names.map(name => {
            const frame = point(name)
            const law = rows.find(l => l.endpoints[0] === frame.id)
            assert.equal(law.feature, 'position')
            return { name, wanted: [...law.expression.value], actual: [...lawWorld.position(frame, null)],
                committed: [...worldOf(frame)] }
        })
        return { seq, pins }
    }
    const measure = AUTHORED.position.measure
    try {
        if (wide) AUTHORED.position.measure = (law, ctx) => measure(law, ctx)
        return record(s, cursor => {
            const cuts = []
            let injected = false
            w.move('A', 2, 0)
            cuts.push(snapshot(cursor()))
            const stop = s.onAcceptedChange(({ subjects }) => {
                if (!subjects?.some(id => Object.values(ids).includes(id))) return
                if (fault && cuts.length === after) {
                    const f = point(fault)
                    f._cycleLocal = at(12, 0)
                    f._cycleEpoch = s.root._obsEpoch
                    injected = true
                }
                cuts.push(snapshot(cursor()))
            })
            try { w.advance(500) } finally { stop() }
            assert.equal(injected, fault !== null)
            return { order, after, fault, ids, cuts, final: snapshot(cursor()) }
        }, capacity)
    } finally {
        if (wide) AUTHORED.position.measure = measure
    }
}

export function check({ capture, ids, cuts, final, order, after, fault }) {
    const events = complete(capture).filter(e => e.lane === 'world')
    assert.equal(final.seq, capture.total)
    assert.equal(new Set(names.map(k => ids[k])).size, names.length)
    assert.deepEqual([...order].sort(), names.slice(0, 3))
    assert.ok(fault === null || names.includes(fault) && [1, 2].includes(after))
    const atStage = stage => events.filter(e => e.stage === stage)
    const queue = atStage('queue')
    assert.equal(queue.length, 3)
    const targets = queue.map(e => e.target)
    assert.deepEqual(targets, [...order].map(name => ids[name]))
    assert.equal(new Set(queue.map(e => e.obligation)).size, 3)
    for (const q of queue) {
        assert.ok(q.obligation && q.roles.to.obligation === q.obligation)
        assert.equal(q.roles.about.target, 'f' + q.target)
    }
    assert.equal(atStage('propose').length, queue.length)
    const trials = []
    let n = 0, prior = null, boundary = cuts[0].seq
    const expected = names.map(name => name === 'D' ? [9, 3, 0] : position(name, 0))
    function verify(cut) {
        assert.deepEqual(cut.pins.map(p => p.name), names)
        for (const [i, pin] of cut.pins.entries()) {
            assert.deepEqual(pin.wanted, expected[i])
            assert.deepEqual(pin.committed, expected[i])
            const disturbed = fault === pin.name && n >= after
            assert.deepEqual(pin.actual, disturbed ? [12, 0, 0] : expected[i])
        }
    }
    for (const q of queue) {
        const group = stage => atStage(stage).filter(e => e.obligation === q.obligation)
        const [gate] = group('propose')
        assert.equal(group('propose').length, 1)
        assert.equal(gate.target, q.target)
        assert.ok(q.seq <= cuts[0].seq && boundary < gate.seq)
        const name = names.find(key => ids[key] === q.target)
        const cut = cuts[n]
        verify(cut)
        const bad = cut.pins.filter(p => !equal(p.actual, p.wanted)).map(p => p.name)
        const blocked = bad.filter(key => key !== name)
        assert.equal(gate.roles.from.obligation, q.obligation)
        assert.equal(gate.status, blocked.length ? 'obstructed' : 'commit')
        const accept = gate.status === 'commit'
        const writes = atStage('write').filter(e => e.roles?.about?.obligation === q.obligation)
        const publications = group('publish')
        assert.equal(publications.length, Number(accept))
        assert.equal(writes.length, Number(accept))
        const drift = fault !== null && n === after && fault !== prior
        const reopen = drift ? null : prior
        trials.push({ gate: gate.seq, obligation: q.obligation, candidate: name, prior, cut: n, bad,
            accept, reopen, forgetWrong: reopen !== null && !accept,
            blindWrong: prior !== null && !accept && !blocked.includes(prior) })
        boundary = gate.seq
        prior = null
        if (accept) {
            const [pub] = publications
            assert.equal(pub.target, q.target)
            assert.equal(pub.roles.from.obligation, q.obligation)
            assert.equal(pub.status, 'commit')
            assert.equal(writes[0].frame, q.target)
            assert.ok(gate.seq < writes[0].seq && writes[0].seq <= cuts[n + 1].seq && cuts[n + 1].seq < pub.seq)
            boundary = pub.seq
            prior = name
            expected[names.indexOf(name)] = position(name, 2)
            n++
            verify(cuts[n])
        }
    }
    assert.equal(n + 1, cuts.length)
    assert.equal(atStage('publish').length, n)
    assert.equal(atStage('write').filter(e => targets.includes(e.frame)).length, n)
    verify(final)
    return trials
}

export function* experiments() {
    for (const order of ['BCE', 'BEC', 'CBE', 'CEB', 'EBC', 'ECB']) {
        yield { order }
        for (const after of [1, 2]) for (const fault of names) yield { order, after, fault }
    }
}

export function compare(spec) {
    const history = journey(spec)
    const trials = check(history)
    const broad = journey({ ...spec, wide: true })
    const semantic = ({ gate, obligation, ...facts }) => facts
    assert.deepEqual(trials.map(semantic), check(broad).map(semantic))
    assert.deepEqual(history.cuts.map(c => c.pins), broad.cuts.map(c => c.pins))
    assert.deepEqual(history.final.pins, broad.final.pins)
    return { history, trials }
}

function lean({ history, trials }) {
    const idx = name => names.indexOf(name)
    const tuple = xyz => {
        assert.ok(xyz.length === 3 && xyz.every(x => Number.isSafeInteger(x) && x >= 0))
        return '(' + xyz.join(',') + ')'
    }
    for (const t of trials) {
        const data = history.cuts[t.cut].pins.map(p => '⟨' + tuple(p.wanted) + ',' + tuple(p.actual) + '⟩')
        const row = '(table ' + data.join(' ') + ')'
        const holes = t.reopen ? '{' + idx(t.reopen) + '}' : '{0,1,2,3}'
        console.log('example : Sound ' + row + ' ' + idx(t.candidate) + ' ' + t.accept +
            ' := audit _ ' + holes + ' _ _ (by decide) (by decide)')
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const flag = { type: 'boolean' }
    const { values: opts } = parseArgs({ options: { lean: flag, json: flag, replay: flag } })
    assert.ok(!(opts.lean && opts.json))
    if (opts.lean) console.log('import Acceptance\nopen Acceptance')
    let count = 0, forget = 0, blind = 0
    for await (const run of runs({ experiments, compare, check }, opts.replay && process.stdin)) {
        const spec = run.history
        if (opts.lean) lean(run)
        else if (opts.json) console.log(JSON.stringify(run.history))
        else if (spec.order === 'BCE') console.log(spec.fault ? spec.fault + ' after ' + spec.after : 'clean    ',
            run.trials.map(t => '#' + t.gate + ' ' + t.candidate + (t.accept ? ' ✓' : ' ×')).join('  '))
        for (const t of run.trials) {
            count++
            forget += Number(t.forgetWrong)
            blind += Number(t.blindWrong)
        }
    }
    assert.ok(count, 'no trials')
    if (!opts.lean && !opts.json) console.log({ trials: count, forget, blind })
}
