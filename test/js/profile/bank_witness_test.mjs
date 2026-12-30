import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { worldOf } from '../laws/harness.mjs'
import { theatre } from './occasion.mjs'

const [shore] = readFileSync(new URL('../../../scripts/play/rungs/what-came-home.plang', import.meta.url), 'utf8')
    .split('as visitors do')

const pencil = `jmpto -30 -45
let rail
jmpto 0 0
let pencil = (rail.x,27.5-rail.x^2/120,0)
let recorded = trace pencil world
as rail do
  speed 60
  fw 60
  fw -60
end
as eye do
  wait 0.5
  shout "peak" pencil.position
end`

function crossing(n) {
    return `as visitors do
  fn n ${n}
  fn outward(p) [60/n,-(p.x+30/n)/n,0]
  fn inward(p) [-60/n,(p.x-30/n)/n,0]
  loop n do
    wait (1/n)
    shout "visit" outward
  end
  loop n do
    wait (1/n)
    shout "visit" inward
  end
end`
}

async function play(n, high, comparison, hears, { cadence, ...options }) {
    const { s, seat, through, letters } = theatre(options)
    const bank = shore.replace('high 70', `high ${high}`)
        .replace('p.y>=high', `p.y${comparison}high`)
        .replace('garden = when "tip"', `garden = when "${hears}"`)
    const host = seat('host', [bank, pencil, crossing(n)].join('\n'))
    for (let t = 0; t <= 2500; t += cadence) await through(t)
    const reports = topic => letters.filter(([,tag]) => tag === topic).map(([, ,p]) => p)
    const C = host.children.get('C')
    const [history] = createObservation(s, 2500).histories([C])
    assert.deepEqual(worldOf(C), [-30,20,0])
    assert.equal(s.readScalar('area').value, 600)
    const born = reports('born')
    assert.equal(born.length, Number(host.children.get('garden').children.has('seed')))
    return {
        tip: reports('tip'), atHalf: history.observe(0.5).position, born,
        peak: reports('peak'), ink: s.readScalar('recorded').value?.runs,
    }
}

const hosts = [
    { cadence: 2500 },
    { cadence: 125, deferred: true, capacity: 1, slice: 0.01 },
]

test('a pencil can touch the bank without the raft or the garden doing so', async () => {
    for (const host of hosts) for (const n of [1,2,3,4,5]) {
        const byTip = await play(n, 27.5, '>=', 'tip', host)
        const byEye = await play(n, 27.5, '>=', 'peak', host)
        const apex = [0,27.5,0]
        assert.equal(byTip.tip.length, 2*n)
        assert.deepEqual(byTip.peak, [apex])
        assert.ok(byTip.ink.flat().some(([x,y]) => x === 0 && y === 27.5))
        assert.deepEqual(byTip.born, n % 2 ? [] : [apex])
        assert.deepEqual(byEye, { ...byTip, born: [apex] })
        if (n === 3) assert.deepEqual(byTip.atHalf, [-10,80/3,0])
    }
})

test('a touch is not a strict crossing; a lower bank separates thirds from fifths', async () => {
    for (const host of hosts) {
        for (const hears of ['tip', 'peak']) assert.deepEqual((await play(2, 27.5, '>', hears, host)).born, [])
        assert.deepEqual((await play(3, 27, '>', 'tip', host)).born, [])
        assert.deepEqual((await play(5, 27, '>', 'tip', host)).born, [[-6,27.2,0]])
    }
})
