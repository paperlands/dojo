import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createFreeRotorSystem, measureRotor } from '../../../assets/js/turtling/dynamics.js'
import { transitionLaw, judgeTransition, converseTransition } from '../../../assets/js/turtling/laws/transition.js'
import { rational } from '../../../assets/js/turtling/mafs/rational.js'
import { at, buildWorld, drive, fork, worldOf } from '../laws/harness.mjs'
import { complete } from './inquiry.mjs'
import { record } from './world_record.mjs'
import { quantities, connections, activity } from './quantities.mjs'

const drawing = new URL('../../../scripts/play/rungs/three-shares.plang', import.meta.url)
const names = ['a', 'b', 'c', 'spin', 'norm2', 'ways', 'gap', 'both', 'remembered', 'fixed']
const places = { centre: 0, halfway: 45, near: 60, rim: 90, outside: 135, constrained: 0 }

export function* experiments() {
    yield* Object.keys(places)
}

function journey(place, start, watch) {
    let source = readFileSync(drawing, 'utf8').replace('jmpto 90 40', 'jmpto ' + start + ' 40')
    if (place !== 'constrained') source = source.replace('let distance(hand,O) = 90', '')
    source += `
fn saved a
let remembered = saved
let fixed = 1`
    const s = buildWorld({ clock: () => 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const hand = host.children.get('hand')
    function play() {
        const before = watch && quantities(s, names)
        const reply = s.requestMotion(hand, at(places[place], 40), s.motionRevision, 'world')
        assert.equal(reply.kind, 'accept')
        s.tick(s.time.current)
        assert.deepEqual(s.errors, [])
        assert.ok(s.isSettledThrough(s.time.current))
        return { before, landed: worldOf(hand).slice(0, 2), after: quantities(s, names) }
    }
    if (!watch) return play()
    const nodes = connections(s, host)
    return { nodes, ...record(s, play) }
}

const ratio = (n, d) => String(rational(BigInt(n), BigInt(d)))

function checkReading({ ways, gap, both, ...readings }, x, start) {
    const side = ratio(90 - x, 270)
    assert.deepEqual(readings, { a: ratio(45 + x, 135), b: side, c: side, spin: '1',
        norm2: ratio(4050 + x*x, 12150), remembered: ratio(45 + start, 135), fixed: '1' })
    const radius = Math.abs(x)
    assert.equal(ways, radius > 90 ? '0' : radius === 90 ? '1' : '2')
    const d = value(gap)
    assert.ok(d >= 0 && Math.abs(d*d - Math.max(0, (8100 - x*x) / 12150)) < 1e-12)
    assert.equal(both, radius <= 90 && value(readings.a) >= d ? '1' : '0')
}

export function check({ place, east, west }) {
    assert.ok(Object.hasOwn(places, place))
    for (const [run, start] of [[east, 90], [west, -90]]) {
        const events = complete(run.capture)
        const x = place === 'constrained' ? start : places[place]
        assert.deepEqual(run.landed, [x, 40])
        checkReading(run.before, start, start)
        checkReading(run.after, x, start)
        const requests = events.filter(e => e.stage === 'request')
        const replies = events.filter(e => e.stage === 'reply')
        assert.equal(requests.length, 1)
        assert.equal(replies.length, 1)
        assert.equal(replies[0].status, 'accept')
        assert.equal(replies[0].request, requests[0].worldSeq)
    }
    return names.map(name => {
        const trace = activity(east.nodes, east.capture.events, name)
        const unavailable = trace ? {} : { inputs: 'no unique readout topology', work: 'no unique readout topology' }
        const reading = east.after[name]
        return {
            label: place + '/' + name,
            seen: { before: east.before[name], now: reading, inputs: trace?.inputs ?? null, work: trace?.work ?? null },
            answers: { otherStart: west.after[name], changed: reading !== east.before[name] },
            unavailable,
            note: name + ': ' + east.before[name] + ' → ' + reading + ' · start on the other side → ' + west.after[name],
        }
    })
}

export function compare(place) {
    function pair(start) {
        const control = journey(place, start, false)
        const run = journey(place, start, true)
        assert.deepEqual(run.landed, control.landed)
        assert.deepEqual(run.after, control.after)
        return run
    }
    const history = { place, east: pair(90), west: pair(-90) }
    return { history, trials: check(history) }
}

const whole = createFreeRotorSystem({ inertia: [1, 1, 1] })
const half = createFreeRotorSystem({ inertia: [0.5, 0.5, 0.5] })
const wheel = (id, z, system = whole) => ({ id, phase: measureRotor({ system, knot: { Lb: [0, 0, z] } }) })
const triple = ([a, b, c]) => [wheel(1, a), wheel(2, b), wheel(3, c)]
const balances = [{ quantity: 'Ls', exchange: [0, 0, 0], tolerance: 1e-12 }, { quantity: 'H', tolerance: 1e-12 }]
const closed = transitionLaw({ before: [1, 2, 3], balances })
const initial = triple([1, 0, 0])

function value(text) {
    const [n, d = '1'] = text.split('/')
    return Number(rational(BigInt(n), BigInt(d)))
}

export function possibilities({ a, b, c, ways, gap }) {
    const q = [a, b, c].map(value)
    const original = triple(q)
    const intact = judgeTransition(closed, initial, original)
    const d = value(gap)
    const differences = [d, -d].slice(0, Number(ways))
    const alternatives = []
    for (const difference of differences) {
        const left = (q[0] + difference) / 2, right = (q[0] - difference) / 2
        for (const [identity, first] of [['retain', 1], ['replace', 5]]) {
            const law = transitionLaw({ before: closed.before, after: [first, 2, 3, 4], balances })
            const proposed = [wheel(first, left, half), original[1], original[2], wheel(4, right, half)]
            const verdict = judgeTransition(law, initial, proposed)
            assert.ok(verdict.ok)
            const reunion = judgeTransition(converseTransition(law), proposed, original)
            alternatives.push({ identity, difference, parts: [left, right], verdict, reunion })
        }
    }
    return { intact, differences, alternatives }
}

export function shares({ history: { place, east } }) {
    const { a, b, c, spin, norm2, ways, both } = east.after
    const { intact, alternatives } = possibilities(east.after)
    const forward = i => alternatives.some(({ parts }) => parts[i] >= 0)
    return [{
        label: place, seen: { spin, norm2, triple: [a, b, c], left: forward(0), right: forward(1) },
        answers: { branches: Number(ways), intact: intact.ok, histories: alternatives.length, together: both === '1' },
        note: 'unchanged participants: ' + (intact.ok ? 'balanced' : intact.reason) +
            ' · candidate pairs: ' + (alternatives.filter(p => p.identity === 'retain')
                .map(p => '(' + p.parts.map(x => x.toFixed(4)).join(', ') + ')').join(' or ') || 'none'),
    }]
}

export function splits({ history: { place, east } }) {
    const { a, b, c } = east.after
    const { alternatives } = possibilities(east.after)
    if (!alternatives.length) {
        const answers = { retired: null, born: null, difference: null, canRejoin: null }
        return [{
            label: place, seen: { triple: [a, b, c], parts: null, balanced: null, participants: null }, answers,
            unavailable: Object.fromEntries(Object.keys(answers).map(key => [key, 'no real split preserves both balances'])),
        }]
    }
    return alternatives.map(({ identity, difference, parts, verdict, reunion }) => ({
        label: [place, identity, difference === 0 ? 'equal' : difference > 0 ? 'plus' : 'minus'].join('/'),
        seen: { triple: [a, b, c], parts, balanced: verdict.ok, participants: [...verdict.retained, ...verdict.born].sort() },
        answers: { retired: verdict.retired, born: verdict.born, difference, canRejoin: reunion.ok },
        note: 'born ' + JSON.stringify(verdict.born) + ' · retired ' + JSON.stringify(verdict.retired) +
            ' · reunion ΔH ≈ ' + Number(reunion.balances[1].residual.toPrecision(6)),
    }))
}

function table(header, rows) {
    const cells = [header, ...rows].map(row => row.map(String))
    const widths = header.map((_, i) => Math.max(...cells.map(row => row[i].length)))
    return cells.map(row => row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n')
}

export function showShares(rows) {
    return table(['world', 'a, b, c', 'sum', 'squares', 'intact?', 'branches', 'with IDs', 'both ≥ 0?'],
        rows.map(({ label, seen: s, answers: a }) =>
            [label, s.triple.join(', '), s.spin, s.norm2, a.intact ? 'yes' : 'no', a.branches, a.histories,
                a.together ? 'yes' : 'no']))
}

export function showMemory(rows) {
    const activity = work => work?.map(([op, changed]) => op === 'evaluate'
        ? (changed ? 'changed' : 'unchanged') : op).join(', ') ?? '?'
    return table(['world/quantity', 'before', 'now', 'inputs', 'evaluations', 'other start'],
        rows.map(({ label, seen: s, answers: a }) =>
            [label, s.before, s.now, s.inputs ?? '?', activity(s.work) || '—', a.otherStart]))
}

export function showSplits(rows) {
    const ids = list => list.join(',') || '—'
    return table(['proposed split', 'two momenta (approx.)', 'born', 'retired', 'can rejoin?'],
        rows.map(({ label, seen: s, answers: a }) => s.parts
            ? [label, s.parts.map(n => n.toFixed(5)).join(', '), ids(a.born), ids(a.retired), a.canRejoin ? 'yes' : 'no']
            : [label, 'no real solution', '—', '—', '—']))
}
