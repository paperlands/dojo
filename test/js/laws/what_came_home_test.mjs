import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { buildWorld, fork, settleThrough, worldOf } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/what-came-home.plang', import.meta.url), 'utf8')
const outward = '  voyage wind tide'
const inward = '  voyage tide wind'
const trips = [outward, inward].join('\n')
const positions = host => [...'ABC'].map(name => worldOf(host.children.get(name)))
const height = points => points.reduce((sum, p) => sum + p[1], 0)/3
const area = ([a,b,c]) => ((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]))/2

function room(capacity = 64) {
    const reports = []
    const s = buildWorld({ clock: () => 0, capacity, onShout: (who, tag, v) => {
        if (tag !== 'visit') reports.push([s.time.current, who, tag, v])
    } })
    const seat = (key, source) => s.hotSwapChild(key, fork(key, source), { deferStart: true })
    const advance = t => assert.deepEqual(settleThrough(s, t), { errors: [], settled: true })
    return { s, seat, advance, reports }
}

function play(source, capacity) {
    const { s, seat, advance, reports } = room(capacity)
    const host = seat('host', source)
    const stops = []
    for (let i = 0; i <= 8; i++) {
        advance(500*i)
        const raft = positions(host)
        const account = worldOf(host.children.get('account'))
        const seed = host.children.get('garden').children.get('seed')
        assert.equal(area(raft), 600)
        assert.equal(s.readScalar('area').value, area(raft))
        assert.equal(s.readScalar('centre').value, height(raft))
        stops.push({ raft, account, seed: seed && worldOf(seed) })
    }
    return { stops, reports }
}

test('two inverse voyages restore the raft, but not the population', () => {
    const { stops, reports } = play(score)
    assert.deepEqual(play(score, 1), { stops, reports })
    assert.deepEqual(stops.map(step => height(step.raft)), [0,0,30,30,60,30,30,0,0])
    for (let i = 0; i <= 4; i++) {
        assert.deepEqual(stops[8-i].raft, stops[i].raft)
        assert.deepEqual(stops[8-i].account, stops[i].account)
    }
    assert.deepEqual(stops[0].account, stops[4].account)
    assert.deepEqual(stops[4].raft, stops[0].raft.map(([x,y]) => [x,y+60,0]))
    assert.equal(stops[3].seed, undefined)
    assert.deepEqual(stops[4].seed, [-90,0,0])
    assert.deepEqual(stops[8].seed, [-90,-60,0])
    assert.deepEqual(reports.filter(r => r[2] === 'born'), [[2000,'garden','born',[-30,80,0]]])
})

test('the bank, not a timer: the same eight offers can leave the shore empty', () => {
    const backward = play(score.replace(trips, [inward, outward].join('\n')))
    const higher = play(score.replace('high 70', 'high 81'))
    for (const { stops } of [backward, higher]) {
        assert.deepEqual(stops.at(-1), stops[0])
        assert.ok(stops.every(s => !s.seed))
    }
    assert.equal(height(backward.stops[4].raft), -60)
    assert.equal(height(higher.stops[4].raft), 60)
    const lower = play(score.replace('high 70', 'high 50'))
    assert.deepEqual(lower.reports.filter(r => r[2] === 'born'), [[1000,'garden','born',[30,50,0]]])
})

test('a negative field need not undo a positive one; the second visit reads the changed place', () => {
    const { stops } = play(score.replace(trips, '  give (wind+tide)\n  give -(wind+tide)'))
    assert.deepEqual(stops[2].account, stops[0].account)
    assert.deepEqual(stops[2].raft, stops[0].raft.map(([x,y]) => [x,y-60,0]))
    const undone = play(score.replace(trips, '  give (wind+tide)\n  give -wind\n  give -tide'))
    assert.deepEqual(undone.stops[3], undone.stops[0])
})

test('the same gold diagonal touches the bank on the third subdivision, independent of host sampling', () => {
    for (const n of [1,2,3,4,8]) {
        const diagonal = score.slice(0, score.indexOf('as visitors do')) + `as visitors do
  fn n ${n}
  fn step(p) [60/n,p.x/n,0]
  loop n do
    wait 1/n
    shout "visit" -step
  end
  loop n do
    wait 1/n
    shout "visit" step
  end
end`
        for (const tick of [25, 500]) {
            const { seat, advance, reports } = room()
            const host = seat('host', diagonal)
            for (let t = 0; t <= 2000; t += tick) {
                advance(t)
                if (t === 1000 || t === 2000) {
                    const apex = t === 1000
                    assert.deepEqual(worldOf(host.children.get('account')), apex ? [8,-90,0] : [68,-30,0])
                    assert.equal(positions(host)[2][1], apex ? 80-30/n : 20-60/n)
                    assert.ok(Math.abs(area(positions(host)) - 600) < 1e-9)
                }
            }
            assert.deepEqual(reports.filter(r => r[2] === 'born').map(r => r[0]), n < 3 ? [] : [1000])
        }
    }
})

test('two readers in one place remember different beginnings; withdrawal takes only its own listener', () => {
    const { s, seat, advance, reports } = room()
    const [scene, journey] = score.split('as visitors do')
    const shore = scene.indexOf('fn launch(p)')
    const host = seat('host', scene.slice(0, shore))
    const bank = seat('bank', scene.slice(0, scene.indexOf('color silver')) + scene.slice(shore).replace('[-90,0,0]', 'p'))
    seat('crew', 'hide\nas visitors do' + journey)
    for (let i = 0; i <= 8; i++) advance(500*i)
    const seed = bank.children.get('garden').children.get('seed')
    const C = host.children.get('C')
    assert.notEqual(seed, C)
    assert.deepEqual(worldOf(seed), worldOf(C))
    const [old, young] = createObservation(s, 4000).histories([C, seed])
    assert.deepEqual(old.observe(2, 'left').position, [-30,50,0])
    assert.equal(young.observe(2, 'left'), null)
    assert.deepEqual(young.observe(2).position, old.observe(2).position)
    const ask = name => {
        const start = reports.length
        seat(name, 'fn still(p) [0,0,0]\nshout "visit" still')
        advance(4000)
        return reports.slice(start).filter(r => r[2] === 'travel').map(([,who,,v]) => [who,v]).sort()
    }
    s.removeChild('crew')
    advance(4000)
    assert.deepEqual(ask('first'), [['C',0], ['seed',-60]])
    s.removeChild('host')
    advance(4000)
    assert.equal(s.registry.has(C.id), false)
    assert.equal(s.registry.get(seed.id), seed)
    assert.deepEqual(ask('second'), [['seed',-60]])
    assert.deepEqual(worldOf(seed), [-30,20,0])
    assert.deepEqual(old.observe(2).position, [-30,80,0])
    assert.equal(old.observe(4).position[1] - old.observe(0).position[1], 0)
    assert.equal(young.observe(4).position[1] - young.observe(2).position[1], -60)
})
