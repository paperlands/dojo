import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const river = readFileSync(new URL('../../../scripts/play/rungs/river-stories.plang', import.meta.url), 'utf8')
const pair = `
let together = (bird.y,river.y)
let chord = trace together`
const bell = `let b = bird
let r = river
fn lastB b.y
fn lastR r.y
loop 3 do
  wait 1
  shout "past" (2*lastR-lastB)
  shout "mixed" (2*r.y-lastB)
  fn lastB b.y
  fn lastR r.y
end`

function play(birdFirst, score = bell) {
    const answers = { past: [], mixed: [] }
    const s = buildWorld({ trace: true, clock: () => 0, onShout: (_, key, y) => answers[key].push(y) })
    const host = s.hotSwapChild('host', fork('host', river + '\nlet level = trace river' + pair))
    drive(s)
    const point = name => host.children.get(name)
    const line = name => s.readScalar(name).value.runs[0]
    const move = (name, y) => {
        const target = point(name)
        const dest = at(worldOf(target)[0], y)
        assert.equal(s.requestMotion(target, dest, s.motionRevision, 'world').kind, 'accept')
        s.tick(s.time.current)
    }
    s.hotSwapChild('bell', fork('bell', score))
    s.tick(0)
    if (!birdFirst) move('river', -3)
    move('bird', 63)
    const atLanding = worldOf(point('fish'))[1]
    if (birdFirst) move('river', -3)
    move('bird', 69)
    assert.equal(s.time.current, 0)
    s.tick(1000)
    move('river', 1)
    s.tick(2000)
    move('river', 5)
    const chord = structuredClone(line('chord'))
    s.tick(3000)
    assert.deepEqual(s.errors, [])
    assert.deepEqual(line('chord'), chord)
    return { atLanding, answers, chord, trails: ['flight', 'level', 'then', 'now'].map(line) }
}

test('even the fish trail and every bell together cannot say who went first', () => {
    const a = play(true), b = play(false)
    assert.deepEqual(a.trails, b.trails)
    assert.deepEqual(a.trails[2].map(p => p[1]), [-57, -63, -69, -75, -67, -59])
    assert.deepEqual(a.answers, b.answers)
    assert.deepEqual(a.answers, { past: [-57, -75, -67], mixed: [-63, -67, -59] })
    assert.equal(a.trails[3].at(-2)[1], -53)
    assert.deepEqual([a.atLanding, b.atLanding], [-63, -69])
    assert.deepEqual(a.chord[1], [63, 0, 0])
    assert.deepEqual(b.chord[1], [57, -3, 0])
    for (const { chord, atLanding } of [a, b]) {
        const [bird, water] = chord.find(([y]) => y === 63)
        assert.equal(2 * water - bird, atLanding)
    }
})

test('a standing reading is not a sample kept through a wait', () => {
    const live = bell.replaceAll('fn lastB b.y', 'let lastB = b.y').replaceAll('fn lastR r.y', 'let lastR = r.y')
    const result = play(true, live)
    assert.deepEqual(result.answers, { past: [-75, -67, -59], mixed: [-75, -67, -59] })
})

test('one accepted move of both coordinates supplies neither order', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `jmpto 57 0
let hand
let hand.z = 0
let bird = (-68,hand.x)
let river = (0,hand.y)` + pair))
    drive(s)
    assert.equal(s.requestMotion(host.children.get('hand'), at(63, -3), s.motionRevision, 'world').kind, 'accept')
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.deepEqual(s.readScalar('chord').value.runs, [[[57, 0, 0], [63, -3, 0]]])
})

const game = readFileSync(new URL('../../../scripts/play/rungs/who-went-first.plang', import.meta.url), 'utf8')

function corner(moves) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', game))
    drive(s)
    const x = key => s.readScalar(key).value.runs[0][1][0]
    const fish = [x('fish')]
    for (const [name, value] of moves) {
        const dest = name === 'bird' ? at(value, 84) : at(-72, value)
        assert.equal(s.requestMotion(host.children.get(name), dest, s.motionRevision, 'world').kind, 'accept')
        s.tick(s.time.current)
        s.tick(s.time.current)
        fish.push(x('fish'))
    }
    assert.deepEqual(s.errors, [])
    return { fish, area: s.readScalar('turn').value, pointer: x('needle') }
}

test('the gold pointer remembers order; a straight subdivision adds no area and a retrace cancels', () => {
    const across = ['bird', 54], down = ['river', -42]
    const a = corner([across, down]), b = corner([down, across])
    assert.deepEqual(a.fish, [54, 0, -54])
    assert.deepEqual(b.fish, a.fish)
    assert.deepEqual([a.area, b.area], [-5832, 5832])
    assert.deepEqual([a.pointer, b.pointer], [-54, 54])
    assert.equal(corner([['bird', 0], across, down]).area, a.area)
    assert.equal(corner([across, down, ['river', 66], ['bird', -54]]).area, 0)
})
