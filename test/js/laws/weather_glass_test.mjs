import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { captureRule } from '../../../assets/js/turtling/mafs/capture.js'
import { theatre } from '../profile/occasion.mjs'
import { at, nz, worldOf } from './harness.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/weather-glass.plang', import.meta.url), 'utf8')

async function glass(source = score, capacity = 1) {
    const { seat, s, through } = theatre({ capacity, deferred: true })
    const host = seat('host', source)
    await through(0)
    const line = name => s.readPlace(['host', 'glass', name], 'path').value?.runs[0]
    async function drag(name, x, y) {
        const frame = host.children.get(name)
        assert.equal(s.requestMotion(frame, at(x, y), s.motionRevision).kind, 'accept')
        await through(s.time.current)
    }
    return {
        through, line,
        sky: height => drag('sky', 0, height - 20),
        boat: x => drag('boat', x, 0),
        pull: x => drag('bead', x, 0),
        check(mark, boat, radius, bead) {
            assert.deepEqual(line('buoy').map(p => p[1]), mark)
            assert.deepEqual(line('sail').map(p => p[1]), boat)
            assert.deepEqual(line('freedom').map(nz), [[0 - radius, 86, 0], [radius, 86, 0]])
            assert.deepEqual(worldOf(host.children.get('bead')), [bead, 90, 0])
        },
    }
}

for (const capacity of [1, 64]) test(`one mark cannot tell two winds apart; a second place opens a real degree of freedom (${capacity})`, async () => {
    const g = await glass(score, capacity)
    await g.sky(50)
    g.check([0, 0], [0, 0], 0, 0)
    assert.deepEqual(g.line('old'), [[-100, -20, 0], [100, 20, 0]])
    assert.deepEqual(g.line('today'), [[-100, -50, 0], [100, 50, 0]])
    await g.boat(40)
    await g.pull(60)
    g.check([0, 0], [8, 20], 12, 12)
    await g.through(8000)
    g.check([20, 20], [20, 20], 0, 0)
    await g.sky(-20)
    g.check([20, -8], [20, -8], 0, 0)
    await g.boat(50)
    g.check([20, -8], [25, -10], 7, 7)
    await g.through(24000)
    g.check([-10, -10], [-10, -10], 0, 0)
})

test('fix weather and a place remains free; fix a place and weather remains free', async () => {
    const { seat, s, through } = theatre({ deferred: true })
    const host = seat('host', `fn at(f,p) f(p)
fn east(p) p.x/100
fn north(g) g.y
fn wind(g) g.y*east
fn buoy(p) (p.x/100)*north
let boat
let sky
let windFirst = at(at(wind,sky),boat)
let placeFirst = at(at(buoy,boat),sky)`)
    await through(0)
    for (const [name, x, y, answer] of [['sky', 0, 20, 0], ['boat', 40, 0, 8], ['sky', 0, -50, -20], ['boat', -30, 0, 15]]) {
        assert.equal(s.requestMotion(host.children.get(name), at(x, y), s.motionRevision, 'world').kind, 'accept')
        await through(0)
        for (const order of ['windFirst', 'placeFirst']) assert.equal(Number(s.readScalar(order).value), answer)
    }
})

test('both changes alone can be large: a uniform shift gives no difference of differences', async () => {
    const g = await glass(score.replace('g.y*east', '20*east+g.y-20'))
    await g.boat(40)
    await g.sky(50)
    await g.pull(60)
    g.check([0, 30], [8, 38], 0, 0)
})

test('the letter carries the field at sending; the listener chooses when to acquire the station', async () => {
    const late = await glass(score.replace('  remember boat.position report', '  wait 1\n  remember boat.position report'))
    await late.sky(50)
    await late.boat(40)
    assert.equal(late.line('buoy'), undefined)
    await late.through(1000)
    late.check([8, 20], [8, 20], 0, 0)
    await late.boat(50)
    late.check([8, 20], [10, 25], 3, 0)
})

test('a field arrives before its next questioner is born; a free name can ask the receiver instead', async () => {
    for (const [field, answer] of [['at(wind,sky)', 8], ['live', 36]]) {
        const { seat, s, through, letters } = theatre({ deferred: true, capacity: 1 })
        seat('sea', `jmpto 0 90
let sky
let ear = when "weather" rule do
  wait 1
  when "try" who do
    shout "answer" rule(who.position)
  end
end`)
        seat('sky', `jmpto 0 20
wait 0
fn east(p) p.x/100
fn wind(g) g.y*east
fn at(f,p) f(p)
fn live(p) p.x*sky.y/100
shout "weather" ${field}`)
        await through(0)
        s.removeChild('sky')
        seat('visitor', 'jmpto 40 0\nwait 0\nshout "try" visitor')
        await through(1000)
        assert.deepEqual(letters.at(-1), ['ear', 'answer', answer])
    }
})

test('a captured calculation can answer at a later place without reopening its retired sky', async () => {
    const { seat, s, through } = theatre({ deferred: true })
    const host = seat('host', 'jmpto 0 20\nlet sky\nfn wind(p) p.x*sky.y/100\nlet field = wind')
    await through(0)
    const capture = () => captureRule(host.deps.mathEvaluator, s.readScalar('field').value, [0, 0, 0])
    const earlier = capture()
    assert.equal(s.requestMotion(host.children.get('sky'), at(0, 50), s.motionRevision, 'world').kind, 'accept')
    await through(0)
    const later = capture()
    s.removeChild('host')
    const visitor = seat('visitor', 'jmpto 40 0')
    await through(0)
    const atCove = field => field.apply(worldOf(visitor))
    assert.deepEqual(atCove(earlier), { ok: true, value: 8 })
    assert.deepEqual(atCove(later), { ok: true, value: 20 })
})
