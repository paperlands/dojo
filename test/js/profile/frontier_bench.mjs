import assert from 'node:assert/strict'
import { stage, observeCut, chorus, countLookups } from './frontier.mjs'

function crossing(source) {
    const { scheduler, actor } = stage(source)
    const cut = ms => observeCut(scheduler, actor, ms)
    const start = cut(0)
    const release = scheduler.defer(actor)
    const before = cut(499), held = cut(500)
    release()
    return [start, before, held, cut(500)].map((row, i) => ({
        action: ['start', 'hold', 'hold', 'release'][i], ...row,
    }))
}

for (const source of ['wait 0.5\nfw 50', 'speed 100\nfw 50']) {
    console.log(source)
    console.table(crossing(source))
}

const cases = [
    ...[1, 8, 64].map(phases => ({ active: 64, phases, held: 0 })),
    ...[0, 1, 8, 32].map(held => ({ active: 32, phases: 32, held })),
].map(spec => ({ spec: { ...spec, strokes: 12 }, samples: [] }))

function measure(row, count) {
    const { active, held, strokes } = row.spec
    const run = chorus(row.spec)
    try {
        if (count) {
            row.gets = countLookups(run.scheduler, run.play).total
            row.cuts = run.times.length
        } else {
            const start = performance.now()
            run.play()
            row.samples.push(performance.now() - start)
        }
        assert.deepEqual(run.positions(), [...Array(active).fill(strokes), ...Array(held).fill(0)])
        assert.deepEqual(run.scheduler.errors, [])
    } finally { run.release() }
}

for (let i = 0; i < 18; i++) {
    for (let j = 0; j < cases.length; j++) measure(cases[(i + j) % cases.length], false)
}
console.table(cases.map(row => {
    measure(row, true)
    const sorted = row.samples.slice(5).sort((a, b) => a - b)
    const ms = p => +sorted[Math.floor(p * sorted.length)].toFixed(2)
    return { ...row.spec, cuts: row.cuts, gets: row.gets, medianMs: ms(.5), p90Ms: ms(.9) }
}))
