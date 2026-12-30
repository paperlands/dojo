import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/pass-the-freedom.plang', import.meta.url), 'utf8')
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} differs from ${y}`)
const read = (w, name) => Number(w.read(name).value)

function shares(w) {
    const q = ['a', 'b', 'c'].map(k => read(w, k))
    const [a, b, c] = q
    near(a + b + c, 1)
    near((a*a + b*b + c*c)/2, read(w, 'offered'))
    near(read(w, 'received'), read(w, 'offered'))
    near(read(w, 'opening'), 1/4)
    return q
}

test('the first hand offers an energy, not a pose; the second may choose either answer', () => {
    const w = instrument(source)
    const memory = structuredClone(w.runs('remembered'))
    for (const give of [[-35, 0], [-75, 40], [-99, -32]]) {
        w.move({ give })
        near(read(w, 'offered'), 17/54)
        const y = Math.sqrt(40**2 - 30**2)
        w.move({ take: [45, y] })
        const [a, b, c] = shares(w)
        near(a, 0)
        assert.ok(b > c)
        near((b-c)**2, 4*read(w, 'offered') - 1)
        w.move({ take: [45, -y] })
        const [other, lower, upper] = shares(w)
        near(other, 0)
        near(lower, c)
        near(upper, b)
        assert.deepEqual(w.place('give').slice(0, 2), give)
        assert.deepEqual(w.runs('remembered'), memory)
    }
})

test('a still share first becomes possible at one quarter; the whole circle collapses at one sixth', () => {
    const w = instrument(source)
    w.move({ take: [45, 0] })
    assert.deepEqual(shares(w), [0, 1/2, 1/2])
    w.move({ give: [-60, 0] })
    w.move({ take: [45, 0] })
    near(shares(w)[0], 1/6)
    assert.ok(read(w, 'offered') < 1/4)
    w.move({ give: [-75 + 1e-7, 1e-7] })
    assert.ok(Number.isFinite(read(w, 'reach')))
    shares(w)
    w.move({ give: [-75, 0] })
    near(read(w, 'offered'), 1/6)
    w.move({ take: [45, 30] })
    shares(w).forEach(q => near(q, 1/3))
    w.move({ give: [-35, 0] })
    near(read(w, 'reach'), 40)
    shares(w)
})

test('the threshold for stopping a share becomes an instrument for asking for any share', () => {
    for (const target of [0, 1/2, 2/3]) {
        const w = instrument(source.replace('let target = 0', 'let target = ' + target))
        const x = 45 + 90*target
        const required = Math.abs(x - 75)
        w.move({ give: [-75 + required, 0] })
        w.move({ take: [x, 0] })
        const [a, b, c] = shares(w)
        near(a, target)
        near(b, c)
        near(read(w, 'offered'), read(w, 'threshold'))
        near(w.runs('gate')[0][0][0], x)
    }
})

test('substituting the opening sample keeps the first freedom instead of following the gift', () => {
    const w = instrument(source.replace('let reach = radius(offered)', 'let reach = radius(opening)'))
    w.move({ give: [-75, 0] })
    w.move({ take: [45, 0] })
    near(read(w, 'offered'), 1/6)
    near(read(w, 'received'), 1/4)
    near(read(w, 'a'), 0)
})
