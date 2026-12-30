import assert from 'node:assert/strict'
import { getHeapStatistics } from 'node:v8'
import { walk } from '../laws/walk.mjs'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { HISTORY_LIMIT } from '../../../assets/js/turtling/placement_passage.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'

function score(n) {
    return walk(`speed 1000\nloop ${n} do\n fw 1\nend`, { trace: true })
}

function count(n) {
    const w = score(n)
    let reads = 0
    for (let i = 1; i <= n; ++i) {
        w.advance(i)
        const cuts = w.host._poseCuts?.cuts
        if (!cuts?.length) continue
        const { tMs, position, rotation } = cuts.at(-1)
        assert.equal(tMs, i)
        cuts[cuts.length - 1] = Object.freeze({ position, rotation, get tMs() { reads++; return tMs } })
    }
    assert.equal(w.host._flowHistory.length, Math.min(HISTORY_LIMIT, n))
    return reads
}

function measure(n) {
    const w = score(n)
    const start = performance.now()
    for (let i = 1; i <= n; ++i) w.advance(i)
    const beginCapture = performance.now(), bytes = getHeapStatistics().total_allocated_bytes
    const { epoch } = capturePreviousWalkSpecs(w.s).find(g => g.epoch.timed)
    const end = performance.now(), size = getHeapStatistics().total_allocated_bytes - bytes
    assert.ok(Math.abs(epoch.sample((n - 0.5) / 1000).position[0] - (n - 0.5)) < 1e-10)
    return { walkMs: beginCapture - start, captureMs: end - beginCapture, captureMB: size / 1e6 }
}

const rows = []
for (const n of [32, 64, 128, 256, 512, 1024]) {
    const priorCutReads = count(n)
    const samples = Array.from({ length: 9 }, () => measure(n)).slice(2)
    const median = key => Number(samples.map(s => s[key]).sort((a, b) => a - b)[3].toFixed(3))
    rows.push({ steps: n, priorCutReads, walkMs: median('walkMs'), captureMs: median('captureMs'), captureMB: median('captureMB') })
}
console.table(rows)
for (const row of rows) assert.ok(row.priorCutReads <= 6 * row.steps, 'past cuts were revisited while appending a step')

function observe(n) {
    const source = Array.from({ length: n }, (_, i) => `jmpto ${i} 0\nlet P${i}`).join('\n')
    const w = walk(source + '\nwait 2')
    w.advance(500)
    const subjects = Array.from({ length: n }, (_, i) => w.point('P' + i))
    let checks = 0
    const scheduler = Object.create(w.s, { isSettledThrough: { value(time) {
        checks++
        return w.s.isSettledThrough(time)
    } } })
    const at = createObservation(scheduler, 500)
    const individual = () => subjects.map(at.motion), group = () => at.motions(subjects)
    const single = individual()
    assert.equal(checks, 2 * n)
    checks = 0
    assert.deepEqual(group(), single)
    assert.equal(checks, 2)
    const time = fn => {
        const start = performance.now()
        const result = fn()
        const elapsed = performance.now() - start
        assert.equal(result.at(-1).position[0], n - 1)
        return elapsed
    }
    const separate = [], batch = []
    for (let i = 0; i < 15; ++i) {
        if (i % 2) separate.push(time(individual))
        batch.push(time(group))
        if (!(i % 2)) separate.push(time(individual))
    }
    const median = xs => Number(xs.slice(4).sort((a, b) => a - b)[5].toFixed(3))
    return { subjects: n, separateMs: median(separate), groupMs: median(batch) }
}

console.table([25, 50, 100, 200, 400].map(observe))
