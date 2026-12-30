import test from 'node:test'
import assert from 'node:assert/strict'
import { walk, near } from './walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { inFrame, position } from '../../../assets/js/turtling/quantity.js'
import { kindOf } from '../../../assets/js/turtling/mafs/value.js'

test('a roll changes local coordinates without changing heading, elevation, or either position', () => {
    const { s, point, advance } = walk(`as gate do
  jmpto 3 4 5
  turnSpeed 90
  roll 90
end
as bead do
  jmpto 5 7 9
end
fn seen(p,w) w.local(p)
let offset=gate.local(bead)
let wrapped=seen(bead,gate)
let h=gate.heading
let v=gate.elevation`)
    const value = name => s.readScalar(name).value
    const seen = value('offset')
    assert.equal(kindOf(seen), 'vector')
    for (const [ms,expected] of [[0,[2,3,4]], [500,[2,7/Math.SQRT2,1/Math.SQRT2]], [1000,[2,4,-3]]]) {
        advance(ms)
        assert.equal(value('h'),90)
        assert.equal(value('v'),0)
        near(value('offset'),expected)
        near(value('wrapped'),expected)
        const [p,w] = createObservation(s,ms).motions([point('bead'),point('gate')])
        near(inFrame(position(p),w).value, expected)
    }
    near(seen,[2,3,4])
})

test('a question retains both inputs but no positions-only projection can replay a rolling chart', () => {
    const { s, point } = walk(`as gate do
  jmpto 3 4 5
  turnSpeed 90
  roll 90
end
as bead do
  jmpto 5 7 9
end
let answer=gate.local(bead)`)
    const [{ id }] = s.readouts.list()
    const frames = new Set([point('bead'),point('gate')])
    assert.deepEqual(new Set(s.readouts.framesOf(id)),frames)
    const projection = s.readouts.projectionOf(id)
    assert.deepEqual(new Set(projection.inputs),frames)
    assert.equal(projection.project,null)
})

test('a facing supplies live axes; a bare place can be measured but cannot supply axes', () => {
    const w = walk(`jmpto 3 4
let A
jmpto 0 0
let gate
let gate.facing=(A.x,A.y)
let bead=(10,0)
let here=gate.local(bead)
let backward=bead.local(gate)
let wrong=gate.local(bead.position)`)
    const read = name => w.s.readScalar(name)
    near(read('here').value,[6,-8,0])
    w.move('A',-3,6)
    near(read('here').value,[0,-10,0])
    w.move('gate',0,5)
    near(read('here').value,[-5,-10,0])
    assert.match(read('backward').message,/free point/)
    assert.match(read('wrong').message,/needs a being/)
})

test('an authored local function still answers on its own subject', () => {
    const { s } = walk(`as gate do
  fn local(x) x+1
end
let answer=gate.local(4)`)
    assert.equal(s.readScalar('answer').value,5)
})
