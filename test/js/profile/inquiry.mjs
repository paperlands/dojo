import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
export { discern, differentiate } from './discern.mjs'

export function* cross(axes) {
    const entries = Object.entries(axes)
    function* vary(i, spec) {
        if (i === entries.length) return yield spec
        const [name, choices] = entries[i]
        for (const value of choices) yield* vary(i + 1, { ...spec, [name]: value })
    }
    yield* vary(0, {})
}

export function complete(capture) {
    assert.equal(capture.dropped, 0, 'incomplete history')
    assert.deepEqual(capture.gaps, [])
    assert.equal(capture.events.length, capture.total)
    capture.events.forEach((e, i) => assert.equal(e.seq, i + 1))
    return capture.events
}

export async function* runs({ experiments, compare, check }, input) {
    if (input) {
        for await (const line of createInterface({ input })) {
            const history = JSON.parse(line)
            yield { history, trials: check(history) }
        }
    } else {
        for (const spec of experiments()) yield compare(spec)
    }
}

