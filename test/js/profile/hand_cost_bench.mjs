import assert from 'node:assert/strict'
import { visitAxis } from '../../../assets/js/nerve/visit-rail.js'
import { startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { observeCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { termInspection } from '../../../assets/js/editor/term-focus.js'
import { score } from './frontier.mjs'

const percentile = (xs, p) => +xs.toSorted((a, b) => a - b)[Math.floor(xs.length * p)].toFixed(4)

function society(actors, stagger) {
    const { source } = score({ active: actors, phases: stagger ? actors : 1, strokes: 768 / actors })
    const trace = startHandTrace(null)
    try {
        for (let i = 0; i < 12; i++) {
            const run = observeCandidate(source, termInspection, { sliceMs: null, clock: () => 0, onTick: trace.tick })
            const { value, done } = trace.slice(trace.begin('record'), run)
            assert.ok(done)
            assert.equal(value.status, 'ready')
            assert.equal(value.witness.sightings.filter(r => r.drew).length, 768)
        }
        const rows = trace.read().rows.slice(4)
        const { ticks, inspected, drained } = rows[0]
        return { actors, stagger, ticks, inspected, drained, medianMs: percentile(rows.map(r => r.computeMs), .5) }
    } finally { trace.stop() }
}

function replay(count, actors) {
    const runs = Array.from({ length: actors }, () => ({}))
    const visits = Object.freeze(Array.from({ length: count }, (_, i) => Object.freeze({
        seq: i, atMs: Math.floor(i / 4), owner: runs[i % actors], scalar: i % 49,
    })))
    const values = Object.freeze(visits.map(v => v.scalar))
    const witness = { sightings: visits, experiment: { kind: 'detached', standalone: true, ageMs: null, source: 'x', extent: 'finished' } }
    const play = { key: 'bench', phase: 'paused', authorized: true, canScrub: true, admittedSource: 'x' }
    const base = { phase: 'active', watching: true, following: true, followKey: play.key, witness, visits, values, term: { from: 0, to: 1, label: 'x' } }
    const trace = startHandTrace(null)
    let chars = 0
    function project(visitIndex) {
        const selectedSighting = visits[visitIndex]
        const state = Object.freeze({ ...base, visitIndex, selectedSighting })
        const tMs = selectedSighting.atMs
        const axis = visitAxis({ read: () => state }, { ...play, tMs })
        const plot = axis.trace(tMs, count / 352, null)
        assert.ok(plot, 'a linked paused visit must supply a trace')
        chars += plot.path.length + plot.siblings.length
    }
    try {
        for (let i = 0; i < 240; i++) trace.input('seek', project, count - 1 - i % 32)
        const rows = trace.read().rows
        const warm = rows.slice(40).map(r => r.finishMs)
        const indexed = rows.reduce((n, r) => n + r.indexed, 0)
        assert.equal(indexed, count)
        assert.ok(chars > 0)
        return { count, actors, indexed, firstMs: +rows[0].finishMs.toFixed(3), medianMs: percentile(warm, .5), p95Ms: percentile(warm, .95) }
    } finally { trace.stop() }
}

console.table([128, 1024, 4000].flatMap(n => [1, 2, 32].map(m => replay(n, m))))
console.table([8, 64].flatMap(m => [false, true].map(stagger => society(m, stagger))))
