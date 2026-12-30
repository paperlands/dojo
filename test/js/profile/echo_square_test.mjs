import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { worldOf } from '../laws/harness.mjs'
import { theatre } from './occasion.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/the-echo-square.plang', import.meta.url), 'utf8')

for (const live of [false, true]) {
    test(live ? 'asking twice retraces the diagonal' : 'only the author’s looks divide the echo square', async () => {
        for (const looks of [1, 2, 4]) {
            const source = score.replace('fn looks 1', `fn looks ${looks}`)
                .replace('fn before ', live ? 'fn before() ' : 'fn before ')
            for (const deferred of [false, true]) for (const capacity of [1, 64]) {
                for (const slice of [null, 0.01]) for (const cadence of [125, 4000]) {
                    const { seat, through, ink } = theatre({ deferred, capacity, slice })
                    const host = seat('host', source)
                    for (let t = 0; t <= 4000; t += cadence) await through(t)
                    assert.deepEqual(worldOf(host.children.get('pin')), [-80,115,0])
                    assert.deepEqual(worldOf(host.children.get('echo')), [-80,-80,0])
                    const edges = ink.filter(([name]) => name === 'echo')
                    const area = edges.reduce((a, [,p,q]) => a + (p[0]*q[1] - p[1]*q[0])/2, 0)
                    assert.equal(area, live ? 0 : 160**2 / looks, JSON.stringify({ looks, deferred, capacity, slice, cadence }))
                    assert.equal(edges.reduce((d, [,p,q]) => d + Math.abs(q[0]-p[0]), 0), 320)
                    if (live) for (const [,p,q] of edges) {
                        assert.equal(p[0], p[1])
                        assert.equal(q[0], q[1])
                    }
                }
            }
        }
    })
}
