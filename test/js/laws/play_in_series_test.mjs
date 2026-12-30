import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { play } from './play_rig.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/play-in-series.plang', import.meta.url), 'utf8')
const project = (prior, center, radius) => Math.max(center - radius, Math.min(prior, center + radius))

function sweep(path) {
    const { seat, position, drag, ink } = play()
    seat(source)
    let first = 0, single = 0
    return path.map(x => {
        drag('hand', x, -24)
        first = project(first, x, 6)
        single = project(single, x, 16)
        assert.deepEqual(position('A'), [first, -8, 0])
        assert.deepEqual(position('B'), [single, 8, 0])
        assert.deepEqual(position('C'), [single, 24, 0])
        assert.deepEqual(ink.get('link'), [position('B'), position('C')])
        assert.deepEqual(ink.get('middle'), [[first - 10, 8, 0], [first + 10, 8, 0]])
        return single
    })
}

test('two sliding clearances in series match their sum, including jumps and nested reversals', () => {
    sweep([36, -36, 17, -4, 29, 17, 21, -4, 17, 36, 0, -36, 0])
})

test('monotone subdivisions preserve the result; an excursion with the same endpoint leaves a trace', () => {
    const coarse = sweep([0, 36, 0, -36, 0])
    const fine = sweep([0, 12, 24, 36, 24, 12, 0, -12, -24, -36, -24, -12, 0])
    assert.deepEqual(fine.filter((_, i) => i % 3 === 0), coarse)
    assert.deepEqual(coarse, [0, 20, 16, -20, -16])
})

test('a fresh run inherits the hand, not the path through the clearances', () => {
    const { seat, drag, choices, position, point } = play()
    seat(source)
    const prior = point('B')
    drag('hand', 33, -24)
    drag('hand', 3, -24)
    assert.deepEqual(position('B'), [17, 8, 0])
    const inputs = choices()
    assert.deepEqual(inputs.map(c => c.names), [['hand']])
    seat(source, { fresh: true })
    assert.notEqual(point('B'), prior)
    assert.deepEqual(choices(), inputs)
    assert.deepEqual(position('hand'), [3, -24, 0])
    assert.deepEqual(position('A'), [0, -8, 0])
    assert.deepEqual(position('B'), [0, 8, 0])
    assert.deepEqual(position('C'), [0, 24, 0])
})

test('move the program baseline into the whole slot before applying the retained hand once', () => {
    const walls = ['let bead.x >= driver.x - 2', 'let bead.x <= driver.x + 2']
    for (const order of [walls, walls.toReversed()]) {
        const { seat, drag, move, choices, position } = play()
        seat(['let driver', 'let bead', 'let bead.y = 0', 'let bead.z = 0', ...order].join('\n'))
        drag('bead', 1, 0)
        const input = choices()
        assert.deepEqual(input, [{ names: ['bead'], action: { kind: 'translation', by: [1, 0, 0] } }])
        let base = 0
        for (const x of [6, 4, 0, -6, 0, 6]) {
            move('driver', x, 0)
            base = project(base, x, 2)
            assert.deepEqual(position('bead'), [project(base + 1, x, 2), 0, 0], `${order[0]}, x=${x}`)
            assert.deepEqual(choices(), input)
        }
    }
})
