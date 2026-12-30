import test from 'node:test'
import assert from 'node:assert/strict'
import { deliverShout } from '../../../assets/js/turtling/scheduler.js'
import { at, worldOf } from './harness.mjs'
import { walk } from './walk.mjs'

const reader = `def hear sample do
  when visits == 0 do
    shout "first" sample
  end
  when visits > 0 do
    shout "previous" kept
    fn previous kept
  end
  fn kept sample
  fn visits visits+1
end

def enter height test do
  when outside do
    when test(height) do
      hear height
    end
  end
  fn outside 1-test(height)
end

fn above(y) y>=0`

const crossing = predicate => `def crossings ink test do
  hide
  fn visits 0
  loop p in ink do
    when p.start do
      fn outside 1-test(p.y)
    end
    when p.start == 0 do
      enter p.y test
    end
  end
end
let tally = crossings road ${predicate}
let total = tally.visits`

const river = `jmpto 0 -5
let bird
let bird.z = 0
let bird.y <= 10
let road = trace bird
${reader}
${crossing('above')}
fn visits 0
fn outside 1-above(bird.y)
let owl = when "land" height do
  enter height above
end`

test('a slower listener hears equal letters at separate landings without rereading the bird', () => {
    const answers = []
    const w = walk(`${reader}
fn visits 0
fn outside 1
let owl = when "land" height do
  wait 0.1
  enter height above
end
as bird do
  jmpto 0 -5
  loop 2 do
    goto 0 4
    wait 0
    shout "land" my.y
    goto 0 -5
    wait 0
    shout "land" my.y
  end
end`, { onShout: (from, key, value) => answers.push([from, key, value]) })
    assert.equal(worldOf(w.point('bird'))[1], -5)
    assert.deepEqual(answers, [4, -5, 4, -5].map(y => ['bird', 'land', y]))
    w.advance(400)
    assert.deepEqual(answers.slice(4), [['owl', 'first', 4], ['owl', 'previous', 4]])
})

function scene(admit) {
    const answers = []
    const w = walk(river, { trace: true, admit, onShout: (from, key, value) => answers.push([from, key, value]) })
    const { s, point } = w
    const bird = point('bird'), owl = point('owl')
    const move = y => s.requestMotion(bird, at(0, y), s.motionRevision, 'world').kind
    const total = () => s.readScalar('total').value
    return { ...w, bird, owl, answers, move, total }
}

test('an accepted trail can answer an unscheduled question without replaying public acts', () => {
    const { s, answers, move, total, advance } = scene(({ requested }) => ({ accepted: true, transform: requested }))
    assert.equal(move(22), 'refuse')
    advance(0)
    assert.equal(total(), 0)
    for (const [y, visits] of [[3, 1], [3, 1], [6, 1], [-1, 1], [3, 2], [-2, 2], [0, 3]]) {
        assert.equal(move(y), 'accept')
        advance(0)
        assert.equal(total(), visits)
    }
    assert.equal(s.readPlace(['host', 'tally'], 'previous').value, 3)
    assert.equal(s.readPlace(['host', 'tally'], 'kept').value, 0)
    assert.deepEqual(answers, [])
})

test('the same recipe hears each entry once when the host supplies the accepted samples', () => {
    const { s, bird, owl, answers, move, total, advance } = scene()
    const samples = []
    const stop = s.onAcceptedChange(receipt => {
        if (receipt.subjects?.includes(bird.id)) samples.push(worldOf(bird)[1])
    })
    for (const y of [20, 10, -5, 0, -5, 0]) assert.equal(move(y), 'accept')
    stop()
    assert.deepEqual(samples, [10, -5, 0, -5, 0])
    advance(0)
    assert.equal(total(), 3)
    assert.deepEqual(answers, [])
    for (const payload of samples) deliverShout({ from: bird, name: 'land', payload }, owl)
    advance(0)
    assert.deepEqual(answers, [['owl', 'first', 10], ['owl', 'previous', 10], ['owl', 'previous', 0]])
    assert.equal(s.readPlace(['host', 'owl'], 'visits').value, total())
    assert.equal(s.readPlace(['host', 'owl'], 'kept').value, 0)
    advance(5000)
    assert.equal(answers.length, 3)
})

test('a lift across the line starts a new stroke, not a crossing', () => {
    const w = walk(`let bird
let road = trace bird
${reader}
${crossing('above')}
as bird do
  goto 0 -5
  jmpto 0 5
  goto 0 6
end`, { trace: true })
    assert.equal(w.s.readScalar('road').value.runs.length, 2)
    assert.equal(w.s.readScalar('total').value, 0)
})

const dial = `def winding ink do
  hide
  fn turns 0
  loop p in ink do
    when p.start == 0 do
      fn side ax*(p.y-r)-p.x*(ay-r)
      when ay < r do
        when p.y >= r do
          when side > 0 do
            fn turns turns+1
          end
        end
      end
      when p.y < r do
        when ay >= r do
          when side < 0 do
            fn turns turns-1
          end
        end
      end
    end
    fn ax p.x
    fn ay p.y
  end
end
let dial = winding trail
let laps = dial.turns`

test('two threshold entries can mean two turns or none: ask the closed path, not its shadow', () => {
    function read(move) {
        const w = walk(`fn r 120/(2*pi)
let wheel
let marker = (0,wheel.x)
let road = trace marker
let trail = trace wheel
${reader}
fn bright(y) y>10
${crossing('bright')}
${dial}
as wheel do
  ${move}
end`, { trace: true })
        w.advance(2000)
        assert.equal(w.s.readScalar('total').value, 2)
        const [shadow] = w.s.readScalar('road').value.runs
        const r = 60 / Math.PI
        assert.equal(shadow.length, 6)
        for (const [i, y] of [0, r, -r, r, -r, 0].entries()) assert.ok(Math.abs(shadow[i][1] - y) < 1e-9)
        return w.s.readScalar('laps').value
    }
    assert.equal(read('arc r 720'), 2)
    assert.equal(read('speed 120\n  arc r 720'), 2)
    assert.equal(read('goto r 0\n  goto (0-r) 0\n  goto r 0\n  goto (0-r) 0\n  goto 0 0'), 0)
})
