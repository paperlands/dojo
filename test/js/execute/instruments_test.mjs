import test from 'node:test'
import assert from 'node:assert/strict'
import { createActorState, execute } from '../../../assets/js/turtling/executor.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { deps } from '../laws/harness.mjs'

function walk(source, opts = {}) {
    const actorState = createActorState(opts)
    const events = [...execute(parseProgram(source), deps(), { actorState })]
    return { of: type => events.filter(e => e.type === type) }
}

test('a setting changes only the instrument it addresses', () => {
    const state = createActorState()
    const apply = source => [...execute(parseProgram(source), deps(), { actorState: state })]
    const { pen, pace } = state
    apply('hide\nbold 3')
    assert.equal(state.pace, pace)
    assert.notEqual(state.pen, pen)
    assert.equal(pen.thickness, 2)
    const bold = state.pen
    apply('turnSpeed 90\nspeed 10\nshow 14')
    assert.equal(state.pen, bold)
    assert.deepEqual(state.pace, { speed: 10, turnSpeed: 90 })
    assert.deepEqual(pace, { speed: Infinity, turnSpeed: Infinity })
    const moving = state.pace
    apply('hide\nlabel "first" 2')
    assert.equal(state.pen, bold)
    assert.equal(state.pace, moving)
    assert.equal(state.headSize, false)
    assert.equal(state.labelSize, 5)
})

test('a child takes one complete snapshot; the two pens and clocks then diverge', () => {
    const parent = walk(`bold 4
color red
hide
speed 20
turnSpeed 45
as child do
  fw 20
  rt 90
  label "child" 2
end
bold 2
color blue
show 3
speed
turnSpeed
fw 10`, { style: { label: 7 } })
    const [spawn] = parent.of('spawn')
    assert.deepEqual(spawn.style, {
        down: true, color: 'red', thickness: 8, showTurtle: false, label: 7, speed: 20, turnSpeed: 45,
    })
    const child = createActorState({ style: spawn.style })
    const events = [...execute(spawn.code.ast, deps(), { actorState: child })]
    const flows = events.filter(e => e.type === 'flow')
    assert.deepEqual(flows.map(f => f.duration), [1000, 2000])
    assert.deepEqual([flows[0].thickness, flows[0].color, flows[0].headSize], [8, 'red', false])
    assert.equal(events.find(e => e.type === 'label').textSize, 14)
    assert.equal(parent.of('flow').length, 0)
    assert.equal(parent.of('path')[0].thickness, 4)
    assert.equal(parent.of('head')[0].headSize, 3)
    assert.equal(parent.of('head')[0].color, 'blue')
})

test('declarations and waits take the appearance at the act, not at completion', () => {
    const { of } = walk(`bold 3
color red
hide
let v = [1,2]
let rail = path((0,0,0),(1,2,0))
wait 0.25
show 0
bold 6
color blue
label "next" 3`, { style: { label: 4 } })
    const vector = of('scalar').find(event => event.vector)?.vector
    const path = of('parameter').find(event => event.path)?.path
    assert.deepEqual([vector.color, vector.thickness, vector.textSize], ['red', 6, 4])
    assert.deepEqual([path.color, path.thickness], ['red', 6])
    assert.deepEqual([of('wait')[0].color, of('wait')[0].headSize], ['red', false])
    assert.deepEqual([of('label')[0].color, of('label')[0].textSize], ['blue', 12])
    assert.equal(of('head')[0].headSize, 0)
})

test('lens admission lifts only its own pen and keeps the inherited pace', () => {
    const style = { down: true, color: 'red', speed: 25, thickness: 6, showTurtle: 0 }
    const eye = walk('fw 50', { style, lens: true })
    const hand = walk('fw 50', { style, color: 'blue' })
    assert.equal(eye.of('flow')[0].draw, false)
    assert.equal(eye.of('flow')[0].pass, true)
    assert.equal(eye.of('flow')[0].duration, 2000)
    assert.equal(hand.of('flow')[0].draw, true)
    assert.equal(hand.of('flow')[0].color, 'blue')
    assert.equal(hand.of('flow')[0].headSize, 0)
    assert.equal(style.down, true)
    assert.equal(style.color, 'red')
})
