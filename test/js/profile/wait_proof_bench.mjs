import assert from 'node:assert/strict'
import { drawing } from './force_journey.mjs'

function measure(points) {
    const source = Array.from({ length:points }, (_,i) => `let P${i}=(${i},0,0)`).concat('wait 120').join('\n')
    const { view, actor, scheduler, dispose } = drawing(source, { record:false })
    try {
        view.flush()
        view.advance(0)
        assert.equal(scheduler.registry.size, points + 2)
        const rows = []
        let wall = 0
        for (const rebuild of [true, false, false, true]) {
            const times = []
            let built = 0
            for (let i = 0; i < 380; i++) {
                const previous = scheduler.waitProof
                if (rebuild) actor.resumeAt = 120000 + (i % 2)
                const start = performance.now()
                const ok = view.advanceWait(wall += 16)
                const us = (performance.now() - start) * 1000
                assert.ok(ok)
                if (i >= 60) times.push(us)
                const proof = scheduler.waitProof
                if (proof !== previous) built++
                assert.equal(proof.until, actor.resumeAt)
                assert.equal(scheduler.time.current, wall)
            }
            assert.equal(built, rebuild ? 380 : 0)
            times.sort((a,b) => a - b)
            rows.push({ points, built, reused:380-built, medianUs:+times[160].toFixed(2), p95Us:+times[304].toFixed(2) })
        }
        return rows
    } finally { dispose() }
}

console.table([0,200,1000].flatMap(measure))
