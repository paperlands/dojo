import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { near, settle, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/the-other-answer.plang', import.meta.url), 'utf8')

function sky(source = score) {
    const letters = []
    const w = walk(source, { trace: true, onShout: (...args) => letters.push(args) })
    return { ...w, letters, pose: name => worldOf(w.point(name)) }
}

for (const direction of [1, -1]) test(`the same two listeners exchange places after a circuit, direction ${direction}`, () => {
    const { advance, letters, point, pose, s } = sky(score.replace('15*', `${direction * 15}*`))
    const rose = point('rose'), pine = point('pine')
    for (let i = 0; i <= 48; i++) {
        if (i) advance(125 * i)
        assert.equal(letters.length, i)
        assert.equal(point('rose'), rose)
        assert.equal(point('pine'), pine)
        const [a, b] = pose('sun')
        for (const name of ['rose', 'pine']) {
            const [x, y] = pose(name).map(n => n / 48)
            near([x*x - y*y, 2*x*y, 0], [a/90, b/90, 0], 'square')
        }
        const angle = direction * i * Math.PI / 24
        const lifted = [48 * Math.cos(angle), 48 * Math.sin(angle), 0]
        near(pose('rose'), lifted, 'rose')
        near(pose('pine'), lifted.map(n => -n), 'pine')
        const [thread] = s.readScalar('thread').value.runs
        near(thread[0], pose('rose'), 'first end')
        near(thread[1], pose('pine'), 'other end')
    }
})

test('a half-turn without an intermediate reading cannot select a side', () => {
    const { advance, letters, pose } = sky(score.replace('15*(count+1)', '180-90*count'))
    advance(125)
    assert.deepEqual(letters.slice(1).map(([name, tag]) => [name, tag]).sort(),
        [['pine', 'which way'], ['rose', 'which way']])
    advance(250)
    near(pose('sun'), [0, 90, 0], 'next reading')
    near(pose('rose'), [48, 0, 0], 'last known rose')
    near(pose('pine'), [-48, 0, 0], 'last known pine')
})

test('the whole itinerary of the sender is not recoverable from every letter', () => {
    function journey(angle) {
        const hidden = `wait 0.125
    when count == 1 do
      loop 24 do
        goto orbit(${angle})
        wait 0
      end
    end`
        const messages = [], cuts = []
        const s = buildWorld({ trace: true, clock: () => 0,
            onShout: (...args) => messages.push([s.time.current, ...args]) })
        const host = s.hotSwapChild('host', fork('host', score.replace('wait 0.125', hidden)))
        for (let i = 0; i <= 24; i++) {
            const time = i * 125
            let result = settle(s, time)
            if (!result.settled) result = settle(s, time)
            assert.ok(result.settled)
            assert.deepEqual(result.errors, [])
            cuts.push(['sun', 'rose', 'pine'].map(name => worldOf(host.children.get(name))))
        }
        const [path] = s.readPlace(['host', 'sun'], 'path').value.runs
        near(path[0], path.at(-1), 'closed')
        let total = 0
        for (let i = 1; i < path.length; i++) {
            const [x, y] = path[i - 1], [u, v] = path[i]
            const step = Math.atan2(x*v - y*u, x*u + y*v)
            assert.ok(Math.abs(Math.abs(step) - Math.PI / 12) < 1e-9)
            assert.ok(Math.abs(Math.hypot(u, v) - 90) < 1e-9)
            total += step
        }
        assert.equal(path.length - 1, 48)
        return { letters: messages, cuts, winding: total / (2 * Math.PI) }
    }
    const a = journey('15-15*(count+1)')
    const b = journey('15+15*(1-(-1)^(count+1))/2')
    assert.ok(Math.abs(a.winding) < 1e-9)
    assert.ok(Math.abs(b.winding - 1) < 1e-9)
    assert.equal(a.letters.length, 24)
    assert.deepEqual(a.letters, b.letters)
    assert.deepEqual(a.cuts, b.cuts)
    near(a.cuts.at(-1)[1], a.cuts[0][2], 'rose is where pine began')
})

test('the same topic and answer do not identify the speaker', () => {
    function voices(second) {
        const senders = [], heard = []
        const w = walk(`let owl = when "height" answer do
  shout "kept" answer
end
as bird do
  wait 1
  shout "height" 57
  ${second}
end`, {
            onShout(from, topic, value) {
                if (topic === 'height') senders.push(from)
                if (topic === 'kept') heard.push(value)
            },
        })
        w.advance(1000)
        w.advance(2000)
        return { senders, heard }
    }
    const one = voices('wait 1\n  shout "height" 57')
    const two = voices('end\nas guest do\n  wait 2\n  shout "height" 57')
    assert.deepEqual(one.senders, ['bird', 'bird'])
    assert.deepEqual(two.senders, ['bird', 'guest'])
    assert.deepEqual(one.heard, [57, 57])
    assert.deepEqual(two.heard, one.heard)
})

test('a delivered letter outlives its speaker; a fresh question cannot follow its replacement', () => {
    const messages = []
    const s = buildWorld({ clock: () => 0, onShout: (...args) => messages.push(args) })
    const nest = s.hotSwapChild('nest', fork('nest', `as bird do
  jmpto 0 57
  wait 1
  shout "height" my.y
  shout "height" my.y
end`))
    assert.ok(settle(s, 0).settled)
    const bird = nest.children.get('bird')
    s.hotSwapChild('reader', fork('reader', `let whom = bird
let owl = when "height" answer do
  wait 1
  shout "kept" answer
end
let fox = when "height" answer do
  wait 1
  shout "asked" whom.y
end`))
    assert.ok(settle(s, 0).settled)
    assert.ok(settle(s, 1000).settled)
    assert.deepEqual(messages.splice(0), [['bird', 'height', 57], ['bird', 'height', 57]])
    const fresh = s.hotSwapChild('nest', fork('nest', 'jmpto 0 57\nlet bird'), { fresh: true })
    assert.ok(settle(s, 1000).settled)
    assert.notEqual(fresh.children.get('bird'), bird)
    assert.equal(s.registry.has(bird.id), false)
    assert.equal(worldOf(fresh.children.get('bird'))[1], 57)
    assert.deepEqual(s.errors, [])
    for (const t of [2000, 3000]) {
        assert.ok(settle(s, t).settled)
        assert.deepEqual(messages.splice(0), [['owl', 'kept', 57]])
    }
    assert.deepEqual(s.errors.map(e => e.message), ['retired subject: bird'])
})
