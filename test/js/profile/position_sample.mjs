import assert from 'node:assert/strict'
import { measureBound } from '../../../assets/js/turtling/laws/authored.js'
import { bindDeclaration, positionSample } from '../../../assets/js/turtling/laws/replacement.js'

const laws = Array.from({ length: 128 }, (_, i) => bindDeclaration({
    feature: 'position', endpoints: [i + 1], scope: 500, frame: 500, predicate: [i, 3, -1],
}))
const points = laws.map(law => [...law.predicate])
const ctx = { worldOf: id => points[id - 1] }

function measure(sampleOf) {
    let valid = 0
    const start = process.threadCpuUsage()
    for (let i = 0; i < 2000; i++) {
        for (const law of laws) if (measureBound(law, ctx, sampleOf).status === 'valid') valid++
    }
    const { user, system } = process.threadCpuUsage(start)
    assert.equal(valid, 2000 * laws.length)
    return Math.round((user + system) * 1000 / valid)
}

console.table(Array.from({ length: 5 }, () => ({
    genericNs: measure(), ownedNs: measure(positionSample),
    ownedAgainNs: measure(positionSample), genericAgainNs: measure(),
})))
