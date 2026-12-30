import test from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'

function scene(late, via) {
    const binding = 'let A=U'
    const w = walk(['let A', 'let U', 'let k=1', late ? '' : binding,
        'let B=(A.x+' + via + ',3,0)', 'wait 0.25', late ? binding : '',
        'wait 0.25', 'as U do', ' speed 10', ' fw 10', 'end', 'wait 2'].join('\n'))
    const b = w.point('B')
    return {
        read(time) {
            w.advance(time)
            return createObservation(w.s, time).motion(b)
        },
        sources: () => [...w.s.readouts.drivenSources(b)].map(f => f.name),
    }
}

for (const via of ['1', 'k']) {
    test('a newly occupied name redirects an equal-valued projection before landing: A.x+' + via, () => {
        const before = scene(false, via), after = scene(true, via)
        assert.deepEqual(after.sources(), ['A'])
        for (const t of [250, 500, 750, 1000, 1499, 1500]) {
            const expected = before.read(t)
            const actual = after.read(t)
            assert.deepEqual(actual, expected)
            if (t === 1000) assert.deepEqual(actual.position, [6, 3, 0])
        }
        assert.deepEqual(after.sources(), ['U'])
    })
}
