import { gesture } from './scrub_gesture.mjs'
import assert from 'node:assert/strict'
import { PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'

const now = () => performance.now()
const round = n => Number(n.toFixed(2))
const quantile = (xs, q) => round(xs.toSorted((a, b) => a - b)[Math.floor(xs.length * q)])

const trace = startHandTrace(null, now, 16)
const collections = []
const observer = new PerformanceObserver(list => collections.push(...list.getEntries()))
observer.observe({ entryTypes: ['gc'] })
const results = []
const mounted = process.argv.includes('--mounted')
const warm = mounted ? 16 : 6
const first = mounted ? 30 : 47
const count = mounted ? 60 : 24
const modes = mounted ? ['mounted'] : ['alone', 'mounted', 'replay']
for (const turns of mounted ? [500] : [40, 125, 250, 500]) {
    const cases = modes.map(mode => ({ mode, run: gesture(turns, mode), samples: [], returns: [] }))
    for (let i = -warm; i < count; i++) {
        cases.push(cases.shift())
        for (const { run, samples } of cases) {
            const sample = run.sample(first + i)
            if (i >= 0) samples.push(sample)
        }
    }
    for (let i = 0; i < 24; i++) {
        const angle = first + count - 7 + Math.abs(5 - (i % 12))
        for (const entry of cases) {
            const sample = entry.run.sample(angle)
            const { ticks } = trace.read().rows.at(-1)
            assert.equal(ticks, 0)
            entry.returns.push(sample)
        }
    }
    await setImmediate()
    await setImmediate()
    for (const { run, mode, samples, returns } of cases) {
        const pauses = collections.filter(gc => samples.some(s => gc.startTime >= s.start && gc.startTime < s.end))
        run.dispose()
        const times = samples.map(s => s.ms)
        results.push({
            turns, mode, reused: samples.filter(s => s.reused).length,
            medianMs: quantile(times, .5), p90Ms: quantile(times, .9),
            longestTaskP90Ms: quantile(samples.map(s => s.longest), .9),
            slices: quantile(samples.map(s => s.slices), .5),
            gcMsPerSample: round(pauses.reduce((ms, gc) => ms + gc.duration, 0) / samples.length),
            allocatedMB: Number.isFinite(samples[0].mb) ? quantile(samples.map(s => s.mb), .5) : 'n/a',
            returnMs: quantile(returns.map(s => s.ms), .5),
            returnMB: quantile(returns.map(s => s.mb), .5),
        })
    }
}
observer.disconnect()
trace.stop()
console.table(results)
