import assert from 'node:assert/strict'
import { getHeapStatistics } from 'node:v8'
import { worldOf } from '../laws/harness.mjs'
import { stage } from './frontier.mjs'

const turns = 10000
const cases = [
    ['literal', 'let a = 1', 'a', turns],
    ['arithmetic', 'let a = 2*3+1', 'a', 7 * turns],
    ['changing', 'let a = count', 'a', turns * (turns - 1) / 2],
    ['no let', '', '(mod(count,7)+1)', 39994],
].map(([name, declaration, operand, distance]) => ({
    name, distance, source: `${declaration}\nloop ${turns} do\n fw ${operand}\nend`, ms: [], bytes: [],
}))

function run(row, instrument) {
    const { scheduler, actor } = stage(row.source)
    let samples = 0, computes = 0
    if (instrument) {
        const { readouts } = scheduler, { sample, register } = readouts
        readouts.sample = id => { samples++; return sample.call(readouts, id) }
        readouts.register = (owner, name, compute, drives) => register.call(readouts, owner, name, new Proxy(compute, {
            apply(fn, receiver, args) { computes++; return Reflect.apply(fn, receiver, args) },
        }), drives)
    }
    global.gc?.()
    const before = getHeapStatistics().total_allocated_bytes
    const start = performance.now()
    scheduler.tick(0)
    const elapsed = performance.now() - start
    const allocated = getHeapStatistics().total_allocated_bytes - before
    assert.ok(scheduler.done)
    assert.deepEqual(scheduler.errors, [])
    assert.equal(worldOf(actor)[0], row.distance)
    if (instrument) return { samples, computes }
    row.ms.push(elapsed)
    row.bytes.push(allocated)
}

const median = xs => xs.slice(3).sort((a, b) => a - b)[4]
for (let round = 0; round < 12; round++) {
    for (let i = 0; i < cases.length; i++) run(cases[(round + i) % cases.length], false)
}
console.table(cases.map(row => ({
    name: row.name, turns, ...run(row, true), medianMs: +median(row.ms).toFixed(2),
    bytesPerMove: Number.isFinite(median(row.bytes)) ? Math.round(median(row.bytes) / turns) : 'unavailable',
})))
