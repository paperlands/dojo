import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseProgram, printAST, reparseProgram } from '../../../assets/js/turtling/parse.js'
import { at, buildWorld, drive, ends, fork, worldOf } from './harness.mjs'

function run(source, options = {}) {
    const scheduler = buildWorld({ clock: () => 0, breathEvery: 0, ...options })
    const host = scheduler.hotSwapChild('host', fork('host', source))
    const trace = drive(scheduler, { maxTicks: 300 })
    assert.deepEqual(scheduler.errors, [])
    assert.ok(scheduler.done)
    assert.ok(scheduler.isSettledThrough(300000))
    const child = name => host.children.get(name)
    return { scheduler, host, child, marks: name => ends(trace, name), x: name => worldOf(child(name))[0] }
}

const ear = `let blue = when "beat" n do
  fw n
end`
const twice = 'shout "beat" 10\nshout "beat" 10'

test('a response prints and reparses as a declaration, not a one-shot as block', () => {
    const source = ear + ' #home'
    const ast = parseProgram(source)
    assert.equal(printAST(ast), source)
    const changed = source.replace(' = ', '=').replace('beat', 'step')
    assert.deepEqual(reparseProgram(changed, source, ast), parseProgram(changed))
    for (const head of ['x > 0', '"beat" x y', '"beat" 5']) {
        assert.equal(parseProgram(`let blue = when ${head} do\nend`)[0].type, 'Error')
    }
})

test('silence leaves the listener asleep, not dead, and the parent free to move', () => {
    const { scheduler, host, child } = run(ear + '\nfw 5')
    assert.equal(worldOf(host)[0], 5)
    const blue = child('blue')
    assert.equal(blue.suspension.kind, 'mail')
    assert.equal(blue.done, false)
    const before = blue.batch.commandCount
    for (let i = 0; i < 30; i++) scheduler.tick(300000 + i)
    assert.equal(blue.batch.commandCount, before)
})

test('equal letters are distinct acts; no copies accumulate in the parent', () => {
    for (const capacity of [1, 64]) {
        const w = run(ear + '\n' + twice, { capacity })
        assert.deepEqual(w.marks('blue'), [[10, 0, 0], [20, 0, 0]])
        assert.equal(w.host.mailbox.length, 0)
        assert.equal(w.child('blue').mailbox.length, 0)
        assert.equal(worldOf(w.host)[0], 0)
    }
})

test('two names hear independently, while ordinary when consumes only once', () => {
    const w = run(`${ear}
${ear.replace('blue', 'red')}
${twice}
wait 1
when "beat" x do
  fw x
end`)
    assert.equal(w.x('blue'), 20)
    assert.equal(w.x('red'), 20)
    assert.equal(worldOf(w.host)[0], 10)
    assert.equal(w.host.mailbox.length, 1)
})

test('a wait serializes arrivals at the listener, not at the sender', () => {
    const w = run(`${ear.replace('fw n', 'wait 0.3\n  fw n')}
wait 2
shout "beat" 7
wait 0.1
shout "beat" 11`)
    assert.deepEqual(w.marks('blue'), [[7, 0, 0], [18, 0, 0]])
    assert.equal(w.host.resumeAt, 2100)
    assert.equal(w.child('blue').resumeAt, 2600)
})

test('one response can feed another at zero elapsed time', () => {
    const w = run(`let blue = when "beat" n do
  shout "double" (2*n)
end
let red = when "double" n do
  fw n
end
${twice}`)
    assert.equal(w.x('red'), 40)
    assert.equal(w.child('red').resumeAt, 0)
})

test('zero time: draw eight distinct visits, not eight copies of the present', () => {
    const w = run(`let blue = when "corner" spot do
  goto spot
end
as A do
  loop 32 do
    fw (10*(count+1))
    rt 90
    wait 0
    when my.heading == 90 do
      shout "corner" my.position
    end
  end
end`)
    assert.deepEqual(w.marks('blue'), w.marks('A').filter((_, i) => i % 4 === 3))
    assert.equal(w.marks('blue').length, 8)
})

test('redeclaration follows the active response and earlier letters without resetting the turtle', () => {
    for (const breathEvery of [0, 1]) {
        const w = run(`let blue = when "beat" n do
  wait 0.3
  fw n
end
shout "beat" 7
wait 0.1
shout "beat" 11
let blue = when "beat" n do
  fw (2*n)
end
shout "beat" 3
let blue = when "turn" n do
  rt 90
  fw n
end
shout "beat" 50
shout "turn" 9`, { breathEvery, capacity: 1 })
        assert.deepEqual(w.marks('blue'), [[7, 0, 0], [18, 0, 0], [24, 0, 0], [24, -9, 0]])
        assert.equal(w.child('blue').mailbox.length, 0)
        assert.equal(w.child('blue').resumeAt, 600)
    }
})

test('an idle listener can change patterns and bind a capture without a payload', () => {
    const w = run(`${ear}
shout "beat" 4
wait 2
let blue = when "tap[id]" do
  fw id
end
wait 1
shout "beat" 99
shout "tap7" 0`)
    assert.deepEqual(w.marks('blue'), [[4, 0, 0], [11, 0, 0]])
    assert.equal(w.child('blue').resumeAt, 3000)
    assert.equal(w.child('blue').mailbox.length, 0)
})
test('each rule takes its own lexical arguments even at the same instant', () => {
    const w = run(`def respond k do
  let blue = when "beat" n do
    fw (k*n)
  end
end
respond 2
shout "beat" 3
respond 5
shout "beat" 3`)
    assert.deepEqual(w.marks('blue'), [[6, 0, 0], [21, 0, 0]])
})

test('a living input rebuilds the drawing, but neither incoming nor outgoing mail crosses the figure', () => {
    const calls = []
    const w = run(`def duet d do
  let ear = when "beat" n do
    fw n
    shout "echo" n
  end
  shout "beat" d
end
let outside = when "echo" n do
  fw n
end
let X
let stage = duet (X.x+1)
shout "beat" 100`, { onShout: (...args) => calls.push(args) })
    assert.deepEqual(w.marks('ear'), [[1, 0, 0]])
    const s = w.scheduler
    for (const x of [10, 20]) {
        s.requestMotion(w.child('X'), at(x), s.motionRevision)
        s.readouts.drain()
        assert.deepEqual(ends(drive(s), 'ear'), [[x + 1, 0, 0]])
        assert.deepEqual(s.errors, [])
        assert.ok(s.done)
    }
    assert.equal(w.x('outside'), 0)
    assert.deepEqual(calls, [['host', 'beat', 100]])
})
