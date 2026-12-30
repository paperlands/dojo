import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork } from './harness.mjs'

const listener = `def listen who rhythm length do
  when length > 0 do
    rhythm 0 who
    shout "first" who.y
    next who rhythm 1 length who.y
  end
end

def next who rhythm k length prior do
  when k < length do
    rhythm k who
    shout "previous" prior
    shout "heard" who.y
    next who rhythm (k+1) length who.y
  end
end

def instant k who do
  wait 0
end

def beat k who do
  wait 1
end`

function world() {
    const answers = []
    const s = buildWorld({ clock: () => 0, trace: true,
        onShout: (_, tag, value) => answers.push([s.time.current, tag, value]) })
    const open = name => s.hotSwapChild(name, fork(name, 'jmpto -68 57\nlet bird\nlet bird.z=0'), { fresh: true })
    return { s, answers, open }
}

for (const inner of [0, 2]) test(`a nested listener hearing ${inner} times cannot replace its caller's previous answer`, () => {
    const { s, answers } = world()
    s.hotSwapChild('host', fork('host', `${listener}

def outer k who do
  when k == 1 do
    wait 2
    listen who instant ${inner}
    wait 2
  end
end

as bird do
  wait 1.5
  goto 0 8
  wait 2
  goto 0 3
end
as owl do
  listen bird outer 2
end`))
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.deepEqual(answers, [
        [0, 'first', 0],
        ...(inner ? [[2000, 'first', 8], [2000, 'previous', 8], [2000, 'heard', 8]] : []),
        [4000, 'previous', 0], [4000, 'heard', 3],
    ])
})

test('a previous answer travels through a wait; a new question may not follow a namesake', () => {
    const { s, answers, open } = world()
    const original = open('host')
    drive(s)
    const bird = original.children.get('bird')
    s.hotSwapChild('owl', fork('owl', `${listener}\nlisten bird beat 2`))
    s.tick(0)
    s.tick(1000)
    assert.deepEqual(answers, [[1000, 'first', 57]])
    const fresh = open('host')
    s.tick(1000)
    assert.notEqual(fresh.children.get('bird'), bird)
    s.tick(2000)
    assert.deepEqual(answers, [[1000, 'first', 57], [2000, 'previous', 57]])
    assert.deepEqual(s.errors.map(e => e.message), ['retired subject: bird'])
})

const lateReader = `let b = bird
let road = trace b
def tally do
  fn edges 0
  loop p in road do
    when p.start == 0 do
      fn edges edges+1
    end
  end
end
def reader prefix do
  wait 1
  tally
  shout "since-me" edges-prefix
  shout "since-road" edges
end
wait 1
tally
reader edges`

test('a reader opening at the first bell inherits the road but not its beginning', () => {
    function journey(early) {
        const { s, answers, open } = world()
        const host = open('host')
        drive(s)
        s.hotSwapChild('owl', fork('owl', lateReader))
        s.tick(0)
        if (!early) s.tick(1000)
        for (const y of [63, 57]) {
            const result = s.requestMotion(host.children.get('bird'), at(-68, y), s.motionRevision, 'world')
            assert.equal(result.kind, 'accept')
            s.tick(s.time.current)
        }
        if (early) s.tick(1000)
        s.tick(2000)
        assert.deepEqual(s.errors, [])
        return { answers, road: s.readScalar('road', 'owl').value.runs }
    }
    const early = journey(true), late = journey(false)
    assert.deepEqual(early.road, late.road)
    assert.deepEqual(early.answers, [[2000, 'since-me', 0], [2000, 'since-road', 2]])
    assert.deepEqual(late.answers, [[2000, 'since-me', 2], [2000, 'since-road', 2]])
})
